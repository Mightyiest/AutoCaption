import { create } from 'zustand';
import { PRESETS, sanitizeStyle, getPresetById, registerCustomPresets, normalizeCustomPreset } from '../engine/presets';
import { applyCleanupRulesToSegments, normalizeCleanupRule } from '../engine/cleanupRules';
import { extractAudioPeaks } from '../engine/audioWaveformExtractor';
import { extractAllWords, chunkWordsIntoSegments, stripPunctuationFromSegments, preserveSegmentOverrides } from '../engine/wordChunker';
import { autoAssignEmojis, detectEmojiForWord } from '../engine/emojiEngine';
import { autoApplyEmphasis, isPowerKeyword } from '../engine/emphasisEngine';
import { detectNativeVideoFps, videoSourceCache } from '../engine/videoSourceCache';
import { browseLocalFile, linkLocalPath, getStreamUrl, checkMediaStatus, isTempOrGeneratedName, isUuid } from '../engine/mediaLinker';
import { getAllProjects, getProjectById, saveProject, deleteProject as dbDeleteProject, INITIAL_SHOWCASE_PROJECTS } from '../engine/projectStorage';
import { BUILT_IN_FONTS, ensureFontLoaded, ensureFontPackLoaded, ensureMotionDirectionFontsLoaded, registerSystemFontLibrary } from '../engine/fontLoader';
import { sanitizeMotionDirection, createDemoMotionDirection } from '../engine/motionDirectionSanitizer';
import { runAsyncTranscription } from '../engine/transcribeClient';
import {
  createDefaultVideoClips,
  normalizeVideoClips,
  getEditedDuration,
  isTimelineEdited,
  timelineToSourceTime,
  applyClipSourceTrim,
  splitVideoClipAtTime,
  deleteVideoClip,
  projectSourceSegmentsToTimeline,
  unprojectTimelineSegmentsToSource
} from '../engine/clipTimeline';

let _autoSaveTimer = null;
let _autoSaveDeferredWhilePlaying = false;
let _waveformReqId = 0;
let _waveformAbortController = null;
let _waveformSourceKey = null;
let _importReqId = 0;
let _loadProjectReqId = 0;
let _loadingProjectId = null;
let _transcribeAbortController = null;
const _modelPollTimers = new Map();
let _depTaskPollTimer = null;

function safeRevokeBlobUrl(url) {
  if (url && typeof url === 'string' && url.startsWith('blob:')) {
    try { URL.revokeObjectURL(url); } catch (_) {}
  }
}

function stripProjectSummary(proj) {
  if (!proj || typeof proj !== 'object') return proj;
  const { segments, motionDirection, ...rest } = proj;
  const linesCount = typeof rest.linesCount === 'number'
    ? rest.linesCount
    : (Array.isArray(segments) ? segments.length : 0);
  const wordsCount = typeof rest.wordsCount === 'number'
    ? rest.wordsCount
    : (Array.isArray(segments) ? segments.reduce((sum, s) => sum + (s?.words?.length || 0), 0) : 0);
  const captionSnippet = rest.captionSnippet || (Array.isArray(segments) && segments[0]?.text ? segments[0].text : '');
  const hasMotionDirection = Boolean(
    rest.hasMotionDirection ||
    (motionDirection && Array.isArray(motionDirection.beats) && motionDirection.beats.length > 0)
  );
  return {
    ...rest,
    linesCount,
    wordsCount,
    captionSnippet,
    hasMotionDirection
  };
}

export function parseEditorHashProjectId(hashStr = null) {
  const raw = hashStr !== null
    ? String(hashStr || '')
    : (typeof window !== 'undefined' ? window.location.hash : '');
  const match = raw.match(/^#editor\/(.+)$/i);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]).trim() || null;
  } catch (_) {
    return match[1].trim() || null;
  }
}

const STORAGE_KEY_KEYWORD_RULES = 'autocaption_custom_keyword_rules';
const STORAGE_KEY_CUSTOM_PRESETS = 'autocaption_custom_presets_cache';
const STORAGE_KEY_CLEANUP_RULES = 'autocaption_cleanup_rules_cache';
const STORAGE_KEY_THEME = 'autocaption_theme';

function loadCachedCustomPresets() {
  try {
    if (typeof window === 'undefined') return [];
    const saved = localStorage.getItem(STORAGE_KEY_CUSTOM_PRESETS);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        return registerCustomPresets(parsed);
      }
    }
  } catch (e) {
    console.warn('Failed to load cached custom presets:', e);
  }
  return [];
}

function saveCachedCustomPresets(list) {
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_CUSTOM_PRESETS, JSON.stringify(list || []));
    }
  } catch (e) {
    console.warn('Failed to cache custom presets:', e);
  }
}

function loadCachedCleanupRules() {
  try {
    if (typeof window === 'undefined') return [];
    const saved = localStorage.getItem(STORAGE_KEY_CLEANUP_RULES);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        return parsed.map(normalizeCleanupRule).filter(Boolean);
      }
    }
  } catch (e) {
    console.warn('Failed to load cached cleanup rules:', e);
  }
  return [];
}

function saveCachedCleanupRules(rules) {
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_CLEANUP_RULES, JSON.stringify(rules || []));
    }
  } catch (e) {
    console.warn('Failed to cache cleanup rules:', e);
  }
}

const initialTheme = (typeof window !== 'undefined' && localStorage.getItem(STORAGE_KEY_THEME)) || 'light';
if (typeof document !== 'undefined') {
  document.documentElement.setAttribute('data-theme', initialTheme);
}

const DEFAULT_KEYWORD_RULES = [
  { id: 'rule-pain', keyword: 'pain', emoji: '🤕', isEmphasized: true },
  { id: 'rule-crack', keyword: 'crack', emoji: '⚡', isEmphasized: true },
  { id: 'rule-sudden', keyword: 'sudden', emoji: '🚨', isEmphasized: true },
  { id: 'rule-boom', keyword: 'boom', emoji: '💥', isEmphasized: true },
  { id: 'rule-insane', keyword: 'insane', emoji: '🤯', isEmphasized: true },
  { id: 'rule-secret', keyword: 'secret', emoji: '🔒', isEmphasized: true },
  { id: 'rule-money', keyword: 'money', emoji: '💰', isEmphasized: true },
  { id: 'rule-fire', keyword: 'fire', emoji: '🔥', isEmphasized: true }
];

function loadCustomKeywordRulesFromStorage() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_KEYWORD_RULES);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch (e) {
    console.warn('Failed to load custom keyword rules from localStorage:', e);
  }
  return DEFAULT_KEYWORD_RULES;
}

function saveCustomKeywordRulesToStorage(rules) {
  try {
    localStorage.setItem(STORAGE_KEY_KEYWORD_RULES, JSON.stringify(rules));
  } catch (e) {
    console.warn('Failed to save custom keyword rules to localStorage:', e);
  }
}

const DEFAULT_PRESET = PRESETS[0];

export function captureVideoSnapshot(mediaEl, maxWidth = 480) {
  try {
    const media = mediaEl || (typeof document !== 'undefined' ? document.querySelector('video') : null);
    if (!media || !(media instanceof HTMLVideoElement)) return null;
    if (media.readyState < 2 || !media.videoWidth || !media.videoHeight) return null;

    const canvas = document.createElement('canvas');
    const aspect = media.videoHeight / media.videoWidth;
    const w = Math.min(maxWidth, media.videoWidth);
    const h = Math.round(w * aspect);
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(media, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.82);
  } catch (err) {
    return null;
  }
}

export function extractFirstFrameFromVideo(fileOrUrl, maxWidth = 480) {
  return new Promise((resolve) => {
    try {
      if (!fileOrUrl || typeof window === 'undefined') return resolve(null);
      const isFile = (typeof File !== 'undefined' && fileOrUrl instanceof File) || (typeof Blob !== 'undefined' && fileOrUrl instanceof Blob);
      const url = isFile ? URL.createObjectURL(fileOrUrl) : fileOrUrl;
      const video = document.createElement('video');
      video.muted = true;
      video.crossOrigin = 'anonymous';
      video.preload = 'auto';
      video.src = url;

      let resolved = false;
      const cleanUp = () => {
        try {
          video.pause();
          video.onloadeddata = null;
          video.onseeked = null;
          video.oncanplay = null;
          video.onerror = null;
          video.src = '';
          video.removeAttribute('src');
          video.load();
        } catch (_) {}
        if (isFile) {
          try { URL.revokeObjectURL(url); } catch (_) {}
        }
      };

      const capture = () => {
        if (resolved) return;
        try {
          if (video.videoWidth && video.videoHeight) {
            const canvas = document.createElement('canvas');
            const aspect = video.videoHeight / video.videoWidth;
            const w = Math.min(maxWidth, video.videoWidth);
            const h = Math.round(w * aspect);
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, w, h);
              const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
              resolved = true;
              cleanUp();
              return resolve(dataUrl);
            }
          }
        } catch (e) {
          // Ignore
        }
        resolved = true;
        cleanUp();
        resolve(null);
      };

      video.onloadeddata = () => {
        try { video.currentTime = 0; } catch (_) {}
      };
      video.onseeked = () => {
        capture();
      };
      video.oncanplay = () => {
        if (video.currentTime === 0) {
          capture();
        }
      };
      video.onerror = () => {
        if (!resolved) {
          resolved = true;
          cleanUp();
          resolve(null);
        }
      };

      // 3.5s safety timeout
      setTimeout(() => {
        if (!resolved) {
          resolved = true;
          cleanUp();
          resolve(null);
        }
      }, 3500);
    } catch (e) {
      resolve(null);
    }
  });
}

export const DEMO_SEGMENTS = [
  {
    id: 'seg-1',
    start: 0.0,
    end: 1.88,
    text: 'Meet AutoCaption Studio,',
    emoji: '🚀',
    words: [
      { id: 'w-1', word: 'Meet', start: 0.0, end: 0.62, confidence: 0.95 },
      { id: 'w-2', word: 'AutoCaption', start: 0.62, end: 1.44, confidence: 0.92, isEmphasized: true, emoji: '🚀' },
      { id: 'w-3', word: 'Studio,', start: 1.44, end: 1.88, confidence: 0.96 }
    ]
  },
  {
    id: 'seg-2',
    start: 2.26,
    end: 3.16,
    text: 'the fastest offline',
    emoji: '⚡',
    words: [
      { id: 'w-4', word: 'the', start: 2.26, end: 2.38, confidence: 0.98 },
      { id: 'w-5', word: 'fastest', start: 2.38, end: 2.76, confidence: 0.96, isEmphasized: true, emoji: '⚡' },
      { id: 'w-6', word: 'offline', start: 2.76, end: 3.16, confidence: 0.97 }
    ]
  },
  {
    id: 'seg-3',
    start: 3.16,
    end: 4.32,
    text: 'AI captioning system',
    emoji: '🤖',
    words: [
      { id: 'w-7', word: 'AI', start: 3.16, end: 3.58, confidence: 0.96, isEmphasized: true, emoji: '🤖' },
      { id: 'w-8', word: 'captioning', start: 3.58, end: 4.06, confidence: 0.98 },
      { id: 'w-9', word: 'system', start: 4.06, end: 4.32, confidence: 0.99 }
    ]
  },
  {
    id: 'seg-4',
    start: 4.32,
    end: 5.2,
    text: 'for video editors.',
    emoji: '🎥',
    words: [
      { id: 'w-10', word: 'for', start: 4.32, end: 4.54, confidence: 1.0 },
      { id: 'w-11', word: 'video', start: 4.54, end: 4.78, confidence: 0.95, emoji: '🎥' },
      { id: 'w-12', word: 'editors.', start: 4.78, end: 5.2, confidence: 0.99 }
    ]
  },
  {
    id: 'seg-5',
    start: 6.22,
    end: 7.04,
    text: 'Powered by Faster',
    emoji: '🔥',
    words: [
      { id: 'w-13', word: 'Powered', start: 6.22, end: 6.54, confidence: 0.94, isEmphasized: true, emoji: '🔥' },
      { id: 'w-14', word: 'by', start: 6.54, end: 6.66, confidence: 0.99 },
      { id: 'w-15', word: 'Faster', start: 6.66, end: 7.04, confidence: 0.92 }
    ]
  },
  {
    id: 'seg-6',
    start: 7.04,
    end: 7.48,
    text: 'Whisper,',
    emoji: '🎙️',
    words: [
      { id: 'w-16', word: 'Whisper,', start: 7.04, end: 7.48, confidence: 0.93, isEmphasized: true, emoji: '🎙️' }
    ]
  },
  {
    id: 'seg-7',
    start: 7.68,
    end: 8.34,
    text: 'it aligns speech',
    words: [
      { id: 'w-17', word: 'it', start: 7.68, end: 7.78, confidence: 0.95 },
      { id: 'w-18', word: 'aligns', start: 7.78, end: 8.12, confidence: 0.94 },
      { id: 'w-19', word: 'speech', start: 8.12, end: 8.34, confidence: 0.92 }
    ]
  },
  {
    id: 'seg-8',
    start: 8.34,
    end: 9.9,
    text: 'millisecond by millisecond,',
    emoji: '⏱️',
    words: [
      { id: 'w-20', word: 'millisecond', start: 8.34, end: 9.12, confidence: 0.96, isEmphasized: true, emoji: '⏱️' },
      { id: 'w-21', word: 'by', start: 9.12, end: 9.34, confidence: 0.99 },
      { id: 'w-22', word: 'millisecond,', start: 9.34, end: 9.9, confidence: 0.95 }
    ]
  },
  {
    id: 'seg-9',
    start: 10.0,
    end: 10.72,
    text: 'with real-time',
    emoji: '✨',
    words: [
      { id: 'w-23', word: 'with', start: 10.0, end: 10.22, confidence: 0.99 },
      { id: 'w-24', word: 'real', start: 10.22, end: 10.44, confidence: 0.98, emoji: '✨' },
      { id: 'w-25', word: '-time', start: 10.44, end: 10.72, confidence: 0.94 }
    ]
  },
  {
    id: 'seg-10',
    start: 10.72,
    end: 11.76,
    text: 'waveform scrubbing and',
    words: [
      { id: 'w-26', word: 'waveform', start: 10.72, end: 11.04, confidence: 0.98 },
      { id: 'w-27', word: 'scrubbing', start: 11.04, end: 11.5, confidence: 0.96 },
      { id: 'w-28', word: 'and', start: 11.5, end: 11.76, confidence: 0.92 }
    ]
  },
  {
    id: 'seg-11',
    start: 11.76,
    end: 13.1,
    text: 'instant 1080p hardware',
    emoji: '💎',
    words: [
      { id: 'w-29', word: 'instant', start: 11.76, end: 12.1, confidence: 0.97, isEmphasized: true },
      { id: 'w-30', word: '1080p', start: 12.1, end: 12.82, confidence: 0.95, isEmphasized: true, emoji: '💎' },
      { id: 'w-31', word: 'hardware', start: 12.82, end: 13.1, confidence: 0.93 }
    ]
  },
  {
    id: 'seg-12',
    start: 13.1,
    end: 14.08,
    text: 'accelerated exports.',
    emoji: '🚀',
    words: [
      { id: 'w-32', word: 'accelerated', start: 13.1, end: 13.64, confidence: 0.94 },
      { id: 'w-33', word: 'exports.', start: 13.64, end: 14.08, confidence: 0.96, isEmphasized: true, emoji: '🚀' }
    ]
  }
];

export const useEditorStore = create((set, get) => ({
  // Video Media State
  videoFile: null,
  videoUrl: '',
  videoFilename: null,
  originalFilename: null,
  videoFps: 30,
  videoWidth: 0,
  videoHeight: 0,
  setVideoDimensions: (width, height) => {
    const w = Number(width) || 0;
    const h = Number(height) || 0;
    if (w > 0 && h > 0) {
      const ratio = w / h;
      let aspectStr = `${w}:${h}`;
      if (Math.abs(ratio - 9 / 16) < 0.03) aspectStr = '9:16';
      else if (Math.abs(ratio - 16 / 9) < 0.03) aspectStr = '16:9';
      else if (Math.abs(ratio - 1.0) < 0.03) aspectStr = '1:1';
      else if (Math.abs(ratio - 3 / 4) < 0.03) aspectStr = '3:4';
      else if (Math.abs(ratio - 4 / 3) < 0.03) aspectStr = '4:3';
      else if (Math.abs(ratio - 4 / 5) < 0.03) aspectStr = '4:5';
      else {
        const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
        const divisor = gcd(Math.round(w), Math.round(h));
        aspectStr = `${Math.round(w / divisor)}:${Math.round(h / divisor)}`;
      }
      set({ videoWidth: w, videoHeight: h, aspectRatio: aspectStr });
      get().triggerAutoSave();
    } else {
      set({ videoWidth: w, videoHeight: h });
    }
  },
  duration: 0.0,
  sourceDuration: 0.0,
  videoClips: [],
  selectedClipId: null,
  linkCaptionsToVideo: true,
  currentTime: 0.0,
  seekRequestTime: null,
  isPlaying: false,
  playbackRate: 1.0,
  volume: 1.0,
  isMuted: false,
  aspectRatio: '9:16',
  showSafeZones: false,
  studioColorMatch: true,
  videoColorSpace: 'rec709',
  isColorTagged: true,
  videoBrightness: 100,
  videoContrast: 100,

  // Audio Waveform State
  audioPeaks: null,
  isExtractingAudio: false,

  // Timeline Navigation & Zoom State
  timelineZoom: 1.0,
  timelineSnapEnabled: true,
  followPlayhead: false,
  historyPast: [],
  historyFuture: [],

  // Captions & Words
  segments: [],
  selectedSegmentId: null,
  selectedWordId: null,
  latestImportId: 0,

  // Caption Styling
  style: { ...DEFAULT_PRESET.style },
  activePresetId: DEFAULT_PRESET.id,

  // AI Motion Director & Dynamic Grid (v4)
  motionDirection: null,
  aiSettingsSummary: {
    provider: 'mcp',
    model: 'autocaption-mcp',
    baseUrl: '',
    apiKey: '',
    hasApiKey: false,
    temperature: 0.4,
    defaults: null
  },
  aiDirectorLoading: false,
  aiDirectorError: null,
  fetchAiSettings: async () => {
    try {
      const res = await fetch('http://127.0.0.1:8000/api/ai/settings');
      if (res.ok) {
        const data = await res.json();
        set({ aiSettingsSummary: data });
        return { success: true, settings: data };
      }
      const errData = await res.json().catch(() => ({}));
      return { success: false, error: errData.detail || `HTTP ${res.status}` };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },
  saveAiSettings: async (payload = {}) => {
    try {
      const res = await fetch('http://127.0.0.1:8000/api/ai/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {})
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        set({ aiSettingsSummary: data });
        if (typeof get().showStudioToast === 'function') {
          get().showStudioToast(`AI Motion Director settings saved (${data.provider || 'mcp'})`, { type: 'success' });
        }
        return { success: true, settings: data };
      }
      const errMsg = data.detail || `Failed to save AI settings (HTTP ${res.status})`;
      if (typeof get().showStudioToast === 'function') {
        get().showStudioToast(errMsg, { type: 'error' });
      }
      return { success: false, error: errMsg };
    } catch (err) {
      if (typeof get().showStudioToast === 'function') {
        get().showStudioToast(`Failed to save AI settings: ${err.message}`, { type: 'error' });
      }
      return { success: false, error: err.message };
    }
  },
  testAiConnection: async (payload = null) => {
    try {
      const res = await fetch('http://127.0.0.1:8000/api/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {})
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        return {
          ok: Boolean(data.ok),
          provider: data.provider,
          model: data.model,
          message: data.message || (data.ok ? 'Connected' : 'Connection failed'),
          latencyMs: data.latencyMs ?? null
        };
      }
      return {
        ok: false,
        provider: payload?.provider || get().aiSettingsSummary?.provider || 'mcp',
        model: payload?.model || get().aiSettingsSummary?.model || '',
        message: data.detail || `Connection test failed (HTTP ${res.status})`
      };
    } catch (err) {
      return {
        ok: false,
        provider: payload?.provider || get().aiSettingsSummary?.provider || 'mcp',
        model: payload?.model || get().aiSettingsSummary?.model || '',
        message: err.message || 'Backend unreachable'
      };
    }
  },
  setMotionDirection: (rawDirection, options = {}) => {
    const { skipHistory = false, strict = false, activateMode = true, preserveDuration = false } = options || {};
    const curDur = get().duration;
    if (rawDirection === null) {
      if (!skipHistory) get().pushHistoryState();
      set({ motionDirection: null, aiDirectorError: null });
      get().triggerAutoSave();
      return null;
    }
    const sanitized = sanitizeMotionDirection(rawDirection, {
      duration: (!preserveDuration && curDur > 0) ? curDur : null,
      strict
    });
    if (!skipHistory) get().pushHistoryState();
    const nextStyle = activateMode
      ? sanitizeStyle({ ...get().style, layoutMode: 'ai_director' })
      : get().style;
    set({
      motionDirection: sanitized,
      style: nextStyle,
      aiDirectorError: null
    });
    ensureMotionDirectionFontsLoaded(sanitized).catch(() => {});
    ensureFontPackLoaded(nextStyle).catch(() => {});
    get().triggerAutoSave();
    return sanitized;
  },
  generateMotionDirection: async (prompt, options = {}) => {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
      const errMsg = 'Enter a creative direction prompt first.';
      set({ aiDirectorError: errMsg });
      return { success: false, error: errMsg };
    }
    set({ aiDirectorLoading: true, aiDirectorError: null });
    try {
      const st = get();
      const body = {
        project_id: st.activeProjectId || null,
        prompt: cleanPrompt,
        segments: st.segments || [],
        style: st.style,
        video_info: {
          width: st.videoWidth || 1080,
          height: st.videoHeight || 1920,
          fps: st.videoFps || 30,
          duration: st.duration || 0,
          aspectRatio: st.aspectRatio || '9:16'
        },
        ...(options || {})
      };
      const res = await fetch('http://127.0.0.1:8000/api/ai/direct', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errMsg = data.detail || `AI Director failed (HTTP ${res.status})`;
        set({ aiDirectorLoading: false, aiDirectorError: errMsg });
        if (typeof st.showStudioToast === 'function') {
          st.showStudioToast(errMsg, { type: 'error' });
        }
        return { success: false, error: errMsg };
      }
      const nextMd = sanitizeMotionDirection(data.motionDirection, {
        duration: st.duration > 0 ? st.duration : null
      });
      get().pushHistoryState();
      const nextStyle = sanitizeStyle({ ...st.style, layoutMode: 'ai_director' });
      set({
        motionDirection: nextMd,
        style: nextStyle,
        aiDirectorLoading: false,
        aiDirectorError: null
      });
      ensureMotionDirectionFontsLoaded(nextMd).catch(() => {});
      ensureFontPackLoaded(nextStyle).catch(() => {});
      get().triggerAutoSave();
      if (typeof st.showStudioToast === 'function') {
        st.showStudioToast(`Directed ${nextMd.beats?.length || 0} motion beats`, { type: 'success' });
      }
      return { success: true, motionDirection: nextMd };
    } catch (err) {
      const errMsg = err.message || 'Failed to contact AI Motion Director';
      set({ aiDirectorLoading: false, aiDirectorError: errMsg });
      return { success: false, error: errMsg };
    }
  },
  updateBeat: (beatId, patch, options = {}) => {
    const md = get().motionDirection;
    if (!md || !Array.isArray(md.beats)) return null;
    const idx = md.beats.findIndex((b) => b.id === beatId);
    if (idx === -1) return null;
    if (!options?.skipHistory) {
      get().pushHistoryState();
    }
    const nextBeats = md.beats.map((b) => {
      if (b.id !== beatId) return b;
      const updated = typeof patch === 'function' ? patch(b) : { ...b, ...(patch || {}) };
      return updated;
    });
    const curDur = get().duration;
    const sanitized = sanitizeMotionDirection(
      { ...md, beats: nextBeats },
      { duration: curDur > 0 ? curDur : (md.duration > 0 ? md.duration : null) }
    );
    set({ motionDirection: sanitized });
    ensureMotionDirectionFontsLoaded(sanitized).catch(() => {});
    if (!options?.skipAutoSave) {
      get().triggerAutoSave();
    }
    return sanitized;
  },
  loadDemoMotionDirection: (reelId = 'editorial_hook') => {
    const st = get();
    get().pushHistoryState();
    const demo = createDemoMotionDirection(reelId, st.segments, st.duration > 0 ? st.duration : null);
    const nextStyle = sanitizeStyle({ ...st.style, layoutMode: 'ai_director' });
    set({
      motionDirection: demo,
      activePresetId: 'ai_motion_director',
      style: nextStyle,
      aiDirectorError: null
    });
    ensureMotionDirectionFontsLoaded(demo).catch(() => {});
    ensureFontPackLoaded(nextStyle).catch(() => {});
    get().triggerAutoSave();
    return demo;
  },
  setSegmentGridOverride: (segId, patch = {}) => {
    if (!segId) return;
    get().pushHistoryState();
    set((state) => {
      const updated = (state.segments || []).map((seg) => {
        if (seg.id !== segId) return seg;
        const nextSeg = { ...seg, ...(patch || {}) };
        if (nextSeg.gridMode === 'auto' || nextSeg.gridMode === null) {
          delete nextSeg.gridMode;
        }
        if (nextSeg.gridTemplate === '' || nextSeg.gridTemplate === null) {
          delete nextSeg.gridTemplate;
        }
        if (nextSeg.gridSeed === '' || nextSeg.gridSeed === null) {
          delete nextSeg.gridSeed;
        } else if (nextSeg.gridSeed !== undefined) {
          const n = Number(nextSeg.gridSeed);
          nextSeg.gridSeed = Number.isFinite(n) ? Math.max(1, Math.min(99999, Math.round(n))) : 42;
        }
        if (nextSeg.gridHeroWordIndex === '' || nextSeg.gridHeroWordIndex === null) {
          delete nextSeg.gridHeroWordIndex;
        } else if (nextSeg.gridHeroWordIndex !== undefined) {
          const idx = Math.trunc(Number(nextSeg.gridHeroWordIndex));
          nextSeg.gridHeroWordIndex = Number.isFinite(idx) && idx >= 0 ? idx : 0;
        }
        return nextSeg;
      });
      return { segments: updated };
    });
    get().triggerAutoSave();
  },
  shuffleGlobalGridSeed: () => {
    const curSeed = Number(get().style?.gridSeed) || 42;
    let nextSeed = Math.floor(1 + Math.random() * 99999);
    if (nextSeed === curSeed) nextSeed = ((curSeed + 137) % 99999) + 1;
    get().pushHistoryState();
    get().updateStyle({ gridSeed: nextSeed });
    return nextSeed;
  },
  shuffleSegmentGridSeed: (segId) => {
    const seg = (get().segments || []).find((s) => s.id === segId);
    const curSeed = Number(seg?.gridSeed ?? get().style?.gridSeed) || 42;
    let nextSeed = Math.floor(1 + Math.random() * 99999);
    if (nextSeed === curSeed) nextSeed = ((curSeed + 251) % 99999) + 1;
    get().setSegmentGridOverride(segId, { gridSeed: nextSeed });
    return nextSeed;
  },

  // Custom Presets (Disk-backed via /api/presets)
  customPresets: loadCachedCustomPresets(),
  customPresetsLoading: false,
  fetchCustomPresets: async () => {
    set({ customPresetsLoading: true });
    try {
      const res = await fetch('http://127.0.0.1:8000/api/presets');
      if (res.ok) {
        const data = await res.json();
        const customList = registerCustomPresets(data.custom || []);
        saveCachedCustomPresets(customList);
        set({ customPresets: customList });
        return { success: true, custom: customList };
      }
    } catch (err) {
      console.warn('Failed to fetch custom presets:', err);
    } finally {
      set({ customPresetsLoading: false });
    }
    return { success: false, custom: get().customPresets };
  },
  saveCurrentStyleAsPreset: async ({ name, description = '', badge = 'CUSTOM', styleOverride = null } = {}) => {
    const cleanName = String(name || '').trim();
    if (!cleanName) return { success: false, error: 'Preset name is required' };
    const styleToSave = sanitizeStyle(styleOverride || get().style);
    try {
      const res = await fetch('http://127.0.0.1:8000/api/presets/custom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          description: String(description || '').trim(),
          badge: String(badge || 'CUSTOM').trim().toUpperCase() || 'CUSTOM',
          style: styleToSave
        })
      });
      if (res.ok) {
        const data = await res.json();
        const customList = registerCustomPresets(data.custom || [data.preset, ...(get().customPresets || [])]);
        saveCachedCustomPresets(customList);
        set({ customPresets: customList, activePresetId: data.preset?.id || get().activePresetId });
        get().triggerAutoSave();
        if (typeof get().showStudioToast === 'function') {
          get().showStudioToast(`Saved preset "${cleanName}"`, { type: 'success' });
        }
        return { success: true, preset: data.preset };
      }
      const errData = await res.json().catch(() => ({}));
      const errMsg = errData.detail || `Failed to save custom preset (HTTP ${res.status})`;
      if (typeof get().showStudioToast === 'function') {
        get().showStudioToast(errMsg, { type: 'error' });
      }
      return { success: false, error: errMsg };
    } catch (err) {
      // Offline fallback to localStorage cache (network error only)
      const localPreset = normalizeCustomPreset({
        id: `custom_${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'style'}_${Date.now().toString(36)}`,
        name: cleanName,
        description: String(description || '').trim(),
        badge: String(badge || 'CUSTOM').trim().toUpperCase() || 'CUSTOM',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        style: styleToSave
      });
      const updated = registerCustomPresets([localPreset, ...(get().customPresets || [])]);
      saveCachedCustomPresets(updated);
      set({ customPresets: updated, activePresetId: localPreset.id });
      get().triggerAutoSave();
      if (typeof get().showStudioToast === 'function') {
        get().showStudioToast(`Saved preset "${cleanName}" locally (backend offline)`, { type: 'warning' });
      }
      return { success: true, preset: localPreset, offline: true, error: err.message };
    }
  },
  updateCustomPreset: async (presetId, { name, description, badge, style } = {}) => {
    if (!presetId) return { success: false, error: 'Preset ID required' };
    const payload = {};
    if (name !== undefined) payload.name = String(name).trim();
    if (description !== undefined) payload.description = String(description).trim();
    if (badge !== undefined) payload.badge = String(badge).trim().toUpperCase() || 'CUSTOM';
    if (style !== undefined) payload.style = sanitizeStyle(style);
    try {
      const res = await fetch(`http://127.0.0.1:8000/api/presets/custom/${encodeURIComponent(presetId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const data = await res.json();
        const customList = registerCustomPresets(data.custom || []);
        saveCachedCustomPresets(customList);
        set({ customPresets: customList });
        if (typeof get().showStudioToast === 'function') {
          get().showStudioToast(`Updated preset "${data.preset?.name || presetId}"`, { type: 'success' });
        }
        return { success: true, preset: data.preset };
      }
      const errData = await res.json().catch(() => ({}));
      const errMsg = errData.detail || `Failed to update custom preset (HTTP ${res.status})`;
      if (typeof get().showStudioToast === 'function') {
        get().showStudioToast(errMsg, { type: 'error' });
      }
      return { success: false, error: errMsg };
    } catch (err) {
      const updatedList = registerCustomPresets((get().customPresets || []).map((p) => {
        if (p.id !== presetId) return p;
        return {
          ...p,
          ...payload,
          updatedAt: new Date().toISOString()
        };
      }));
      saveCachedCustomPresets(updatedList);
      set({ customPresets: updatedList });
      return { success: true, offline: true, error: err.message };
    }
  },
  duplicateCustomPreset: async (sourcePresetId, newName = null) => {
    if (!sourcePresetId) return { success: false, error: 'Preset ID required' };
    try {
      const res = await fetch(`http://127.0.0.1:8000/api/presets/${encodeURIComponent(sourcePresetId)}/duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newName ? { name: newName } : {})
      });
      if (res.ok) {
        const data = await res.json();
        const customList = registerCustomPresets(data.custom || []);
        saveCachedCustomPresets(customList);
        set({ customPresets: customList });
        if (typeof get().showStudioToast === 'function') {
          get().showStudioToast(`Duplicated as "${data.preset?.name}"`, { type: 'success' });
        }
        return { success: true, preset: data.preset };
      }
    } catch (err) {
      console.warn('Duplicate preset error:', err);
    }
    const source = getPresetById(sourcePresetId, get().customPresets);
    if (source) {
      return get().saveCurrentStyleAsPreset({
        name: newName || `${source.name} (Copy)`,
        description: source.description || '',
        badge: 'CUSTOM',
        styleOverride: source.style
      });
    }
    return { success: false };
  },
  deleteCustomPreset: async (presetId) => {
    if (!presetId) return { success: false };
    try {
      const res = await fetch(`http://127.0.0.1:8000/api/presets/custom/${encodeURIComponent(presetId)}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        const data = await res.json();
        const customList = registerCustomPresets(data.custom || []);
        saveCachedCustomPresets(customList);
        set((state) => ({
          customPresets: customList,
          activePresetId: state.activePresetId === presetId ? PRESETS[0].id : state.activePresetId
        }));
        if (typeof get().showStudioToast === 'function') {
          get().showStudioToast('Deleted custom preset', { type: 'info' });
        }
        return { success: true };
      }
    } catch (err) {
      console.warn('Delete custom preset error:', err);
    }
    const remaining = registerCustomPresets((get().customPresets || []).filter((p) => p.id !== presetId));
    saveCachedCustomPresets(remaining);
    set((state) => ({
      customPresets: remaining,
      activePresetId: state.activePresetId === presetId ? PRESETS[0].id : state.activePresetId
    }));
    return { success: true };
  },
  importCustomPresets: async (jsonPayload, overwriteExisting = false) => {
    try {
      const body = (jsonPayload && typeof jsonPayload === 'object' && !Array.isArray(jsonPayload))
        ? { ...jsonPayload, overwrite_existing: overwriteExisting }
        : { presets: Array.isArray(jsonPayload) ? jsonPayload : [], overwrite_existing: overwriteExisting };
      const res = await fetch('http://127.0.0.1:8000/api/presets/custom/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (res.ok) {
        const data = await res.json();
        const customList = registerCustomPresets(data.custom || []);
        saveCachedCustomPresets(customList);
        set({ customPresets: customList });
        if (typeof get().showStudioToast === 'function') {
          get().showStudioToast(`Imported ${data.imported_count || 0} custom preset(s)`, { type: 'success' });
        }
        return { success: true, ...data };
      }
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.detail || 'Import failed');
    } catch (err) {
      if (typeof get().showStudioToast === 'function') {
        get().showStudioToast(`Preset import failed: ${err.message}`, { type: 'error' });
      }
      return { success: false, error: err.message };
    }
  },
  exportCustomPresets: async (presetIds = null) => {
    const customList = get().customPresets || [];
    const selected = Array.isArray(presetIds) && presetIds.length > 0
      ? customList.filter((p) => presetIds.includes(p.id))
      : customList;
    const bundle = {
      version: 1,
      exportedAt: new Date().toISOString(),
      count: selected.length,
      presets: selected
    };
    if (typeof document !== 'undefined') {
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `AutoCaption_Custom_Presets_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }, 5000);
    }
    return bundle;
  },

  // Saved Transcript Cleanup Rules (Disk-backed via /api/cleanup-rules)
  cleanupRules: loadCachedCleanupRules(),
  autoApplyCleanupRules: true,
  setAutoApplyCleanupRules: (val) => set({ autoApplyCleanupRules: Boolean(val) }),
  keywordLibraryInitialTab: 'keywords', // 'keywords' | 'cleanup'
  setKeywordLibraryInitialTab: (tab) => set({ keywordLibraryInitialTab: tab || 'keywords' }),
  fetchCleanupRules: async () => {
    try {
      const res = await fetch('http://127.0.0.1:8000/api/cleanup-rules');
      if (res.ok) {
        const data = await res.json();
        const rules = (data.rules || []).map(normalizeCleanupRule).filter(Boolean);
        saveCachedCleanupRules(rules);
        set({ cleanupRules: rules });
        return { success: true, rules };
      }
    } catch (err) {
      console.warn('Failed to fetch cleanup rules:', err);
    }
    return { success: false, rules: get().cleanupRules };
  },
  addCleanupRule: async ({ type = 'remove', pattern, replacement = '', matchMode = 'word', position = 'any', caseSensitive = false, enabled = true }) => {
    const cleanPattern = String(pattern || '').trim();
    if (!cleanPattern) return { success: false, error: 'Pattern is required' };
    try {
      const res = await fetch('http://127.0.0.1:8000/api/cleanup-rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, pattern: cleanPattern, replacement, matchMode, position, caseSensitive, enabled })
      });
      if (res.ok) {
        const data = await res.json();
        const rules = (data.rules || []).map(normalizeCleanupRule).filter(Boolean);
        saveCachedCleanupRules(rules);
        set({ cleanupRules: rules });
        return { success: true, rule: data.rule, rules };
      }
    } catch (err) {
      console.warn('Add cleanup rule offline fallback:', err);
    }
    const localRule = normalizeCleanupRule({ type, pattern: cleanPattern, replacement, matchMode, position, caseSensitive, enabled });
    const nextRules = [localRule, ...(get().cleanupRules || [])];
    saveCachedCleanupRules(nextRules);
    set({ cleanupRules: nextRules });
    return { success: true, rule: localRule, rules: nextRules };
  },
  updateCleanupRule: async (ruleId, patch) => {
    if (!ruleId) return { success: false };
    try {
      const res = await fetch(`http://127.0.0.1:8000/api/cleanup-rules/${encodeURIComponent(ruleId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch || {})
      });
      if (res.ok) {
        const data = await res.json();
        const rules = (data.rules || []).map(normalizeCleanupRule).filter(Boolean);
        saveCachedCleanupRules(rules);
        set({ cleanupRules: rules });
        return { success: true, rule: data.rule, rules };
      }
    } catch (err) {
      console.warn('Update cleanup rule offline fallback:', err);
    }
    const nextRules = (get().cleanupRules || []).map((r) => (r.id === ruleId ? normalizeCleanupRule({ ...r, ...patch, id: ruleId }) : r)).filter(Boolean);
    saveCachedCleanupRules(nextRules);
    set({ cleanupRules: nextRules });
    return { success: true, rules: nextRules };
  },
  deleteCleanupRule: async (ruleId) => {
    if (!ruleId) return { success: false };
    try {
      const res = await fetch(`http://127.0.0.1:8000/api/cleanup-rules/${encodeURIComponent(ruleId)}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        const data = await res.json();
        const rules = (data.rules || []).map(normalizeCleanupRule).filter(Boolean);
        saveCachedCleanupRules(rules);
        set({ cleanupRules: rules });
        return { success: true, rules };
      }
    } catch (err) {
      console.warn('Delete cleanup rule offline fallback:', err);
    }
    const nextRules = (get().cleanupRules || []).filter((r) => r.id !== ruleId);
    saveCachedCleanupRules(nextRules);
    set({ cleanupRules: nextRules });
    return { success: true, rules: nextRules };
  },
  applyCleanupRulesToCaptions: (overrideRules = null) => {
    const { segments, cleanupRules, showStudioToast } = get();
    const rules = Array.isArray(overrideRules) ? overrideRules : cleanupRules;
    if (!segments || segments.length === 0) return { success: false, stats: { removedWords: 0, replacedWords: 0, rulesApplied: 0 } };
    const { segments: cleaned, stats } = applyCleanupRulesToSegments(segments, rules);
    if (stats.removedWords > 0 || stats.replacedWords > 0) {
      get().pushHistoryState();
      set({ segments: cleaned });
      get().triggerAutoSave();
      if (typeof showStudioToast === 'function') {
        showStudioToast(
          `Cleanup applied: removed ${stats.removedWords} word(s), replaced ${stats.replacedWords} word(s)`,
          { type: 'success' }
        );
      }
    } else if (typeof showStudioToast === 'function') {
      showStudioToast('No matching words found for active cleanup rules.', { type: 'info' });
    }
    return { success: true, segments: cleaned, stats };
  },

  // PC & Adobe Creative Cloud Font Library State
  fontLibrary: BUILT_IN_FONTS,
  fontLibraryCounts: { builtin: BUILT_IN_FONTS.length, adobe_cc: 0, pc_system: 0, total: BUILT_IN_FONTS.length },
  fontLibraryLoading: false,
  fetchFontLibrary: async (refresh = false) => {
    set({ fontLibraryLoading: true });
    try {
      const res = await fetch(`http://127.0.0.1:8000/api/fonts/library${refresh ? '?refresh=true' : ''}`);
      if (res.ok) {
        const data = await res.json();
        const families = Array.isArray(data.families) && data.families.length > 0 ? data.families : BUILT_IN_FONTS;
        registerSystemFontLibrary(families);
        const currentStyle = get().style;
        if (currentStyle?.fontFamily) {
          ensureFontLoaded(currentStyle.fontFamily, currentStyle.fontWeight || '900', currentStyle.fontStyle || 'normal').catch(() => {});
        }
        set({
          fontLibrary: families,
          fontLibraryCounts: data.counts || { builtin: BUILT_IN_FONTS.length, adobe_cc: 0, pc_system: 0, total: families.length }
        });
        return { success: true, families, counts: data.counts };
      }
    } catch (err) {
      console.warn('Failed to fetch font library:', err);
    } finally {
      set({ fontLibraryLoading: false });
    }
    return { success: false, families: get().fontLibrary, counts: get().fontLibraryCounts };
  },

  // Single-Instance Tab Lock State
  tabInstanceStatus: 'checking', // 'checking' | 'active' | 'locked'
  tabLockReason: null, // 'already_open' | 'taken_over' | null
  tabLockOwnerMeta: null,
  setTabInstanceState: (patch) => set((state) => ({
    tabInstanceStatus: patch?.tabInstanceStatus !== undefined ? patch.tabInstanceStatus : state.tabInstanceStatus,
    tabLockReason: patch?.tabLockReason !== undefined ? patch.tabLockReason : state.tabLockReason,
    tabLockOwnerMeta: patch?.tabLockOwnerMeta !== undefined ? patch.tabLockOwnerMeta : state.tabLockOwnerMeta
  })),
  suspendForTabLock: async ({ reason = 'taken_over', ownerMeta = null } = {}) => {
    const state = get();
    // Pause any active media playback immediately
    const media = state.mediaElement;
    if (media && typeof media.pause === 'function') {
      try { media.pause(); } catch (_) {}
    }
    // Abort any in-flight waveform extraction
    if (_waveformAbortController) {
      _waveformAbortController.abort();
      _waveformAbortController = null;
    }
    _waveformReqId++;
    // Clear background polling intervals
    for (const timer of _modelPollTimers.values()) {
      clearInterval(timer);
    }
    _modelPollTimers.clear();
    if (_depTaskPollTimer) {
      clearInterval(_depTaskPollTimer);
      _depTaskPollTimer = null;
    }
    // Flush pending unsaved project changes once before locking
    if (state.activeProjectId && (_autoSaveTimer || _autoSaveDeferredWhilePlaying || state.saveStatus === 'unsaved')) {
      try {
        await get().saveCurrentProject({ forceFlush: true });
      } catch (_) {}
    }
    if (_autoSaveTimer) {
      clearTimeout(_autoSaveTimer);
      _autoSaveTimer = null;
    }
    _autoSaveDeferredWhilePlaying = false;
    set((prev) => ({
      tabInstanceStatus: 'locked',
      tabLockReason: reason,
      tabLockOwnerMeta: ownerMeta !== null ? ownerMeta : prev.tabLockOwnerMeta,
      isPlaying: false,
      isExtractingAudio: false
    }));
  },
  resumeFromTabLock: async ({ tookOver = false } = {}) => {
    set({
      tabInstanceStatus: 'active',
      tabLockReason: null,
      tabLockOwnerMeta: null
    });
    const state = get();
    if (state.backendAvailable) {
      get().fetchModelsStatus();
      get().fetchCustomPresets();
      get().fetchCleanupRules();
    }
    await get().fetchProjectsList();
    // If this tab took over while an editor project was already open, refresh from disk so edits from the yielded tab are loaded
    const current = get();
    if (tookOver && current.activeProjectId && current.currentView === 'editor') {
      await get().loadProject(current.activeProjectId);
    }
  },

  // Project Management & Media Linking State
  currentView: (typeof window !== 'undefined' && window.location.hash.toLowerCase().startsWith('#editor')) ? 'editor' : 'hub', // 'hub' | 'editor'
  activeProjectId: null,
  activeProjectTitle: 'Untitled Project',
  saveStatus: 'saved', // 'saved' | 'saving' | 'unsaved'
  lastSavedTime: null,
  autoSaveTimer: null,
  projectsList: INITIAL_SHOWCASE_PROJECTS,
  isMediaLinked: false,
  linkedSourcePath: null,
  mediaOffline: false,
  videoSnapshotUrl: null,
  setVideoSnapshotUrl: (videoSnapshotUrl) => set({ videoSnapshotUrl }),

  triggerAutoSave: () => {
    const { activeProjectId, saveStatus, tabInstanceStatus } = get();
    if (!activeProjectId || tabInstanceStatus !== 'active') return;
    if (_autoSaveTimer) {
      clearTimeout(_autoSaveTimer);
    }
    if (saveStatus !== 'unsaved') {
      set({ saveStatus: 'unsaved' });
    }
    _autoSaveTimer = setTimeout(() => {
      _autoSaveTimer = null;
      const cur = get();
      if (!cur.activeProjectId || cur.tabInstanceStatus !== 'active') return;
      // Defer heavy serialization while actively playing so playback stays smooth
      if (cur.isPlaying) {
        _autoSaveDeferredWhilePlaying = true;
        return;
      }
      cur.saveCurrentProject();
    }, 2500);
  },

  // UI State
  canvasLayout: 'center', // 'right' | 'center' | 'left'
  backendAvailable: false,
  isUploadModalOpen: false,
  isTranscribeModalOpen: false,
  // Batch Multi-Export Studio State
  batchQueue: [],
  setBatchQueue: (batchQueue) => set({ batchQueue }),
  batchGlobalSettings: {
    presetId: 'default',
    whisperModel: 'base',
    language: 'auto',
    maxWordsPerLine: 3,
    removePunctuation: false,
    autoTranscribeOnUpload: true,
    applyCleanupRules: true,
    autoEmojiEnabled: false,
    autoEmojiStyle: 'apple', // 'apple' | 'native'
    autoEmphasisEnabled: false,
    activeHighlightEnabled: null,
    inactiveOpacity: null,
    resolution: 'original',
    engineType: 'hybrid',
    encoderMode: 'gpu_nvenc',
    videoQuality: 'crf18',
    targetFps: 'source',
    filenamePattern: '{name}_captioned',
    outputDir: (() => {
      try { return localStorage.getItem('autocaption_batch_output_dir') || ''; } catch (_) { return ''; }
    })(),
    autoCleanupBackendExports: true,
    autoDownloadOnComplete: false,
    fontSizeMultiplier: 1.0,
    positionY: null,
    preserveProjectStyles: true,
    fontFamily: null,
    fontWeight: null,
    textTransform: null,
    textAlign: null,
    primaryColor: null,
    activeColor: null,
    strokeColor: null,
    strokeWidth: null,
    backgroundColor: null,
    animationType: null
  },
  setBatchGlobalSettings: (patch) => set((prev) => {
    const nextSettings = typeof patch === 'function' ? patch(prev.batchGlobalSettings) : { ...prev.batchGlobalSettings, ...patch };
    if (nextSettings.outputDir !== prev.batchGlobalSettings.outputDir) {
      try {
        localStorage.setItem('autocaption_batch_output_dir', nextSettings.outputDir || '');
      } catch (_) {}
    }
    return { batchGlobalSettings: nextSettings };
  }),

  autoCreateProjectForBatchItem: async ({ file, linkedPath, filename, videoFilename, duration, width, height, fps, presetId, thumbnail }) => {
    try {
      const effectiveLinkedPath = linkedPath || (file && file.path) || null;
      const cleanTitle = (filename || (file ? file.name : (effectiveLinkedPath ? effectiveLinkedPath.split(/[/\\]/).pop() : 'Untitled Video')))
        .replace(/\.[^/.]+$/, '')
        .replace(/[/\\?%*:|"<>_]/g, ' ')
        .trim() || 'Untitled Video';

      const aspect = (width && height)
        ? (width > height ? '16:9' : (width === height ? '1:1' : '9:16'))
        : '9:16';

      const origFilename = (file ? file.name : null) || (effectiveLinkedPath ? effectiveLinkedPath.split(/[/\\]/).pop() : null) || (!isTempOrGeneratedName(filename) ? filename : null) || cleanTitle;

      const newId = 'proj-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      const BACKEND_URL = 'http://127.0.0.1:8000';
      const resolvedBackendFilename = videoFilename || (effectiveLinkedPath ? origFilename : null);
      const streamUrl = effectiveLinkedPath
        ? getStreamUrl(effectiveLinkedPath)
        : (videoFilename ? `${BACKEND_URL}/static/uploads/${encodeURIComponent(videoFilename)}` : '');
      const selectedPreset = getPresetById(presetId || 'default', get().customPresets) || PRESETS[0];

      let thumbUrl = thumbnail || null;
      if (!thumbUrl && (effectiveLinkedPath || videoFilename)) {
        thumbUrl = `${BACKEND_URL}/api/media/thumbnail?path=${encodeURIComponent(effectiveLinkedPath || '')}&filename=${encodeURIComponent(videoFilename || origFilename || '')}&time_offset=0`;
      }

      const resolvedWidth = width || 1080;
      const resolvedHeight = height || 1920;
      const resolvedFps = fps || 30;

      const newProj = {
        id: newId,
        title: cleanTitle,
        aspectRatio: aspect,
        width: resolvedWidth,
        height: resolvedHeight,
        videoWidth: resolvedWidth,
        videoHeight: resolvedHeight,
        fps: resolvedFps,
        videoFps: resolvedFps,
        duration: duration || 0,
        linesCount: 0,
        wordsCount: 0,
        segments: [],
        style: { ...selectedPreset.style },
        activePresetId: selectedPreset.id,
        videoFilename: resolvedBackendFilename,
        originalFilename: origFilename,
        videoUrl: streamUrl,
        linkedSourcePath: effectiveLinkedPath || null,
        isMediaLinked: Boolean(effectiveLinkedPath),
        captionSnippet: '',
        thumbnailUrl: thumbUrl,
        isActive: false
      };

      await saveProject(newProj);
      get().fetchProjectsList();
      return newProj;
    } catch (e) {
      console.warn('Auto project creation for batch item failed:', e);
      return null;
    }
  },

  syncBatchItemToProject: async (projectId, { segments, style, activePresetId, motionDirection, videoFilename, width, height, fps, duration, thumbnailUrl, captionSnippet }) => {
    if (!projectId) return;
    try {
      const proj = await getProjectById(projectId);
      if (!proj) return;

      if (segments && Array.isArray(segments)) {
        proj.segments = segments;
        proj.linesCount = segments.length;
        proj.wordsCount = segments.reduce((sum, s) => sum + (s.words?.length || 0), 0);
        if (segments[0]?.text) {
          proj.captionSnippet = segments[0].text;
        }
      }
      if (style) {
        proj.style = sanitizeStyle(style);
      }
      if (activePresetId) {
        proj.activePresetId = activePresetId;
      }
      if (motionDirection !== undefined) {
        proj.motionDirection = motionDirection ? sanitizeMotionDirection(motionDirection, { allowNull: true }) : null;
      }
      if (videoFilename) {
        proj.videoFilename = videoFilename;
        if (!proj.isMediaLinked && (!proj.videoUrl || proj.videoUrl.startsWith('blob:'))) {
          proj.videoUrl = `http://127.0.0.1:8000/static/uploads/${encodeURIComponent(videoFilename)}`;
        }
      }
      if (width && width > 0) {
        proj.width = width;
        proj.videoWidth = width;
      }
      if (height && height > 0) {
        proj.height = height;
        proj.videoHeight = height;
      }
      if (fps && fps > 0) {
        proj.fps = fps;
        proj.videoFps = fps;
      }
      if (duration && duration > 0) {
        proj.duration = duration;
      }
      if (thumbnailUrl) {
        proj.thumbnailUrl = thumbnailUrl;
      }
      if (captionSnippet) {
        proj.captionSnippet = captionSnippet;
      }
      proj.updated_at = new Date().toISOString();

      await saveProject(proj);
      get().fetchProjectsList();
    } catch (e) {
      console.warn('Failed to sync batch item to project:', e);
    }
  },

  addProjectsToBatchQueue: async (projectsToAdd) => {
    if (!projectsToAdd || projectsToAdd.length === 0) return;
    const BACKEND_URL = 'http://127.0.0.1:8000';
    const currentQueue = get().batchQueue || [];
    const activeSessionUrl = get().videoUrl;
    const newItems = [];

    for (const rawProj of projectsToAdd) {
      if (!rawProj) continue;
      if (currentQueue.some(i => i.projectId === rawProj.id)) continue;

      // Projects list stores lightweight summaries; hydrate full segments/clips from storage on demand
      let proj = rawProj;
      if (rawProj.id && !Array.isArray(rawProj.segments)) {
        try {
          const hydrated = await getProjectById(rawProj.id);
          if (hydrated && hydrated.id) {
            proj = { ...rawProj, ...hydrated };
          }
        } catch (_) {}
      }

      let streamUrl = (proj.videoUrl && (!proj.videoUrl.startsWith('blob:') || proj.videoUrl === activeSessionUrl))
        ? proj.videoUrl
        : '';
      if (proj.isMediaLinked && proj.linkedSourcePath) {
        streamUrl = getStreamUrl(proj.linkedSourcePath);
      }
      if (!streamUrl && proj.videoFilename) {
        streamUrl = `${BACKEND_URL}/static/uploads/${encodeURIComponent(proj.videoFilename)}`;
      }

      let thumb = proj.thumbnailUrl || null;
      if (!thumb && (proj.linkedSourcePath || proj.videoFilename)) {
        thumb = `${BACKEND_URL}/api/media/thumbnail?path=${encodeURIComponent(proj.linkedSourcePath || '')}&filename=${encodeURIComponent(proj.videoFilename || '')}&time_offset=0`;
      }

      const hasCaptions = proj.segments && Array.isArray(proj.segments) && proj.segments.length > 0;
      const projPresetId = proj.activePresetId || proj.presetId || proj.preset || (proj.style?.presetId) || 'default';
      const presetDef = getPresetById(projPresetId, get().customPresets) || PRESETS[0];
      const resolvedStyle = proj.style ? sanitizeStyle(proj.style) : sanitizeStyle({ ...presetDef.style });
      const hasCustomStyle = Boolean(proj.style || proj.activePresetId || proj.presetId || proj.preset);

      const rawOrig = proj.originalFilename || (proj.linkedSourcePath ? proj.linkedSourcePath.split(/[/\\]/).pop() : null);
      const originalName = rawOrig || (isTempOrGeneratedName(proj.videoFilename) ? (proj.title ? `${proj.title}.mp4` : 'video.mp4') : (proj.videoFilename || `${proj.title || 'video'}.mp4`));

      newItems.push({
        id: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        projectId: proj.id,
        projectTitle: proj.title || 'Untitled Project',
        file: null,
        linkedPath: proj.linkedSourcePath || null,
        videoUrl: streamUrl,
        name: originalName,
        originalFilename: originalName,
        backendFilename: proj.videoFilename || null,
        videoFilename: proj.videoFilename || null,
        size: 0,
        duration: proj.duration || 10,
        sourceDuration: proj.sourceDuration || proj.duration || 10,
        videoClips: Array.isArray(proj.videoClips) && proj.videoClips.length > 0 ? proj.videoClips : null,
        width: proj.width || proj.videoWidth || 1080,
        height: proj.height || proj.videoHeight || 1920,
        fps: proj.fps || proj.videoFps || 30,
        brightness: typeof proj.videoBrightness === 'number' ? proj.videoBrightness : 100,
        contrast: typeof proj.videoContrast === 'number' ? proj.videoContrast : 100,
        thumbnail: thumb,
        status: 'pending',
        progress: 0,
        stageText: hasCaptions ? `Project captions ready (${proj.segments.length} blocks)` : 'Queued (Ready to process)',
        segments: hasCaptions ? proj.segments : null,
        style: resolvedStyle,
        presetId: projPresetId,
        motionDirection: proj.motionDirection ? sanitizeMotionDirection(proj.motionDirection, { allowNull: true }) : null,
        hasCustomStyle: hasCustomStyle,
        isFromExistingProject: true
      });
    }

    if (newItems.length > 0) {
      set({ batchQueue: [...currentQueue, ...newItems], isBatchModalOpen: true });
    }
  },

  isBatchModalOpen: false,
  setBatchModalOpen: (isBatchModalOpen) => set({ isBatchModalOpen }),
  isUpscaleModalOpen: false,
  setUpscaleModalOpen: (isUpscaleModalOpen) => set({ isUpscaleModalOpen }),
  isSettingsModalOpen: false,
  isHelpModalOpen: false,
  isVocalExtractorOpen: false,
  pendingImportFile: null,
  videoPickerTrigger: null,
  theme: initialTheme,
  removePunctuation: false,
  lastExportResult: null,
  setLastExportResult: (lastExportResult) => {
    const prevUrl = get().lastExportResult?.exportResultUrl;
    const nextUrl = lastExportResult?.exportResultUrl;
    if (prevUrl && prevUrl !== nextUrl && prevUrl !== get().videoUrl) {
      safeRevokeBlobUrl(prevUrl);
    }
    set({ lastExportResult });
  },

  replaceProjectVideo: async ({ videoFile, videoFilename, videoUrl, linkedSourcePath, width, height, fps, newDuration, resetClips = false }) => {
    const { activeProjectId } = get();
    const hasNewDur = Number(newDuration) > 0;
    const update = {
      videoFile: videoFile !== undefined ? videoFile : (videoUrl ? null : get().videoFile),
      videoFilename: videoFilename || get().videoFilename,
      videoUrl: videoUrl || get().videoUrl,
      linkedSourcePath: linkedSourcePath !== undefined ? linkedSourcePath : get().linkedSourcePath,
      videoWidth: width || get().videoWidth,
      videoHeight: height || get().videoHeight,
      videoFps: fps || get().videoFps,
      ...(resetClips && hasNewDur
        ? {
            sourceDuration: Number(newDuration),
            duration: Number(newDuration),
            videoClips: createDefaultVideoClips(Number(newDuration)),
            selectedClipId: null
          }
        : {})
    };
    set(update);
    if (activeProjectId) {
      get().triggerAutoSave();
    }
  },

  closeProject: async ({ saveBeforeClose = true, replaceHistory = false } = {}) => {
    // Invalidate any in-flight loadProject() so it cannot reopen the editor after closing
    _loadProjectReqId++;
    _loadingProjectId = null;

    const state = get();
    const media = state.mediaElement;
    if (media && typeof media.pause === 'function') {
      try { media.pause(); } catch (_) {}
    }

    if (saveBeforeClose && state.activeProjectId && (_autoSaveTimer || _autoSaveDeferredWhilePlaying || state.saveStatus === 'unsaved')) {
      try {
        await get().saveCurrentProject({ forceFlush: true });
      } catch (_) {}
    }

    if (_autoSaveTimer) {
      clearTimeout(_autoSaveTimer);
      _autoSaveTimer = null;
    }
    _autoSaveDeferredWhilePlaying = false;

    if (_waveformAbortController) {
      _waveformAbortController.abort();
      _waveformAbortController = null;
    }
    _waveformReqId++;
    _waveformSourceKey = null;

    safeRevokeBlobUrl(get().videoUrl);
    safeRevokeBlobUrl(get().lastExportResult?.exportResultUrl);
    videoSourceCache.clear();

    set({
      activeProjectId: null,
      activeProjectTitle: 'Untitled Project',
      currentView: 'hub',
      videoFile: null,
      videoUrl: '',
      videoFilename: null,
      originalFilename: null,
      linkedSourcePath: null,
      isMediaLinked: false,
      mediaOffline: false,
      videoSnapshotUrl: null,
      duration: 0.0,
      sourceDuration: 0.0,
      videoClips: [],
      selectedClipId: null,
      currentTime: 0.0,
      seekRequestTime: null,
      isPlaying: false,
      segments: [],
      selectedSegmentId: null,
      selectedWordId: null,
      motionDirection: null,
      aiDirectorError: null,
      audioPeaks: null,
      isExtractingAudio: false,
      historyPast: [],
      historyFuture: [],
      lastExportResult: null,
      saveStatus: 'saved',
      lastSavedTime: null
    });

    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('autocaption_last_active_project_id');
      } catch (_) {}
      if (replaceHistory && window.history && typeof window.history.replaceState === 'function') {
        window.history.replaceState(null, '', '#projects');
      } else if (window.location.hash.toLowerCase() !== '#projects') {
        window.location.hash = 'projects';
      }
    }
  },

  setCurrentView: (currentView) => {
    const { activeProjectId } = get();
    set({ currentView });
    if (typeof window !== 'undefined') {
      const targetHash = currentView === 'hub'
        ? '#projects'
        : (activeProjectId ? `#editor/${encodeURIComponent(activeProjectId)}` : '#editor');
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash.slice(1);
      }
    }
  },

  fetchProjectsList: async () => {
    try {
      const list = await getAllProjects();

      // Check linked media offline status across projects
      const linkedPaths = list
        .filter((p) => p.isMediaLinked && p.linkedSourcePath)
        .map((p) => p.linkedSourcePath);

      if (linkedPaths.length > 0 && get().backendAvailable) {
        try {
          const statusMap = await checkMediaStatus(linkedPaths);
          list.forEach((p) => {
            if (p.isMediaLinked && p.linkedSourcePath) {
              const pNorm = p.linkedSourcePath;
              const pFwd = pNorm.replace(/\\/g, '/');
              const pBack = pNorm.replace(/\//g, '\\');
              const exists = statusMap[pNorm] ?? statusMap[pFwd] ?? statusMap[pBack];
              if (exists !== undefined) {
                p.mediaOffline = !exists;
              }
            }
          });
        } catch (_) {}
      }

      const summaries = list.map(stripProjectSummary);
      set({ projectsList: summaries });

      // Never auto-open another project from stale localStorage; only load if URL explicitly targets #editor/<id>
      if (!get().activeProjectId && typeof window !== 'undefined') {
        const rawHash = window.location.hash;
        const hashLower = rawHash.toLowerCase();
        const explicitProjectId = parseEditorHashProjectId(rawHash);
        if (explicitProjectId) {
          if (summaries.some((p) => p.id === explicitProjectId)) {
            get().loadProject(explicitProjectId);
          } else {
            if (window.history && typeof window.history.replaceState === 'function') {
              window.history.replaceState(null, '', '#projects');
            } else {
              window.location.hash = 'projects';
            }
            set({ currentView: 'hub' });
          }
        } else if (hashLower === '#editor') {
          if (window.history && typeof window.history.replaceState === 'function') {
            window.history.replaceState(null, '', '#projects');
          } else {
            window.location.hash = 'projects';
          }
          set({ currentView: 'hub' });
        }
      }
    } catch (e) {
      console.warn('Failed to fetch projects list:', e);
    }
  },

  loadProject: async (projectId) => {
    if (!projectId) return false;
    if (_loadingProjectId === projectId) return false;
    const reqId = ++_loadProjectReqId;
    _loadingProjectId = projectId;
    try {
      const proj = await getProjectById(projectId);
      if (reqId !== _loadProjectReqId) return false;
      if (!proj) {
        if (typeof window !== 'undefined' && parseEditorHashProjectId() === projectId) {
          if (window.history && typeof window.history.replaceState === 'function') {
            window.history.replaceState(null, '', '#projects');
          } else {
            window.location.hash = 'projects';
          }
          set({ currentView: 'hub' });
        }
        return false;
      }
      
      const preset = getPresetById(proj.activePresetId, get().customPresets);
      const projectStyle = proj.style ? sanitizeStyle(proj.style) : { ...preset.style };

      let streamUrl = proj.videoUrl || '';
      if (proj.linkedSourcePath && (proj.isMediaLinked || !streamUrl || streamUrl.startsWith('blob:'))) {
        streamUrl = getStreamUrl(proj.linkedSourcePath);
      } else if (typeof streamUrl === 'string' && streamUrl.startsWith('blob:')) {
        // Previous browser session blob: URLs are invalid after page reload
        streamUrl = '';
      }
      if (!streamUrl && proj.videoFilename) {
        const BACKEND_URL = 'http://127.0.0.1:8000';
        streamUrl = `${BACKEND_URL}/static/uploads/${encodeURIComponent(proj.videoFilename)}`;
      }

      const loadedRules = (proj.customKeywordRules && Array.isArray(proj.customKeywordRules) && proj.customKeywordRules.length > 0)
        ? proj.customKeywordRules
        : get().customKeywordRules;
      if (proj.customKeywordRules && Array.isArray(proj.customKeywordRules) && proj.customKeywordRules.length > 0) {
        saveCustomKeywordRulesToStorage(loadedRules);
      }

      let isOffline = Boolean(proj.mediaOffline);
      if (proj.isMediaLinked && proj.linkedSourcePath && get().backendAvailable) {
        try {
          const statusMap = await checkMediaStatus([proj.linkedSourcePath]);
          if (reqId !== _loadProjectReqId) return false;
          const pNorm = proj.linkedSourcePath;
          const exists = statusMap[pNorm] ?? statusMap[pNorm.replace(/\\/g, '/')] ?? statusMap[pNorm.replace(/\//g, '\\')];
          if (exists !== undefined) {
            isOffline = !exists;
          }
        } catch (_) {}
      }

      if (reqId !== _loadProjectReqId) return false;

      const origFilename = proj.originalFilename || (proj.linkedSourcePath ? proj.linkedSourcePath.split(/[/\\]/).pop() : null) || (!isTempOrGeneratedName(proj.videoFilename) ? proj.videoFilename : null) || proj.title || 'Untitled Project';

      if (_autoSaveTimer) {
        clearTimeout(_autoSaveTimer);
        _autoSaveTimer = null;
      }
      _autoSaveDeferredWhilePlaying = false;
      if (_waveformAbortController) {
        _waveformAbortController.abort();
        _waveformAbortController = null;
      }
      _waveformReqId++;
      _waveformSourceKey = null;

      const prevVideoUrl = get().videoUrl;
      if (prevVideoUrl && prevVideoUrl !== streamUrl) {
        safeRevokeBlobUrl(prevVideoUrl);
      }
      const prevExportUrl = get().lastExportResult?.exportResultUrl;
      if (prevExportUrl && prevExportUrl !== streamUrl) {
        safeRevokeBlobUrl(prevExportUrl);
      }
      videoSourceCache.clear();

      const rawSegMax = Array.isArray(proj.segments) && proj.segments.length > 0
        ? proj.segments.reduce((m, s) => Math.max(m, Number(s?.end) || 0), 0)
        : 0;
      const restoredSourceDuration = Math.max(
        Number(proj.sourceDuration) || 0,
        Number(proj.duration) || 0,
        rawSegMax
      );
      const restoredClips = Array.isArray(proj.videoClips) && proj.videoClips.length > 0
        ? normalizeVideoClips(proj.videoClips, restoredSourceDuration || 10)
        : (restoredSourceDuration > 0 ? createDefaultVideoClips(restoredSourceDuration) : []);
      const restoredDuration = restoredClips.length > 0
        ? getEditedDuration(restoredClips, restoredSourceDuration)
        : Math.max(Number(proj.duration) || 0, rawSegMax);

      const restoredMotionDirection = proj.motionDirection
        ? sanitizeMotionDirection(proj.motionDirection, { allowNull: true })
        : null;

      set({
        activeProjectId: proj.id,
        activeProjectTitle: proj.title || 'Untitled Project',
        currentView: 'editor',
        videoFile: null,
        videoUrl: streamUrl,
        videoFilename: proj.videoFilename || (proj.linkedSourcePath ? proj.linkedSourcePath.split(/[/\\]/).pop() : null),
        originalFilename: origFilename,
        linkedSourcePath: proj.linkedSourcePath || null,
        isMediaLinked: Boolean(proj.isMediaLinked),
        mediaOffline: isOffline,
        aspectRatio: proj.aspectRatio || '9:16',
        duration: restoredDuration,
        sourceDuration: restoredSourceDuration,
        videoClips: restoredClips,
        selectedClipId: null,
        linkCaptionsToVideo: proj.linkCaptionsToVideo !== undefined ? Boolean(proj.linkCaptionsToVideo) : true,
        videoWidth: proj.videoWidth || 1080,
        videoHeight: proj.videoHeight || 1920,
        videoFps: proj.videoFps || 30,
        videoSnapshotUrl: proj.thumbnailUrl || null,
        lastExportResult: null,
        audioPeaks: null,
        isExtractingAudio: false,
        selectedSegmentId: null,
        selectedWordId: null,
        historyPast: [],
        historyFuture: [],
        segments: proj.segments || [],
        style: projectStyle,
        activePresetId: proj.activePresetId || preset.id,
        motionDirection: restoredMotionDirection,
        aiDirectorError: null,
        customKeywordRules: loadedRules,
        videoBrightness: typeof proj.videoBrightness === 'number'
          ? (proj.videoBrightness > 0 && proj.videoBrightness <= 3 ? Math.round(proj.videoBrightness * 100) : proj.videoBrightness)
          : 100,
        videoContrast: typeof proj.videoContrast === 'number'
          ? (proj.videoContrast > 0 && proj.videoContrast <= 3 ? Math.round(proj.videoContrast * 100) : proj.videoContrast)
          : 100,
        videoColorSpace: proj.videoColorSpace || 'rec709',
        currentTime: 0,
        isPlaying: false,
        saveStatus: 'saved',
        lastSavedTime: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      });

      ensureFontLoaded(projectStyle.fontFamily, projectStyle.fontWeight || '900', projectStyle.fontStyle || 'normal').catch(() => {});
      ensureFontPackLoaded(projectStyle).catch(() => {});
      if (restoredMotionDirection) {
        ensureMotionDirectionFontsLoaded(restoredMotionDirection).catch(() => {});
      }

      if (streamUrl) {
        get().extractAudioWaveform();
      }

      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem('autocaption_last_active_project_id', proj.id);
        } catch (_) {}
        const targetHash = `#editor/${encodeURIComponent(proj.id)}`;
        if (window.location.hash !== targetHash) {
          window.location.hash = targetHash.slice(1);
        }
      }
      return true;
    } catch (err) {
      console.error('Failed to load project:', err);
      return false;
    } finally {
      if (_loadingProjectId === projectId && reqId === _loadProjectReqId) {
        _loadingProjectId = null;
      }
    }
  },

  saveCurrentProject: async ({ forceFlush = false } = {}) => {
    const { tabInstanceStatus, activeProjectId, activeProjectTitle, aspectRatio, duration, sourceDuration, videoClips, linkCaptionsToVideo, segments, style, activePresetId, motionDirection, videoFilename, videoUrl, linkedSourcePath, isMediaLinked, customKeywordRules, mediaElement, videoSnapshotUrl, videoBrightness, videoContrast } = get();
    if (!activeProjectId) return;
    if (!forceFlush && tabInstanceStatus !== 'active') return;
    if (_autoSaveTimer) {
      clearTimeout(_autoSaveTimer);
      _autoSaveTimer = null;
    }
    _autoSaveDeferredWhilePlaying = false;

    set({ saveStatus: 'saving' });
    try {
      const BACKEND_URL = 'http://127.0.0.1:8000';
      let calculatedThumb = (videoSnapshotUrl && !videoSnapshotUrl.includes('unsplash.com')) ? videoSnapshotUrl : null;
      if (!calculatedThumb) {
        calculatedThumb = captureVideoSnapshot(mediaElement);
      }
      if (!calculatedThumb && (linkedSourcePath || videoFilename)) {
        calculatedThumb = `${BACKEND_URL}/api/media/thumbnail?path=${encodeURIComponent(linkedSourcePath || '')}&filename=${encodeURIComponent(videoFilename || '')}&time_offset=0`;
      }

      const origToSave = get().originalFilename || (linkedSourcePath ? linkedSourcePath.split(/[/\\]/).pop() : null) || (get().videoFile ? get().videoFile.name : null) || (!isTempOrGeneratedName(videoFilename) ? videoFilename : null) || activeProjectTitle;

      const savedRecord = await saveProject({
        id: activeProjectId,
        title: activeProjectTitle,
        aspectRatio,
        duration,
        sourceDuration,
        videoClips,
        linkCaptionsToVideo,
        linesCount: segments.length,
        wordsCount: segments.reduce((sum, s) => sum + (s.words?.length || 0), 0),
        segments,
        style,
        activePresetId,
        motionDirection: motionDirection || null,
        customKeywordRules: customKeywordRules || [],
        videoFilename,
        originalFilename: origToSave,
        videoUrl,
        linkedSourcePath,
        isMediaLinked,
        videoBrightness: typeof videoBrightness === 'number' ? videoBrightness : 100,
        videoContrast: typeof videoContrast === 'number' ? videoContrast : 100,
        videoColorSpace: get().videoColorSpace || 'rec709',
        captionSnippet: segments[0]?.text || '',
        thumbnailUrl: calculatedThumb || null
      });

      const currentList = get().projectsList || [];
      const existingIdx = currentList.findIndex((p) => p.id === activeProjectId);
      let updatedList = currentList;
      if (savedRecord) {
        const summaryRecord = stripProjectSummary(savedRecord);
        if (existingIdx >= 0) {
          updatedList = currentList.map((p) => (p.id === activeProjectId ? { ...p, ...summaryRecord } : p));
        } else {
          updatedList = [summaryRecord, ...currentList];
        }
      }

      set({
        saveStatus: 'saved',
        lastSavedTime: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        videoSnapshotUrl: calculatedThumb || videoSnapshotUrl || null,
        projectsList: updatedList
      });
    } catch (e) {
      console.warn('Project save failed:', e);
      set({ saveStatus: 'unsaved' });
    }
  },

  createNewProject: async ({ aspect = '9:16', title = '', linkedPath = null, videoFile = null, videoFilename = null, videoUrl = null, presetId = 'default' } = {}) => {
    _loadProjectReqId++;
    _loadingProjectId = null;
    const newId = 'proj-' + Date.now();
    const effectiveLinkedPath = linkedPath || (videoFile && videoFile.path) || null;
    let streamUrl = videoUrl || '';
    let filename = videoFilename || null;
    let isLinked = Boolean(effectiveLinkedPath);

    if (_autoSaveTimer) {
      clearTimeout(_autoSaveTimer);
      _autoSaveTimer = null;
    }
    _autoSaveDeferredWhilePlaying = false;
    if (_waveformAbortController) {
      _waveformAbortController.abort();
      _waveformAbortController = null;
    }
    _waveformReqId++;
    _waveformSourceKey = null;

    const prevVideoUrl = get().videoUrl;
    if (prevVideoUrl && prevVideoUrl !== streamUrl) {
      safeRevokeBlobUrl(prevVideoUrl);
    }
    const prevExportUrl = get().lastExportResult?.exportResultUrl;
    if (prevExportUrl && prevExportUrl !== streamUrl) {
      safeRevokeBlobUrl(prevExportUrl);
    }
    videoSourceCache.clear();

    if (effectiveLinkedPath) {
      streamUrl = getStreamUrl(effectiveLinkedPath);
      filename = effectiveLinkedPath.split(/[/\\]/).pop();
      isLinked = true;
    } else if (videoFile) {
      if (!filename) filename = videoFile.name;
      if (!streamUrl) streamUrl = URL.createObjectURL(videoFile);
    }

    const originalName = (videoFile ? videoFile.name : null) || (effectiveLinkedPath ? effectiveLinkedPath.split(/[/\\]/).pop() : null) || (!isTempOrGeneratedName(videoFilename) ? videoFilename : null) || title || filename;

    const BACKEND_URL = 'http://127.0.0.1:8000';
    let newThumb = null;
    if (linkedPath || filename) {
      newThumb = `${BACKEND_URL}/api/media/thumbnail?path=${encodeURIComponent(linkedPath || '')}&filename=${encodeURIComponent(filename || '')}&time_offset=0`;
    }

    const selectedPreset = getPresetById(presetId, get().customPresets);
    const defaultStyle = { ...selectedPreset.style };
    const projectTitle = title || `New ${aspect} Project`;
    const newProj = {
      id: newId,
      title: projectTitle,
      aspectRatio: aspect,
      duration: 0,
      linesCount: 0,
      wordsCount: 0,
      segments: [],
      style: defaultStyle,
      activePresetId: selectedPreset.id,
      motionDirection: null,
      videoFilename: filename,
      originalFilename: originalName,
      videoUrl: streamUrl,
      linkedSourcePath: linkedPath,
      isMediaLinked: isLinked,
      captionSnippet: '',
      thumbnailUrl: newThumb,
      isActive: false
    };

    const savedProj = await saveProject(newProj);
    const summaryProj = savedProj ? stripProjectSummary(savedProj) : null;

    set((state) => ({
      activeProjectId: newId,
      activeProjectTitle: projectTitle,
      currentView: 'editor',
      aspectRatio: aspect,
      duration: 0,
      sourceDuration: 0,
      videoClips: [],
      selectedClipId: null,
      currentTime: 0,
      isPlaying: false,
      videoFile: videoFile,
      videoUrl: streamUrl,
      videoFilename: filename,
      originalFilename: originalName,
      linkedSourcePath: linkedPath,
      isMediaLinked: isLinked,
      mediaOffline: false,
      videoSnapshotUrl: newThumb,
      lastExportResult: null,
      audioPeaks: null,
      isExtractingAudio: false,
      selectedSegmentId: null,
      selectedWordId: null,
      historyPast: [],
      historyFuture: [],
      segments: [],
      style: defaultStyle,
      activePresetId: selectedPreset.id,
      motionDirection: null,
      aiDirectorError: null,
      saveStatus: 'saved',
      projectsList: summaryProj ? [summaryProj, ...(state.projectsList || []).filter((p) => p.id !== newId)] : state.projectsList
    }));

    if (streamUrl || videoFile) {
      get().extractAudioWaveform();
    }
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('autocaption_last_active_project_id', newId);
      } catch (_) {}
      window.location.hash = `editor/${encodeURIComponent(newId)}`;
    }
  },

  linkLocalVideoFile: async () => {
    try {
      const res = await browseLocalFile();
      if (res.cancelled || !res.filePath) return;

      const title = res.filename.replace(/\.[^/.]+$/, "");
      await get().createNewProject({
        aspect: res.width > res.height ? '16:9' : '9:16',
        title: title,
        linkedPath: res.filePath
      });

      if (get().backendAvailable) {
        get().setTranscribeModalOpen(true);
      }
    } catch (e) {
      console.error('Failed to link local video file:', e);
    }
  },

  relinkProjectMedia: async (projectId) => {
    try {
      const res = await browseLocalFile();
      if (res.cancelled || !res.filePath) return;

      const proj = await getProjectById(projectId);
      if (!proj) return;

      proj.linkedSourcePath = res.filePath;
      proj.videoFilename = res.filename;
      proj.mediaOffline = false;
      proj.isMediaLinked = true;
      const BACKEND_URL = 'http://127.0.0.1:8000';
      proj.thumbnailUrl = `${BACKEND_URL}/api/media/thumbnail?path=${encodeURIComponent(res.filePath)}&filename=${encodeURIComponent(res.filename)}&time_offset=0`;
      await saveProject(proj);

      if (get().activeProjectId === projectId) {
        set({
          linkedSourcePath: res.filePath,
          videoFilename: res.filename,
          videoUrl: getStreamUrl(res.filePath),
          mediaOffline: false,
          isMediaLinked: true
        });
      }
      get().fetchProjectsList();
    } catch (e) {
      console.error('Failed to relink media:', e);
    }
  },

  renameCurrentProject: (newTitle) => {
    set({ activeProjectTitle: newTitle, saveStatus: 'unsaved' });
    get().saveCurrentProject();
  },

  renameProject: async (projectId, newTitle) => {
    if (!projectId || !newTitle || !newTitle.trim()) return;
    const cleanTitle = newTitle.trim();
    try {
      const proj = await getProjectById(projectId);
      if (proj) {
        proj.title = cleanTitle;
        const now = new Date().toISOString();
        proj.updated_at = now;
        proj.updatedAt = now;
        await saveProject(proj);
      }
      if (get().activeProjectId === projectId) {
        set({ activeProjectTitle: cleanTitle });
      }
      await get().fetchProjectsList();
    } catch (err) {
      console.warn('Failed to rename project:', err);
    }
  },

  duplicateProject: async (projectId) => {
    if (!projectId) return null;
    try {
      const proj = await getProjectById(projectId);
      if (!proj) return null;

      const newId = 'proj-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      const copyTitle = `${proj.title || 'Untitled Project'} (Copy)`;
      const now = new Date().toISOString();
      const cloned = {
        ...JSON.parse(JSON.stringify(proj)),
        id: newId,
        title: copyTitle,
        createdAt: now,
        updatedAt: now,
        created_at: now,
        updated_at: now,
        isActive: false
      };

      await saveProject(cloned);
      await get().fetchProjectsList();
      return cloned;
    } catch (err) {
      console.warn('Failed to duplicate project:', err);
      return null;
    }
  },

  deleteCurrentProject: async (projectId) => {
    const idToDelete = projectId || get().activeProjectId;
    if (!idToDelete) return;
    const isDeletingActive = get().activeProjectId === idToDelete;
    if (isDeletingActive) {
      if (_autoSaveTimer) {
        clearTimeout(_autoSaveTimer);
        _autoSaveTimer = null;
      }
      _autoSaveDeferredWhilePlaying = false;
    }
    await dbDeleteProject(idToDelete);
    if (typeof window !== 'undefined') {
      try {
        if (localStorage.getItem('autocaption_last_active_project_id') === idToDelete) {
          localStorage.removeItem('autocaption_last_active_project_id');
        }
      } catch (_) {}
    }
    if (isDeletingActive) {
      await get().closeProject({ saveBeforeClose: false, replaceHistory: true });
    }
    await get().fetchProjectsList();
  },

  setCanvasLayout: (canvasLayout) => set({ canvasLayout }),
  setRemovePunctuation: (removePunctuation) => set({ removePunctuation }),
  setTranscribeModalOpen: (isTranscribeModalOpen) => set({ isTranscribeModalOpen }),
  setVocalExtractorOpen: (isVocalExtractorOpen) => set({ isVocalExtractorOpen }),
  setPendingImportFile: (pendingImportFile) => set({ pendingImportFile }),
  registerVideoPickerTrigger: (videoPickerTrigger) => set({ videoPickerTrigger }),
  setTheme: (theme) => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme);
      try {
        localStorage.setItem(STORAGE_KEY_THEME, theme);
      } catch (e) {}
    }
    set({ theme });
  },
  toggleTheme: () => {
    const nextTheme = get().theme === 'dark' ? 'light' : 'dark';
    get().setTheme(nextTheme);
  },
  triggerVideoPicker: () => {
    const trigger = get().videoPickerTrigger;
    if (typeof trigger === 'function') {
      trigger();
    }
  },

  // Studio Toast State & Action
  studioToast: null,
  showStudioToast: (message, options = {}) => {
    const toast = {
      id: Date.now() + Math.random(),
      message,
      type: options.type || 'info',
      icon: options.icon || null
    };
    set({ studioToast: toast });
    if (options.duration !== 0) {
      const dur = options.duration || 3200;
      setTimeout(() => {
        const cur = get().studioToast;
        if (cur && cur.id === toast.id) {
          set({ studioToast: null });
        }
      }, dur);
    }
  },
  hideStudioToast: () => set({ studioToast: null }),

  // Transcription State & Live Progress Job
  isTranscribing: false,
  transcribeProgress: '',
  transcribeJob: null,
  setIsTranscribing: (isTranscribing, progressMsg = '') =>
    set({ isTranscribing, transcribeProgress: progressMsg }),
  clearTranscribeJob: () => set({ transcribeJob: null }),

  startTranscriptionJob: async ({
    file = null,
    videoFilename = null,
    linkedPath = null,
    modelName = null,
    language = 'auto',
    maxWordsPerSegment = null,
    removePunctuation = null,
    applyCleanupRules = null
  } = {}) => {
    const state = get();
    if (state.isTranscribing) {
      return { success: false, alreadyRunning: true };
    }

    const resolvedModel = modelName || state.selectedModel || 'base';
    const resolvedMaxWords = maxWordsPerSegment !== null && maxWordsPerSegment !== undefined
      ? Number(maxWordsPerSegment)
      : (Number(state.style?.maxWordsPerSegment) || 3);
    const resolvedRemovePunct = removePunctuation !== null && removePunctuation !== undefined
      ? Boolean(removePunctuation)
      : Boolean(state.removePunctuation);
    const resolvedApplyCleanup = applyCleanupRules !== null && applyCleanupRules !== undefined
      ? Boolean(applyCleanupRules)
      : Boolean(state.autoApplyCleanupRules);

    const effectiveLinkedPath = linkedPath !== null ? linkedPath : state.linkedSourcePath;
    let effectiveVideoFilename = videoFilename !== null ? videoFilename : state.videoFilename;
    let effectiveFile = file !== null ? file : state.videoFile;

    // Recover File from blob: URL if needed
    if (!effectiveFile && !effectiveLinkedPath && state.videoUrl && state.videoUrl.startsWith('blob:')) {
      try {
        const blobRes = await fetch(state.videoUrl);
        if (blobRes.ok) {
          const b = await blobRes.blob();
          effectiveFile = new File([b], effectiveVideoFilename || 'video.mp4', { type: b.type || 'video/mp4' });
          set({ videoFile: effectiveFile });
        }
      } catch (_) {}
    }

    if (!effectiveFile && !effectiveVideoFilename && !effectiveLinkedPath) {
      throw new Error('No media file loaded. Please import a video or audio file first.');
    }

    if (!state.backendAvailable) {
      throw new Error('Backend server is offline. Please run the local FastAPI service.');
    }

    const targetProjectId = state.activeProjectId || null;
    const mediaName = state.originalFilename
      || effectiveVideoFilename
      || (effectiveFile ? effectiveFile.name : null)
      || (effectiveLinkedPath ? effectiveLinkedPath.split(/[/\\]/).pop() : null)
      || state.activeProjectTitle
      || 'Loaded Media';

    if (_transcribeAbortController) {
      try { _transcribeAbortController.abort(); } catch (_) {}
    }
    const controller = new AbortController();
    _transcribeAbortController = controller;

    const startedAt = Date.now();
    const baseJob = {
      jobId: null,
      targetProjectId,
      mediaName,
      modelName: resolvedModel,
      device: null,
      computeType: null,
      stage: 'loading_model',
      stageLabel: `Checking Whisper ${resolvedModel} model...`,
      percent: 0,
      extractPercent: 0,
      processedSeconds: 0,
      totalDuration: Number(state.sourceDuration || state.duration || 0),
      elapsedSeconds: 0,
      etaSeconds: null,
      realtimeSpeed: null,
      language: null,
      languageProbability: null,
      segmentCount: 0,
      wordCount: 0,
      recentLines: [],
      error: null,
      startedAt
    };

    set({
      isTranscribing: true,
      transcribeProgress: baseJob.stageLabel,
      transcribeJob: baseJob
    });

    try {
      // 1. Ensure model is cached locally before starting job
      await get().ensureModelDownloaded(resolvedModel, (dlState) => {
        if (controller.signal.aborted) return;
        const pct = Math.max(0, Math.min(100, Number(dlState?.percent) || 0));
        const label = `Downloading Whisper ${resolvedModel} (${pct}%${dlState?.downloaded_mb ? ` • ${dlState.downloaded_mb}` : ''})`;
        set((prev) => ({
          transcribeProgress: label,
          transcribeJob: prev.transcribeJob ? {
            ...prev.transcribeJob,
            stage: 'downloading_model',
            stageLabel: label,
            percent: pct,
            elapsedSeconds: (Date.now() - startedAt) / 1000
          } : prev.transcribeJob
        }));
      });

      if (controller.signal.aborted) {
        const abortErr = new Error('Transcription cancelled');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      get().updateStyle({ maxWordsPerSegment: resolvedMaxWords });
      get().setRemovePunctuation(resolvedRemovePunct);

      // 2. Run async transcription via shared client
      // If media is a local browser-selected File (blob: URL not yet uploaded to backend),
      // omit videoFilename so runAsyncTranscription uploads it with live upload progress first.
      const isLocalUnuploadedFile = Boolean(
        effectiveFile instanceof Blob &&
        !effectiveLinkedPath &&
        String(state.videoUrl || '').startsWith('blob:') &&
        (!effectiveVideoFilename || effectiveVideoFilename === effectiveFile.name)
      );
      const resultData = await runAsyncTranscription({
        videoFilename: isLocalUnuploadedFile
          ? null
          : (effectiveVideoFilename || (effectiveLinkedPath ? effectiveLinkedPath.split(/[/\\]/).pop() : null)),
        linkedPath: effectiveLinkedPath || null,
        file: effectiveLinkedPath ? null : (effectiveFile || null),
        modelName: resolvedModel,
        language: language && language !== 'auto' ? language : null,
        maxWordsPerSegment: resolvedMaxWords,
        removePunctuation: resolvedRemovePunct,
        signal: controller.signal,
        onProgress: (snap) => {
          if (!snap || typeof snap !== 'object') return;
          set((prev) => {
            const cur = prev.transcribeJob || baseJob;
            const incomingLines = Array.isArray(snap.recentLines) ? snap.recentLines : cur.recentLines;
            const cappedLines = incomingLines.length > 150 ? incomingLines.slice(-150) : incomingLines;
            const nextStageLabel = snap.stageLabel || cur.stageLabel;
            return {
              transcribeProgress: nextStageLabel,
              transcribeJob: {
                ...cur,
                ...snap,
                targetProjectId,
                mediaName,
                modelName: snap.modelName || cur.modelName || resolvedModel,
                startedAt,
                recentLines: cappedLines
              }
            };
          });
        }
      });

      if (controller.signal.aborted) {
        const abortErr = new Error('Transcription cancelled');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      if (resultData && Array.isArray(resultData.segments)) {
        const latest = get();
        const activeCleanupRules = (latest.cleanupRules || []).filter((r) => r.enabled);
        const shouldCleanup = resolvedApplyCleanup && activeCleanupRules.length > 0;

        if (shouldCleanup) {
          set((prev) => ({
            transcribeProgress: 'Applying transcript cleanup rules...',
            transcribeJob: prev.transcribeJob ? {
              ...prev.transcribeJob,
              stage: 'applying_cleanup',
              stageLabel: 'Applying transcript cleanup rules...',
              percent: 99
            } : prev.transcribeJob
          }));
        }

        const stillOnSameProject = !targetProjectId || latest.activeProjectId === targetProjectId;
        if (stillOnSameProject) {
          if (resultData.video_filename && (!latest.videoFilename || isLocalUnuploadedFile)) {
            set({ videoFilename: resultData.video_filename });
          }
          if (resultData.duration > 0 && !(latest.sourceDuration > 0)) {
            latest.setSourceDuration(resultData.duration);
          }
          const postDurState = get();
          let finalSegments = isTimelineEdited(postDurState.videoClips, postDurState.sourceDuration || resultData.duration)
            ? projectSourceSegmentsToTimeline(resultData.segments, postDurState.videoClips)
            : resultData.segments;
          if (shouldCleanup) {
            finalSegments = applyCleanupRulesToSegments(finalSegments, activeCleanupRules).segments;
          }
          get().setSegments(finalSegments);
        } else {
          // User switched projects or returned to Hub during background transcription:
          // persist to the original targetProjectId without clobbering the currently open editor.
          try {
            const targetProj = await getProjectById(targetProjectId);
            if (targetProj) {
              const targetDur = Math.max(Number(targetProj.sourceDuration) || 0, Number(targetProj.duration) || 0, Number(resultData.duration) || 0);
              let finalSegments = (Array.isArray(targetProj.videoClips) && isTimelineEdited(targetProj.videoClips, targetDur))
                ? projectSourceSegmentsToTimeline(resultData.segments, targetProj.videoClips)
                : resultData.segments;
              if (shouldCleanup) {
                finalSegments = applyCleanupRulesToSegments(finalSegments, activeCleanupRules).segments;
              }
              await saveProject({
                ...targetProj,
                duration: targetProj.duration || resultData.duration || 0,
                sourceDuration: targetProj.sourceDuration || resultData.duration || 0,
                segments: finalSegments,
                linesCount: finalSegments.length,
                wordsCount: finalSegments.reduce((sum, s) => sum + (s?.words?.length || 0), 0),
                captionSnippet: finalSegments[0]?.text || ''
              });
              get().fetchProjectsList();
              if (typeof get().showStudioToast === 'function') {
                get().showStudioToast(`Transcription saved to "${targetProj.title || targetProjectId}"`, { type: 'success' });
              }
            }
          } catch (persistErr) {
            console.warn('Failed to persist background transcription to target project:', persistErr);
          }
        }
      }

      set((prev) => ({
        isTranscribing: false,
        transcribeProgress: '',
        transcribeJob: prev.transcribeJob ? {
          ...prev.transcribeJob,
          stage: 'done',
          stageLabel: 'Transcription complete',
          percent: 100,
          segmentCount: resultData?.segments?.length ?? prev.transcribeJob.segmentCount,
          wordCount: resultData?.total_words ?? prev.transcribeJob.wordCount,
          language: resultData?.language ?? prev.transcribeJob.language,
          languageProbability: resultData?.language_probability ?? prev.transcribeJob.languageProbability,
          elapsedSeconds: resultData?.elapsed_seconds ?? ((Date.now() - startedAt) / 1000),
          etaSeconds: 0,
          error: null
        } : null
      }));

      return { success: true, result: resultData };
    } catch (err) {
      const isCancelled = err?.name === 'AbortError' || controller.signal.aborted;
      if (isCancelled) {
        set((prev) => ({
          isTranscribing: false,
          transcribeProgress: '',
          transcribeJob: prev.transcribeJob ? {
            ...prev.transcribeJob,
            stage: 'cancelled',
            stageLabel: 'Transcription cancelled',
            etaSeconds: null,
            error: null
          } : null
        }));
        return { success: false, cancelled: true };
      }
      set((prev) => ({
        isTranscribing: false,
        transcribeProgress: '',
        transcribeJob: prev.transcribeJob ? {
          ...prev.transcribeJob,
          stage: 'error',
          stageLabel: 'Transcription failed',
          etaSeconds: null,
          error: err?.message || 'An error occurred during transcription.'
        } : null
      }));
      throw err;
    } finally {
      if (_transcribeAbortController === controller) {
        _transcribeAbortController = null;
      }
    }
  },

  cancelTranscriptionJob: () => {
    set((prev) => ({
      transcribeProgress: 'Cancelling transcription...',
      transcribeJob: prev.transcribeJob ? {
        ...prev.transcribeJob,
        stage: 'cancelling',
        stageLabel: 'Cancelling transcription...'
      } : prev.transcribeJob
    }));
    if (_transcribeAbortController) {
      try {
        _transcribeAbortController.abort();
      } catch (_) {}
    }
  },

  // AI Model Manager State
  selectedModel: 'base',
  modelsData: { cache_dir: '', models: [] },
  modelsLoading: false,
  modelDownloadStates: {},
  setSelectedModel: (selectedModel) => set({ selectedModel }),

  // Dependencies & Acceleration State
  dependenciesData: null,
  dependenciesLoading: false,
  vocalModelsData: [],
  vocalModelsLoading: false,
  activeInstallTask: null,

  // Actions
  setTimelineZoom: (timelineZoom) => set({ timelineZoom: Math.max(0.5, Math.min(20.0, timelineZoom)) }),
  toggleTimelineSnap: () => set((state) => ({ timelineSnapEnabled: !state.timelineSnapEnabled })),
  toggleFollowPlayhead: () => set((state) => ({ followPlayhead: !state.followPlayhead })),

  pushHistoryState: () => {
    set((state) => ({
      historyPast: [
        ...state.historyPast.slice(-30),
        {
          // Structural sharing: all store segment/clip updates are pure/immutable, so avoid multi-MB JSON deep clones
          segments: state.segments || [],
          videoClips: state.videoClips || [],
          duration: state.duration,
          sourceDuration: state.sourceDuration,
          style: state.style,
          activePresetId: state.activePresetId,
          motionDirection: state.motionDirection
        }
      ],
      historyFuture: []
    }));
  },

  undo: () => {
    const { historyPast, historyFuture, segments, videoClips, duration, sourceDuration, currentTime, style, activePresetId, motionDirection } = get();
    if (historyPast.length === 0) return;
    const previous = historyPast[historyPast.length - 1];
    const newPast = historyPast.slice(0, -1);
    const currentSnapshot = {
      segments: segments || [],
      videoClips: videoClips || [],
      duration,
      sourceDuration,
      style,
      activePresetId,
      motionDirection
    };
    if (Array.isArray(previous)) {
      set({
        segments: previous,
        historyPast: newPast,
        historyFuture: [currentSnapshot, ...historyFuture]
      });
    } else {
      const restoredDur = previous.duration ?? duration;
      const nextClips = Array.isArray(previous.videoClips) ? previous.videoClips : videoClips;
      const nextSrcDur = previous.sourceDuration ?? sourceDuration;
      const nextStyle = previous.style ? sanitizeStyle(previous.style) : style;
      const nextPresetId = previous.activePresetId !== undefined ? previous.activePresetId : activePresetId;
      const nextMotionDirection = previous.motionDirection !== undefined ? previous.motionDirection : motionDirection;
      set({
        segments: Array.isArray(previous.segments) ? previous.segments : segments,
        videoClips: nextClips,
        duration: restoredDur,
        sourceDuration: nextSrcDur,
        style: nextStyle,
        activePresetId: nextPresetId,
        motionDirection: nextMotionDirection,
        currentTime: Math.max(0, Math.min(restoredDur > 0 ? restoredDur : Infinity, currentTime || 0)),
        historyPast: newPast,
        historyFuture: [currentSnapshot, ...historyFuture]
      });
      ensureFontLoaded(nextStyle.fontFamily, nextStyle.fontWeight || '900', nextStyle.fontStyle || 'normal').catch(() => {});
      ensureFontPackLoaded(nextStyle).catch(() => {});
      if (nextMotionDirection) {
        ensureMotionDirectionFontsLoaded(nextMotionDirection).catch(() => {});
      }
    }
    get().triggerAutoSave();
  },

  redo: () => {
    const { historyPast, historyFuture, segments, videoClips, duration, sourceDuration, currentTime, style, activePresetId, motionDirection } = get();
    if (historyFuture.length === 0) return;
    const next = historyFuture[0];
    const newFuture = historyFuture.slice(1);
    const currentSnapshot = {
      segments: segments || [],
      videoClips: videoClips || [],
      duration,
      sourceDuration,
      style,
      activePresetId,
      motionDirection
    };
    if (Array.isArray(next)) {
      set({
        segments: next,
        historyPast: [...historyPast, currentSnapshot],
        historyFuture: newFuture
      });
    } else {
      const restoredDur = next.duration ?? duration;
      const nextClips = Array.isArray(next.videoClips) ? next.videoClips : videoClips;
      const nextSrcDur = next.sourceDuration ?? sourceDuration;
      const nextStyle = next.style ? sanitizeStyle(next.style) : style;
      const nextPresetId = next.activePresetId !== undefined ? next.activePresetId : activePresetId;
      const nextMotionDirection = next.motionDirection !== undefined ? next.motionDirection : motionDirection;
      set({
        segments: Array.isArray(next.segments) ? next.segments : segments,
        videoClips: nextClips,
        duration: restoredDur,
        sourceDuration: nextSrcDur,
        style: nextStyle,
        activePresetId: nextPresetId,
        motionDirection: nextMotionDirection,
        currentTime: Math.max(0, Math.min(restoredDur > 0 ? restoredDur : Infinity, currentTime || 0)),
        historyPast: [...historyPast, currentSnapshot],
        historyFuture: newFuture
      });
      ensureFontLoaded(nextStyle.fontFamily, nextStyle.fontWeight || '900', nextStyle.fontStyle || 'normal').catch(() => {});
      ensureFontPackLoaded(nextStyle).catch(() => {});
      if (nextMotionDirection) {
        ensureMotionDirectionFontsLoaded(nextMotionDirection).catch(() => {});
      }
    }
    get().triggerAutoSave();
  },

  setBackendAvailable: (available) => set({ backendAvailable: available }),
  setSettingsModalOpen: (isOpen) => {
    set({ isSettingsModalOpen: isOpen });
    if (isOpen) {
      get().fetchModelsStatus();
      get().fetchDependenciesStatus();
      get().fetchVocalModelsStatus();
      get().fetchAiSettings();
    }
  },
  
  extractAudioWaveform: async ({ force = false } = {}) => {
    const { videoFile, videoUrl, linkedSourcePath, videoFilename, backendAvailable, sourceDuration, duration, segments, isExtractingAudio, audioPeaks } = get();
    if (!videoFile && !videoUrl && !linkedSourcePath && !videoFilename) return;

    const sourceKey = videoFile
      ? `file:${videoFile.name}:${videoFile.size}:${videoFile.lastModified}`
      : (linkedSourcePath
        ? `path:${linkedSourcePath}`
        : (videoFilename ? `fn:${videoFilename}` : `url:${videoUrl}`));

    // Prevent redundant abort-and-restart when onLoadedMetadata fires mid-extraction for the same source
    if (!force && sourceKey && _waveformSourceKey === sourceKey && (isExtractingAudio || audioPeaks)) {
      return;
    }

    const reqId = ++_waveformReqId;
    _waveformSourceKey = sourceKey;
    if (_waveformAbortController) {
      _waveformAbortController.abort();
    }
    const controller = new AbortController();
    _waveformAbortController = controller;

    set({ isExtractingAudio: true });
    try {
      const res = await extractAudioPeaks({
        file: videoFile,
        url: videoUrl,
        linkedSourcePath,
        videoFilename,
        backendAvailable,
        duration: sourceDuration || duration || 10,
        segments: segments || [],
        samplesPerSecond: 80,
        signal: controller.signal
      });
      if (reqId !== _waveformReqId) return;
      set({ audioPeaks: res.peaks, isExtractingAudio: false });
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted || reqId !== _waveformReqId) {
        return;
      }
      console.warn('Audio waveform extraction failed:', err);
      _waveformSourceKey = null;
      set({ isExtractingAudio: false });
    }
  },

  setVideoFps: (videoFps) => set({ videoFps: Number(videoFps) || 30 }),

  setVideo: (file, url, filename, duration = 0, keepCaptions = false) => {
    _waveformSourceKey = null;
    const prevUrl = get().videoUrl;
    if (prevUrl && typeof prevUrl === 'string' && prevUrl.startsWith('blob:') && prevUrl !== url) {
      try { URL.revokeObjectURL(prevUrl); } catch (_) {}
    }
    const media = get().mediaElement;
    if (media) {
      try {
        media.pause();
        media.currentTime = 0;
      } catch (e) {}
    }
    if (!keepCaptions && (get().segments || []).length > 0) {
      get().pushHistoryState();
    }
    const origFilename = (file ? file.name : null) || (!isTempOrGeneratedName(filename) ? filename : null) || get().originalFilename;
    const rawDur = Number(duration) || 0;
    const nextClips = rawDur > 0 ? createDefaultVideoClips(rawDur) : [];
    set((state) => ({
      videoFile: file,
      videoUrl: url,
      videoFilename: filename || (file ? file.name : null),
      originalFilename: origFilename || state.originalFilename || (file ? file.name : null),
      duration: rawDur > 0 ? rawDur : (state.duration || 0),
      sourceDuration: rawDur,
      videoClips: nextClips,
      selectedClipId: null,
      currentTime: 0.0,
      isPlaying: false,
      isMediaLinked: file ? false : state.isMediaLinked,
      linkedSourcePath: file ? null : state.linkedSourcePath,
      mediaOffline: false,
      segments: keepCaptions ? state.segments : [],
      audioPeaks: null
    }));
    if (file) {
      detectNativeVideoFps(file).then((fps) => {
        if (fps && Number.isFinite(fps) && fps > 0) {
          set({ videoFps: fps });
        }
      });
    }
    get().extractAudioWaveform();
  },

  handleFileSelected: (file) => {
    if (!file) return;
    const isVideoOrAudio = (file.type && (file.type.startsWith('video/') || file.type.startsWith('audio/'))) ||
      Boolean(file.name && file.name.match(/\.(mp4|mov|webm|mkv|avi|wav|mp3|m4a|aac|flac)$/i));
    if (!isVideoOrAudio) {
      console.warn('Selected file is not a supported video or audio format:', file.name);
      return;
    }
    const currentSegments = get().segments || [];
    if (currentSegments.length > 0) {
      set({ pendingImportFile: file });
    } else {
      get().importVideoFile(file, false);
    }
  },

  importVideoFile: async (file, keepCaptions = false) => {
    if (!file) return;
    const reqId = ++_importReqId;
    set({ latestImportId: reqId, originalFilename: file.name });

    // If local path is directly accessible, link zero-copy without copying
    if (file.path && get().backendAvailable) {
      try {
        const linked = await linkLocalPath(file.path);
        if (reqId !== _importReqId) return;
        if (linked && !linked.cancelled) {
          get().setVideo(null, linked.streamUrl, linked.filename, linked.duration || 0, keepCaptions);
          set({
            linkedSourcePath: file.path,
            isMediaLinked: true,
            originalFilename: file.name,
            videoFilename: linked.filename,
            mediaOffline: false,
            videoWidth: linked.width || 1080,
            videoHeight: linked.height || 1920,
            videoFps: linked.fps || 30
          });
          get().saveCurrentProject();
          return;
        }
      } catch (err) {
        if (reqId !== _importReqId) return;
        console.warn('Direct zero-copy linking failed, falling back to local blob:', err);
      }
    }

    if (reqId !== _importReqId) return;
    const localBlobUrl = URL.createObjectURL(file);
    get().setVideo(file, localBlobUrl, file.name, 0, keepCaptions);
    get().saveCurrentProject();
  },

  setDuration: (duration) => {
    const safe = Math.max(0.1, Number(duration) || 0);
    const { videoClips, sourceDuration } = get();
    if (!isTimelineEdited(videoClips, sourceDuration)) {
      set({
        duration: safe,
        sourceDuration: safe,
        videoClips: createDefaultVideoClips(safe)
      });
    } else {
      set({ duration: safe });
    }
    if (!get().audioPeaks && !get().isExtractingAudio) {
      get().extractAudioWaveform();
    }
  },

  setSourceDuration: (rawDuration) => {
    const safeRaw = Math.max(0.1, Number(rawDuration) || 0);
    const { videoClips, sourceDuration } = get();
    if (!isTimelineEdited(videoClips, sourceDuration)) {
      set({
        sourceDuration: safeRaw,
        duration: safeRaw,
        videoClips: createDefaultVideoClips(safeRaw)
      });
    } else {
      const clampedClips = normalizeVideoClips(videoClips, safeRaw);
      const editedDur = getEditedDuration(clampedClips, safeRaw);
      set({
        sourceDuration: safeRaw,
        duration: Math.max(0.1, editedDur),
        videoClips: clampedClips
      });
    }
    if (!get().audioPeaks && !get().isExtractingAudio) {
      get().extractAudioWaveform();
    }
  },

  setCurrentTime: (currentTime) => set({ currentTime }),
  
  seekTo: (time) => {
    const state = get();
    const hasClips = Array.isArray(state.videoClips) && state.videoClips.length > 0 && (state.videoUrl || state.videoFile);
    let maxDur;
    if (hasClips) {
      maxDur = Math.max(Number(state.duration) || 0, 0.1);
    } else {
      const segs = state.segments || [];
      const maxSegEnd = segs.length > 0
        ? Math.max(Number(segs[segs.length - 1]?.end) || 0, segs.reduce((m, s) => Math.max(m, Number(s?.end) || 0), 0))
        : 0;
      maxDur = Math.max(Number(state.duration) || 0, maxSegEnd, 0.1);
    }
    const safeTime = Math.max(0, Math.min(maxDur, Number(time) || 0));
    // Update store timeline & enqueue a single coalesced seek in VideoPlayer
    set({ currentTime: safeTime, seekRequestTime: safeTime });
  },

  mediaElement: null,
  setMediaElement: (mediaElement) => set({ mediaElement }),

  togglePlay: () => {
    const state = get();
    let media = state.mediaElement;
    if ((!media || !media.isConnected) && typeof document !== 'undefined') {
      media = document.getElementById('studio-main-media') || document.querySelector('video, audio');
      if (media) {
        set({ mediaElement: media });
      }
    }
    const { videoUrl, duration, isPlaying, currentTime, segments, isMediaLinked, mediaOffline } = state;
    const maxSegEnd = Array.isArray(segments) && segments.length > 0
      ? segments.reduce((m, s) => Math.max(m, Number(s?.end) || 0), 0)
      : 0;
    const hasMediaSource = Boolean(media && videoUrl && !(isMediaLinked && mediaOffline));

    if (hasMediaSource) {
      const playPending = Boolean(media.__acPlayPending);
      const shouldPause = !media.paused || (isPlaying && playPending);
      if (shouldPause) {
        media.pause();
        set({ isPlaying: false });
        if (_autoSaveDeferredWhilePlaying) {
          _autoSaveDeferredWhilePlaying = false;
          get().triggerAutoSave();
        }
      } else {
        const hasClips = Array.isArray(state.videoClips) && state.videoClips.length > 0;
        const effectiveEnd = hasClips
          ? Math.max(0.1, Number(duration) || getEditedDuration(state.videoClips, state.sourceDuration))
          : ((Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0) || duration || maxSegEnd || 0);
        let targetStart = Math.max(0, Number(currentTime) || 0);
        if (effectiveEnd > 0 && targetStart >= effectiveEnd - 0.05) {
          targetStart = 0;
          set({ currentTime: 0, seekRequestTime: 0 });
        }
        const rawDurForMap = Number(state.sourceDuration) || (Number.isFinite(media.duration) ? media.duration : 0) || effectiveEnd;
        const targetSourceTime = timelineToSourceTime(targetStart, state.videoClips, rawDurForMap).sourceTime;

        // If media decoder hit an error or unloaded source, reload first and let onCanPlay resume playback cleanly
        if (media.error || media.networkState === 3 || media.networkState === 0) {
          set({
            isPlaying: true,
            ...(targetStart > 0 ? { seekRequestTime: targetStart } : {})
          });
          try {
            media.load();
          } catch (err) {
            console.warn('Media recovery load() error:', err);
          }
          return;
        }

        // Guarantee media element is aligned with underlying source position before starting
        if (media.readyState >= 1 && Math.abs(media.currentTime - targetSourceTime) > 0.05) {
          try {
            media.currentTime = targetSourceTime;
          } catch (err) {
            console.warn('Sync media currentTime before play error:', err);
          }
        } else if (media.readyState < 1 && targetStart > 0) {
          set({ seekRequestTime: targetStart });
        }
        set({ isPlaying: true });
        media.__acPlayPending = true;
        const playPromise = media.play();
        if (playPromise !== undefined) {
          playPromise
            .then(() => {
              media.__acPlayPending = false;
              set({ isPlaying: true });
            })
            .catch((err) => {
              media.__acPlayPending = false;
              if (err?.name === 'AbortError') {
                // Only preserve isPlaying=true while actively seeking or waiting on initial media buffer
                if (!media.seeking && media.readyState >= 2) {
                  set({ isPlaying: !media.paused });
                }
                return;
              }
              console.warn('Direct media playback play() error:', err);
              if (err?.name === 'NotAllowedError') {
                media.muted = true;
                set({ isMuted: true, isPlaying: true });
                media.play().catch(() => {
                  set({ isPlaying: false });
                });
              } else {
                set({ isPlaying: false });
              }
            });
        } else {
          media.__acPlayPending = false;
        }
      }
    } else {
      // Software playback mode (offline or no video loaded, still previews caption timing)
      set({ isPlaying: !isPlaying });
    }
  },

  setIsPlaying: (isPlaying) => {
    set({ isPlaying });
    if (!isPlaying && _autoSaveDeferredWhilePlaying) {
      _autoSaveDeferredWhilePlaying = false;
      get().triggerAutoSave();
    }
  },
  setPlaybackRate: (rate) => set({ playbackRate: rate }),
  setVolume: (volume) => set({ volume }),
  setIsMuted: (isMuted) => set({ isMuted }),
  setAspectRatio: (aspectRatio) => {
    set({ aspectRatio });
    get().triggerAutoSave();
  },
  toggleSafeZones: () => set((state) => ({ showSafeZones: !state.showSafeZones })),
  toggleStudioColorMatch: () => set((state) => ({ studioColorMatch: !state.studioColorMatch })),
  setStudioColorMatch: (studioColorMatch) => set({ studioColorMatch }),
  setVideoBrightness: (videoBrightness) => {
    set({ videoBrightness: Number(videoBrightness) || 100 });
    get().triggerAutoSave();
  },
  setVideoContrast: (videoContrast) => {
    set({ videoContrast: Number(videoContrast) || 100 });
    get().triggerAutoSave();
  },
  setVideoColorSpace: (videoColorSpace) => {
    set({ videoColorSpace: videoColorSpace || 'rec709' });
    get().triggerAutoSave();
  },
  resetVideoPicture: () => {
    set({ videoBrightness: 100, videoContrast: 100, videoColorSpace: 'rec709' });
    get().triggerAutoSave();
  },
  matchColorSpaceRec709: async (fullRange = false) => {
    const { linkedSourcePath, videoFilename, videoUrl } = get();
    const BACKEND_URL = 'http://127.0.0.1:8000';
    try {
      const resp = await fetch(`${BACKEND_URL}/api/media/tag-rec709`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          linked_path: linkedSourcePath,
          filename: videoFilename,
          full_range: Boolean(fullRange)
        })
      });
      const data = await resp.json();
      if (data && data.success) {
        set({
          videoUrl: `${BACKEND_URL}${data.stream_url}`,
          videoFilename: data.filename,
          linkedSourcePath: data.tagged_path,
          videoBrightness: 100,
          videoContrast: 100,
          isColorTagged: true,
          videoColorSpace: 'rec709'
        });
        get().saveCurrentProject();
        return { success: true, data };
      }
    } catch (err) {
      console.warn('Failed to tag video Rec.709:', err);
      return { success: false, error: err.message };
    }
  },
  setUploadModalOpen: (isUploadModalOpen) => set({ isUploadModalOpen }),
  setExportModalOpen: (isExportModalOpen) => set({ isExportModalOpen }),
  setHelpModalOpen: (isHelpModalOpen) => set({ isHelpModalOpen }),

  // Caption Segment Manipulations
  setSegments: (segments, autoEnhance = true) => {
    let finalSegments = Array.isArray(segments) ? segments : [];
    const { style, getCustomDictionary, getCustomEmphasisKeywords } = get();

    if (autoEnhance && finalSegments.length > 0) {
      const customDict = typeof getCustomDictionary === 'function' ? getCustomDictionary() : {};
      const customKeywords = typeof getCustomEmphasisKeywords === 'function' ? getCustomEmphasisKeywords() : [];

      if (style?.autoEmojiEnabled) {
        finalSegments = autoAssignEmojis(finalSegments, { customDictionary: customDict });
      }
      if (style?.autoEmphasisEnabled) {
        finalSegments = autoApplyEmphasis(finalSegments, { customKeywords });
      }
    }

    set({ segments: finalSegments });
    get().triggerAutoSave();
    if (!get().audioPeaks && !get().isExtractingAudio) {
      get().extractAudioWaveform();
    }
  },
  
  setSelectedSegmentId: (selectedSegmentId) => set((state) => ({
    selectedSegmentId,
    ...(selectedSegmentId ? { selectedClipId: null } : {})
  })),
  setSelectedWordId: (selectedWordId) => set({ selectedWordId }),
  setSelectedClipId: (selectedClipId) => set((state) => ({
    selectedClipId,
    ...(selectedClipId ? { selectedSegmentId: null, selectedWordId: null } : {})
  })),
  toggleLinkCaptionsToVideo: () => {
    set((state) => ({ linkCaptionsToVideo: !state.linkCaptionsToVideo }));
    get().triggerAutoSave();
  },

  // Multi-Clip Video Trimmer Actions (V1 + Linked Captions C1)
  applyClipTrimSnapshot: ({ baseVideoClips, baseSegments, clipId, edge, targetSourceTime }) => {
    const state = get();
    const rawDur = state.sourceDuration || state.duration || 0.1;
    const res = applyClipSourceTrim({
      baseVideoClips,
      baseSegments,
      clipId,
      edge,
      targetSourceTime,
      sourceDuration: rawDur,
      linkCaptions: state.linkCaptionsToVideo
    });
    set({
      videoClips: res.videoClips,
      segments: res.segments,
      duration: Math.max(0.1, res.editedDuration)
    });
    get().triggerAutoSave();
    return res;
  },

  trimClipStart: (clipId, targetSourceStart) => {
    const state = get();
    get().pushHistoryState();
    return get().applyClipTrimSnapshot({
      baseVideoClips: state.videoClips,
      baseSegments: state.segments,
      clipId,
      edge: 'start',
      targetSourceTime: targetSourceStart
    });
  },

  trimClipEnd: (clipId, targetSourceEnd) => {
    const state = get();
    get().pushHistoryState();
    return get().applyClipTrimSnapshot({
      baseVideoClips: state.videoClips,
      baseSegments: state.segments,
      clipId,
      edge: 'end',
      targetSourceTime: targetSourceEnd
    });
  },

  trimActiveClipToPlayhead: (edge) => {
    const state = get();
    const rawDur = state.sourceDuration || state.duration || 0;
    const normClips = normalizeVideoClips(state.videoClips, rawDur);
    if (normClips.length === 0) return false;

    const t = Math.max(0, Number(state.currentTime) || 0);
    let targetClip = normClips.find(
      (c) => c.id === state.selectedClipId && t >= c.start && t <= c.end
    );
    if (!targetClip) {
      targetClip = normClips.find((c) => t >= c.start && t <= c.end) || normClips[0];
    }
    if (!targetClip) return false;

    const { sourceTime } = timelineToSourceTime(t, normClips, rawDur);
    get().pushHistoryState();
    const res = get().applyClipTrimSnapshot({
      baseVideoClips: normClips,
      baseSegments: state.segments,
      clipId: targetClip.id,
      edge,
      targetSourceTime: sourceTime
    });
    const updatedClip = res.videoClips.find((c) => c.id === targetClip.id);
    if (updatedClip) {
      set({ selectedClipId: updatedClip.id, selectedSegmentId: null });
      get().seekTo(edge === 'start' ? updatedClip.start : Math.max(updatedClip.start, updatedClip.end - 0.02));
    }
    return true;
  },

  splitClipAtPlayhead: (preferredClipId = null) => {
    const state = get();
    const rawDur = state.sourceDuration || state.duration || 0;
    if (!(rawDur > 0)) return false;
    const normClips = normalizeVideoClips(state.videoClips, rawDur);
    const res = splitVideoClipAtTime({
      videoClips: normClips,
      segments: state.segments,
      timelineTime: state.currentTime,
      clipId: preferredClipId || state.selectedClipId,
      sourceDuration: rawDur,
      linkCaptions: state.linkCaptionsToVideo
    });
    if (!res.didSplit) {
      if (typeof state.showStudioToast === 'function') {
        state.showStudioToast('Move playhead inside a clip (at least 0.2s from edges) to split.', { type: 'warning', duration: 2200 });
      }
      return false;
    }
    get().pushHistoryState();
    set({
      videoClips: res.videoClips,
      segments: res.segments,
      duration: Math.max(0.1, res.editedDuration),
      selectedClipId: res.newClipId,
      selectedSegmentId: null
    });
    get().triggerAutoSave();
    return true;
  },

  deleteClip: (clipId) => {
    const state = get();
    const rawDur = state.sourceDuration || state.duration || 0;
    const normClips = normalizeVideoClips(state.videoClips, rawDur);
    const targetId = clipId || state.selectedClipId;
    if (!targetId) return false;

    if (normClips.length <= 1) {
      if (typeof state.showStudioToast === 'function') {
        state.showStudioToast('Cannot delete the only remaining video clip — drag its trim handles instead.', { type: 'warning' });
      }
      return false;
    }

    const res = deleteVideoClip({
      videoClips: normClips,
      segments: state.segments,
      clipId: targetId,
      sourceDuration: rawDur,
      linkCaptions: state.linkCaptionsToVideo
    });
    if (res.blocked) return false;

    get().pushHistoryState();
    set({
      videoClips: res.videoClips,
      segments: res.segments,
      duration: Math.max(0.1, res.editedDuration),
      selectedClipId: res.nextSelectedClipId,
      selectedSegmentId: null
    });
    get().seekTo(Math.min(state.currentTime || 0, res.editedDuration));
    get().triggerAutoSave();
    return true;
  },

  resetVideoClips: () => {
    const state = get();
    const rawDur = state.sourceDuration || state.duration || 0;
    if (!(rawDur > 0) || !isTimelineEdited(state.videoClips, rawDur)) return;

    get().pushHistoryState();
    const nextSegments = state.linkCaptionsToVideo
      ? unprojectTimelineSegmentsToSource(state.segments, state.videoClips, rawDur)
      : state.segments;

    set({
      videoClips: createDefaultVideoClips(rawDur),
      segments: nextSegments,
      duration: rawDur,
      sourceDuration: rawDur,
      selectedClipId: null
    });
    get().triggerAutoSave();
  },

  deleteSegment: (segmentId) => {
    get().pushHistoryState();
    set((state) => {
      const filtered = state.segments.filter((s) => s.id !== segmentId);
      return {
        segments: filtered,
        selectedSegmentId: state.selectedSegmentId === segmentId ? null : state.selectedSegmentId
      };
    });
    get().triggerAutoSave();
  },

  clearAllSegments: () => {
    const { segments } = get();
    if (!segments || segments.length === 0) return;
    get().pushHistoryState();
    set({
      segments: [],
      selectedSegmentId: null,
      selectedWordId: null
    });
  },

  setSegmentPosition: (segmentId, newStart) => {
    set((state) => {
      const updated = state.segments.map((seg) => {
        if (seg.id !== segmentId) return seg;
        const dur = seg.end - seg.start;
        const delta = newStart - seg.start;
        const shiftedWords = (seg.words || []).map((w) => ({
          ...w,
          start: Math.round((w.start + delta) * 1000) / 1000,
          end: Math.round((w.end + delta) * 1000) / 1000
        }));
        return {
          ...seg,
          start: Math.round(newStart * 1000) / 1000,
          end: Math.round((newStart + dur) * 1000) / 1000,
          words: shiftedWords
        };
      });
      return { segments: updated.sort((a, b) => a.start - b.start) };
    });
  },

  moveSegment: (segmentId, deltaSeconds) => {
    set((state) => {
      const updated = state.segments.map((seg) => {
        if (seg.id !== segmentId) return seg;
        const newStart = Math.max(0, seg.start + deltaSeconds);
        const dur = seg.end - seg.start;
        const actualDelta = newStart - seg.start;
        const shiftedWords = (seg.words || []).map((w) => ({
          ...w,
          start: Math.round((w.start + actualDelta) * 1000) / 1000,
          end: Math.round((w.end + actualDelta) * 1000) / 1000
        }));
        return {
          ...seg,
          start: Math.round(newStart * 1000) / 1000,
          end: Math.round((newStart + dur) * 1000) / 1000,
          words: shiftedWords
        };
      });
      return { segments: updated.sort((a, b) => a.start - b.start) };
    });
  },

  trimSegmentStart: (segmentId, newStart) => {
    set((state) => {
      const updated = state.segments.map((seg) => {
        if (seg.id !== segmentId) return seg;
        const safeStart = Math.min(seg.end - 0.2, Math.max(0, newStart));
        const updatedWords = (seg.words || []).map((w) => ({
          ...w,
          start: Math.max(safeStart, Math.min(seg.end, w.start)),
          end: Math.max(safeStart, Math.min(seg.end, w.end))
        })).filter(w => (w.end - w.start) > 0.01);

        return {
          ...seg,
          start: Math.round(safeStart * 1000) / 1000,
          words: updatedWords
        };
      });
      return { segments: updated };
    });
  },

  trimSegmentEnd: (segmentId, newEnd) => {
    set((state) => {
      const updated = state.segments.map((seg) => {
        if (seg.id !== segmentId) return seg;
        const safeEnd = Math.max(seg.start + 0.2, newEnd);
        const updatedWords = (seg.words || []).map((w) => ({
          ...w,
          start: Math.max(seg.start, Math.min(safeEnd, w.start)),
          end: Math.max(seg.start, Math.min(safeEnd, w.end))
        })).filter(w => (w.end - w.start) > 0.01);

        return {
          ...seg,
          end: Math.round(safeEnd * 1000) / 1000,
          words: updatedWords
        };
      });
      return { segments: updated };
    });
  },

  splitSegmentAtPlayhead: (segmentId) => {
    const state = get();
    const segIndex = state.segments.findIndex((s) => s.id === segmentId);
    if (segIndex === -1) return;

    const seg = state.segments[segIndex];
    const t = state.currentTime;
    if (t <= seg.start + 0.05 || t >= seg.end - 0.05) return;

    const words1 = [];
    const words2 = [];

    for (const w of seg.words || []) {
      if (w.end <= t) {
        words1.push(w);
      } else if (w.start >= t) {
        words2.push(w);
      } else {
        // Playhead is in the middle of a word: assign to the side with greater duration
        if ((t - w.start) >= (w.end - t)) {
          words1.push({ ...w, end: t });
        } else {
          words2.push({ ...w, start: t });
        }
      }
    }

    if (words1.length === 0 || words2.length === 0) return;

    get().pushHistoryState();

    const seg1 = {
      ...seg,
      id: seg.id,
      start: seg.start,
      end: Math.round(t * 1000) / 1000,
      text: words1.map((w) => w.word.trim()).join(' '),
      emoji: words1.find((w) => w.emoji)?.emoji || null,
      words: words1
    };

    const seg2 = {
      ...seg,
      id: `seg-${Math.random().toString(36).substring(2, 9)}`,
      start: Math.round(t * 1000) / 1000,
      end: words2[words2.length - 1].end,
      text: words2.map((w) => w.word.trim()).join(' '),
      emoji: words2.find((w) => w.emoji)?.emoji || null,
      words: words2
    };

    set((curr) => {
      const idx = curr.segments.findIndex((s) => s.id === segmentId);
      if (idx === -1) return curr;
      const newSegments = [...curr.segments];
      newSegments.splice(idx, 1, seg1, seg2);
      return { segments: newSegments, selectedSegmentId: seg2.id };
    });
    get().triggerAutoSave();
  },

  splitSegmentAtWord: (segmentId, wordIndex) => {
    const state = get();
    const seg = state.segments.find((s) => s.id === segmentId);
    if (!seg || !Array.isArray(seg.words) || wordIndex <= 0 || wordIndex >= seg.words.length) {
      return;
    }

    get().pushHistoryState();
    const words1 = seg.words.slice(0, wordIndex);
    const words2 = seg.words.slice(wordIndex);

    const seg1 = {
      ...seg,
      id: seg.id,
      start: words1[0].start,
      end: words1[words1.length - 1].end,
      text: words1.map((w) => w.word.trim()).join(' '),
      emoji: words1.find((w) => w.emoji)?.emoji || null,
      words: words1
    };

    const seg2 = {
      ...seg,
      id: `seg-${Math.random().toString(36).substring(2, 9)}`,
      start: words2[0].start,
      end: words2[words2.length - 1].end,
      text: words2.map((w) => w.word.trim()).join(' '),
      emoji: words2.find((w) => w.emoji)?.emoji || null,
      words: words2
    };

    set((curr) => {
      const idx = curr.segments.findIndex((s) => s.id === segmentId);
      if (idx === -1) return curr;
      const newSegments = [...curr.segments];
      newSegments.splice(idx, 1, seg1, seg2);
      return { segments: newSegments, selectedSegmentId: seg2.id };
    });
    get().triggerAutoSave();
  },

  updateWordText: (segmentId, wordId, newText) => {
    get().pushHistoryState();
    set((state) => {
      const updatedSegments = state.segments.map((seg) => {
        if (seg.id !== segmentId) return seg;
        const updatedWords = seg.words.map((w) => {
          if (w.id !== wordId) return w;
          return { ...w, word: newText };
        });
        const segText = updatedWords.map((w) => w.word.trim()).join(' ');
        return { ...seg, text: segText, words: updatedWords };
      });
      return { segments: updatedSegments };
    });
    get().triggerAutoSave();
  },

  deleteWord: (segmentId, wordId) => {
    get().pushHistoryState();
    set((state) => {
      const updatedSegments = state.segments
        .map((seg) => {
          if (seg.id !== segmentId) return seg;
          const filteredWords = seg.words.filter((w) => w.id !== wordId);
          if (filteredWords.length === 0) return null;
          const segText = filteredWords.map((w) => w.word.trim()).join(' ');
          return {
            ...seg,
            start: filteredWords[0].start,
            end: filteredWords[filteredWords.length - 1].end,
            text: segText,
            words: filteredWords
          };
        })
        .filter(Boolean);
      return { segments: updatedSegments };
    });
    get().triggerAutoSave();
  },

  updateSegmentText: (segmentId, newText) => {
    const cleanText = String(newText || '').trim();
    if (!cleanText) return;
    get().pushHistoryState();
    set((state) => {

      const updatedSegments = state.segments.map((seg) => {
        if (seg.id !== segmentId) return seg;

        const newTokens = cleanText.split(/\s+/).filter(Boolean);
        const segDuration = Math.max(0.1, seg.end - seg.start);

        let reflowedWords = [];
        if (Array.isArray(seg.words) && seg.words.length === newTokens.length) {
          reflowedWords = newTokens.map((token, idx) => ({
            ...seg.words[idx],
            word: token
          }));
        } else {
          const totalChars = newTokens.reduce((sum, t) => sum + Math.max(1, t.length), 0);
          let curStart = seg.start;
          reflowedWords = newTokens.map((token, idx) => {
            const weight = Math.max(1, token.length) / totalChars;
            let dur = Math.max(0.05, segDuration * weight);
            let wEnd = curStart + dur;
            if (idx === newTokens.length - 1 || wEnd > seg.end) {
              wEnd = seg.end;
            }
            const wObj = {
              id: `w-${Math.random().toString(36).substring(2, 8)}`,
              word: token,
              start: Math.round(curStart * 1000) / 1000,
              end: Math.round(wEnd * 1000) / 1000,
              confidence: 1.0
            };
            curStart = wEnd;
            return wObj;
          });
        }

        return {
          ...seg,
          text: cleanText,
          words: reflowedWords
        };
      });

      return { segments: updatedSegments };
    });
    get().triggerAutoSave();
  },

  // AI Effects & Auto-Enhancement Actions
  autoEnhanceWithAI: () => {
    const { segments, getCustomDictionary, getCustomEmphasisKeywords, style, seekTo, showStudioToast } = get();
    if (!segments || segments.length === 0) {
      if (typeof showStudioToast === 'function') {
        showStudioToast('No captions loaded yet! Import a video or add captions first.', { type: 'warning' });
      }
      return { success: false, reason: 'no_captions' };
    }
    get().pushHistoryState();

    const customDict = getCustomDictionary();
    const customEmphasis = getCustomEmphasisKeywords();

    let enhanced = autoAssignEmojis(segments, { overwrite: true, customDictionary: customDict });
    enhanced = autoApplyEmphasis(enhanced, { overwrite: true, customKeywords: customEmphasis });

    // Calculate exact enhancement statistics
    let emojiCount = 0;
    let emphasisCount = 0;
    let firstEnhancedSeg = null;

    enhanced.forEach((seg) => {
      if (seg.emoji) emojiCount++;
      (seg.words || []).forEach((w) => {
        if (w.emoji) emojiCount++;
        if (w.isEmphasized) {
          emphasisCount++;
          if (!firstEnhancedSeg) firstEnhancedSeg = seg;
        }
      });
      if (!firstEnhancedSeg && seg.emoji) firstEnhancedSeg = seg;
    });

    set({
      segments: enhanced,
      style: {
        ...style,
        autoEmojiEnabled: true,
        autoEmphasisEnabled: true,
        emphasisMode: 'always', // Guarantees highlighted words stay illuminated during paused viewing and playback
        emphasisColor: style.emphasisColor || '#00FF66'
      }
    });

    // Jump playhead to the first enhanced segment so the user immediately sees the visual change!
    if (firstEnhancedSeg && typeof seekTo === 'function') {
      seekTo(firstEnhancedSeg.start);
    }

    const toastMsg = `✨ Auto-Enhanced ${enhanced.length} captions with ${emojiCount} viral emojis & ${emphasisCount} hook words!`;
    if (typeof showStudioToast === 'function') {
      showStudioToast(toastMsg, { type: 'success' });
    }

    return {
      success: true,
      segmentCount: enhanced.length,
      emojiCount,
      emphasisCount
    };
  },

  // Keyword & Apple Emoji Library State
  isKeywordLibraryModalOpen: false,
  customKeywordRules: loadCustomKeywordRulesFromStorage(),

  setKeywordLibraryModalOpen: (isOpen) => set({ isKeywordLibraryModalOpen: isOpen }),

  getCustomDictionary: () => {
    const rules = get().customKeywordRules || [];
    const dict = {};
    for (const r of rules) {
      if (r.keyword && r.emoji) {
        const clean = String(r.keyword).toLowerCase().replace(/[^a-z0-9]/g, '');
        if (clean) dict[clean] = r.emoji;
      }
    }
    return dict;
  },

  getCustomEmphasisKeywords: () => {
    const rules = get().customKeywordRules || [];
    return rules
      .filter(r => r.isEmphasized)
      .map(r => String(r.keyword).toLowerCase().replace(/[^a-z0-9$%]/g, ''))
      .filter(Boolean);
  },

  addKeywordRule: ({ keyword, emoji, isEmphasized = true }) => {
    if (!keyword || !keyword.trim()) return;
    const cleanKw = keyword.trim();
    const newRule = {
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      keyword: cleanKw,
      emoji: emoji || null,
      isEmphasized: Boolean(isEmphasized)
    };

    set((state) => {
      const existingIdx = state.customKeywordRules.findIndex(
        r => r.keyword.toLowerCase() === cleanKw.toLowerCase()
      );
      let updated;
      if (existingIdx !== -1) {
        updated = [...state.customKeywordRules];
        updated[existingIdx] = { ...updated[existingIdx], ...newRule };
      } else {
        updated = [newRule, ...state.customKeywordRules];
      }
      saveCustomKeywordRulesToStorage(updated);
      return { customKeywordRules: updated };
    });
    get().triggerAutoSave();
  },

  deleteKeywordRule: (ruleId) => {
    set((state) => {
      const updated = state.customKeywordRules.filter(r => r.id !== ruleId);
      saveCustomKeywordRulesToStorage(updated);
      return { customKeywordRules: updated };
    });
    get().triggerAutoSave();
  },

  toggleRuleEmphasis: (ruleId) => {
    set((state) => {
      const updated = state.customKeywordRules.map(r => {
        if (r.id !== ruleId) return r;
        return { ...r, isEmphasized: !r.isEmphasized };
      });
      saveCustomKeywordRulesToStorage(updated);
      return { customKeywordRules: updated };
    });
    get().triggerAutoSave();
  },

  setRuleEmoji: (ruleId, emoji) => {
    set((state) => {
      const updated = state.customKeywordRules.map(r => {
        if (r.id !== ruleId) return r;
        return { ...r, emoji: emoji || null };
      });
      saveCustomKeywordRulesToStorage(updated);
      return { customKeywordRules: updated };
    });
    get().triggerAutoSave();
  },

  applyKeywordRulesToCaptions: () => {
    const { segments, getCustomDictionary, getCustomEmphasisKeywords, style, showStudioToast } = get();
    if (!segments || segments.length === 0) return;
    get().pushHistoryState();

    const customDict = getCustomDictionary();
    const customEmphasis = getCustomEmphasisKeywords();

    let enhanced = autoAssignEmojis(segments, { overwrite: true, customDictionary: customDict, onlyCustom: true });
    enhanced = autoApplyEmphasis(enhanced, { overwrite: true, customKeywords: customEmphasis, onlyCustom: true });

    let emojiCount = 0;
    let emphasisCount = 0;
    enhanced.forEach((seg) => {
      (seg.words || []).forEach((w) => {
        if (w.emoji) emojiCount++;
        if (w.isEmphasized) emphasisCount++;
      });
    });

    set({
      segments: enhanced,
      style: {
        ...style,
        autoEmojiEnabled: true,
        autoEmphasisEnabled: true
      }
    });
    get().triggerAutoSave();

    if (typeof showStudioToast === 'function') {
      if (emojiCount > 0 || emphasisCount > 0) {
        showStudioToast(`✨ Applied Keyword Library: ${emojiCount} custom emojis & ${emphasisCount} punch words!`, { type: 'success' });
      } else {
        showStudioToast('Keyword rules updated (no matching words found in current video transcript).', { type: 'info' });
      }
    }
  },

  clearCustomKeywordRules: () => {
    set({ customKeywordRules: [] });
    saveCustomKeywordRulesToStorage([]);
    get().triggerAutoSave();
  },

  toggleWordEmphasis: (segmentId, wordId) => {
    get().pushHistoryState();
    set((state) => {
      const updated = state.segments.map((seg) => {
        if (seg.id !== segmentId) return seg;
        const updatedWords = (seg.words || []).map((w) => {
          if (w.id !== wordId) return w;
          const currentEmphasis = w.isEmphasized !== undefined ? Boolean(w.isEmphasized) : isPowerKeyword(w.word, get().getCustomEmphasisKeywords());
          return { ...w, isEmphasized: !currentEmphasis };
        });
        return { ...seg, words: updatedWords };
      });
      return { segments: updated };
    });
    get().triggerAutoSave();
  },

  setWordEmoji: (segmentId, wordId, emoji) => {
    get().pushHistoryState();
    set((state) => {
      const updated = state.segments.map((seg) => {
        if (seg.id !== segmentId) return seg;
        let segEmoji = seg.emoji;
        const updatedWords = (seg.words || []).map((w) => {
          if (w.id !== wordId) return w;
          if (emoji && !segEmoji) segEmoji = emoji;
          return { ...w, emoji: emoji || null };
        });
        return { ...seg, emoji: segEmoji, words: updatedWords };
      });
      return { segments: updated };
    });
    get().triggerAutoSave();
  },

  setSegmentEmoji: (segmentId, emoji) => {
    get().pushHistoryState();
    set((state) => {
      const updated = state.segments.map((seg) => {
        if (seg.id !== segmentId) return seg;
        return { ...seg, emoji: emoji || null };
      });
      return { segments: updated };
    });
  },

  mergeSegmentWithNext: (segmentId) => {
    const currentSegments = get().segments;
    const index = currentSegments.findIndex((s) => s.id === segmentId);
    if (index === -1 || index >= currentSegments.length - 1) return;

    get().pushHistoryState();
    set((state) => {
      const idx = state.segments.findIndex((s) => s.id === segmentId);
      if (idx === -1 || idx >= state.segments.length - 1) return state;

      const seg1 = state.segments[idx];
      const seg2 = state.segments[idx + 1];

      const combinedWords = [...(seg1.words || []), ...(seg2.words || [])]
        .sort((a, b) => a.start - b.start);
      const text = combinedWords.map((w) => (w.word || '').trim()).join(' ');

      const merged = {
        ...seg1,
        id: seg1.id,
        start: seg1.start,
        end: seg2.end,
        text,
        emoji: seg1.emoji || seg2.emoji || combinedWords.find((w) => w.emoji)?.emoji || null,
        words: combinedWords
      };

      const newSegments = [...state.segments];
      newSegments.splice(idx, 2, merged);
      return { segments: newSegments, selectedSegmentId: merged.id };
    });
    get().triggerAutoSave();
  },

  duplicateSegment: (segmentId) => {
    const currentSegments = get().segments;
    const index = currentSegments.findIndex((s) => s.id === segmentId);
    if (index === -1) return;

    get().pushHistoryState();
    set((state) => {
      const idx = state.segments.findIndex((s) => s.id === segmentId);
      if (idx === -1) return state;

      const seg = state.segments[idx];
      const dur = seg.end - seg.start;
      const newStart = seg.end + 0.1;
      const newEnd = newStart + dur;

      const shiftedWords = (seg.words || []).map((w) => {
        const delta = newStart - seg.start;
        return {
          ...w,
          id: `w-${Math.random().toString(36).substring(2, 8)}`,
          start: Math.round((w.start + delta) * 1000) / 1000,
          end: Math.round((w.end + delta) * 1000) / 1000
        };
      });

      const newSeg = {
        ...seg,
        id: `seg-${Math.random().toString(36).substring(2, 9)}`,
        start: Math.round(newStart * 1000) / 1000,
        end: Math.round(newEnd * 1000) / 1000,
        text: seg.text,
        emoji: seg.emoji || null,
        words: shiftedWords
      };

      const newSegments = [...state.segments, newSeg].sort((a, b) => a.start - b.start);
      return { segments: newSegments, selectedSegmentId: newSeg.id };
    });
    get().triggerAutoSave();
  },

  updateWordTimestamp: (segmentId, wordId, newStart, newEnd) => {
    set((state) => {
      const updatedSegments = state.segments.map((seg) => {
        if (seg.id !== segmentId) return seg;

        const updatedWords = seg.words.map((w) => {
          if (w.id !== wordId) return w;
          return {
            ...w,
            start: Math.round(newStart * 1000) / 1000,
            end: Math.round(newEnd * 1000) / 1000
          };
        }).sort((a, b) => a.start - b.start);

        const segStart = updatedWords.length > 0 ? updatedWords[0].start : seg.start;
        const segEnd = updatedWords.length > 0 ? updatedWords[updatedWords.length - 1].end : seg.end;

        return {
          ...seg,
          start: segStart,
          end: segEnd,
          words: updatedWords
        };
      });

      return { segments: updatedSegments.sort((a, b) => a.start - b.start) };
    });
  },

  applyPreset: (presetId) => {
    const customList = get().customPresets || [];
    const norm = String(presetId || '').trim().toLowerCase();
    const targetId = norm === 'beast' ? 'mrbeast' : norm;
    const found =
      customList.find((p) => p.id === presetId || p.id.toLowerCase() === targetId) ||
      PRESETS.find((p) => p.id === presetId || p.id.toLowerCase() === targetId);
    if (found) {
      get().pushHistoryState();
      const newStyle = sanitizeStyle(found.style);
      const prevMax = get().style.maxWordsPerSegment || 3;
      let nextMotionDirection = get().motionDirection;
      if (newStyle.layoutMode === 'ai_director' && (!nextMotionDirection || !Array.isArray(nextMotionDirection.beats) || nextMotionDirection.beats.length === 0)) {
        const curDur = get().duration;
        nextMotionDirection = createDemoMotionDirection('editorial_hook', get().segments, curDur > 0 ? curDur : null);
      }
      set({
        activePresetId: found.id,
        style: newStyle,
        ...(nextMotionDirection !== get().motionDirection ? { motionDirection: nextMotionDirection } : {})
      });
      ensureFontLoaded(newStyle.fontFamily, newStyle.fontWeight || '900', newStyle.fontStyle || 'normal').catch(() => {});
      ensureFontPackLoaded(newStyle).catch(() => {});
      if (nextMotionDirection) {
        ensureMotionDirectionFontsLoaded(nextMotionDirection).catch(() => {});
      }
      get().triggerAutoSave();
      if (newStyle.maxWordsPerSegment && newStyle.maxWordsPerSegment !== prevMax) {
        get().rechunkSegments(newStyle.maxWordsPerSegment);
      }
    }
  },

  updateStyle: (partialStyle) => {
    const prevMax = get().style.maxWordsPerSegment || 3;
    const nextStyle = sanitizeStyle({ ...get().style, ...partialStyle });
    let nextMotionDirection = get().motionDirection;
    if (
      partialStyle.layoutMode === 'ai_director' &&
      (!nextMotionDirection || !Array.isArray(nextMotionDirection.beats) || nextMotionDirection.beats.length === 0)
    ) {
      const curDur = get().duration;
      nextMotionDirection = createDemoMotionDirection('editorial_hook', get().segments, curDur > 0 ? curDur : null);
    }
    set({
      style: nextStyle,
      ...(nextMotionDirection !== get().motionDirection ? { motionDirection: nextMotionDirection } : {})
    });
    if (
      partialStyle.fontFamily !== undefined ||
      partialStyle.fontWeight !== undefined ||
      partialStyle.fontStyle !== undefined
    ) {
      ensureFontLoaded(nextStyle.fontFamily, nextStyle.fontWeight || '900', nextStyle.fontStyle || 'normal').catch(() => {});
    }
    if (
      partialStyle.layoutMode !== undefined ||
      partialStyle.gridFontPack !== undefined ||
      partialStyle.gridPrimaryFont !== undefined ||
      partialStyle.gridHeroFont !== undefined ||
      partialStyle.gridEditorialFont !== undefined ||
      partialStyle.gridMonoFont !== undefined
    ) {
      ensureFontPackLoaded(nextStyle).catch(() => {});
    }
    if (nextMotionDirection && partialStyle.layoutMode === 'ai_director') {
      ensureMotionDirectionFontsLoaded(nextMotionDirection).catch(() => {});
    }
    get().triggerAutoSave();

    if (partialStyle.maxWordsPerSegment !== undefined && Number(partialStyle.maxWordsPerSegment) !== prevMax) {
      get().rechunkSegments(Number(partialStyle.maxWordsPerSegment));
    }
  },

  rechunkSegments: (maxWords = 3) => {
    const { segments, removePunctuation, motionDirection } = get();
    if (!segments || segments.length === 0) return;

    get().pushHistoryState();
    const allWords = extractAllWords(segments, removePunctuation);
    if (allWords.length === 0) return;

    const rawNewSegments = chunkWordsIntoSegments(allWords, maxWords, 1.0, removePunctuation);
    const newSegments = preserveSegmentOverrides(rawNewSegments, segments);

    let nextMotionDirection = motionDirection;
    if (motionDirection && Array.isArray(motionDirection.beats) && motionDirection.beats.length > 0 && newSegments.length > 0) {
      const remappedBeats = motionDirection.beats.map((b) => {
        if (!b?.segmentId) return b;
        let bestSeg = null;
        let bestOverlap = 0;
        for (const ns of newSegments) {
          const ov = Math.max(0, Math.min(b.end, ns.end) - Math.max(b.start, ns.start));
          if (ov > bestOverlap) {
            bestOverlap = ov;
            bestSeg = ns;
          }
        }
        return bestSeg ? { ...b, segmentId: bestSeg.id } : b;
      });
      nextMotionDirection = { ...motionDirection, beats: remappedBeats };
    }

    set({
      segments: newSegments,
      selectedSegmentId: newSegments.length > 0 ? newSegments[0].id : null,
      selectedWordId: null,
      ...(nextMotionDirection !== motionDirection ? { motionDirection: nextMotionDirection } : {})
    });
    get().triggerAutoSave();
  },

  stripAllPunctuation: () => {
    const { segments } = get();
    if (!segments || segments.length === 0) return;
    get().pushHistoryState();
    const cleaned = stripPunctuationFromSegments(segments);
    set({
      segments: cleaned,
      removePunctuation: true
    });
  },

  fetchModelsStatus: async () => {
    try {
      set({ modelsLoading: true });
      const res = await fetch('http://127.0.0.1:8000/api/models');
      if (res.ok) {
        const data = await res.json();
        set({
          modelsData: {
            cache_dir: data.cache_dir,
            models: data.models || []
          }
        });
        return data;
      }
    } catch (err) {
      console.error('Failed to fetch models:', err);
    } finally {
      set({ modelsLoading: false });
    }
    return null;
  },

  downloadModel: async (modelName) => {
    try {
      set((state) => ({
        modelDownloadStates: {
          ...state.modelDownloadStates,
          [modelName]: { status: 'downloading', percent: 1, downloaded_mb: '0 MB' }
        }
      }));

      const res = await fetch('http://127.0.0.1:8000/api/models/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model_name: modelName })
      });

      if (!res.ok) {
        throw new Error('Download request failed');
      }

      if (_modelPollTimers.has(modelName)) {
        clearInterval(_modelPollTimers.get(modelName));
      }
      let pollErrorCount = 0;
      const MAX_POLL_ERRORS = 12;
      const pollInterval = setInterval(async () => {
        try {
          const pollRes = await fetch(`http://127.0.0.1:8000/api/models/download-progress/${modelName}`);
          if (pollRes.ok) {
            pollErrorCount = 0;
            const statusData = await pollRes.json();
            set((state) => ({
              modelDownloadStates: {
                ...state.modelDownloadStates,
                [modelName]: statusData
              }
            }));

            if (statusData.status === 'completed' || statusData.status === 'error') {
              clearInterval(pollInterval);
              _modelPollTimers.delete(modelName);
              get().fetchModelsStatus();
            }
          } else {
            pollErrorCount++;
            if (pollErrorCount >= MAX_POLL_ERRORS) {
              clearInterval(pollInterval);
              _modelPollTimers.delete(modelName);
            }
          }
        } catch {
          pollErrorCount++;
          if (pollErrorCount >= MAX_POLL_ERRORS) {
            clearInterval(pollInterval);
            _modelPollTimers.delete(modelName);
            set((state) => ({
              modelDownloadStates: {
                ...state.modelDownloadStates,
                [modelName]: { status: 'error', percent: 0, error: 'Connection lost while polling model download' }
              }
            }));
          }
        }
      }, 500);
      _modelPollTimers.set(modelName, pollInterval);
    } catch (err) {
      set((state) => ({
        modelDownloadStates: {
          ...state.modelDownloadStates,
          [modelName]: { status: 'error', percent: 0, error: err.message }
        }
      }));
    }
  },

  ensureModelDownloaded: async (modelName, onProgress) => {
    const statusData = await get().fetchModelsStatus();
    const currentModels = statusData?.models || get().modelsData?.models || [];
    const modelInfo = currentModels.find((m) => m.id === modelName);
    if (modelInfo && modelInfo.is_downloaded) {
      return true;
    }

    await get().downloadModel(modelName);

    return new Promise((resolve, reject) => {
      const checkInterval = setInterval(async () => {
        const stateObj = get().modelDownloadStates[modelName];
        if (stateObj) {
          if (onProgress) {
            onProgress(stateObj);
          }
          if (stateObj.status === 'completed') {
            clearInterval(checkInterval);
            await get().fetchModelsStatus();
            resolve(true);
          } else if (stateObj.status === 'error') {
            clearInterval(checkInterval);
            reject(new Error(stateObj.error || `Download failed for model ${modelName}`));
          }
        }
      }, 500);
    });
  },

  deleteModel: async (modelName) => {
    try {
      set({ modelsLoading: true });
      const res = await fetch(`http://127.0.0.1:8000/api/models/${modelName}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        const data = await res.json();
        set({
          modelsData: {
            cache_dir: data.cache_dir,
            models: data.models
          },
          modelDownloadStates: {
            ...get().modelDownloadStates,
            [modelName]: { status: 'idle', error: null }
          }
        });
      }
    } catch (err) {
      console.error('Failed to delete model:', err);
    } finally {
      set({ modelsLoading: false });
    }
  },

  fetchDependenciesStatus: async (checkPypi = false) => {
    try {
      set({ dependenciesLoading: true });
      const url = checkPypi 
        ? 'http://127.0.0.1:8000/api/dependencies/check-updates' 
        : 'http://127.0.0.1:8000/api/dependencies/status';
      const method = checkPypi ? 'POST' : 'GET';
      const res = await fetch(url, { method });
      if (res.ok) {
        const data = await res.json();

        // Preserve previously known latest_version and recompute update_available
        const prevPackages = get().dependenciesData?.packages || [];
        const prevMap = new Map(prevPackages.map(p => [p.id, p]));

        const mergedPackages = (data.packages || []).map(pkg => {
          const prev = prevMap.get(pkg.id);
          const latest_version = pkg.latest_version || prev?.latest_version || null;
          let update_available = pkg.update_available;

          if (latest_version && pkg.installed_version && pkg.is_installed) {
            const cleanInstalled = pkg.installed_version.split('+')[0].replace('v', '').trim();
            const cleanLatest = latest_version.split('+')[0].replace('v', '').trim();
            if (cleanInstalled === cleanLatest) {
              update_available = false;
            } else {
              update_available = prev?.update_available || pkg.update_available || (cleanLatest > cleanInstalled);
            }
          }

          return {
            ...pkg,
            latest_version,
            update_available
          };
        });

        const mergedData = {
          ...data,
          packages: mergedPackages
        };

        set({ dependenciesData: mergedData, vocalModelsData: data.vocal_models || [] });
        return mergedData;
      }
    } catch (err) {
      console.error('Failed to fetch dependencies:', err);
    } finally {
      set({ dependenciesLoading: false });
    }
    return null;
  },

  installDependency: async (packageId) => {
    try {
      const res = await fetch('http://127.0.0.1:8000/api/dependencies/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ package_id: packageId })
      });
      if (res.ok) {
        const { task_id } = await res.json();
        get().trackDependencyTask(task_id);
        return task_id;
      }
    } catch (err) {
      console.error('Install request failed:', err);
    }
  },

  uninstallDependency: async (packageId) => {
    try {
      const res = await fetch('http://127.0.0.1:8000/api/dependencies/uninstall', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ package_id: packageId })
      });
      if (res.ok) {
        const { task_id } = await res.json();
        get().trackDependencyTask(task_id);
        return task_id;
      }
    } catch (err) {
      console.error('Uninstall request failed:', err);
    }
  },

  trackDependencyTask: (taskId) => {
    if (_depTaskPollTimer) {
      clearInterval(_depTaskPollTimer);
      _depTaskPollTimer = null;
    }
    set({ activeInstallTask: { id: taskId, status: 'running', percent: 10, logs: ['Starting background task...'] } });
    let pollErrorCount = 0;
    const MAX_POLL_ERRORS = 12;
    const pollInterval = setInterval(async () => {
      try {
        const res = await fetch(`http://127.0.0.1:8000/api/dependencies/task/${taskId}`);
        if (res.ok) {
          pollErrorCount = 0;
          const task = await res.json();
          set({ activeInstallTask: task });
          if (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') {
            clearInterval(pollInterval);
            if (_depTaskPollTimer === pollInterval) _depTaskPollTimer = null;
            get().fetchDependenciesStatus(false);
            get().fetchVocalModelsStatus();
          }
        } else {
          clearInterval(pollInterval);
          if (_depTaskPollTimer === pollInterval) _depTaskPollTimer = null;
        }
      } catch {
        pollErrorCount++;
        if (pollErrorCount >= MAX_POLL_ERRORS) {
          clearInterval(pollInterval);
          if (_depTaskPollTimer === pollInterval) _depTaskPollTimer = null;
          set((state) => ({
            activeInstallTask: state.activeInstallTask ? { ...state.activeInstallTask, status: 'failed', error: 'Connection lost while polling task' } : null
          }));
        }
      }
    }, 750);
    _depTaskPollTimer = pollInterval;
  },

  cancelDependencyTask: async (taskId) => {
    try {
      await fetch(`http://127.0.0.1:8000/api/dependencies/task/${taskId}/cancel`, { method: 'POST' });
    } catch (err) {
      console.error('Failed to cancel task:', err);
    }
  },

  fetchCacheInfo: async () => {
    try {
      const res = await fetch('http://127.0.0.1:8000/api/dependencies/cache-info');
      if (res.ok) {
        return await res.json();
      }
    } catch (err) {
      console.error('Failed to fetch cache info:', err);
    }
    return null;
  },

  cleanDependenciesCache: async () => {
    try {
      const res = await fetch('http://127.0.0.1:8000/api/dependencies/clean-cache', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        return data;
      }
    } catch (err) {
      console.error('Failed to clean cache:', err);
    }
    return { success: false, message: 'Failed to clean cache' };
  },

  dismissDependencyTask: () => set({ activeInstallTask: null }),

  fetchVocalModelsStatus: async () => {
    try {
      set({ vocalModelsLoading: true });
      const res = await fetch('http://127.0.0.1:8000/api/vocal-models/status');
      if (res.ok) {
        const data = await res.json();
        set({ vocalModelsData: data.models || [] });
        return data.models;
      }
    } catch (err) {
      console.error('Failed to fetch vocal models:', err);
    } finally {
      set({ vocalModelsLoading: false });
    }
    return [];
  },

  downloadVocalModel: async (modelId) => {
    try {
      const res = await fetch('http://127.0.0.1:8000/api/vocal-models/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model_id: modelId })
      });
      if (res.ok) {
        const { task_id } = await res.json();
        get().trackDependencyTask(task_id);
      }
    } catch (err) {
      console.error('Failed to trigger vocal model download:', err);
    }
  },

  deleteVocalModel: async (modelId) => {
    try {
      set({ vocalModelsLoading: true });
      const res = await fetch(`http://127.0.0.1:8000/api/vocal-models/${modelId}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        const data = await res.json();
        set({ vocalModelsData: data.models || [] });
      }
    } catch (err) {
      console.error('Failed to delete vocal model:', err);
    } finally {
      set({ vocalModelsLoading: false });
    }
  },

  loadDemoData: async () => {
    const localDemoAudioUrl = 'http://127.0.0.1:8000/static/demo/demo_audio.wav';
    const fallbackAudioUrl = 'http://127.0.0.1:8000/static/demo/demo_audio.wav';
    
    let chosenUrl = localDemoAudioUrl;
    try {
      const check = await fetch(localDemoAudioUrl, { method: 'HEAD' });
      if (!check.ok) chosenUrl = fallbackAudioUrl;
    } catch (_) {
      chosenUrl = fallbackAudioUrl;
    }

    const prevVideoUrl = get().videoUrl;
    if (prevVideoUrl && prevVideoUrl !== chosenUrl) {
      safeRevokeBlobUrl(prevVideoUrl);
    }
    const prevExportUrl = get().lastExportResult?.exportResultUrl;
    if (prevExportUrl && prevExportUrl !== chosenUrl) {
      safeRevokeBlobUrl(prevExportUrl);
    }
    videoSourceCache.clear();

    set({
      videoFile: null,
      videoUrl: chosenUrl,
      videoFilename: 'demo_audio.wav',
      duration: 14.52,
      sourceDuration: 14.52,
      videoClips: createDefaultVideoClips(14.52),
      selectedClipId: null,
      currentTime: 0.0,
      isPlaying: false,
      isMuted: false,
      volume: 1.0,
      segments: DEMO_SEGMENTS,
      activePresetId: 'default',
      style: sanitizeStyle(PRESETS[0].style),
      motionDirection: null,
      aiDirectorError: null,
      lastExportResult: null,
      audioPeaks: null,
      selectedSegmentId: null,
      selectedWordId: null,
      historyPast: [],
      historyFuture: []
    });
    get().extractAudioWaveform();
  }
}));
