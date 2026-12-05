import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { 
  Layers, 
  Upload, 
  Download, 
  X, 
  CheckCircle2, 
  AlertCircle, 
  Loader2, 
  Film, 
  Play, 
  Pause, 
  Trash2, 
  RotateCcw, 
  FileArchive, 
  ExternalLink, 
  Check, 
  Sparkles, 
  Cpu, 
  Settings2, 
  ChevronRight, 
  FolderPlus, 
  Folder,
  FolderOpen,
  Plus,
  Eye, 
  Zap,
  Clock,
  HardDrive,
  Volume2,
  VolumeX,
  Maximize2,
  RefreshCw,
  Sliders,
  MonitorPlay,
  ListVideo,
  BookOpen,
  Search,
  CheckSquare,
  Square,
  Edit3,
  Type,
  Palette,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Smile,
  Shield,
  Flame,
  ChevronDown,
  Mic
} from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';
import { PRESETS, getPresetById, sanitizeStyle, colorWithOpacity } from '../engine/presets';
import { extractAllWords, chunkWordsIntoSegments } from '../engine/wordChunker';
import { autoAssignEmojis } from '../engine/emojiEngine';
import { autoApplyEmphasis } from '../engine/emphasisEngine';
import { applyCleanupRulesToSegments } from '../engine/cleanupRules';
import { measureAllSegmentsLayout } from '../engine/layoutMeasurer';
import { browseLocalFile, browseLocalFolder, openLocalFolder, getStreamUrl, isTempOrGeneratedName, isUuid } from '../engine/mediaLinker';
import { ClientSceneExporter, exportTransparentCaptionTrack } from '../engine/sceneExporter';
import { renderPreviewOverlay } from '../engine/captionCanvasRenderer';
import { createCaptionScene } from '../engine/captionScene';
import { videoSourceCache } from '../engine/videoSourceCache';
import { BUILT_IN_FONTS, ensureFontLoaded, ensureFontPackLoaded, ensureMotionDirectionFontsLoaded } from '../engine/fontLoader';
import { isTimelineEdited, getEditedDuration, projectSourceSegmentsToTimeline } from '../engine/clipTimeline';
import { getProjectById } from '../engine/projectStorage';
import {
  runAsyncTranscription,
  uploadVideoWithProgress,
  formatDurationClock,
  formatEtaShort
} from '../engine/transcribeClient';

const BACKEND_URL = 'http://127.0.0.1:8000';

const RESOLUTION_OPTIONS = [
  { id: 'original', label: 'Match Source (Native)', sub: 'Keep source aspect & resolution' },
  { id: '1080x1920', label: '9:16 Vertical (1080×1920)', sub: 'Shorts, Reels, TikTok' },
  { id: '1920x1080', label: '16:9 Landscape (1920×1080)', sub: 'YouTube, Wide Screen' },
  { id: '1080x1080', label: '1:1 Square (1080×1080)', sub: 'Instagram Feed' },
  { id: '1080x1350', label: '4:5 Portrait (1080×1350)', sub: 'Instagram Portrait' }
];

const WHISPER_MODELS = [
  { id: 'tiny', name: 'Tiny', badge: 'Fastest (32x)', size: '~75 MB' },
  { id: 'base', name: 'Base (Recommended)', badge: 'Balanced (16x)', size: '~145 MB' },
  { id: 'small', name: 'Small', badge: 'High Quality (6x)', size: '~480 MB' },
  { id: 'medium', name: 'Medium', badge: 'Ultra Accurate (2x)', size: '~1.5 GB' },
  { id: 'large-v3-turbo', name: 'Large v3 Turbo', badge: 'Fast Studio (4x)', size: '~1.6 GB' },
  { id: 'large-v3', name: 'Large v3', badge: 'Studio Grade (1x)', size: '~3.1 GB' }
];

const LANGUAGE_OPTIONS = [
  { code: 'auto', label: 'Auto-Detect Spoken Language' },
  { code: 'en', label: 'English' },
  { code: 'tl', label: 'Filipino / Tagalog' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'zh', label: 'Chinese' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ar', label: 'Arabic' },
  { code: 'ru', label: 'Russian' }
];

const FONTS = [
  { id: 'default', name: 'Default (From Preset)', value: null },
  { id: 'Montserrat', name: 'Montserrat (Viral Sans)', value: 'Montserrat' },
  { id: 'Russo One', name: 'Russo One (Heavy Punch)', value: 'Russo One' },
  { id: 'Bebas Neue', name: 'Bebas Neue (Condensed)', value: 'Bebas Neue' },
  { id: 'Outfit', name: 'Outfit (Tech Rounded)', value: 'Outfit' },
  { id: 'Bangers', name: 'Bangers (Comic Pop)', value: 'Bangers' },
  { id: 'Plus Jakarta Sans', name: 'Plus Jakarta Sans (Pro)', value: 'Plus Jakarta Sans' },
  { id: 'Inter', name: 'Inter (Clean Neutral)', value: 'Inter' }
];

const FONT_WEIGHTS = [
  { label: 'Default', value: null },
  { label: 'Regular 400', value: '400' },
  { label: 'Semi 600', value: '600' },
  { label: 'Bold 700', value: '700' },
  { label: 'Extra 800', value: '800' },
  { label: 'Black 900', value: '900' }
];

const TEXT_TRANSFORMS = [
  { label: 'Default', value: null },
  { label: 'UPPERCASE', value: 'uppercase' },
  { label: 'Title Case', value: 'capitalize' },
  { label: 'lowercase', value: 'lowercase' },
  { label: 'As Spoken', value: 'none' }
];

const ANIMATION_TYPES = [
  { id: 'default', label: 'Default (Preset)', value: null },
  { id: 'pop', label: 'Pop Scale', value: 'pop' },
  { id: 'bounce', label: 'Bounce', value: 'bounce' },
  { id: 'karaoke', label: 'Karaoke', value: 'karaoke' },
  { id: 'fade', label: 'Soft Fade', value: 'fade' },
  { id: 'none', label: 'Static', value: 'none' }
];

const VIDEO_QUALITY_OPTIONS = [
  { id: 'crf18', label: 'Studio Master (Ultra Quality)', sub: 'CRF 18 • High bitrate (~20 Mbps)' },
  { id: 'crf22', label: 'Social High (Recommended)', sub: 'CRF 22 • Balanced size & quality (~12 Mbps)' },
  { id: 'crf26', label: 'Compact Fast (Small File)', sub: 'CRF 26 • Lower bandwidth (~6 Mbps)' }
];

const FPS_OPTIONS = [
  { id: 'source', label: 'Match Source (Native)' },
  { id: '30', label: '30 FPS (Standard Social)' },
  { id: '60', label: '60 FPS (Ultra Smooth 60Hz)' }
];

const FILENAME_PATTERNS = [
  { id: '{name}_captioned', label: '[Filename]_captioned.mp4' },
  { id: '{name}_{preset}', label: '[Filename]_[Preset].mp4' },
  { id: 'subtitled_{name}', label: 'subtitled_[Filename].mp4' }
];

const QUICK_COLORS = [
  '#FFFFFF', '#FFE600', '#00FF66', '#00FFCC', '#FF0055', '#38BDF8', '#A855F7', '#FF8800'
];

const BACKGROUND_BOX_PRESETS = [
  { label: 'None', value: 'transparent' },
  { label: 'Dark 60%', value: 'rgba(0,0,0,0.6)' },
  { label: 'Solid Black', value: '#000000' },
  { label: 'Neon Glow', value: 'rgba(0,255,200,0.18)' }
];

const PREVIEW_SAMPLE_PHRASES = [
  { text: 'This is effortless', activeIdx: 2, emoji: '🤯' },
  { text: 'Viral hook drop', activeIdx: 1, emoji: '🔥' },
  { text: 'Built for creators', activeIdx: 2, emoji: '💰' },
  { text: 'Unstoppable speed', activeIdx: 0, emoji: '⚡' }
];

export const BatchExportModal = () => {
  const {
    isBatchModalOpen,
    setBatchModalOpen,
    backendAvailable,
    createNewProject,
    loadProject,
    setSegments,
    setStyle,
    batchQueue,
    setBatchQueue,
    batchGlobalSettings,
    setBatchGlobalSettings,
    autoCreateProjectForBatchItem,
    syncBatchItemToProject,
    addProjectsToBatchQueue,
    projectsList,
    fetchProjectsList,
    setCurrentView,
    customKeywordRules,
    getCustomDictionary,
    getCustomEmphasisKeywords,
    ensureModelDownloaded,
    showStudioToast,
    fontLibrary,
    fontLibraryCounts,
    fontLibraryLoading,
    fetchFontLibrary,
    customPresets,
    fetchCustomPresets,
    cleanupRules,
    fetchCleanupRules
  } = useEditorStore(useShallow((state) => ({
    isBatchModalOpen: state.isBatchModalOpen,
    setBatchModalOpen: state.setBatchModalOpen,
    backendAvailable: state.backendAvailable,
    createNewProject: state.createNewProject,
    loadProject: state.loadProject,
    setSegments: state.setSegments,
    setStyle: state.setStyle,
    batchQueue: state.batchQueue,
    setBatchQueue: state.setBatchQueue,
    batchGlobalSettings: state.batchGlobalSettings,
    setBatchGlobalSettings: state.setBatchGlobalSettings,
    autoCreateProjectForBatchItem: state.autoCreateProjectForBatchItem,
    syncBatchItemToProject: state.syncBatchItemToProject,
    addProjectsToBatchQueue: state.addProjectsToBatchQueue,
    projectsList: state.projectsList,
    fetchProjectsList: state.fetchProjectsList,
    setCurrentView: state.setCurrentView,
    customKeywordRules: state.customKeywordRules,
    getCustomDictionary: state.getCustomDictionary,
    getCustomEmphasisKeywords: state.getCustomEmphasisKeywords,
    ensureModelDownloaded: state.ensureModelDownloaded,
    showStudioToast: state.showStudioToast,
    fontLibrary: state.fontLibrary,
    fontLibraryCounts: state.fontLibraryCounts,
    fontLibraryLoading: state.fontLibraryLoading,
    fetchFontLibrary: state.fetchFontLibrary,
    customPresets: state.customPresets,
    fetchCustomPresets: state.fetchCustomPresets,
    cleanupRules: state.cleanupRules,
    fetchCleanupRules: state.fetchCleanupRules
  })));

  useEffect(() => {
    if (isBatchModalOpen) {
      BUILT_IN_FONTS.forEach((f) => {
        ensureFontLoaded(f.name, '600', 'normal').catch(() => {});
        ensureFontLoaded(f.name, '700', 'normal').catch(() => {});
        ensureFontLoaded(f.name, '800', 'normal').catch(() => {});
      });
      if ((fontLibrary || []).length <= BUILT_IN_FONTS.length && !fontLibraryLoading) {
        fetchFontLibrary(false);
      }
      fetchCustomPresets();
      fetchCleanupRules();
    }
  }, [isBatchModalOpen]);

  const fetchStorageStats = useCallback(async () => {
    if (!backendAvailable) return;
    try {
      const res = await fetch(`${BACKEND_URL}/api/storage/stats`);
      if (res.ok) {
        const data = await res.json();
        setStorageStats(data);
      }
    } catch (_) {}
  }, [backendAvailable]);

  useEffect(() => {
    if (isBatchModalOpen && backendAvailable) {
      fetchStorageStats();
    }
  }, [isBatchModalOpen, backendAvailable, fetchStorageStats]);

  const cleanupBackendExportFiles = useCallback(async (filenames) => {
    const cleanList = Array.from(new Set((filenames || []).filter(Boolean)));
    if (!backendAvailable || cleanList.length === 0) return;
    try {
      await fetch(`${BACKEND_URL}/api/batch/cleanup-exports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filenames: cleanList })
      });
      fetchStorageStats();
    } catch (_) {}
  }, [backendAvailable, fetchStorageStats]);

  const handleChooseOutputFolder = async () => {
    try {
      const res = await browseLocalFolder(globalSettings.outputDir || '');
      if (!res.cancelled && res.folderPath) {
        setGlobalSettings({ outputDir: res.folderPath });
        if (typeof showStudioToast === 'function') {
          showStudioToast(`Exports will save directly to: ${res.folderPath}`, { type: 'success' });
        }
      }
    } catch (e) {
      setBatchNotice({ type: 'error', message: `Could not choose output folder: ${e.message || 'Unknown error'}` });
    }
  };

  const handleCleanBackendStorage = async (targets = ['exports']) => {
    if (!backendAvailable || isCleaningStorage) return;
    setIsCleaningStorage(true);
    try {
      const res = await fetch(`${BACKEND_URL}/api/storage/cleanup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targets })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Storage cleanup failed');
      }
      const data = await res.json();
      if (data.stats) setStorageStats(data.stats);
      if (targets.includes('exports')) {
        setQueue((prev) => prev.map((it) => (
          it.savedToBackend && !it.savedToCustomDir && !it.backendDeleted
            ? { ...it, savedToBackend: false, backendDeleted: true, stageText: it.status === 'completed' ? 'Backend copy cleared' : it.stageText }
            : it
        )));
      }
      const msg = `Freed ${data.freed_mb ?? 0} MB (${data.deleted_files ?? 0} file${data.deleted_files === 1 ? '' : 's'}) from backend storage.`;
      setBatchNotice({ type: 'info', message: msg });
      if (typeof showStudioToast === 'function') showStudioToast(msg, { type: 'success' });
    } catch (e) {
      const msg = `Cleanup failed: ${e.message || 'Unknown error'}`;
      setBatchNotice({ type: 'error', message: msg });
      if (typeof showStudioToast === 'function') showStudioToast(msg, { type: 'error' });
    } finally {
      setIsCleaningStorage(false);
    }
  };

  useEffect(() => {
    if (!isBatchModalOpen) return;
    (customPresets || []).forEach((p) => {
      if (p?.style?.fontFamily) {
        ensureFontLoaded(p.style.fontFamily, p.style.fontWeight || '900', p.style.fontStyle || 'normal').catch(() => {});
      }
    });
  }, [isBatchModalOpen, customPresets]);

  const batchFontGroups = useMemo(() => {
    const list = Array.isArray(fontLibrary) && fontLibrary.length > 0 ? fontLibrary : BUILT_IN_FONTS;
    return {
      builtin: list.filter((f) => (f.source || 'builtin') === 'builtin'),
      adobe_cc: list.filter((f) => f.source === 'adobe_cc'),
      pc_system: list.filter((f) => f.source === 'pc_system')
    };
  }, [fontLibrary]);

  const customDictionary = useMemo(
    () => (typeof getCustomDictionary === 'function' ? getCustomDictionary() : {}),
    [customKeywordRules, getCustomDictionary]
  );
  const customEmphasisKeywords = useMemo(
    () => (typeof getCustomEmphasisKeywords === 'function' ? getCustomEmphasisKeywords() : []),
    [customKeywordRules, getCustomEmphasisKeywords]
  );

  // Local alias for queue & settings synced with Zustand store
  const queue = batchQueue || [];
  const getLiveQueue = () => useEditorStore.getState().batchQueue || [];
  const setQueue = (updater) => {
    if (typeof updater === 'function') {
      setBatchQueue(updater(useEditorStore.getState().batchQueue || []));
    } else {
      setBatchQueue(updater);
    }
  };

  const globalSettings = batchGlobalSettings;
  const setGlobalSettings = setBatchGlobalSettings;

  const [selectedQueueId, setSelectedQueueId] = useState(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isTranscribingOnly, setIsTranscribingOnly] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [batchNotice, setBatchNotice] = useState(null);
  const [storageStats, setStorageStats] = useState(null);
  const [isCleaningStorage, setIsCleaningStorage] = useState(false);
  const [activeTab, setActiveTab] = useState('preset'); // 'preset' | 'ai' | 'export'
  const [samplePhraseIdx, setSamplePhraseIdx] = useState(0);

  // Existing Projects Picker Modal State
  const [isProjectPickerOpen, setIsProjectPickerOpen] = useState(false);
  const [projectSearchQuery, setProjectSearchQuery] = useState('');
  const [selectedProjectPickerIds, setSelectedProjectPickerIds] = useState(new Set());

  // Live Video Previewer Player State
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [previewTime, setPreviewTime] = useState(0);
  const [previewDuration, setPreviewDuration] = useState(10);
  const [previewMuted, setPreviewMuted] = useState(true);

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const isCancelledRef = useRef(false);
  const overlayCancelledRef = useRef(false);
  const isPausedRef = useRef(false);
  const pollIntervalRef = useRef(null);
  const clientExporterRef = useRef(null);
  const activeJobIdRef = useRef(null);
  const activeTranscribeAbortRef = useRef(null);
  const transcribeQueueRef = useRef([]);
  const isTranscribeWorkerRunningRef = useRef(false);
  const wasBatchModalOpenRef = useRef(false);
  const isProcessingRef = useRef(false);
  isProcessingRef.current = isProcessing;

  // Preview Video & Canvas Refs
  const previewVideoRef = useRef(null);
  const previewCanvasRef = useRef(null);

  // Sync ref with state
  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  // Ensure timers, active client/backend renders, and cached frame decoders clean up on unmount
  useEffect(() => {
    return () => {
      isCancelledRef.current = true;
      overlayCancelledRef.current = true;
      transcribeQueueRef.current = [];
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
      if (clientExporterRef.current) {
        try {
          clientExporterRef.current.cancel();
        } catch (_) {}
        clientExporterRef.current = null;
      }
      if (activeJobIdRef.current) {
        fetch(`${BACKEND_URL}/api/render-cancel/${activeJobIdRef.current}`, { method: 'POST' }).catch(() => {});
        activeJobIdRef.current = null;
      }
      if (activeTranscribeAbortRef.current) {
        try {
          activeTranscribeAbortRef.current.abort();
        } catch (_) {}
        activeTranscribeAbortRef.current = null;
      }
      videoSourceCache.clear();
    };
  }, []);

  const [selectedVideoSrc, setSelectedVideoSrc] = useState('');
  const activeSelectedFile = selectedQueueId
    ? queue.find((i) => i.id === selectedQueueId)?.file
    : queue[0]?.file;
  const activeSelectedUrl = selectedQueueId
    ? queue.find((i) => i.id === selectedQueueId)?.videoUrl
    : queue[0]?.videoUrl;

  useEffect(() => {
    if (activeSelectedUrl) {
      setSelectedVideoSrc(activeSelectedUrl);
      return;
    }
    if (activeSelectedFile instanceof Blob) {
      const objUrl = URL.createObjectURL(activeSelectedFile);
      setSelectedVideoSrc(objUrl);
      return () => {
        try { URL.revokeObjectURL(objUrl); } catch (_) {}
      };
    }
    setSelectedVideoSrc('');
  }, [activeSelectedUrl, activeSelectedFile]);

  useEffect(() => {
    if (!isBatchModalOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !isProjectPickerOpen) {
        e.preventDefault();
        e.stopPropagation();
        if (isProcessing || isTranscribingOnly) {
          handleCancelBatch();
        }
        setBatchModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isBatchModalOpen, isProjectPickerOpen, isProcessing, isTranscribingOnly]);

  // Refresh projects list when modal opens
  useEffect(() => {
    if (isBatchModalOpen) {
      fetchProjectsList();
    }
  }, [isBatchModalOpen]);

  // Auto-sync batch queue items and global preset with edits from the main editor (on modal open)
  // and from projectsList refreshes (without clobbering active items or user's chosen Batch preset).
  useEffect(() => {
    if (!isBatchModalOpen) {
      wasBatchModalOpenRef.current = false;
      return;
    }

    const isInitialOpen = !wasBatchModalOpenRef.current;
    wasBatchModalOpenRef.current = true;

    const {
      activeProjectId,
      activeProjectTitle,
      segments: currentEditorSegments,
      style: currentEditorStyle,
      activePresetId,
      motionDirection: currentEditorMotionDirection,
      customPresets: storeCustomPresets,
      videoUrl: currentEditorVideoUrl,
      videoFilename: currentEditorVideoFilename,
      originalFilename: currentEditorOriginalFilename,
      videoFile: currentEditorVideoFile,
      linkedSourcePath: currentEditorLinkedPath,
      duration: currentEditorDuration,
      sourceDuration: currentEditorSourceDuration,
      videoClips: currentEditorVideoClips,
      videoWidth: currentEditorWidth,
      videoHeight: currentEditorHeight,
      videoFps: currentEditorFps,
      videoBrightness,
      videoContrast,
      videoSnapshotUrl,
      batchGlobalSettings: liveBatchSettings
    } = useEditorStore.getState();

    // 1. Sync global default preset to current editor's activePresetId ONLY on modal open
    //    (never overwrite user's chosen Batch preset during background projectsList refreshes!)
    if (isInitialOpen && activePresetId && liveBatchSettings?.presetId !== activePresetId) {
      setGlobalSettings((prev) => ({ ...prev, presetId: activePresetId }));
    }

    const currentQueue = useEditorStore.getState().batchQueue || [];
    let updatedQueue = [...currentQueue];
    let hasChanges = false;
    const activeStatuses = new Set(['uploading', 'transcribing', 'chunking', 'rendering', 'completed']);

    // 2. On initial modal open, sync/auto-insert current editor video into batch queue
    const hasActiveEditorMedia = Boolean(currentEditorVideoUrl || currentEditorVideoFile || currentEditorVideoFilename || activeProjectId);

    if (isInitialOpen && hasActiveEditorMedia) {
      const resolvedPresetId = activePresetId || currentEditorStyle?.presetId || 'default';
      const resolvedStyle = currentEditorStyle
        ? sanitizeStyle(currentEditorStyle)
        : (getPresetById(resolvedPresetId, storeCustomPresets)?.style || PRESETS[0].style);
      const rawOriginal = currentEditorOriginalFilename || (currentEditorVideoFile ? currentEditorVideoFile.name : null) || (currentEditorLinkedPath ? currentEditorLinkedPath.split(/[/\\]/).pop() : null);
      const cleanName = (!isTempOrGeneratedName(rawOriginal) ? rawOriginal : null) || (!isTempOrGeneratedName(currentEditorVideoFilename) ? currentEditorVideoFilename : null) || (activeProjectTitle ? `${activeProjectTitle}.mp4` : 'Active Video.mp4');
      const editorHasBackendUpload = Boolean(
        currentEditorVideoFilename &&
        !(
          currentEditorVideoFile instanceof File &&
          !currentEditorLinkedPath &&
          String(currentEditorVideoUrl || '').startsWith('blob:') &&
          currentEditorVideoFilename === currentEditorVideoFile.name
        )
      );

      const matchIndex = updatedQueue.findIndex((it) =>
        (activeProjectId && it.projectId === activeProjectId) ||
        (cleanName && it.name === cleanName) ||
        (currentEditorLinkedPath && it.linkedPath === currentEditorLinkedPath)
      );

      if (matchIndex >= 0) {
        const item = updatedQueue[matchIndex];
        if (!activeStatuses.has(item.status)) {
          const resolvedBackendFname = editorHasBackendUpload
            ? currentEditorVideoFilename
            : (item.backendFilename || null);
          updatedQueue[matchIndex] = {
            ...item,
            projectTitle: activeProjectTitle || item.projectTitle,
            originalFilename: cleanName,
            backendFilename: resolvedBackendFname,
            videoFilename: resolvedBackendFname || item.videoFilename || null,
            uploadedToBackend: Boolean(editorHasBackendUpload || item.uploadedToBackend),
            segments: (currentEditorSegments && currentEditorSegments.length > 0) ? currentEditorSegments : item.segments,
            style: resolvedStyle,
            presetId: resolvedPresetId,
            motionDirection: currentEditorMotionDirection || item.motionDirection || null,
            hasCustomStyle: true,
            file: currentEditorVideoFile || item.file,
            videoUrl: currentEditorVideoUrl || item.videoUrl,
            duration: currentEditorDuration || item.duration,
            sourceDuration: currentEditorSourceDuration || currentEditorDuration || item.sourceDuration || item.duration,
            videoClips: (Array.isArray(currentEditorVideoClips) && currentEditorVideoClips.length > 0) ? currentEditorVideoClips : item.videoClips,
            width: currentEditorWidth || item.width || 1080,
            height: currentEditorHeight || item.height || 1920,
            fps: currentEditorFps || item.fps || 30,
            brightness: typeof videoBrightness === 'number' ? videoBrightness : (item.brightness ?? 100),
            contrast: typeof videoContrast === 'number' ? videoContrast : (item.contrast ?? 100),
            thumbnail: videoSnapshotUrl || item.thumbnail,
            stageText: (currentEditorSegments && currentEditorSegments.length > 0) ? `Project captions ready (${currentEditorSegments.length} blocks)` : item.stageText
          };
          hasChanges = true;
        }
        if (!selectedQueueId) setSelectedQueueId(updatedQueue[matchIndex].id);
      } else {
        const newActiveItem = {
          id: `batch-active-${Date.now()}`,
          projectId: activeProjectId || null,
          projectTitle: activeProjectTitle || cleanName.replace(/\.[^/.]+$/, ''),
          file: currentEditorVideoFile || null,
          linkedPath: currentEditorLinkedPath || null,
          videoUrl: currentEditorVideoUrl || '',
          name: cleanName,
          originalFilename: cleanName,
          backendFilename: editorHasBackendUpload ? currentEditorVideoFilename : null,
          videoFilename: editorHasBackendUpload ? currentEditorVideoFilename : null,
          uploadedToBackend: Boolean(editorHasBackendUpload),
          size: currentEditorVideoFile ? currentEditorVideoFile.size : 0,
          duration: currentEditorDuration || 10,
          sourceDuration: currentEditorSourceDuration || currentEditorDuration || 10,
          videoClips: (Array.isArray(currentEditorVideoClips) && currentEditorVideoClips.length > 0) ? currentEditorVideoClips : null,
          width: currentEditorWidth || 1080,
          height: currentEditorHeight || 1920,
          fps: currentEditorFps || 30,
          brightness: typeof videoBrightness === 'number' ? videoBrightness : 100,
          contrast: typeof videoContrast === 'number' ? videoContrast : 100,
          thumbnail: videoSnapshotUrl || null,
          status: 'pending',
          progress: 0,
          stageText: (currentEditorSegments && currentEditorSegments.length > 0) ? `Project captions ready (${currentEditorSegments.length} blocks)` : 'Queued from Editor',
          error: null,
          segments: (currentEditorSegments && currentEditorSegments.length > 0) ? currentEditorSegments : [],
          style: resolvedStyle,
          presetId: resolvedPresetId,
          motionDirection: currentEditorMotionDirection || null,
          hasCustomStyle: true,
          isFromExistingProject: Boolean(activeProjectId)
        };
        updatedQueue = [newActiveItem, ...updatedQueue];
        hasChanges = true;
        setSelectedQueueId(newActiveItem.id);
      }
    }

    // 3. Sync with updated projectsList from database ONLY for idle/pending items that don't have newer active state
    const idsToHydrate = [];
    if (projectsList && projectsList.length > 0) {
      updatedQueue = updatedQueue.map((item) => {
        if (item.projectId && item.projectId !== activeProjectId && !activeStatuses.has(item.status)) {
          const p = projectsList.find((proj) => proj.id === item.projectId);
          if (p && (!item.segments || item.segments.length === 0)) {
            if (Array.isArray(p.segments) && p.segments.length > 0) {
              hasChanges = true;
              return {
                ...item,
                projectTitle: p.title || item.projectTitle,
                backendFilename: p.videoFilename || item.backendFilename || null,
                videoFilename: p.videoFilename || item.videoFilename || null,
                uploadedToBackend: Boolean(p.videoFilename || item.uploadedToBackend),
                segments: p.segments,
                style: p.style ? sanitizeStyle(p.style) : item.style,
                presetId: p.activePresetId || item.presetId,
                motionDirection: p.motionDirection || item.motionDirection || null,
                hasCustomStyle: Boolean(p.style || p.activePresetId),
                width: p.width || p.videoWidth || item.width,
                height: p.height || p.videoHeight || item.height,
                fps: p.fps || p.videoFps || item.fps,
                duration: p.duration || item.duration,
                sourceDuration: p.sourceDuration || p.duration || item.sourceDuration || item.duration,
                videoClips: (Array.isArray(p.videoClips) && p.videoClips.length > 0) ? p.videoClips : item.videoClips,
                thumbnail: p.thumbnailUrl || item.thumbnail,
                stageText: `Project captions updated (${p.segments.length} blocks)`
              };
            }
            if (Number(p.linesCount || 0) > 0) {
              idsToHydrate.push({ itemId: item.id, projectId: p.id });
            }
          }
        }
        return item;
      });
    }

    if (hasChanges) {
      setBatchQueue(updatedQueue);
    }

    if (idsToHydrate.length > 0) {
      let cancelled = false;
      Promise.all(
        idsToHydrate.map(async ({ itemId, projectId }) => {
          try {
            const full = await getProjectById(projectId);
            return full && Array.isArray(full.segments) && full.segments.length > 0
              ? { itemId, full }
              : null;
          } catch (_) {
            return null;
          }
        })
      ).then((hydratedList) => {
        if (cancelled) return;
        const valid = hydratedList.filter(Boolean);
        if (valid.length === 0) return;
        const byItemId = new Map(valid.map((v) => [v.itemId, v.full]));
        setBatchQueue(
          (useEditorStore.getState().batchQueue || []).map((it) => {
            const full = byItemId.get(it.id);
            if (!full || activeStatuses.has(it.status) || (it.segments && it.segments.length > 0)) {
              return it;
            }
            return {
              ...it,
              segments: full.segments,
              style: full.style ? sanitizeStyle(full.style) : it.style,
              presetId: full.activePresetId || it.presetId,
              motionDirection: full.motionDirection || it.motionDirection || null,
              stageText: `Project captions ready (${full.segments.length} blocks)`
            };
          })
        );
      });
      return () => {
        cancelled = true;
      };
    }
  }, [isBatchModalOpen, projectsList]);

  // Selected item object
  const selectedItem = queue.find((i) => i.id === selectedQueueId) || (queue.length > 0 ? queue[0] : null);

  // Auto-select first item when queue loads
  useEffect(() => {
    if (queue.length > 0 && !selectedQueueId) {
      setSelectedQueueId(queue[0].id);
    }
  }, [queue, selectedQueueId]);

  // Resolve effective subtitle style for an item (prefers custom project style if preserveProjectStyles is true, while applying explicit Tab 1/Tab 2 overrides)
  const itemRequiresCanvasEngine = useCallback((item, effectiveStyle) => {
    const layoutMode = effectiveStyle?.layoutMode || item?.style?.layoutMode || 'standard';
    if (layoutMode === 'dynamic_grid' || layoutMode === 'ai_director') return true;
    const segs = Array.isArray(item?.segments) ? item.segments : [];
    return segs.some((seg) => seg?.gridMode === 'grid' || seg?.gridMode === 'custom');
  }, []);

  const getEffectiveStyleForItem = useCallback((item, settings = globalSettings) => {
    const resolvedEmojiStyle = (settings.autoEmojiStyle === 'native' || settings.autoEmojiStyle === 'system')
      ? 'system'
      : 'apple';

    const buildStyleFromSettings = (baseStyle) => {
      const isGridOrDirector = baseStyle?.layoutMode === 'dynamic_grid' || baseStyle?.layoutMode === 'ai_director';
      const merged = {
        ...baseStyle,
        fontSize: Math.round((baseStyle.fontSize || 34) * (settings.fontSizeMultiplier || 1.0)),
        autoEmojiEnabled: settings.autoEmojiEnabled !== undefined ? settings.autoEmojiEnabled : baseStyle.autoEmojiEnabled,
        emojiStyle: resolvedEmojiStyle,
        autoEmojiStyle: settings.autoEmojiStyle || 'apple',
        autoEmphasisEnabled: settings.autoEmphasisEnabled !== undefined ? settings.autoEmphasisEnabled : baseStyle.autoEmphasisEnabled,
        activeHighlightEnabled: (settings.activeHighlightEnabled !== null && settings.activeHighlightEnabled !== undefined)
          ? settings.activeHighlightEnabled
          : baseStyle.activeHighlightEnabled
      };
      // Guard multi-role Dynamic Grid packs & AI Director styles from standard batch typography/color overrides
      if (!isGridOrDirector) {
        if (settings.positionY !== null && settings.positionY !== undefined) {
          merged.positionY = settings.positionY;
        }
        if (settings.inactiveOpacity !== null && settings.inactiveOpacity !== undefined) {
          merged.inactiveOpacity = settings.inactiveOpacity;
        }
        if (settings.fontFamily) merged.fontFamily = settings.fontFamily;
        if (settings.fontWeight) merged.fontWeight = settings.fontWeight;
        if (settings.textTransform) merged.textTransform = settings.textTransform;
        if (settings.textAlign) merged.textAlign = settings.textAlign;
        if (settings.animationType) merged.animationType = settings.animationType;
        if (settings.primaryColor) merged.primaryColor = settings.primaryColor;
        if (settings.activeColor) merged.activeColor = settings.activeColor;
        if (settings.strokeColor) merged.strokeColor = settings.strokeColor;
        if (settings.strokeWidth !== null && settings.strokeWidth !== undefined) {
          merged.strokeWidth = settings.strokeWidth;
          merged.strokeEnabled = settings.strokeWidth > 0;
        }
        if (settings.backgroundColor) {
          merged.backgroundColor = settings.backgroundColor;
          merged.backgroundEnabled = settings.backgroundColor !== 'transparent';
          if (settings.backgroundColor !== 'transparent') {
            merged.backgroundPadding = merged.backgroundPadding || 12;
            merged.borderRadius = merged.borderRadius || 8;
          }
        }
      }
      return sanitizeStyle(merged);
    };

    if (!item) {
      const preset = getPresetById(settings.presetId, customPresets) || PRESETS[0];
      return buildStyleFromSettings(preset.style);
    }

    const shouldPreserve = settings.preserveProjectStyles !== false;
    // If the item has its own project style and preserveProjectStyles is ON, use it as base while honoring explicit overrides
    if (shouldPreserve && item.style) {
      return buildStyleFromSettings(item.style);
    }

    // Otherwise compile from the item's preset or the global settings preset
    const presetId = (!shouldPreserve ? settings.presetId : (item.presetId || settings.presetId));
    const selectedPreset = getPresetById(presetId, customPresets) || PRESETS[0];
    return buildStyleFromSettings(selectedPreset.style);
  }, [globalSettings, customPresets]);

  const queueRequiresCanvasEngine = useMemo(() => {
    const globalPreset = getPresetById(globalSettings.presetId, customPresets);
    if (globalPreset?.style?.layoutMode === 'dynamic_grid' || globalPreset?.style?.layoutMode === 'ai_director') {
      return true;
    }
    return queue.some((it) => itemRequiresCanvasEngine(it, getEffectiveStyleForItem(it, globalSettings)));
  }, [queue, globalSettings, customPresets, itemRequiresCanvasEngine, getEffectiveStyleForItem]);

  useEffect(() => {
    if (isBatchModalOpen && queueRequiresCanvasEngine && (globalSettings.engineType === 'ass' || globalSettings.engineType === 'dom')) {
      setGlobalSettings((prev) => ({
        ...prev,
        engineType: backendAvailable ? 'hybrid' : 'client_canvas'
      }));
    }
  }, [isBatchModalOpen, queueRequiresCanvasEngine, globalSettings.engineType, backendAvailable]);

  const sampleChunkIdx = Math.floor(previewTime / 2.4);
  const [previewW, previewH] = useMemo(() => {
    let w = selectedItem?.width || 1080;
    let h = selectedItem?.height || 1920;
    if (globalSettings.resolution && globalSettings.resolution !== 'original') {
      const parts = globalSettings.resolution.split('x').map(Number);
      if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
        w = parts[0];
        h = parts[1];
      }
    }
    return [
      Math.max(2, (Math.round(w) || 1080) & ~1),
      Math.max(2, (Math.round(h) || 1920) & ~1)
    ];
  }, [selectedItem?.width, selectedItem?.height, globalSettings.resolution]);

  const previewScene = useMemo(() => {
    if (!selectedItem) return null;
    const finalStyle = getEffectiveStyleForItem(selectedItem, globalSettings);
    let segmentsToRender = selectedItem.segments;
    if (!segmentsToRender || segmentsToRender.length === 0) {
      const phrase = PREVIEW_SAMPLE_PHRASES[samplePhraseIdx];
      const wordsArr = phrase.text.split(' ');
      const dur = selectedItem.duration || 10;
      const segDur = 2.4;
      const segStart = Math.min(Math.max(0, sampleChunkIdx * segDur), Math.max(0, dur - segDur));
      const wordDur = segDur / wordsArr.length;

      segmentsToRender = [{
        id: 'preview-sample-seg',
        start: segStart,
        end: segStart + segDur,
        text: phrase.text,
        emoji: Boolean(finalStyle.autoEmojiEnabled) ? phrase.emoji : null,
        words: wordsArr.map((w, wIdx) => ({
          id: `w-${wIdx}`,
          word: w,
          start: segStart + wIdx * wordDur,
          end: segStart + (wIdx + 1) * wordDur,
          confidence: 0.99,
          emoji: (Boolean(finalStyle.autoEmojiEnabled) && wIdx === phrase.activeIdx) ? phrase.emoji : null,
          isEmphasized: Boolean(finalStyle.autoEmphasisEnabled) && (wIdx === phrase.activeIdx)
        }))
      }];
    }

    return createCaptionScene({
      style: finalStyle,
      segments: segmentsToRender,
      motionDirection: selectedItem.motionDirection || null,
      canvasSize: { width: previewW, height: previewH, fps: selectedItem.fps || 30 },
      customDictionary,
      customEmphasisKeywords
    });
  }, [selectedItem, globalSettings, samplePhraseIdx, sampleChunkIdx, previewW, previewH, customDictionary, customEmphasisKeywords, getEffectiveStyleForItem]);

  // Live Subtitle Overlay Render Loop on Preview Canvas
  const updatePreviewCanvas = useCallback(() => {
    if (!previewCanvasRef.current || !selectedItem || !previewScene) return;
    const canvas = previewCanvasRef.current;
    const video = previewVideoRef.current;
    const curTime = video ? video.currentTime : previewTime;

    renderPreviewOverlay({
      canvas,
      scene: previewScene,
      currentTime: curTime,
      isPlaying: isPreviewPlaying
    });
  }, [selectedItem, previewScene, previewTime, isPreviewPlaying]);

  // Run preview animation frame loop
  useEffect(() => {
    let animId;
    const loop = () => {
      updatePreviewCanvas();
      if (isPreviewPlaying) {
        animId = requestAnimationFrame(loop);
      }
    };
    if (isPreviewPlaying) {
      animId = requestAnimationFrame(loop);
    } else {
      updatePreviewCanvas();
    }
    return () => {
      if (animId) cancelAnimationFrame(animId);
    };
  }, [isPreviewPlaying, updatePreviewCanvas]);

  if (!isBatchModalOpen) return null;

  // Format Helpers
  const formatFileSize = (bytes) => {
    if (!bytes || isNaN(bytes)) return '0 MB';
    if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  };

  const formatDuration = (seconds) => {
    if (!seconds || isNaN(seconds)) return '00:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // Extract video duration, dimensions & thumbnail from File or URL without leaking temporary blob URLs
  const extractVideoMetadata = (fileOrUrl) => {
    return new Promise((resolve) => {
      try {
        const isFile = (typeof File !== 'undefined' && fileOrUrl instanceof File) || (typeof Blob !== 'undefined' && fileOrUrl instanceof Blob);
        const url = isFile ? URL.createObjectURL(fileOrUrl) : fileOrUrl;
        const video = document.createElement('video');
        video.muted = true;
        video.preload = 'metadata';
        if (!isFile && typeof url === 'string' && url.startsWith('http')) {
          video.crossOrigin = 'anonymous';
        }
        video.src = url;

        let settled = false;
        const cleanUp = () => {
          video.onloadedmetadata = null;
          video.onseeked = null;
          video.onerror = null;
          try {
            video.pause();
            video.removeAttribute('src');
            video.load();
          } catch (_) {}
          if (isFile) {
            try { URL.revokeObjectURL(url); } catch (_) {}
          }
        };

        const finish = (meta) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          cleanUp();
          resolve(meta);
        };

        const timeout = setTimeout(() => {
          finish({ duration: 10, width: 1080, height: 1920, fps: 30, thumbnail: null });
        }, 6000);

        video.onloadedmetadata = () => {
          const targetSeek = Math.min(1.0, (video.duration || 2) / 2);
          try {
            video.currentTime = Number.isFinite(targetSeek) && targetSeek > 0 ? targetSeek : 0.1;
          } catch (_) {
            finish({
              duration: video.duration || 10,
              width: video.videoWidth || 1080,
              height: video.videoHeight || 1920,
              fps: 30,
              thumbnail: null
            });
          }
        };

        video.onseeked = () => {
          let thumbnail = null;
          try {
            const canvas = document.createElement('canvas');
            const w = Math.min(320, video.videoWidth || 320);
            const aspect = (video.videoHeight || 568) / (video.videoWidth || 320);
            const h = Math.round(w * aspect);
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, w, h);
              thumbnail = canvas.toDataURL('image/jpeg', 0.8);
            }
          } catch (e) {
            // Ignore canvas taint
          }
          finish({
            duration: video.duration || 10,
            width: video.videoWidth || 1080,
            height: video.videoHeight || 1920,
            fps: 30,
            thumbnail
          });
        };

        video.onerror = () => {
          finish({ duration: 10, width: 1080, height: 1920, fps: 30, thumbnail: null });
        };
      } catch (e) {
        resolve({ duration: 10, width: 1080, height: 1920, fps: 30, thumbnail: null });
      }
    });
  };

  // Add files to queue and auto-create individual projects for each video
  const handleAddFiles = async (fileList) => {
    if (!fileList || fileList.length === 0) return;
    const newItems = [];

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      if (!file.type.startsWith('video/') && !file.name.match(/\.(mp4|mov|mkv|webm|avi|m4v)$/i)) {
        continue;
      }
      const meta = await extractVideoMetadata(file);
      
      // Auto-create persistent individual project record (linking zero-copy if file.path exists)
      const effectiveLinkedPath = file.path || null;
      const newProj = await autoCreateProjectForBatchItem({
        file,
        linkedPath: effectiveLinkedPath,
        filename: file.name,
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        fps: meta.fps,
        presetId: globalSettings.presetId,
        thumbnail: meta.thumbnail
      });

      const rawOrig = (newProj && newProj.originalFilename) || file.name;
      const displayName = (!isTempOrGeneratedName(rawOrig) ? rawOrig : null) || file.name;
      const itemVideoUrl = effectiveLinkedPath
        ? getStreamUrl(effectiveLinkedPath)
        : URL.createObjectURL(file);
      const resolvedThumb = (newProj && newProj.thumbnailUrl) || meta.thumbnail;

      newItems.push({
        id: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        projectId: newProj ? newProj.id : null,
        projectTitle: newProj ? newProj.title : file.name.replace(/\.[^/.]+$/, ''),
        file: file,
        linkedPath: effectiveLinkedPath,
        videoUrl: itemVideoUrl,
        ownsVideoBlobUrl: !effectiveLinkedPath,
        name: displayName,
        originalFilename: file.name,
        backendFilename: null,
        videoFilename: null,
        uploadedToBackend: false,
        size: file.size,
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        fps: meta.fps,
        brightness: 100,
        contrast: 100,
        thumbnail: resolvedThumb,
        status: 'pending',
        progress: 0,
        stageText: 'Project created (Queued)',
        error: null,
        segments: [],
        jobId: null,
        exportUrl: null,
        exportBlob: null,
        exportFilename: null,
        savedToBackend: false
      });
    }

    setQueue((prev) => {
      const updated = [...prev, ...newItems];
      if (!selectedQueueId && updated.length > 0) {
        setSelectedQueueId(updated[0].id);
      }
      return updated;
    });

    if (useEditorStore.getState().batchGlobalSettings?.autoTranscribeOnUpload && backendAvailable && newItems.length > 0) {
      enqueueImmediateTranscription(newItems.map((it) => it.id));
    }
  };

  // Link local media file and auto-create project
  const handleLinkLocalFile = async () => {
    try {
      const res = await browseLocalFile();
      if (res.cancelled || !res.filePath) return;
      const streamUrl = res.streamUrl || getStreamUrl(res.filePath);
      const meta = await extractVideoMetadata(streamUrl);
      const resolvedDuration = (res.duration && res.duration > 0) ? res.duration : meta.duration;
      const resolvedWidth = res.width || meta.width || 1080;
      const resolvedHeight = res.height || meta.height || 1920;
      const resolvedFps = res.fps || meta.fps || 30;

      const newProj = await autoCreateProjectForBatchItem({
        file: null,
        linkedPath: res.filePath,
        filename: res.filename,
        videoFilename: res.filename,
        duration: resolvedDuration,
        width: resolvedWidth,
        height: resolvedHeight,
        fps: resolvedFps,
        presetId: globalSettings.presetId,
        thumbnail: meta.thumbnail
      });

      const resolvedThumb = meta.thumbnail
        || (newProj && newProj.thumbnailUrl)
        || `${BACKEND_URL}/api/media/thumbnail?path=${encodeURIComponent(res.filePath)}&filename=${encodeURIComponent(res.filename)}&time_offset=0`;

      const newItem = {
        id: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        projectId: newProj ? newProj.id : null,
        projectTitle: newProj ? newProj.title : res.filename.replace(/\.[^/.]+$/, ''),
        file: null,
        linkedPath: res.filePath,
        videoUrl: streamUrl,
        ownsVideoBlobUrl: false,
        name: res.filename,
        originalFilename: res.filename,
        backendFilename: res.filename,
        videoFilename: res.filename,
        uploadedToBackend: true,
        size: 0,
        duration: resolvedDuration,
        width: resolvedWidth,
        height: resolvedHeight,
        fps: resolvedFps,
        brightness: 100,
        contrast: 100,
        thumbnail: resolvedThumb,
        status: 'pending',
        progress: 0,
        stageText: 'Project created (Queued)',
        error: null,
        segments: [],
        jobId: null,
        exportUrl: null,
        exportBlob: null,
        exportFilename: null,
        savedToBackend: false
      };
      setQueue((prev) => {
        const updated = [...prev, newItem];
        if (!selectedQueueId) setSelectedQueueId(newItem.id);
        return updated;
      });
      if (useEditorStore.getState().batchGlobalSettings?.autoTranscribeOnUpload && backendAvailable) {
        enqueueImmediateTranscription([newItem.id]);
      }
    } catch (e) {
      console.error('Failed to link local file for batch:', e);
      setBatchNotice({ type: 'error', message: `Could not link local file: ${e.message || 'Unknown error'}` });
    }
  };

  // Handle Importing from Existing Projects Modal (hydrate full segments if projectsList contains lightweight summaries)
  const handleImportSelectedProjects = async () => {
    const projectsToQueue = projectsList.filter((p) => selectedProjectPickerIds.has(p.id));
    if (projectsToQueue.length > 0) {
      const hydrated = await Promise.all(
        projectsToQueue.map(async (p) => {
          if (Array.isArray(p.segments) && p.segments.length > 0) {
            return p;
          }
          if (p.id && Number(p.linesCount || 0) > 0) {
            try {
              const full = await getProjectById(p.id);
              if (full) return { ...p, ...full };
            } catch (_) {}
          }
          return p;
        })
      );
      await addProjectsToBatchQueue(hydrated);
      setSelectedProjectPickerIds(new Set());
      setIsProjectPickerOpen(false);
    }
  };

  // Toggle selection in project picker
  const toggleProjectSelection = (projectId) => {
    setSelectedProjectPickerIds((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) {
        next.delete(projectId);
      } else {
        next.add(projectId);
      }
      return next;
    });
  };

  const selectAllProjects = () => {
    const available = projectsList
      .filter((p) => !queue.some((q) => q.projectId === p.id))
      .map((p) => p.id);
    setSelectedProjectPickerIds(new Set(available));
  };

  const deselectAllProjects = () => {
    setSelectedProjectPickerIds(new Set());
  };

  const revokeItemExportBlobUrl = (item) => {
    if (item?.exportUrl && typeof item.exportUrl === 'string' && item.exportUrl.startsWith('blob:')) {
      try { URL.revokeObjectURL(item.exportUrl); } catch (_) {}
    }
  };

  const revokeItemVideoBlobUrl = (item) => {
    if (item?.ownsVideoBlobUrl && typeof item.videoUrl === 'string' && item.videoUrl.startsWith('blob:')) {
      try { URL.revokeObjectURL(item.videoUrl); } catch (_) {}
    }
  };

  // Remove item from queue
  const handleRemoveItem = (id) => {
    const currentList = getLiveQueue();
    if (isProcessing || isTranscribingOnly) {
      const active = currentList.find((item) => item.id === id);
      if (active && ['uploading', 'transcribing', 'chunking', 'rendering'].includes(active.status)) {
        return;
      }
    }
    transcribeQueueRef.current = transcribeQueueRef.current.filter((qId) => qId !== id);
    const targetItem = currentList.find((item) => item.id === id);
    revokeItemExportBlobUrl(targetItem);
    revokeItemVideoBlobUrl(targetItem);
    if (targetItem?.savedToBackend && !targetItem?.savedToCustomDir && !targetItem?.backendDeleted && targetItem?.exportFilename) {
      cleanupBackendExportFiles([targetItem.exportFilename]);
    }
    setQueue((prev) => {
      const updated = prev.filter((item) => item.id !== id);
      if (selectedQueueId === id) {
        setSelectedQueueId(updated.length > 0 ? updated[0].id : null);
      }
      return updated;
    });
  };

  // Clear completed items
  const handleClearCompleted = () => {
    const completedItems = getLiveQueue().filter((item) => item.status === 'completed');
    const filesToClean = [];
    completedItems.forEach((item) => {
      revokeItemExportBlobUrl(item);
      revokeItemVideoBlobUrl(item);
      if (item.savedToBackend && !item.savedToCustomDir && !item.backendDeleted && item.exportFilename) {
        filesToClean.push(item.exportFilename);
      }
    });
    if (filesToClean.length > 0) {
      cleanupBackendExportFiles(filesToClean);
    }
    setQueue((prev) => {
      const updated = prev.filter((item) => item.status !== 'completed');
      if (selectedQueueId && !updated.find((i) => i.id === selectedQueueId)) {
        setSelectedQueueId(updated.length > 0 ? updated[0].id : null);
      }
      return updated;
    });
  };

  // Clear all
  const handleClearAll = () => {
    if (isProcessing || isTranscribingOnly) return;
    transcribeQueueRef.current = [];
    const filesToClean = [];
    getLiveQueue().forEach((item) => {
      revokeItemExportBlobUrl(item);
      revokeItemVideoBlobUrl(item);
      if (item.savedToBackend && !item.savedToCustomDir && !item.backendDeleted && item.exportFilename) {
        filesToClean.push(item.exportFilename);
      }
    });
    if (filesToClean.length > 0) {
      cleanupBackendExportFiles(filesToClean);
    }
    setQueue([]);
    setSelectedQueueId(null);
  };

  // Retry item
  const handleRetryItem = (id) => {
    const targetItem = getLiveQueue().find((item) => item.id === id);
    revokeItemExportBlobUrl(targetItem);
    if (targetItem?.savedToBackend && !targetItem?.savedToCustomDir && !targetItem?.backendDeleted && targetItem?.exportFilename) {
      cleanupBackendExportFiles([targetItem.exportFilename]);
    }
    setQueue((prev) => prev.map((item) => {
      if (item.id === id) {
        return {
          ...item,
          status: 'pending',
          progress: 0,
          stageText: 'Pending',
          error: null,
          exportUrl: null,
          exportDownloadUrl: null,
          exportBlob: null,
          savedPath: null,
          savedToCustomDir: false,
          backendDeleted: false,
          savedToBackend: false
        };
      }
      return item;
    }));
  };

  // Robust Stop / Cancel Batch (stops both export and auto-transcribe workers)
  const handleCancelBatch = () => {
    isCancelledRef.current = true;
    overlayCancelledRef.current = true;
    isProcessingRef.current = false;
    transcribeQueueRef.current = [];
    
    // 1. Cancel active client canvas exporter if running
    if (clientExporterRef.current) {
      try {
        clientExporterRef.current.cancel();
      } catch (e) {
        console.warn('Client exporter cancel error:', e);
      }
      clientExporterRef.current = null;
    }
    videoSourceCache.clear();

    // 2. Clear render progress polling interval
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }

    // 3. Cancel active backend render or transcription job if any
    if (activeTranscribeAbortRef.current) {
      try {
        activeTranscribeAbortRef.current.abort();
      } catch (_) {}
      activeTranscribeAbortRef.current = null;
    }

    const activeItem = getLiveQueue().find((i) => i.jobId && ['uploading', 'transcribing', 'chunking', 'rendering'].includes(i.status));
    const activeJobId = activeItem?.jobId || activeJobIdRef.current;
    if (activeJobId) {
      fetch(`${BACKEND_URL}/api/render-cancel/${activeJobId}`, { method: 'POST' }).catch(() => {});
      activeJobIdRef.current = null;
    }

    // 4. Immediately reset all active & processing items back to clean status with zero freeze
    setQueue((prev) => prev.map((it) => {
      if (['uploading', 'transcribing', 'chunking', 'rendering'].includes(it.status)) {
        return { ...it, status: 'pending', stageText: 'Cancelled', progress: 0, transcribeStats: null };
      }
      return it;
    }));

    setIsProcessing(false);
    setIsTranscribingOnly(false);
    setIsPaused(false);
  };

  // Shared single-item transcription + chunking + cleanup + project sync helper
  const transcribeBatchItem = async (itemId, { standalone = false } = {}) => {
    const currentItem = getLiveQueue().find((it) => it.id === itemId);
    if (!currentItem) return null;

    const settings = useEditorStore.getState().batchGlobalSettings || globalSettings;
    const updateItemState = (patch) => {
      setQueue((prev) => prev.map((it) => (it.id === itemId ? { ...it, ...patch } : it)));
    };

    let backendFilename = currentItem.backendFilename || currentItem.videoFilename || currentItem.name;
    let uploadedToBackend = Boolean(currentItem.uploadedToBackend || currentItem.backendFilename || currentItem.linkedPath);

    const abortController = new AbortController();
    activeTranscribeAbortRef.current = abortController;

    try {
      if (currentItem.file instanceof File && !currentItem.linkedPath && !uploadedToBackend) {
        updateItemState({
          status: 'uploading',
          progress: standalone ? 4 : 2,
          stageText: 'Uploading video for transcription...',
          transcribeStats: null
        });

        const upData = await uploadVideoWithProgress(currentItem.file, {
          signal: abortController.signal,
          onProgress: ({ percent }) => {
            if (isCancelledRef.current) return;
            const mapped = standalone
              ? Math.round(percent * 0.15)
              : Math.round(percent * 0.08);
            updateItemState({
              status: 'uploading',
              progress: mapped,
              stageText: `Uploading video (${percent}%)...`
            });
          }
        });
        backendFilename = upData.video_filename;
        uploadedToBackend = true;
        updateItemState({
          backendFilename,
          videoFilename: backendFilename,
          uploadedToBackend: true
        });
      }

      if (isCancelledRef.current || abortController.signal.aborted) return null;

      const targetModel = settings.whisperModel || 'base';
      if (typeof ensureModelDownloaded === 'function') {
        await ensureModelDownloaded(targetModel, (dlState) => {
          if (isCancelledRef.current) return;
          const dlPct = Math.max(0, Math.min(100, Number(dlState?.percent) || 0));
          updateItemState({
            status: 'transcribing',
            progress: standalone ? (15 + Math.round(dlPct * 0.15)) : (8 + Math.round(dlPct * 0.06)),
            stageText: `Downloading Whisper '${targetModel}' (${dlPct}%)...`
          });
        });
      }

      if (isCancelledRef.current || abortController.signal.aborted) return null;

      updateItemState({
        status: 'transcribing',
        progress: standalone ? 18 : 12,
        stageText: `Preparing Whisper (${targetModel})...`,
        transcribeStats: {
          stage: 'extracting_audio',
          processedSeconds: 0,
          totalDuration: currentItem.duration || 0,
          etaSeconds: null,
          realtimeSpeed: null,
          language: null,
          languageProbability: null,
          latestLineText: '',
          modelName: targetModel
        }
      });

      const transData = await runAsyncTranscription({
        videoFilename: backendFilename,
        linkedPath: currentItem.linkedPath || null,
        modelName: targetModel,
        language: settings.language === 'auto' ? null : settings.language,
        maxWordsPerSegment: settings.maxWordsPerLine || 3,
        removePunctuation: settings.removePunctuation,
        signal: abortController.signal,
        onProgress: (snap) => {
          if (isCancelledRef.current) return;
          const rawPct = Math.max(0, Math.min(100, Number(snap.percent || 0)));
          const mappedPct = standalone
            ? Math.min(92, 18 + Math.round(rawPct * 0.72))
            : Math.min(42, 12 + Math.round(rawPct * 0.28));
          const lastLn = Array.isArray(snap.recentLines) && snap.recentLines.length > 0
            ? snap.recentLines[snap.recentLines.length - 1]
            : null;
          const stageMsg = snap.stage === 'transcribing' && snap.totalDuration > 0
            ? `Whisper (${targetModel}) • ${formatDurationClock(snap.processedSeconds)} / ${formatDurationClock(snap.totalDuration)}`
            : (snap.stageLabel || `Transcribing audio (${targetModel})...`);

          updateItemState({
            status: 'transcribing',
            progress: mappedPct,
            stageText: stageMsg,
            transcribeStats: {
              stage: snap.stage,
              processedSeconds: snap.processedSeconds || 0,
              totalDuration: snap.totalDuration || currentItem.duration || 0,
              etaSeconds: snap.etaSeconds,
              realtimeSpeed: snap.realtimeSpeed,
              language: snap.language,
              languageProbability: snap.languageProbability,
              device: snap.device,
              latestLineText: lastLn?.text || '',
              latestLineStart: lastLn?.start ?? null,
              modelName: snap.modelName || targetModel
            }
          });
        }
      });

      const rawSegments = transData.segments || [];
      const transDuration = transData.duration || currentItem.duration || 10;

      if (isCancelledRef.current || abortController.signal.aborted) return null;

      updateItemState({
        status: 'chunking',
        progress: standalone ? 94 : 44,
        stageText: 'Chunking words & applying cleanup rules...',
        transcribeStats: null
      });

      const latestPreChunkItem = getLiveQueue().find((it) => it.id === itemId) || currentItem;
      const itemHasClipEdits = isTimelineEdited(
        latestPreChunkItem.videoClips,
        latestPreChunkItem.sourceDuration || transDuration
      );
      const projectedRawSegments = itemHasClipEdits
        ? projectSourceSegmentsToTimeline(rawSegments, latestPreChunkItem.videoClips)
        : rawSegments;
      const effectiveDuration = itemHasClipEdits
        ? getEditedDuration(latestPreChunkItem.videoClips, latestPreChunkItem.sourceDuration || transDuration)
        : transDuration;

      const allWords = extractAllWords(projectedRawSegments, settings.removePunctuation);
      let styledSegments = chunkWordsIntoSegments(
        allWords,
        settings.maxWordsPerLine || 3,
        1.0,
        settings.removePunctuation
      );

      const activeCleanupRules = (useEditorStore.getState().cleanupRules || []).filter((r) => r.enabled);
      if (settings.applyCleanupRules !== false && activeCleanupRules.length > 0) {
        styledSegments = applyCleanupRulesToSegments(styledSegments, activeCleanupRules).segments;
      }

      if (settings.autoEmojiEnabled) {
        styledSegments = autoAssignEmojis(styledSegments, { customDictionary });
      }
      if (settings.autoEmphasisEnabled) {
        styledSegments = autoApplyEmphasis(styledSegments, { customKeywords: customEmphasisKeywords });
      }

      const latestItem = getLiveQueue().find((it) => it.id === itemId) || latestPreChunkItem;
      const finalStyle = getEffectiveStyleForItem(latestItem, settings);

      if (latestItem.projectId) {
        syncBatchItemToProject(latestItem.projectId, {
          segments: styledSegments,
          style: finalStyle,
          activePresetId: latestItem.presetId || settings.presetId,
          ...(latestItem.motionDirection !== undefined ? { motionDirection: latestItem.motionDirection } : {}),
          videoFilename: uploadedToBackend ? backendFilename : null,
          width: latestItem.width,
          height: latestItem.height,
          fps: latestItem.fps,
          duration: effectiveDuration,
          thumbnailUrl: latestItem.thumbnail,
          captionSnippet: styledSegments[0]?.text || ''
        });
      }

      updateItemState({
        status: standalone ? 'pending' : 'chunking',
        progress: standalone ? 0 : 45,
        stageText: `Captioned (${styledSegments.length} blocks) — Ready to preview & export`,
        segments: styledSegments,
        duration: effectiveDuration,
        sourceDuration: latestItem.sourceDuration || transDuration,
        backendFilename,
        videoFilename: backendFilename,
        uploadedToBackend,
        transcribeStats: null,
        error: null
      });

      return {
        styledSegments,
        transDuration: effectiveDuration,
        backendFilename,
        uploadedToBackend
      };
    } catch (err) {
      if (err?.name === 'AbortError' || isCancelledRef.current) {
        return null;
      }
      throw err;
    } finally {
      if (activeTranscribeAbortRef.current === abortController) {
        activeTranscribeAbortRef.current = null;
      }
    }
  };

  // Sequential background auto-transcription worker (runs immediately on upload/link when enabled or on Transcribe All)
  const runTranscribeQueueWorker = async () => {
    if (isTranscribeWorkerRunningRef.current || isProcessingRef.current) return;
    isTranscribeWorkerRunningRef.current = true;
    isCancelledRef.current = false;
    setIsTranscribingOnly(true);

    try {
      while (transcribeQueueRef.current.length > 0) {
        if (isCancelledRef.current || isProcessingRef.current) break;
        const nextId = transcribeQueueRef.current.shift();
        const item = getLiveQueue().find((it) => it.id === nextId);
        if (!item || (item.segments && item.segments.length > 0) || item.status === 'completed') {
          continue;
        }
        try {
          await transcribeBatchItem(nextId, { standalone: true });
        } catch (err) {
          if (isCancelledRef.current) break;
          console.error(`Auto-transcribe error for ${item.name}:`, err);
          setQueue((prev) => prev.map((it) => (
            it.id === nextId
              ? { ...it, status: 'pending', progress: 0, stageText: `Transcribe failed: ${err.message || 'Error'}`, error: err.message || 'Transcription failed' }
              : it
          )));
        }
      }
    } finally {
      isTranscribeWorkerRunningRef.current = false;
      setIsTranscribingOnly(false);
    }
  };

  const enqueueImmediateTranscription = (itemIds = []) => {
    const validIds = (Array.isArray(itemIds) ? itemIds : []).filter(Boolean);
    if (validIds.length === 0) return;
    for (const id of validIds) {
      if (!transcribeQueueRef.current.includes(id)) {
        transcribeQueueRef.current.push(id);
      }
    }
    runTranscribeQueueWorker();
  };

  const handleTranscribeAllOnly = () => {
    if (isProcessing || !backendAvailable) return;
    const untranscribedIds = getLiveQueue()
      .filter((it) => it.status !== 'completed' && (!it.segments || it.segments.length === 0))
      .map((it) => it.id);
    if (untranscribedIds.length === 0) {
      setBatchNotice({ type: 'info', message: 'All queued videos already have captions ready for preview.' });
      return;
    }
    setBatchNotice(null);
    enqueueImmediateTranscription(untranscribedIds);
  };

  // Start Batch Execution Pipeline
  const startBatchProcessing = async () => {
    const startQueue = getLiveQueue();
    if (startQueue.length === 0 || isProcessing || isTranscribingOnly || isTranscribeWorkerRunningRef.current) return;
    setBatchNotice(null);
    transcribeQueueRef.current = [];
    isProcessingRef.current = true;
    setIsProcessing(true);
    setIsPaused(false);
    isCancelledRef.current = false;
    overlayCancelledRef.current = false;
    isPausedRef.current = false;

    const usedOutputFilenames = new Set();
    const pendingItemIds = startQueue
      .filter((it) => it && it.status !== 'completed')
      .map((it) => it.id);

    try {
    for (const itemId of pendingItemIds) {
      if (isCancelledRef.current) break;

      // Handle pause
      while (isPausedRef.current && !isCancelledRef.current) {
        await new Promise((r) => setTimeout(r, 400));
      }
      if (isCancelledRef.current) break;

      const item = getLiveQueue().find((it) => it.id === itemId);
      if (!item || item.status === 'completed') continue;

      setSelectedQueueId(itemId);

      const updateItemState = (patch) => {
        setQueue((prev) => prev.map((it) => (it.id === itemId ? { ...it, ...patch } : it)));
      };

      const activeGlobalSettings = useEditorStore.getState().batchGlobalSettings || globalSettings;

      try {
        let styledSegments = item.segments && item.segments.length > 0 ? item.segments : null;
        const itemHasClipEdits = isTimelineEdited(item.videoClips, item.sourceDuration || item.duration);
        const itemSerializedClips = itemHasClipEdits
          ? item.videoClips.map(({ sourceStart, sourceEnd }) => ({ sourceStart, sourceEnd }))
          : null;
        let transDuration = itemHasClipEdits
          ? getEditedDuration(item.videoClips, item.sourceDuration || item.duration)
          : (item.duration || 10);
        let backendFilename = item.backendFilename || item.videoFilename || item.name;
        let uploadedToBackend = Boolean(item.uploadedToBackend || item.backendFilename || item.linkedPath);

        // STEP 1 & 2: Transcribe only if not already captioned from project / immediate transcription
        if (!styledSegments || styledSegments.length === 0) {
          const tRes = await transcribeBatchItem(itemId, { standalone: false });
          if (isCancelledRef.current || !tRes) break;
          styledSegments = tRes.styledSegments;
          transDuration = tRes.transDuration;
          backendFilename = tRes.backendFilename;
          uploadedToBackend = tRes.uploadedToBackend;
        } else if (activeGlobalSettings.engineType !== 'client_canvas' && item.file instanceof File && !item.linkedPath && !uploadedToBackend) {
          updateItemState({
            status: 'uploading',
            progress: 12,
            stageText: 'Uploading source video for backend render...'
          });
          const formData = new FormData();
          formData.append('file', item.file);
          const uploadRes = await fetch(`${BACKEND_URL}/api/upload-video`, {
            method: 'POST',
            body: formData
          });
          if (!uploadRes.ok) {
            const errData = await uploadRes.json().catch(() => ({}));
            throw new Error(errData.detail || 'Failed to upload video file');
          }
          const upData = await uploadRes.json();
          backendFilename = upData.video_filename;
          uploadedToBackend = true;
          updateItemState({
            backendFilename,
            videoFilename: backendFilename,
            uploadedToBackend: true
          });
        }

        if (isCancelledRef.current) break;

        const latestItem = getLiveQueue().find((it) => it.id === itemId) || item;
        const finalStyle = getEffectiveStyleForItem(latestItem, activeGlobalSettings);

        // Sync generated styled segments & metadata directly to the saved project record
        if (latestItem.projectId) {
          syncBatchItemToProject(latestItem.projectId, {
            segments: styledSegments,
            style: finalStyle,
            activePresetId: latestItem.presetId || activeGlobalSettings.presetId,
            ...(latestItem.motionDirection !== undefined ? { motionDirection: latestItem.motionDirection } : {}),
            videoFilename: uploadedToBackend ? backendFilename : null,
            width: latestItem.width,
            height: latestItem.height,
            fps: latestItem.fps,
            duration: transDuration,
            thumbnailUrl: latestItem.thumbnail,
            captionSnippet: styledSegments[0]?.text || ''
          });
        }

        // STEP 4: Determine Dimensions & Target Format (even dimensions required by H.264/libx264)
        let exportW = latestItem.width || 1080;
        let exportH = latestItem.height || 1920;

        if (activeGlobalSettings.resolution !== 'original') {
          const parts = activeGlobalSettings.resolution.split('x').map(Number);
          if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
            exportW = parts[0];
            exportH = parts[1];
          }
        }
        exportW = Math.max(2, (Math.round(exportW) || 1080) & ~1);
        exportH = Math.max(2, (Math.round(exportH) || 1920) & ~1);

        let baseCandidate = latestItem.originalFilename || (latestItem.file && latestItem.file.name) || (latestItem.linkedPath && latestItem.linkedPath.split(/[/\\]/).pop());
        if (!baseCandidate || isTempOrGeneratedName(baseCandidate)) {
          baseCandidate = (!isTempOrGeneratedName(latestItem.projectTitle) && latestItem.projectTitle) ? latestItem.projectTitle : (!isTempOrGeneratedName(latestItem.name) ? latestItem.name : 'video');
        }
        let cleanBase = baseCandidate.replace(/\.[^/.]+$/, '').replace(/[/\\?%*:|"<>]/g, '').trim() || 'video';
        cleanBase = cleanBase.replace(/_captioned$/i, '');
        const presetClean = (latestItem.presetId || activeGlobalSettings.presetId || 'default').toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
        const rawPattern = activeGlobalSettings.filenamePattern || '{name}_captioned';
        const nameWithPattern = rawPattern.replace('{name}', cleanBase).replace('{preset}', presetClean);
        let finalOutputFilename = `${nameWithPattern}.mp4`;
        if (usedOutputFilenames.has(finalOutputFilename.toLowerCase())) {
          let dupIdx = 1;
          while (usedOutputFilenames.has(`${nameWithPattern}_${dupIdx}.mp4`.toLowerCase())) {
            dupIdx++;
          }
          finalOutputFilename = `${nameWithPattern}_${dupIdx}.mp4`;
        }
        usedOutputFilenames.add(finalOutputFilename.toLowerCase());

        // Determine frame rate
        let fpsToUse = 30;
        if (activeGlobalSettings.targetFps === 'source') {
          fpsToUse = latestItem.fps || 30;
        } else if (activeGlobalSettings.targetFps === '60') {
          fpsToUse = 60;
        } else if (activeGlobalSettings.targetFps === '30') {
          fpsToUse = 30;
        } else {
          fpsToUse = Number(activeGlobalSettings.targetFps) || 30;
        }

        // STEP 5: Render Video (Hybrid Studio Overlay | Client Canvas | Backend ASS / DOM)
        const itemNeedsCanvas = itemRequiresCanvasEngine(latestItem, finalStyle);
        let resolvedEngine = (activeGlobalSettings.engineType === 'hybrid' && !backendAvailable)
          ? 'client_canvas'
          : (activeGlobalSettings.engineType || 'hybrid');
        if (itemNeedsCanvas && (resolvedEngine === 'ass' || resolvedEngine === 'dom')) {
          resolvedEngine = backendAvailable ? 'hybrid' : 'client_canvas';
        }

        updateItemState({
          status: 'rendering',
          progress: 50,
          stageText: resolvedEngine === 'hybrid'
            ? 'Step 1/2: Generating transparent previewer caption track (WebM alpha)...'
            : 'Encoding frames with 100% Canvas DOM Parity...'
        });

        let exportBlobUrl = null;
        let exportDownloadUrl = null;
        let exportedBlobData = null;
        let savedExportFilename = finalOutputFilename;
        let savedToBackend = false;
        let savedPath = null;
        let savedToCustomDir = false;

        const outputDir = (activeGlobalSettings.outputDir || '').trim();
        const autoCleanup = activeGlobalSettings.autoCleanupBackendExports !== false;
        const autoDownload = Boolean(activeGlobalSettings.autoDownloadOnComplete);

        const sanitizedFinalStyle = sanitizeStyle(finalStyle);
        const itemIsAudioOnly = Boolean(
          (latestItem.file && latestItem.file.type && latestItem.file.type.startsWith('audio/')) ||
          /\.(wav|mp3|m4a|aac|flac|ogg)$/i.test(latestItem.name || latestItem.linkedPath || '')
        );

        if (resolvedEngine === 'hybrid') {
          overlayCancelledRef.current = false;
          if (sanitizedFinalStyle.fontFamily) {
            await ensureFontLoaded(
              sanitizedFinalStyle.fontFamily,
              sanitizedFinalStyle.fontWeight || '900',
              sanitizedFinalStyle.fontStyle || 'normal'
            ).catch(() => {});
          }
          if (itemNeedsCanvas) {
            await ensureFontPackLoaded(sanitizedFinalStyle).catch(() => {});
          }
          if (latestItem.motionDirection) {
            await ensureMotionDirectionFontsLoaded(latestItem.motionDirection).catch(() => {});
          }
          const overlayBlob = await exportTransparentCaptionTrack({
            width: exportW,
            height: exportH,
            fps: fpsToUse,
            duration: transDuration,
            segments: styledSegments,
            style: sanitizedFinalStyle,
            motionDirection: latestItem.motionDirection || null,
            customDictionary,
            customEmphasisKeywords,
            isAudioOnly: itemIsAudioOnly,
            onProgress: (stats) => {
              if (isCancelledRef.current) return;
              const scaledPct = 50 + Math.round(((stats.percent || 0) / 100) * 22);
              updateItemState({
                progress: Math.min(72, scaledPct),
                stageText: `Step 1/2 [Caption Track]: Frame ${stats.currentFrame}/${stats.totalFrames}`
              });
            },
            isCancelledRef: overlayCancelledRef
          });

          if (isCancelledRef.current || overlayCancelledRef.current) break;

          updateItemState({
            progress: 73,
            stageText: 'Step 2/2: Compositing captions onto native video (Hardware NVENC)...'
          });

          const formData = new FormData();
          formData.append('file', overlayBlob, 'captions_overlay.webm');
          formData.append('video_filename', backendFilename);
          if (latestItem.linkedPath) {
            formData.append('linked_path', latestItem.linkedPath);
          }
          formData.append('output_filename', finalOutputFilename);
          if (outputDir) {
            formData.append('output_dir', outputDir);
          }
          formData.append('width', String(exportW));
          formData.append('height', String(exportH));
          formData.append('fps', String(fpsToUse));
          formData.append('encoder_mode', activeGlobalSettings.encoderMode || 'gpu_nvenc');
          formData.append('video_quality', activeGlobalSettings.videoQuality || 'crf18');
          formData.append('brightness', String((latestItem.brightness ?? 100) / 100));
          formData.append('contrast', String((latestItem.contrast ?? 100) / 100));
          formData.append('video_duration', String(transDuration));
          if (latestItem.motionDirection) {
            formData.append('motion_direction', JSON.stringify(latestItem.motionDirection));
          }
          if (itemSerializedClips) {
            formData.append('video_clips', JSON.stringify(itemSerializedClips));
          }

          const renderRes = await fetch(`${BACKEND_URL}/api/render-hybrid`, {
            method: 'POST',
            body: formData
          });
          if (!renderRes.ok) {
            const errData = await renderRes.json().catch(() => ({}));
            throw new Error(errData.detail || 'Failed to start Hybrid Studio render job');
          }

          const renderData = await renderRes.json();
          const jobId = renderData.job_id;
          activeJobIdRef.current = jobId;
          updateItemState({ jobId });

          const renderResult = await new Promise((resolve, reject) => {
            pollIntervalRef.current = setInterval(async () => {
              try {
                if (isCancelledRef.current) {
                  if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
                  pollIntervalRef.current = null;
                  fetch(`${BACKEND_URL}/api/render-cancel/${jobId}`, { method: 'POST' }).catch(() => {});
                  reject(new Error('Batch cancelled by user'));
                  return;
                }
                const pRes = await fetch(`${BACKEND_URL}/api/render-progress/${jobId}`);
                if (pRes.ok) {
                  const pData = await pRes.json();
                  if (pData.status === 'cancelled') {
                    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
                    pollIntervalRef.current = null;
                    reject(new Error('Rendering cancelled'));
                    return;
                  }
                  if (pData.status === 'error') {
                    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
                    pollIntervalRef.current = null;
                    reject(new Error(pData.error || 'Hybrid rendering failed'));
                    return;
                  }
                  const rawPercent = Math.max(0, Math.min(100, typeof pData.percent === 'number' ? pData.percent : 0));
                  const combinedPct = 73 + Math.round((rawPercent / 100) * 26);
                  const curF = pData.current_frame ?? 0;
                  const totF = pData.total_frames ?? 0;
                  const fpsV = pData.fps ?? 0;
                  updateItemState({
                    progress: Math.min(99, combinedPct),
                    stageText: totF > 0
                      ? `Step 2/2 [NVENC]: Frame ${curF}/${totF}${fpsV > 0 ? ` (${fpsV} FPS)` : ''}`
                      : (pData.message || `Compositing (${rawPercent}%)`)
                  });
                  if (pData.status === 'done') {
                    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
                    pollIntervalRef.current = null;
                    resolve(pData);
                  }
                }
              } catch (pollErr) {
                console.warn('Hybrid batch render polling error:', pollErr);
              }
            }, 350);
          });

          activeJobIdRef.current = null;
          const returnedUrl = renderResult?.download_url || renderData?.download_url || '';
          savedPath = renderResult?.saved_path || renderData?.saved_path || null;
          savedToCustomDir = Boolean(renderResult?.saved_to_custom_dir ?? renderData?.saved_to_custom_dir ?? outputDir);
          const urlFilename = (!savedToCustomDir && returnedUrl) ? decodeURIComponent(returnedUrl.split('/').pop() || '') : '';
          savedExportFilename = renderResult?.export_filename || renderData?.export_filename || urlFilename || finalOutputFilename;
          savedToBackend = !savedToCustomDir;
          exportDownloadUrl = savedToCustomDir
            ? (returnedUrl ? `${BACKEND_URL}${returnedUrl}` : '')
            : `${BACKEND_URL}/static/exports/${encodeURIComponent(savedExportFilename)}`;
          exportBlobUrl = exportDownloadUrl;

        } else if (resolvedEngine === 'client_canvas') {
          const clientQuality = activeGlobalSettings.videoQuality === 'crf18'
            ? 'very_high'
            : (activeGlobalSettings.videoQuality === 'crf26' ? 'medium' : 'high');

          const targetDuration = transDuration;
          const exporter = new ClientSceneExporter({
            width: exportW,
            height: exportH,
            fps: fpsToUse,
            format: 'mp4',
            quality: clientQuality
          });
          clientExporterRef.current = exporter;

          let tempObjectUrl = null;
          const effectiveUrl = (item.linkedPath ? getStreamUrl(item.linkedPath) : '')
            || item.videoUrl
            || (item.file ? (tempObjectUrl = URL.createObjectURL(item.file)) : `${BACKEND_URL}/static/uploads/${encodeURIComponent(backendFilename)}`);

          let renderedBlob;
          try {
            renderedBlob = await exporter.exportVideo({
              videoFile: item.file || null,
              videoUrl: effectiveUrl,
              duration: targetDuration,
              sourceDuration: item.sourceDuration || item.duration || 10,
              videoClips: itemHasClipEdits ? item.videoClips : null,
              segments: styledSegments,
              style: finalStyle,
              motionDirection: latestItem.motionDirection || null,
              customDictionary,
              customEmphasisKeywords,
              brightness: item.brightness ?? 100,
              contrast: item.contrast ?? 100,
              isAudioOnly: false,
              onProgress: (stats) => {
                if (isCancelledRef.current) return;
                const rawPct = stats.percent || 0;
                const scaledPct = 50 + Math.round((rawPct / 100) * 48);
                updateItemState({
                  progress: Math.min(99, scaledPct),
                  stageText: `Encoding frame ${stats.currentFrame}/${stats.totalFrames} (${stats.fps || 0} FPS)`
                });
              }
            });
          } finally {
            clientExporterRef.current = null;
            if (tempObjectUrl) {
              try { URL.revokeObjectURL(tempObjectUrl); } catch (_) {}
            }
          }

          if (isCancelledRef.current) break;

          revokeItemExportBlobUrl(item);

          if (outputDir && backendAvailable) {
            try {
              const formData = new FormData();
              formData.append('file', renderedBlob, finalOutputFilename);
              formData.append('filename', finalOutputFilename);
              formData.append('output_dir', outputDir);
              const saveRes = await fetch(`${BACKEND_URL}/api/batch/save-export`, {
                method: 'POST',
                body: formData
              });
              if (saveRes.ok) {
                const saveData = await saveRes.json();
                if (saveData.filename) {
                  savedExportFilename = saveData.filename;
                }
                savedPath = saveData.saved_path || null;
                savedToCustomDir = Boolean(saveData.saved_to_custom_dir);
                savedToBackend = !savedToCustomDir;
                exportDownloadUrl = saveData.download_url ? `${BACKEND_URL}${saveData.download_url}` : '';
                exportBlobUrl = exportDownloadUrl;
                exportedBlobData = null;
              } else {
                exportBlobUrl = URL.createObjectURL(renderedBlob);
                exportDownloadUrl = exportBlobUrl;
                exportedBlobData = renderedBlob;
              }
            } catch (saveErr) {
              console.warn('Failed to write client export directly to output folder:', saveErr);
              exportBlobUrl = URL.createObjectURL(renderedBlob);
              exportDownloadUrl = exportBlobUrl;
              exportedBlobData = renderedBlob;
            }
          } else {
            // Keep rendered MP4 purely in browser memory until user downloads or requests ZIP (0 bytes in backend/storage/exports)
            exportBlobUrl = URL.createObjectURL(renderedBlob);
            exportDownloadUrl = exportBlobUrl;
            exportedBlobData = renderedBlob;
            savedToBackend = false;
            savedToCustomDir = false;
          }

        } else {
          // Backend FFmpeg ASS / DOM fallback
          const measured = await measureAllSegmentsLayout(styledSegments, finalStyle, exportW, exportH);
          const measuredSegments = (measured && (measured.segments || measured.measuredSegments)) ? (measured.segments || measured.measuredSegments) : styledSegments;
          const previewMetrics = (measured && (measured.preview_metrics || measured.previewMetrics)) ? (measured.preview_metrics || measured.previewMetrics) : null;

          const renderPayload = {
            video_filename: backendFilename,
            linked_path: item.linkedPath || null,
            segments: measuredSegments,
            style: finalStyle,
            width: exportW,
            height: exportH,
            video_duration: transDuration,
            encoder_mode: activeGlobalSettings.encoderMode || 'gpu_nvenc',
            engine_type: activeGlobalSettings.engineType === 'dom' ? 'dom' : 'ass',
            preview_metrics: previewMetrics,
            output_filename: finalOutputFilename,
            output_dir: outputDir || null,
            fps: fpsToUse,
            video_quality: activeGlobalSettings.videoQuality || 'crf18',
            brightness: (item.brightness ?? 100) / 100,
            contrast: (item.contrast ?? 100) / 100,
            ...(itemSerializedClips ? { video_clips: itemSerializedClips } : {})
          };

          const renderRes = await fetch(`${BACKEND_URL}/api/render`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(renderPayload)
          });

          if (!renderRes.ok) {
            const errData = await renderRes.json().catch(() => ({}));
            throw new Error(errData.detail || 'Failed to start video rendering job');
          }

          const renderData = await renderRes.json();
          const jobId = renderData.job_id;
          activeJobIdRef.current = jobId;
          updateItemState({ jobId });

          // Poll render progress until completion
          const renderResult = await new Promise((resolve, reject) => {
            pollIntervalRef.current = setInterval(async () => {
              try {
                if (isCancelledRef.current) {
                  if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
                  pollIntervalRef.current = null;
                  fetch(`${BACKEND_URL}/api/render-cancel/${jobId}`, { method: 'POST' }).catch(() => {});
                  reject(new Error('Batch cancelled by user'));
                  return;
                }

                const pRes = await fetch(`${BACKEND_URL}/api/render-progress/${jobId}`);
                if (pRes.ok) {
                  const pData = await pRes.json();
                  if (pData.status === 'cancelled') {
                    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
                    pollIntervalRef.current = null;
                    reject(new Error('Rendering cancelled'));
                    return;
                  }
                  if (pData.status === 'error') {
                    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
                    pollIntervalRef.current = null;
                    reject(new Error(pData.error || 'Video rendering failed'));
                    return;
                  }

                  const rawPercent = Math.max(0, Math.min(100, typeof pData.percent === 'number' ? pData.percent : 0));
                  const combinedPct = 50 + Math.round((rawPercent / 100) * 48);

                  const curF = pData.current_frame ?? pData.render_details?.current_frame ?? 0;
                  const totF = pData.total_frames ?? pData.render_details?.total_frames ?? 0;
                  const fpsV = pData.fps ?? pData.render_details?.fps ?? 0;

                  updateItemState({
                    progress: Math.min(99, combinedPct),
                    stageText: totF > 0
                      ? `Rendering frame ${curF}/${totF}${fpsV > 0 ? ` (${fpsV} FPS)` : ''}`
                      : (pData.message || `Rendering (${rawPercent}%)`)
                  });

                  if (pData.status === 'done') {
                    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
                    pollIntervalRef.current = null;
                    resolve(pData);
                  }
                }
              } catch (pollErr) {
                console.warn('Batch render polling error:', pollErr);
              }
            }, 350);
          });

          activeJobIdRef.current = null;
          const returnedUrl = renderResult?.download_url || renderData?.download_url || '';
          savedPath = renderResult?.saved_path || renderData?.saved_path || null;
          savedToCustomDir = Boolean(renderResult?.saved_to_custom_dir ?? renderData?.saved_to_custom_dir ?? outputDir);
          const urlFilename = (!savedToCustomDir && returnedUrl) ? decodeURIComponent(returnedUrl.split('/').pop() || '') : '';
          savedExportFilename = renderResult?.export_filename || renderData?.export_filename || urlFilename || finalOutputFilename;
          savedToBackend = !savedToCustomDir;
          exportDownloadUrl = savedToCustomDir
            ? (returnedUrl ? `${BACKEND_URL}${returnedUrl}` : '')
            : `${BACKEND_URL}/static/exports/${encodeURIComponent(savedExportFilename)}`;
          exportBlobUrl = exportDownloadUrl;
        }

        if (isCancelledRef.current) break;

        // Mark item completed
        const completedPatch = {
          status: 'completed',
          progress: 100,
          stageText: savedToCustomDir ? 'Saved to output folder!' : 'Export Complete!',
          exportUrl: exportBlobUrl,
          exportDownloadUrl: exportDownloadUrl,
          exportBlob: exportedBlobData,
          exportFilename: savedExportFilename,
          savedPath,
          savedToCustomDir,
          savedToBackend,
          backendDeleted: false,
          segments: styledSegments
        };
        updateItemState(completedPatch);

        if (!savedToCustomDir && autoDownload) {
          await handleDownloadItem({ ...latestItem, ...completedPatch }, { deleteAfter: autoCleanup });
        }

      } catch (err) {
        if (isCancelledRef.current || err.message?.toLowerCase().includes('cancel')) {
          updateItemState({
            status: 'pending',
            stageText: 'Cancelled',
            progress: 0
          });
        } else {
          console.error(`Error processing batch item ${item.name}:`, err);
          updateItemState({
            status: 'error',
            stageText: 'Failed',
            error: err.message || 'Unknown error during batch export'
          });
        }
      }
    }
    } finally {
      isProcessingRef.current = false;
      setIsProcessing(false);
      setIsPaused(false);
      fetchStorageStats();
    }
  };

  // Download Individual Video File (or open directly if saved to a custom folder)
  const handleDownloadItem = async (item, options = {}) => {
    if (!item) return;
    try {
      if (item.savedToCustomDir && item.savedPath) {
        await openLocalFolder(globalSettings.outputDir, item.savedPath);
        return;
      }

      const cleanFname = (item.exportFilename || item.name.replace(/\.[^/.]+$/, '') + '_captioned.mp4').replace(/[/\\?%*:|"<>]/g, '');
      if (item.exportUrl && item.exportUrl.startsWith('blob:')) {
        const a = document.createElement('a');
        a.href = item.exportUrl;
        a.download = cleanFname;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }

      if (item.backendDeleted) {
        const msg = `"${cleanFname}" was already downloaded and its temporary backend copy was freed. Click Retry to re-export if needed.`;
        setBatchNotice({ type: 'info', message: msg });
        if (typeof showStudioToast === 'function') showStudioToast(msg, { type: 'info' });
        return;
      }

      const liveSettings = useEditorStore.getState().batchGlobalSettings || globalSettings;
      const shouldDelete = options.deleteAfter ?? (
        liveSettings.autoCleanupBackendExports !== false
        && Boolean(item.savedToBackend)
        && !item.savedToCustomDir
      );
      const downloadUrl = `${BACKEND_URL}/api/download/${encodeURIComponent(cleanFname)}${shouldDelete ? '?delete_after=1' : ''}`;
      const res = await fetch(downloadUrl);
      if (!res.ok) {
        throw new Error(`File "${cleanFname}" is not available on backend disk (${res.status})`);
      }
      const blob = await res.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = cleanFname;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 10000);

      if (shouldDelete) {
        setQueue((prev) => prev.map((it) => (
          it.id === item.id
            ? { ...it, backendDeleted: true, savedToBackend: false, stageText: 'Downloaded (backend copy freed)' }
            : it
        )));
        setTimeout(() => fetchStorageStats(), 400);
      }
    } catch (e) {
      console.error('Failed to download video file:', e);
      const msg = `Could not download video: ${e.message}`;
      setBatchNotice({ type: 'error', message: msg });
      if (typeof showStudioToast === 'function') showStudioToast(msg, { type: 'error' });
    }
  };

  // Download All as ZIP Archive
  const handleDownloadAllZip = async () => {
    const completed = getLiveQueue().filter((i) => i.status === 'completed');
    if (completed.length === 0) return;

    setBatchNotice(null);
    setIsZipping(true);
    const tempUploadedFilenames = [];
    const backendExportFilenames = [];
    const customFilePaths = [];
    const includedItemIds = [];

    try {
      const filenames = [];

      // Collect existing custom-folder paths, backend filenames, or upload client blobs temporarily to zip
      for (const item of completed) {
        if (item.savedToCustomDir && item.savedPath) {
          customFilePaths.push(item.savedPath);
          includedItemIds.push(item.id);
          continue;
        }
        if (item.backendDeleted && !(item.exportBlob || (item.exportUrl && item.exportUrl.startsWith('blob:')))) {
          continue;
        }

        let resolvedExportFilename = item.exportFilename || null;

        if (!item.savedToBackend) {
          let blobToSave = item.exportBlob;
          if (!blobToSave && item.exportUrl && item.exportUrl.startsWith('blob:')) {
            try {
              const bRes = await fetch(item.exportUrl);
              if (bRes.ok) {
                blobToSave = await bRes.blob();
              }
            } catch (_) {}
          }
          if (blobToSave && resolvedExportFilename) {
            try {
              const formData = new FormData();
              formData.append('file', blobToSave, resolvedExportFilename);
              formData.append('filename', resolvedExportFilename);
              const saveRes = await fetch(`${BACKEND_URL}/api/batch/save-export`, {
                method: 'POST',
                body: formData
              });
              if (saveRes.ok) {
                const saveData = await saveRes.json();
                if (saveData.filename) {
                  resolvedExportFilename = saveData.filename;
                }
                tempUploadedFilenames.push(resolvedExportFilename);
              }
            } catch (_) {}
          }
        }

        const targetName = (resolvedExportFilename && !isTempOrGeneratedName(resolvedExportFilename))
          ? resolvedExportFilename
          : (() => {
              const candidate = (!isTempOrGeneratedName(item.originalFilename) && item.originalFilename)
                || (item.file && !isTempOrGeneratedName(item.file.name) && item.file.name)
                || (item.linkedPath && !isTempOrGeneratedName(item.linkedPath.split(/[/\\]/).pop()) && item.linkedPath.split(/[/\\]/).pop())
                || (!isTempOrGeneratedName(item.projectTitle) ? item.projectTitle : null)
                || (!isTempOrGeneratedName(item.name) ? item.name : 'video');
              let clean = candidate.replace(/\.[^/.]+$/, '').replace(/[/\\?%*:|"<>]/g, '').trim() || 'video';
              clean = clean.replace(/_captioned$/i, '');
              return `${clean}_captioned.mp4`;
            })();

        filenames.push(targetName);
        if (item.savedToBackend && !item.savedToCustomDir) {
          backendExportFilenames.push(targetName);
          includedItemIds.push(item.id);
        }
      }

      if (filenames.length === 0 && customFilePaths.length === 0) {
        throw new Error('No export files remain on disk to zip (already downloaded and freed).');
      }

      const res = await fetch(`${BACKEND_URL}/api/batch/zip-exports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filenames,
          file_paths: customFilePaths,
          zip_name: `AutoCaption_Batch_${Date.now()}.zip`
        })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || 'Failed to generate batch ZIP archive');
      }

      const data = await res.json();
      if (data.zip_filename) {
        const zipDownloadUrl = `${BACKEND_URL}/api/download/${encodeURIComponent(data.zip_filename)}?delete_after=1`;
        const zipRes = await fetch(zipDownloadUrl);
        if (!zipRes.ok) {
          throw new Error(`ZIP download failed with status ${zipRes.status}`);
        }
        const blob = await zipRes.blob();
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = data.zip_filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => window.URL.revokeObjectURL(blobUrl), 10000);

        const liveSettings = useEditorStore.getState().batchGlobalSettings || globalSettings;
        const autoClean = liveSettings.autoCleanupBackendExports !== false;
        const toCleanup = autoClean
          ? [...tempUploadedFilenames, ...backendExportFilenames]
          : tempUploadedFilenames;

        if (toCleanup.length > 0) {
          await cleanupBackendExportFiles(toCleanup);
        }
        if (autoClean && backendExportFilenames.length > 0) {
          const cleanedIdSet = new Set(includedItemIds);
          setQueue((prev) => prev.map((it) => (
            cleanedIdSet.has(it.id) && it.savedToBackend && !it.savedToCustomDir
              ? { ...it, backendDeleted: true, savedToBackend: false, stageText: 'Zipped & backend freed' }
              : it
          )));
        }
        setTimeout(() => fetchStorageStats(), 400);
      }
    } catch (err) {
      console.error('Error generating batch ZIP:', err);
      const msg = `Could not download batch ZIP: ${err.message}`;
      setBatchNotice({ type: 'error', message: msg });
      if (typeof showStudioToast === 'function') showStudioToast(msg, { type: 'error' });
    } finally {
      setIsZipping(false);
    }
  };

  // Open item in Main Editor Studio (loads original source media, never burned export output)
  const handleOpenInEditor = async (item) => {
    try {
      const sourceFilename = item.backendFilename || item.videoFilename || item.name;
      if (item.projectId) {
        await loadProject(item.projectId);
      } else {
        await createNewProject({
          aspect: item.width > item.height ? '16:9' : '9:16',
          title: item.projectTitle || item.name.replace(/\.[^/.]+$/, ''),
          linkedPath: item.linkedPath || null,
          videoFile: item.file || null,
          videoFilename: sourceFilename,
          videoUrl: item.videoUrl || null,
          presetId: item.presetId || globalSettings.presetId
        });
      }

      // Preserve active in-memory File or stream URL in Zustand store
      if (item.file) {
        useEditorStore.setState({ videoFile: item.file });
      }
      if (item.videoUrl && !useEditorStore.getState().videoUrl) {
        useEditorStore.setState({ videoUrl: item.videoUrl });
      }
      if (item.linkedPath && !useEditorStore.getState().linkedSourcePath) {
        useEditorStore.setState({ linkedSourcePath: item.linkedPath, isMediaLinked: true });
      }
      if (sourceFilename && !useEditorStore.getState().videoFilename) {
        useEditorStore.setState({ videoFilename: sourceFilename });
      }

      if (item.segments && item.segments.length > 0) {
        setSegments(item.segments, false);
      }
      if (item.style) {
        setStyle(item.style);
      }
      setBatchModalOpen(false);
      setCurrentView('editor');
    } catch (e) {
      console.error('Error opening batch item in main editor:', e);
    }
  };

  // Queue Statistics
  const totalCount = queue.length;
  const completedCount = queue.filter((i) => i.status === 'completed').length;
  const pendingCount = queue.filter((i) => i.status === 'pending').length;
  const untranscribedCount = queue.filter((i) => i.status !== 'completed' && (!i.segments || i.segments.length === 0)).length;
  const errorCount = queue.filter((i) => i.status === 'error').length;
  const activePreset = getPresetById(globalSettings.presetId, customPresets) || PRESETS[0];

  const isSelectedProjectCustom = Boolean(
    selectedItem && 
    (selectedItem.style || selectedItem.hasCustomStyle || selectedItem.projectId) && 
    globalSettings.preserveProjectStyles !== false
  );
  const selectedItemPresetId = selectedItem?.presetId || selectedItem?.style?.presetId || globalSettings.presetId;
  const effectiveSelectedPreset = getPresetById(selectedItemPresetId, customPresets) || PRESETS[0];
  const effectiveSelectedStyle = getEffectiveStyleForItem(selectedItem, globalSettings);

  // Filter existing projects for the picker modal
  const filteredPickerProjects = projectsList.filter((p) => {
    if (!projectSearchQuery.trim()) return true;
    const q = projectSearchQuery.toLowerCase();
    return (p.title && p.title.toLowerCase().includes(q)) || (p.videoFilename && p.videoFilename.toLowerCase().includes(q));
  });

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.75)',
        backdropFilter: 'blur(8px)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px'
      }}
    >
      <div
        style={{
          width: '95vw',
          maxWidth: '1400px',
          height: '88vh',
          maxHeight: '920px',
          backgroundColor: 'var(--bg-panel)',
          borderRadius: 'var(--radius-xl)',
          border: '1px solid var(--border-hover)',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          animation: 'fadeIn 180ms ease'
        }}
      >
        {/* MODAL TOP HEADER */}
        <div
          style={{
            padding: '14px 20px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: 'var(--bg-surface)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                background: 'linear-gradient(135deg, #A855F7 0%, #6366F1 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 4px 12px rgba(168, 85, 247, 0.35)'
              }}
            >
              <Layers size={20} color="#FFFFFF" />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h2 style={{ margin: 0, fontSize: '17px', fontWeight: '700', color: 'var(--text-primary)' }}>
                  Batch Multi-Export Studio
                </h2>
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: '700',
                    textTransform: 'uppercase',
                    letterSpacing: '0.6px',
                    padding: '2px 8px',
                    borderRadius: '999px',
                    backgroundColor: 'rgba(168, 85, 247, 0.15)',
                    color: '#A855F7',
                    border: '1px solid rgba(168, 85, 247, 0.3)'
                  }}
                >
                  DOM Ultra 1:1 Parity
                </span>
              </div>
              <p style={{ margin: 0, fontSize: '11px', color: 'var(--text-secondary)' }}>
                Upload multiple video clips or select saved projects, customize global styling once, preview live, and export all videos simultaneously.
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button
              onClick={() => {
                if (isProcessing || isTranscribingOnly) {
                  const actionLabel = isProcessing ? 'batch export' : 'batch transcription';
                  if (confirm(`A ${actionLabel} is currently in progress. Do you want to cancel and exit?`)) {
                    handleCancelBatch();
                    setBatchModalOpen(false);
                  }
                } else {
                  setBatchModalOpen(false);
                }
              }}
              className="btn-ghost"
              style={{ padding: '6px', borderRadius: '8px', color: 'var(--text-secondary)' }}
              title="Close Modal"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* MODAL MAIN CONTENT: 3-PANE LAYOUT (QUEUE LIST | INTERACTIVE VIDEO PREVIEW | GLOBAL SETTINGS) */}
        <div style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden' }}>
          
          {/* PANE 1: VIDEO QUEUE LIST & DROPZONE */}
          <div
            style={{
              flex: '1 1 38%',
              display: 'flex',
              flexDirection: 'column',
              borderRight: '1px solid var(--border-subtle)',
              minWidth: '360px',
              maxWidth: '480px',
              backgroundColor: 'var(--bg-canvas)'
            }}
          >
            {/* DROPZONE BAR & ACTIONS TRAY */}
            <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div
                style={{
                  border: '2px dashed var(--border-hover)',
                  borderRadius: 'var(--radius-lg)',
                  padding: '12px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: 'var(--bg-panel)',
                  cursor: 'pointer',
                  transition: 'all 150ms ease'
                }}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer.files) {
                    handleAddFiles(Array.from(e.dataTransfer.files));
                  }
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div
                    style={{
                      width: '34px',
                      height: '34px',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(168, 85, 247, 0.1)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <Upload size={16} color="#A855F7" />
                  </div>
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--text-primary)' }}>
                      Drag & Drop Videos Here
                    </div>
                    <div style={{ fontSize: '10px', color: 'var(--text-tertiary)' }}>
                      Auto-creates individual projects for every video
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: '11px', padding: '5px 10px', display: 'flex', alignItems: 'center', gap: '4px' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      fileInputRef.current?.click();
                    }}
                    title="Add videos from your computer"
                  >
                    <Plus size={12} />
                    <span>Add Videos</span>
                  </button>

                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: '11px', padding: '5px 10px', display: 'flex', alignItems: 'center', gap: '4px' }}
                    title="Select an entire folder of videos"
                    onClick={(e) => {
                      e.stopPropagation();
                      folderInputRef.current?.click();
                    }}
                  >
                    <Folder size={12} color="#A855F7" />
                    <span>Add Folder</span>
                  </button>
                </div>
              </div>

              {/* QUICK ACTION ROW: ADD FROM PROJECTS + LINK LOCAL PATH */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setIsProjectPickerOpen(true)}
                  className="btn-secondary"
                  style={{
                    flex: 1,
                    fontSize: '11px',
                    padding: '6px 10px',
                    borderColor: 'rgba(168, 85, 247, 0.4)',
                    backgroundColor: 'rgba(168, 85, 247, 0.08)',
                    color: '#A855F7',
                    fontWeight: '700',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px'
                  }}
                  title="Import and queue saved projects from your Projects Hub"
                >
                  <BookOpen size={13} />
                  <span>Add From Projects ({projectsList.length})</span>
                </button>

                <button
                  type="button"
                  onClick={handleLinkLocalFile}
                  className="btn-secondary"
                  style={{
                    fontSize: '11px',
                    padding: '6px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px'
                  }}
                  title="Link a video file directly from disk without copying"
                >
                  <HardDrive size={12} />
                  <span>Link Path</span>
                </button>
              </div>

              {/* AUTO-TRANSCRIBE ON UPLOAD TOGGLE */}
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '6px 10px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: globalSettings.autoTranscribeOnUpload ? 'rgba(168, 85, 247, 0.1)' : 'var(--bg-panel)',
                  border: globalSettings.autoTranscribeOnUpload ? '1px solid rgba(168, 85, 247, 0.35)' : '1px solid var(--border-subtle)',
                  cursor: 'pointer',
                  userSelect: 'none'
                }}
                title="Automatically transcribe newly uploaded or linked videos sequentially so real captions can be previewed before export"
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Mic size={12} color={globalSettings.autoTranscribeOnUpload ? '#A855F7' : 'var(--text-tertiary)'} />
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-primary)' }}>
                      Auto-Transcribe on Upload
                    </div>
                    <div style={{ fontSize: '9.5px', color: 'var(--text-tertiary)' }}>
                      Transcribe &amp; sync real captions right away for live preview
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(globalSettings.autoTranscribeOnUpload)}
                  onChange={(e) => setGlobalSettings({ autoTranscribeOnUpload: e.target.checked })}
                  style={{ accentColor: '#A855F7', width: '14px', height: '14px', cursor: 'pointer' }}
                />
              </label>

              {/* Hidden File & Folder Inputs */}
              <input
                ref={fileInputRef}
                type="file"
                accept="video/*,.mp4,.mov,.mkv,.webm,.avi"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => {
                  if (e.target.files) {
                    handleAddFiles(Array.from(e.target.files));
                  }
                  e.target.value = '';
                }}
              />

              <input
                ref={folderInputRef}
                type="file"
                webkitdirectory=""
                directory=""
                multiple
                style={{ display: 'none' }}
                onChange={(e) => {
                  if (e.target.files) {
                    handleAddFiles(Array.from(e.target.files));
                  }
                  e.target.value = '';
                }}
              />
            </div>

            {/* QUEUE STATS & BULK ACTIONS HEADER */}
            <div
              style={{
                padding: '10px 16px',
                borderBottom: '1px solid var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--text-primary)' }}>
                  Queue ({totalCount})
                </div>

                <div style={{ display: 'flex', gap: '4px' }}>
                  <span style={{ fontSize: '10px', color: 'var(--text-secondary)', padding: '2px 6px', borderRadius: '4px', backgroundColor: 'var(--bg-panel)' }}>
                    Pending: <strong>{pendingCount}</strong>
                  </span>
                  <span style={{ fontSize: '10px', color: '#10B981', padding: '2px 6px', borderRadius: '4px', backgroundColor: 'rgba(16, 185, 129, 0.1)' }}>
                    Done: <strong>{completedCount}</strong>
                  </span>
                  {errorCount > 0 && (
                    <span style={{ fontSize: '10px', color: '#EF4444', padding: '2px 6px', borderRadius: '4px', backgroundColor: 'rgba(239, 68, 68, 0.1)' }}>
                      Failed: <strong>{errorCount}</strong>
                    </span>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {completedCount > 0 && globalSettings.outputDir && queue.some((i) => i.status === 'completed' && i.savedToCustomDir) && (
                  <button
                    onClick={() => openLocalFolder(globalSettings.outputDir).catch(() => {})}
                    className="btn-secondary"
                    style={{
                      fontSize: '11px',
                      padding: '4px 10px',
                      borderColor: 'rgba(16, 185, 129, 0.4)',
                      backgroundColor: 'rgba(16, 185, 129, 0.1)',
                      color: '#10B981',
                      fontWeight: '700'
                    }}
                    title="Open output folder in Explorer"
                  >
                    <FolderOpen size={11} />
                    <span>Open Folder</span>
                  </button>
                )}

                {completedCount > 0 && queue.some((i) => i.status === 'completed' && (!i.backendDeleted || i.savedToCustomDir || i.exportBlob || (i.exportUrl && i.exportUrl.startsWith('blob:')))) && (
                  <button
                    onClick={handleDownloadAllZip}
                    disabled={isZipping}
                    className="btn-secondary"
                    style={{
                      fontSize: '11px',
                      padding: '4px 10px',
                      borderColor: 'rgba(16, 185, 129, 0.4)',
                      backgroundColor: 'rgba(16, 185, 129, 0.1)',
                      color: '#10B981',
                      fontWeight: '700'
                    }}
                    title="Download all completed videos as a single ZIP file"
                  >
                    {isZipping ? <Loader2 size={11} className="spin" /> : <FileArchive size={11} />}
                    <span>ZIP All</span>
                  </button>
                )}

                {completedCount > 0 && !isProcessing && (
                  <button
                    onClick={handleClearCompleted}
                    className="btn-ghost"
                    style={{ fontSize: '10px', padding: '4px 6px', color: 'var(--text-tertiary)' }}
                  >
                    Clear Done
                  </button>
                )}

                {queue.length > 0 && !isProcessing && (
                  <button
                    onClick={handleClearAll}
                    className="btn-ghost"
                    style={{ fontSize: '10px', padding: '4px 6px', color: 'var(--text-tertiary)' }}
                  >
                    Clear All
                  </button>
                )}
              </div>
            </div>

            {batchNotice && (
              <div
                style={{
                  margin: '8px 16px 0',
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: batchNotice.type === 'error' ? 'rgba(239, 68, 68, 0.12)' : 'rgba(56, 189, 248, 0.12)',
                  border: batchNotice.type === 'error' ? '1px solid rgba(239, 68, 68, 0.35)' : '1px solid rgba(56, 189, 248, 0.35)',
                  color: batchNotice.type === 'error' ? '#FCA5A5' : '#BAE6FD',
                  fontSize: '11px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                  <AlertCircle size={13} style={{ flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{batchNotice.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBatchNotice(null)}
                  className="btn-ghost"
                  style={{ padding: '2px', color: 'inherit', flexShrink: 0 }}
                  title="Dismiss"
                >
                  <X size={12} />
                </button>
              </div>
            )}

            {/* QUEUE ITEMS SCROLL LIST */}
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {queue.length === 0 ? (
                <div
                  style={{
                    padding: '40px 20px',
                    textAlign: 'center',
                    color: 'var(--text-tertiary)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '10px',
                    height: '100%'
                  }}
                >
                  <ListVideo size={36} strokeWidth={1.5} style={{ opacity: 0.4 }} />
                  <h3 style={{ margin: 0, fontSize: '14px', fontWeight: '700', color: 'var(--text-primary)' }}>
                    Queue is Empty
                  </h3>
                  <p style={{ margin: 0, fontSize: '11px', maxWidth: '280px' }}>
                    Click <strong>Add Videos</strong>, <strong>Add Folder</strong>, or <strong>Add From Projects</strong> above to queue clips.
                  </p>
                </div>
              ) : (
                queue.map((item, idx) => {
                  const isSelected = selectedQueueId === item.id;
                  const isItemActive = ['uploading', 'transcribing', 'chunking', 'rendering'].includes(item.status);
                  const isItemDone = item.status === 'completed';
                  const isItemError = item.status === 'error';

                  return (
                    <div
                      key={item.id}
                      onClick={() => setSelectedQueueId(item.id)}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: isSelected ? 'var(--bg-surface-elevated)' : 'var(--bg-panel)',
                        border: isSelected
                          ? '2px solid #A855F7'
                          : isItemActive
                          ? '1px solid rgba(168, 85, 247, 0.4)'
                          : isItemDone
                          ? '1px solid rgba(16, 185, 129, 0.3)'
                          : isItemError
                          ? '1px solid rgba(239, 68, 68, 0.3)'
                          : '1px solid var(--border-subtle)',
                        boxShadow: isSelected ? '0 4px 14px rgba(168, 85, 247, 0.15)' : 'none',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        transition: 'all 120ms ease'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                        {/* Thumbnail & Meta */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              width: '42px',
                              height: '42px',
                              borderRadius: '6px',
                              backgroundColor: '#000000',
                              flexShrink: 0,
                              overflow: 'hidden',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              border: '1px solid var(--border-subtle)'
                            }}
                          >
                            {item.thumbnail ? (
                              <img
                                src={item.thumbnail}
                                alt="thumb"
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                              />
                            ) : (
                              <Film size={18} color="var(--text-tertiary)" />
                            )}
                          </div>

                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                fontSize: '12px',
                                fontWeight: '700',
                                color: isSelected ? '#A855F7' : 'var(--text-primary)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                              }}
                              title={item.projectTitle || item.name}
                            >
                              {idx + 1}. {item.projectTitle || item.name}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '10px', color: 'var(--text-tertiary)', flexWrap: 'wrap' }}>
                              <span>{formatDuration(item.duration)}</span>
                              <span>•</span>
                              <span>{item.width}×{item.height}</span>
                              {item.projectId && (
                                <>
                                  <span>•</span>
                                  <span style={{ color: '#A855F7', fontWeight: '600' }}>Project Linked</span>
                                </>
                              )}
                              <span>•</span>
                              {item.style && (globalSettings.preserveProjectStyles !== false) ? (
                                <span style={{ color: '#A855F7', backgroundColor: 'rgba(168, 85, 247, 0.12)', padding: '1px 5px', borderRadius: '4px', fontWeight: '600', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                  <Sparkles size={9} />
                                  Project Style
                                </span>
                              ) : (
                                <span style={{ color: '#06B6D4', backgroundColor: 'rgba(6, 182, 212, 0.12)', padding: '1px 5px', borderRadius: '4px', fontWeight: '600', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                  <Zap size={9} />
                                  Global Default
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Status Badge & Actions */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                          {isItemDone ? (
                            <span
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '10px',
                                fontWeight: '700',
                                color: '#10B981',
                                backgroundColor: 'rgba(16, 185, 129, 0.1)',
                                padding: '2px 7px',
                                borderRadius: '999px',
                                border: '1px solid rgba(16, 185, 129, 0.3)'
                              }}
                            >
                              <CheckCircle2 size={11} />
                              <span>Ready</span>
                            </span>
                          ) : isItemActive ? (
                            <span
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontSize: '10px',
                                fontWeight: '700',
                                color: '#A855F7',
                                backgroundColor: 'rgba(168, 85, 247, 0.1)',
                                padding: '2px 7px',
                                borderRadius: '999px',
                                border: '1px solid rgba(168, 85, 247, 0.3)'
                              }}
                            >
                              <Loader2 size={11} className="spin" />
                              <span>
                                {item.status === 'uploading'
                                  ? 'Uploading'
                                  : item.status === 'transcribing'
                                    ? 'Whisper AI'
                                    : item.status === 'chunking'
                                      ? 'Chunking'
                                      : 'Rendering'}
                              </span>
                            </span>
                          ) : isItemError ? (
                            <span
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '10px',
                                fontWeight: '700',
                                color: '#EF4444',
                                backgroundColor: 'rgba(239, 68, 68, 0.1)',
                                padding: '2px 7px',
                                borderRadius: '999px',
                                border: '1px solid rgba(239, 68, 68, 0.3)'
                              }}
                            >
                              <AlertCircle size={11} />
                              <span>Failed</span>
                            </span>
                          ) : (item.segments && item.segments.length > 0) ? (
                            <span
                              style={{
                                fontSize: '10px',
                                fontWeight: '700',
                                color: '#38BDF8',
                                backgroundColor: 'rgba(56, 189, 248, 0.12)',
                                border: '1px solid rgba(56, 189, 248, 0.3)',
                                padding: '2px 7px',
                                borderRadius: '999px'
                              }}
                              title={`${item.segments.length} caption blocks ready for live preview & export`}
                            >
                              Captioned ({item.segments.length})
                            </span>
                          ) : (
                            <span
                              style={{
                                fontSize: '10px',
                                color: 'var(--text-tertiary)',
                                backgroundColor: 'var(--bg-surface)',
                                padding: '2px 6px',
                                borderRadius: '999px'
                              }}
                            >
                              Queued
                            </span>
                          )}

                          {isItemDone && (
                            item.savedToCustomDir ? (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDownloadItem(item);
                                }}
                                className="btn-primary"
                                style={{ padding: '3px 8px', fontSize: '10px', backgroundColor: '#10B981', borderColor: '#10B981' }}
                                title={item.savedPath || 'Reveal in output folder'}
                              >
                                <FolderOpen size={11} />
                                <span>Open</span>
                              </button>
                            ) : item.backendDeleted && !(item.exportUrl && item.exportUrl.startsWith('blob:')) ? (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRetryItem(item.id);
                                }}
                                className="btn-secondary"
                                style={{ padding: '3px 7px', fontSize: '10px' }}
                                title="Downloaded & backend copy freed. Click to re-export"
                              >
                                <RotateCcw size={11} />
                                <span>Re-export</span>
                              </button>
                            ) : (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDownloadItem(item);
                                }}
                                className="btn-primary"
                                style={{ padding: '3px 8px', fontSize: '10px', backgroundColor: '#10B981', borderColor: '#10B981' }}
                                title="Download MP4"
                              >
                                <Download size={11} />
                                <span>Save</span>
                              </button>
                            )
                          )}

                          {isItemError && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRetryItem(item.id);
                              }}
                              className="btn-secondary"
                              style={{ padding: '3px 6px', fontSize: '10px' }}
                              title="Retry processing"
                            >
                              <RotateCcw size={11} />
                            </button>
                          )}

                          {!isItemActive && !isItemDone && (!item.segments || item.segments.length === 0) && backendAvailable && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                enqueueImmediateTranscription([item.id]);
                              }}
                              className="btn-ghost"
                              style={{ padding: '4px', borderRadius: '4px', color: '#38BDF8' }}
                              title="Transcribe this clip now (no export)"
                            >
                              <Mic size={12} />
                            </button>
                          )}

                          {/* Jump to Studio button */}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenInEditor(item);
                            }}
                            className="btn-ghost"
                            style={{ padding: '4px', borderRadius: '4px', color: '#A855F7' }}
                            title="Open in Timeline Studio to edit words & captions"
                          >
                            <Edit3 size={12} />
                          </button>

                          {!isItemActive && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRemoveItem(item.id);
                              }}
                              className="btn-ghost"
                              style={{ padding: '4px', borderRadius: '4px', color: 'var(--text-tertiary)' }}
                              title="Remove item"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Active Progress Bar + Live Transcription Telemetry */}
                      {isItemActive && (
                        <div style={{ marginTop: '2px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '10px', color: 'var(--text-secondary)', gap: '6px' }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.stageText}</span>
                            <span style={{ fontWeight: '700', color: '#A855F7', flexShrink: 0, fontFamily: 'SF Mono, monospace', fontVariantNumeric: 'tabular-nums' }}>{item.progress}%</span>
                          </div>
                          <div style={{ width: '100%', height: '4px', borderRadius: '999px', backgroundColor: 'var(--bg-surface)', overflow: 'hidden' }}>
                            <div
                              style={{
                                width: `${item.progress}%`,
                                height: '100%',
                                background: item.status === 'transcribing'
                                  ? 'linear-gradient(90deg, #38BDF8, #A855F7)'
                                  : '#A855F7',
                                borderRadius: '999px',
                                transition: 'width 200ms ease'
                              }}
                            />
                          </div>
                          {item.status === 'transcribing' && item.transcribeStats && (
                            <>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '9.5px', color: 'var(--text-tertiary)', fontFamily: 'SF Mono, monospace', fontVariantNumeric: 'tabular-nums' }}>
                                <span>
                                  {item.transcribeStats.language ? `${String(item.transcribeStats.language).toUpperCase()}` : ''}
                                  {item.transcribeStats.languageProbability ? ` ${Math.round(item.transcribeStats.languageProbability * 100)}%` : ''}
                                  {item.transcribeStats.device ? ` • ${String(item.transcribeStats.device).toUpperCase()}` : ''}
                                </span>
                                <span>
                                  {item.transcribeStats.realtimeSpeed ? `${Number(item.transcribeStats.realtimeSpeed).toFixed(1)}×` : ''}
                                  {item.transcribeStats.etaSeconds != null ? ` • ETA ${formatEtaShort(item.transcribeStats.etaSeconds)}` : ''}
                                </span>
                              </div>
                              {item.transcribeStats.latestLineText && (
                                <div
                                  style={{
                                    fontSize: '10px',
                                    color: 'var(--text-secondary)',
                                    backgroundColor: 'rgba(0, 0, 0, 0.22)',
                                    border: '1px solid var(--border-subtle)',
                                    borderRadius: '4px',
                                    padding: '2px 6px',
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis'
                                  }}
                                  title={item.transcribeStats.latestLineText}
                                >
                                  {item.transcribeStats.latestLineStart != null && (
                                    <span style={{ color: '#38BDF8', fontFamily: 'SF Mono, monospace', marginRight: '5px' }}>
                                      [{formatDurationClock(item.transcribeStats.latestLineStart)}]
                                    </span>
                                  )}
                                  {item.transcribeStats.latestLineText}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* COMPACT OUTPUT FOLDER QUICK BAR */}
            <div
              style={{
                padding: '7px 16px',
                borderTop: '1px solid var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 }}>
                <Folder size={12} color={globalSettings.outputDir ? '#10B981' : '#A855F7'} style={{ flexShrink: 0 }} />
                <span
                  style={{
                    fontSize: '10.5px',
                    color: globalSettings.outputDir ? '#10B981' : 'var(--text-secondary)',
                    fontWeight: globalSettings.outputDir ? '600' : '500',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}
                  title={globalSettings.outputDir || 'No custom folder selected — temporary backend copies auto-delete after download'}
                >
                  {globalSettings.outputDir
                    ? `Direct Save: ${globalSettings.outputDir}`
                    : `Output: Browser Download (${globalSettings.autoCleanupBackendExports !== false ? 'Auto-clean ON' : 'Temp Backend'})`}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                <button
                  type="button"
                  onClick={handleChooseOutputFolder}
                  disabled={!backendAvailable || isProcessing}
                  className="btn-secondary"
                  style={{ fontSize: '10px', padding: '3px 8px' }}
                  title="Choose a local folder on your PC to save exports directly (0 MB in backend)"
                >
                  Choose Folder
                </button>
                {globalSettings.outputDir && (
                  <button
                    type="button"
                    onClick={() => openLocalFolder(globalSettings.outputDir).catch(() => {})}
                    className="btn-ghost"
                    style={{ fontSize: '10px', padding: '3px 6px', color: '#10B981' }}
                    title="Open output folder"
                  >
                    <FolderOpen size={12} />
                  </button>
                )}
              </div>
            </div>

            {/* BOTTOM BATCH PROCESS TRIGGER */}
            <div
              style={{
                padding: '12px 16px',
                borderTop: '1px solid var(--border-subtle)',
                backgroundColor: 'var(--bg-panel)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                flexWrap: 'wrap'
              }}
            >
              <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                {isProcessing ? (
                  <span style={{ display: 'flex', alignItems: 'center', gap: '5px', color: '#A855F7', fontWeight: '700' }}>
                    <Loader2 size={12} className="spin" />
                    Processing ({completedCount}/{totalCount})...
                  </span>
                ) : isTranscribingOnly ? (
                  <span style={{ display: 'flex', alignItems: 'center', gap: '5px', color: '#38BDF8', fontWeight: '700' }}>
                    <Loader2 size={12} className="spin" />
                    Transcribing ({totalCount - untranscribedCount}/{totalCount})...
                  </span>
                ) : (
                  <span>Ready: <strong>{pendingCount}</strong> pending{untranscribedCount > 0 ? ` • ${untranscribedCount} uncaptioned` : ''}</span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {isProcessing || isTranscribingOnly ? (
                  <>
                    {isProcessing && (
                      <button
                        onClick={() => setIsPaused(!isPaused)}
                        className="btn-secondary"
                        style={{ fontSize: '11px', padding: '6px 12px' }}
                      >
                        {isPaused ? <Play size={12} /> : <Pause size={12} />}
                        <span>{isPaused ? 'Resume' : 'Pause'}</span>
                      </button>
                    )}

                    <button
                      onClick={handleCancelBatch}
                      className="btn-secondary"
                      style={{ fontSize: '11px', padding: '6px 12px', borderColor: 'rgba(239, 68, 68, 0.4)', color: '#EF4444' }}
                    >
                      <X size={12} />
                      <span>Stop</span>
                    </button>
                  </>
                ) : (
                  <>
                    {untranscribedCount > 0 && backendAvailable && (
                      <button
                        type="button"
                        onClick={handleTranscribeAllOnly}
                        className="btn-secondary"
                        style={{
                          padding: '7px 11px',
                          fontSize: '11px',
                          fontWeight: '700',
                          borderColor: 'rgba(56, 189, 248, 0.45)',
                          backgroundColor: 'rgba(56, 189, 248, 0.1)',
                          color: '#38BDF8',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '5px'
                        }}
                        title="Transcribe all uncaptioned videos now without rendering MP4 exports yet"
                      >
                        <Mic size={12} />
                        <span>Transcribe All ({untranscribedCount})</span>
                      </button>
                    )}

                    <button
                      onClick={startBatchProcessing}
                      disabled={queue.length === 0 || pendingCount === 0}
                      style={{
                        padding: '7px 14px',
                        fontSize: '11.5px',
                        fontWeight: '700',
                        borderRadius: 'var(--radius-md)',
                        background: (queue.length === 0 || pendingCount === 0)
                          ? 'var(--bg-surface-active)'
                          : 'linear-gradient(135deg, #A855F7 0%, #6366F1 100%)',
                        color: (queue.length === 0 || pendingCount === 0) ? 'var(--text-tertiary)' : '#FFFFFF',
                        border: 'none',
                        cursor: (queue.length === 0 || pendingCount === 0) ? 'not-allowed' : 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        boxShadow: (queue.length === 0 || pendingCount === 0) ? 'none' : '0 4px 12px rgba(168, 85, 247, 0.35)',
                        transition: 'all 120ms ease'
                      }}
                    >
                      <Zap size={13} />
                      <span>Export All ({pendingCount})</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* PANE 2: INTERACTIVE LIVE VIDEO & CAPTION PREVIEWER */}
          <div
            style={{
              flex: '1 1 32%',
              display: 'flex',
              flexDirection: 'column',
              borderRight: '1px solid var(--border-subtle)',
              minWidth: '320px',
              backgroundColor: '#000000',
              position: 'relative',
              overflow: 'hidden'
            }}
          >
            {/* PREVIEWER TOP HEADER */}
            <div
              style={{
                padding: '10px 14px',
                backgroundColor: 'rgba(18, 20, 26, 0.95)',
                borderBottom: '1px solid rgba(255, 255, 255, 0.1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                zIndex: 10
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <MonitorPlay size={15} color="#A855F7" />
                <span style={{ fontSize: '12px', fontWeight: '700', color: '#FFFFFF' }}>
                  Live Caption & Video Preview
                </span>
              </div>

              {selectedItem && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <button
                    onClick={() => handleOpenInEditor(selectedItem)}
                    className="btn-secondary"
                    style={{
                      fontSize: '10px',
                      padding: '3px 8px',
                      backgroundColor: 'rgba(255, 255, 255, 0.1)',
                      borderColor: 'rgba(255, 255, 255, 0.2)',
                      color: '#FFFFFF'
                    }}
                    title="Open this clip in the full timeline studio to edit words & timings"
                  >
                    <ExternalLink size={10} />
                    <span>Open in Studio</span>
                  </button>
                </div>
              )}
            </div>

            {/* VIDEO & CANVAS STAGE */}
            <div
              style={{
                flex: 1,
                minHeight: 0,
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#08090C'
              }}
            >
              {selectedItem ? (
                <div
                  style={{
                    position: 'relative',
                    aspectRatio: `${previewW} / ${previewH}`,
                    maxWidth: '100%',
                    maxHeight: '100%',
                    width: 'auto',
                    height: 'auto',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                    backgroundColor: '#000000'
                  }}
                >
                  {/* HTML5 Video Element */}
                  <video
                    ref={previewVideoRef}
                    src={selectedVideoSrc || undefined}
                    muted={previewMuted}
                    playsInline
                    loop
                    onTimeUpdate={(e) => {
                      setPreviewTime(e.currentTarget.currentTime);
                      if (!isPreviewPlaying) {
                        updatePreviewCanvas();
                      }
                    }}
                    onLoadedMetadata={(e) => {
                      const dur = e.currentTarget.duration || selectedItem.duration || 10;
                      const vw = e.currentTarget.videoWidth;
                      const vh = e.currentTarget.videoHeight;
                      setPreviewDuration(dur);
                      if (vw > 0 && vh > 0 && (selectedItem.width !== vw || selectedItem.height !== vh || (!selectedItem.duration && dur > 0))) {
                        const targetId = selectedItem.id;
                        setQueue((prev) => prev.map((it) => (
                          it.id === targetId
                            ? { ...it, width: vw, height: vh, duration: it.duration || dur }
                            : it
                        )));
                      }
                      requestAnimationFrame(() => updatePreviewCanvas());
                    }}
                    onPlay={() => setIsPreviewPlaying(true)}
                    onPause={() => setIsPreviewPlaying(false)}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      display: 'block'
                    }}
                  />

                  {/* Realtime Canvas Subtitle Overlay */}
                  <canvas
                    ref={previewCanvasRef}
                    width={previewW}
                    height={previewH}
                    style={{
                      position: 'absolute',
                      inset: 0,
                      width: '100%',
                      height: '100%',
                      pointerEvents: 'none',
                      zIndex: 5
                    }}
                  />
                </div>
              ) : (
                <div style={{ textAlign: 'center', color: 'rgba(255, 255, 255, 0.4)', padding: '20px' }}>
                  <Film size={32} style={{ opacity: 0.3, marginBottom: '8px' }} />
                  <div style={{ fontSize: '12px' }}>Select a video from the queue to preview</div>
                </div>
              )}
            </div>

            {/* PREVIEW CONTROLS BAR */}
            {selectedItem && (
              <div
                style={{
                  padding: '8px 14px',
                  backgroundColor: 'rgba(18, 20, 26, 0.95)',
                  borderTop: '1px solid rgba(255, 255, 255, 0.1)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  zIndex: 10
                }}
              >
                <button
                  onClick={() => {
                    const video = previewVideoRef.current;
                    if (video) {
                      if (video.paused) {
                        video.play();
                      } else {
                        video.pause();
                      }
                    }
                  }}
                  className="btn-ghost"
                  style={{ color: '#FFFFFF', padding: '4px' }}
                >
                  {isPreviewPlaying ? <Pause size={14} /> : <Play size={14} />}
                </button>

                <div style={{ fontSize: '10px', color: 'rgba(255, 255, 255, 0.7)', minWidth: '60px' }}>
                  {formatDuration(previewTime)} / {formatDuration(previewDuration)}
                </div>

                <input
                  type="range"
                  min="0"
                  max={previewDuration || 10}
                  step="0.05"
                  value={previewTime}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setPreviewTime(val);
                    if (previewVideoRef.current) {
                      previewVideoRef.current.currentTime = val;
                    }
                    updatePreviewCanvas();
                  }}
                  style={{ flex: 1, accentColor: '#A855F7', cursor: 'pointer' }}
                />

                <button
                  onClick={() => setPreviewMuted(!previewMuted)}
                  className="btn-ghost"
                  style={{ color: '#FFFFFF', padding: '4px' }}
                  title={previewMuted ? 'Unmute' : 'Mute'}
                >
                  {previewMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                </button>
              </div>
            )}
          </div>

          {/* PANE 3: GLOBAL PRESET & AI SPEECH SETTINGS INSPECTOR */}
          <div
            style={{
              flex: '1 1 30%',
              display: 'flex',
              flexDirection: 'column',
              minWidth: '320px',
              maxWidth: '400px',
              backgroundColor: 'var(--bg-panel)'
            }}
          >
            {/* TABS NAVIGATION */}
            <div
              style={{
                display: 'flex',
                borderBottom: '1px solid var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)'
              }}
            >
              <button
                onClick={() => setActiveTab('preset')}
                style={{
                  flex: 1,
                  padding: '11px 8px',
                  fontSize: '11px',
                  fontWeight: '700',
                  color: activeTab === 'preset' ? 'var(--text-primary)' : 'var(--text-tertiary)',
                  borderBottom: activeTab === 'preset' ? '2px solid #A855F7' : '2px solid transparent',
                  backgroundColor: activeTab === 'preset' ? 'var(--bg-panel)' : 'transparent',
                  borderTop: 'none',
                  borderLeft: 'none',
                  borderRight: 'none',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '5px'
                }}
              >
                <Sparkles size={12} color={activeTab === 'preset' ? '#A855F7' : 'inherit'} />
                <span>Style & Presets</span>
              </button>

              <button
                onClick={() => setActiveTab('ai')}
                style={{
                  flex: 1,
                  padding: '11px 8px',
                  fontSize: '11px',
                  fontWeight: '700',
                  color: activeTab === 'ai' ? 'var(--text-primary)' : 'var(--text-tertiary)',
                  borderBottom: activeTab === 'ai' ? '2px solid #A855F7' : '2px solid transparent',
                  backgroundColor: activeTab === 'ai' ? 'var(--bg-panel)' : 'transparent',
                  borderTop: 'none',
                  borderLeft: 'none',
                  borderRight: 'none',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '5px'
                }}
              >
                <Cpu size={12} color={activeTab === 'ai' ? '#A855F7' : 'inherit'} />
                <span>AI Speech</span>
              </button>

              <button
                onClick={() => setActiveTab('export')}
                style={{
                  flex: 1,
                  padding: '11px 8px',
                  fontSize: '11px',
                  fontWeight: '700',
                  color: activeTab === 'export' ? 'var(--text-primary)' : 'var(--text-tertiary)',
                  borderBottom: activeTab === 'export' ? '2px solid #A855F7' : '2px solid transparent',
                  backgroundColor: activeTab === 'export' ? 'var(--bg-panel)' : 'transparent',
                  borderTop: 'none',
                  borderLeft: 'none',
                  borderRight: 'none',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '5px'
                }}
              >
                <Settings2 size={12} color={activeTab === 'export' ? '#A855F7' : 'inherit'} />
                <span>Export Engine</span>
              </button>
            </div>

            {/* TAB CONTENTS (SCROLLABLE) */}
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              
              {/* TAB 1: PRESET & STYLING OVERRIDES */}
              {activeTab === 'preset' && (
                <>
                  {/* STYLE BEHAVIOR & PRIORITY SELECTOR */}
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-md)',
                      backgroundColor: 'var(--bg-surface)',
                      border: globalSettings.preserveProjectStyles !== false ? '1px solid rgba(168, 85, 247, 0.35)' : '1px solid var(--border-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Sparkles size={13} color="#A855F7" />
                        <span style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-primary)' }}>
                          Preserve Project Custom Styles
                        </span>
                      </div>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={globalSettings.preserveProjectStyles !== false}
                          onChange={(e) => setGlobalSettings({ preserveProjectStyles: e.target.checked })}
                          style={{ accentColor: '#A855F7', cursor: 'pointer', width: '14px', height: '14px' }}
                        />
                        <span style={{ fontSize: '10px', fontWeight: '700', color: globalSettings.preserveProjectStyles !== false ? '#A855F7' : 'var(--text-tertiary)' }}>
                          {globalSettings.preserveProjectStyles !== false ? 'ENABLED' : 'OVERRIDE ALL'}
                        </span>
                      </label>
                    </div>
                    <p style={{ margin: 0, fontSize: '10px', color: 'var(--text-secondary)', lineHeight: '1.4' }}>
                      {globalSettings.preserveProjectStyles !== false
                        ? '✓ Projects keep their customized subtitle styles & fonts. Fresh video uploads use the global preset below as their default.'
                        : '⚠️ Overriding all videos in queue to use the global preset below.'}
                    </p>
                  </div>

                  {/* LIVE PRESET STAGE BANNER */}
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: 'var(--radius-lg)',
                      backgroundColor: '#0F1117',
                      border: isSelectedProjectCustom ? '1px solid rgba(168, 85, 247, 0.6)' : '1px solid rgba(6, 182, 212, 0.4)',
                      boxShadow: '0 4px 16px rgba(0, 0, 0, 0.4)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '8px',
                      position: 'relative'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', fontSize: '10px' }}>
                      <span style={{ textTransform: 'uppercase', letterSpacing: '0.6px', fontWeight: '700', color: isSelectedProjectCustom ? '#A855F7' : '#06B6D4' }}>
                        {isSelectedProjectCustom 
                          ? `🎨 Project Style: ${effectiveSelectedPreset.name}`
                          : `⚡ Global Default Preset: ${activePreset.name}`}
                      </span>
                      <button
                        onClick={() => {
                          setSamplePhraseIdx((prev) => (prev + 1) % PREVIEW_SAMPLE_PHRASES.length);
                          updatePreviewCanvas();
                        }}
                        className="btn-ghost"
                        style={{ padding: '2px 6px', fontSize: '9px', color: '#A855F7', display: 'flex', alignItems: 'center', gap: '3px' }}
                        title="Cycle through sample preview phrases"
                      >
                        <RefreshCw size={9} />
                        <span>Switch Sample</span>
                      </button>
                    </div>

                    {/* Styled Caption Preview Box */}
                    <div
                      style={{
                        padding: '10px 16px',
                        borderRadius: effectiveSelectedStyle?.borderRadius ? `${effectiveSelectedStyle.borderRadius}px` : '4px',
                        backgroundColor: (effectiveSelectedStyle?.backgroundEnabled && effectiveSelectedStyle?.backgroundColor && effectiveSelectedStyle.backgroundColor !== 'transparent')
                          ? colorWithOpacity(effectiveSelectedStyle.backgroundColor, effectiveSelectedStyle.backgroundOpacity ?? 85)
                          : 'transparent',
                        border: (effectiveSelectedStyle?.backgroundEnabled && effectiveSelectedStyle?.backgroundBorderEnabled)
                          ? `1px solid ${effectiveSelectedStyle.backgroundBorderColor || 'rgba(255,255,255,0.18)'}`
                          : 'none',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        fontFamily: `"${effectiveSelectedStyle?.fontFamily || 'Montserrat'}", sans-serif`,
                        fontWeight: effectiveSelectedStyle?.fontWeight || '900',
                        fontStyle: effectiveSelectedStyle?.fontStyle || 'normal',
                        fontSize: '17px',
                        textTransform: effectiveSelectedStyle?.textTransform || 'uppercase',
                        letterSpacing: `${effectiveSelectedStyle?.letterSpacing || 0}px`,
                        textAlign: effectiveSelectedStyle?.textAlign || 'center',
                        textShadow: (effectiveSelectedStyle?.strokeEnabled !== false && effectiveSelectedStyle?.strokeWidth > 0 && effectiveSelectedStyle?.strokeColor)
                          ? `-1.5px -1.5px 0 ${effectiveSelectedStyle.strokeColor}, 1.5px 1.5px 0 ${effectiveSelectedStyle.strokeColor}`
                          : (effectiveSelectedStyle?.shadowEnabled !== false)
                            ? `0 2px ${Math.max(4, Math.round((effectiveSelectedStyle?.shadowBlur || 8) / 2))}px ${effectiveSelectedStyle?.shadowColor || 'rgba(0,0,0,0.5)'}`
                            : 'none'
                      }}
                    >
                      <span style={{
                        color: effectiveSelectedStyle?.primaryColor || '#FFFFFF',
                        opacity: (effectiveSelectedStyle?.inactiveOpacity ?? 100) / 100
                      }}>
                        {PREVIEW_SAMPLE_PHRASES[samplePhraseIdx].text.split(' ').slice(0, -1).join(' ') || 'This is'}
                      </span>
                      <span
                        style={{
                          color: Boolean(effectiveSelectedStyle?.autoEmphasisEnabled)
                            ? (effectiveSelectedStyle?.emphasisColor || '#00FF66')
                            : (effectiveSelectedStyle?.activeHighlightEnabled !== false)
                              ? (effectiveSelectedStyle?.activeColor || '#FFE600')
                              : (effectiveSelectedStyle?.primaryColor || '#FFFFFF'),
                          transform: (effectiveSelectedStyle?.animationType !== 'none' && effectiveSelectedStyle?.animationType !== 'fade') ? 'scale(1.08)' : 'none',
                          display: 'inline-block'
                        }}
                      >
                        {PREVIEW_SAMPLE_PHRASES[samplePhraseIdx].text.split(' ').slice(-1)[0] || 'effortless'}
                      </span>
                      {Boolean(effectiveSelectedStyle?.autoEmojiEnabled) && (
                        <span style={{ fontSize: '18px' }}>{PREVIEW_SAMPLE_PHRASES[samplePhraseIdx].emoji || '🚀'}</span>
                      )}
                    </div>

                    <div style={{ fontSize: '10px', color: 'rgba(255, 255, 255, 0.6)', textAlign: 'center' }}>
                      {isSelectedProjectCustom
                        ? `Retaining custom settings from "${selectedItem?.projectTitle || selectedItem?.name}"`
                        : 'Applied as default to new video uploads without custom settings'}
                    </div>
                  </div>

                  {/* MY CUSTOM PRESETS GRID */}
                  {(customPresets || []).length > 0 && (
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                        <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: '#A855F7' }}>
                          My Custom Presets ({customPresets.length})
                        </label>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px', marginBottom: '12px' }}>
                        {customPresets.map((p) => {
                          const isGlobalDefault = globalSettings.presetId === p.id;
                          const isThisItemPreset = (selectedItem?.presetId || selectedItem?.style?.presetId) === p.id;
                          const isSelected = isSelectedProjectCustom ? isThisItemPreset : isGlobalDefault;

                          return (
                            <div
                              key={p.id}
                              onClick={() => {
                                setGlobalSettings((prev) => ({ ...prev, presetId: p.id }));
                                if (selectedItem && isSelectedProjectCustom) {
                                  setQueue((prev) => prev.map((it) => (it.id === selectedItem.id ? {
                                    ...it,
                                    presetId: p.id,
                                    style: sanitizeStyle({ ...p.style }),
                                    hasCustomStyle: true
                                  } : it)));
                                }
                                if (p.style?.fontFamily) {
                                  ensureFontLoaded(p.style.fontFamily, p.style.fontWeight || '900', p.style.fontStyle || 'normal')
                                    .then(() => updatePreviewCanvas())
                                    .catch(() => updatePreviewCanvas());
                                } else {
                                  updatePreviewCanvas();
                                }
                              }}
                              style={{
                                padding: '8px 10px',
                                borderRadius: 'var(--radius-md)',
                                border: isSelected ? '2px solid #A855F7' : '1px solid rgba(168, 85, 247, 0.35)',
                                backgroundColor: isSelected ? 'rgba(168, 85, 247, 0.12)' : 'var(--bg-surface)',
                                cursor: 'pointer',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '4px',
                                transition: 'all 120ms ease'
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
                                <span style={{ fontSize: '11px', fontWeight: '700', color: isSelected ? '#A855F7' : 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {p.name}
                                </span>
                                {isSelected ? <Check size={12} color="#A855F7" /> : (
                                  <span style={{ fontSize: '8px', fontWeight: '700', color: '#A855F7', backgroundColor: 'rgba(168, 85, 247, 0.14)', padding: '1px 4px', borderRadius: '3px' }}>
                                    {p.badge || 'CUSTOM'}
                                  </span>
                                )}
                              </div>
                              <div
                                style={{
                                  padding: '4px 6px',
                                  borderRadius: '4px',
                                  backgroundColor: (p.style?.backgroundEnabled && p.style?.backgroundColor && p.style.backgroundColor !== 'transparent')
                                    ? colorWithOpacity(p.style.backgroundColor, p.style.backgroundOpacity ?? 85)
                                    : '#111827',
                                  border: (p.style?.backgroundEnabled && p.style?.backgroundBorderEnabled)
                                    ? `1px solid ${p.style.backgroundBorderColor || 'rgba(255,255,255,0.18)'}`
                                    : 'none',
                                  fontFamily: `"${p.style?.fontFamily || 'Montserrat'}", sans-serif`,
                                  fontWeight: p.style?.fontWeight || '800',
                                  fontStyle: p.style?.fontStyle || 'normal',
                                  fontSize: '10px',
                                  textTransform: p.style?.textTransform || 'uppercase',
                                  textAlign: 'center',
                                  textShadow: (p.style?.strokeEnabled && p.style?.strokeColor)
                                    ? `-1px -1px 0 ${p.style.strokeColor}, 1px 1px 0 ${p.style.strokeColor}`
                                    : (p.style?.shadowEnabled !== false)
                                      ? `0 1px 3px ${p.style?.shadowColor || 'rgba(0,0,0,0.5)'}`
                                      : 'none'
                                }}
                              >
                                <span style={{ color: p.style?.primaryColor || '#FFFFFF', opacity: (p.style?.inactiveOpacity ?? 100) / 100 }}>
                                  Pop{' '}
                                </span>
                                <span style={{ color: p.style?.activeHighlightEnabled !== false ? (p.style?.activeColor || '#FFFFFF') : (p.style?.primaryColor || '#FFFFFF') }}>
                                  Hook
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* PRESET CARDS GRID */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-tertiary)' }}>
                        Choose Preset {isSelectedProjectCustom ? '(Click to change this clip)' : '(Default for new clips)'}
                      </label>
                      {isSelectedProjectCustom && (
                        <span style={{ fontSize: '10px', color: '#A855F7', fontWeight: '600' }}>
                          Current: {effectiveSelectedPreset.name}
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
                      {PRESETS.map((p) => {
                        const isGlobalDefault = globalSettings.presetId === p.id;
                        const isThisItemPreset = (selectedItem?.presetId || selectedItem?.style?.presetId) === p.id;
                        const isSelected = isSelectedProjectCustom ? isThisItemPreset : isGlobalDefault;

                        return (
                          <div
                            key={p.id}
                            onClick={() => {
                              setGlobalSettings((prev) => ({ ...prev, presetId: p.id }));
                              if (selectedItem && isSelectedProjectCustom) {
                                setQueue((prev) => prev.map(it => it.id === selectedItem.id ? {
                                  ...it,
                                  presetId: p.id,
                                  style: sanitizeStyle({ ...p.style }),
                                  hasCustomStyle: true
                                } : it));
                              }
                              updatePreviewCanvas();
                            }}
                            style={{
                              padding: '8px 10px',
                              borderRadius: 'var(--radius-md)',
                              border: isSelected ? '2px solid #A855F7' : '1px solid var(--border-subtle)',
                              backgroundColor: isSelected ? 'rgba(168, 85, 247, 0.08)' : 'var(--bg-surface)',
                              cursor: 'pointer',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '4px',
                              transition: 'all 120ms ease'
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                              <span style={{ fontSize: '11px', fontWeight: '700', color: isSelected ? '#A855F7' : 'var(--text-primary)' }}>
                                {p.name}
                              </span>
                              {isSelected && <Check size={12} color="#A855F7" />}
                            </div>

                            {/* Preset Visual Card */}
                            <div
                              style={{
                                padding: '4px 6px',
                                borderRadius: '4px',
                                backgroundColor: (p.style?.backgroundEnabled && p.style?.backgroundColor && p.style.backgroundColor !== 'transparent')
                                  ? colorWithOpacity(p.style.backgroundColor, p.style.backgroundOpacity ?? 85)
                                  : '#111827',
                                border: (p.style?.backgroundEnabled && p.style?.backgroundBorderEnabled)
                                  ? `1px solid ${p.style.backgroundBorderColor || 'rgba(255,255,255,0.18)'}`
                                  : 'none',
                                fontFamily: p.style?.fontFamily || 'Montserrat',
                                fontWeight: p.style?.fontWeight || '800',
                                fontStyle: p.style?.fontStyle || 'normal',
                                fontSize: '10px',
                                textTransform: p.style?.textTransform || 'uppercase',
                                textAlign: 'center',
                                textShadow: (p.style?.strokeEnabled && p.style?.strokeColor)
                                  ? `-1px -1px 0 ${p.style.strokeColor}, 1px 1px 0 ${p.style.strokeColor}`
                                  : (p.style?.shadowEnabled !== false)
                                    ? `0 1px 3px ${p.style?.shadowColor || 'rgba(0,0,0,0.5)'}`
                                    : 'none'
                              }}
                            >
                              <span style={{ color: p.style?.primaryColor || '#FFFFFF', opacity: (p.style?.inactiveOpacity ?? 100) / 100 }}>
                                Pop{' '}
                              </span>
                              <span style={{ color: p.style?.activeHighlightEnabled !== false ? (p.style?.activeColor || '#FFFFFF') : (p.style?.primaryColor || '#FFFFFF') }}>
                                Hook
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* TYPOGRAPHY & FONT OVERRIDES */}
                  <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Type size={13} color="#A855F7" />
                      <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-tertiary)' }}>
                        Typography & Text Formatting
                      </label>
                    </div>

                    {/* Font Family Dropdown */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>
                          Font Family Override
                        </label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <button
                            type="button"
                            onClick={() => fetchFontLibrary(true)}
                            disabled={fontLibraryLoading}
                            style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', fontSize: '9px', cursor: fontLibraryLoading ? 'wait' : 'pointer', padding: 0, display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                            title="Rescan Adobe Creative Cloud & Windows PC fonts"
                          >
                            <RefreshCw size={9} className={fontLibraryLoading ? 'spin' : ''} />
                            <span>{fontLibraryLoading ? 'Syncing...' : 'Sync Fonts'}</span>
                          </button>
                          {globalSettings.fontFamily && (
                            <button
                              type="button"
                              onClick={() => {
                                setGlobalSettings((prev) => ({ ...prev, fontFamily: null }));
                                updatePreviewCanvas();
                              }}
                              style={{ background: 'none', border: 'none', color: '#A855F7', fontSize: '9px', cursor: 'pointer', padding: 0 }}
                            >
                              Reset to Preset
                            </button>
                          )}
                        </div>
                      </div>
                      <select
                        value={globalSettings.fontFamily || 'default'}
                        onChange={(e) => {
                          const val = e.target.value === 'default' ? null : e.target.value;
                          setGlobalSettings((prev) => ({ ...prev, fontFamily: val }));
                          if (val) {
                            ensureFontLoaded(val, globalSettings.fontWeight || '900', 'normal')
                              .then(() => updatePreviewCanvas())
                              .catch(() => updatePreviewCanvas());
                          } else {
                            updatePreviewCanvas();
                          }
                        }}
                        style={{
                          width: '100%',
                          padding: '6px 8px',
                          borderRadius: 'var(--radius-sm)',
                          backgroundColor: 'var(--bg-surface)',
                          border: '1px solid var(--border-subtle)',
                          color: 'var(--text-primary)',
                          fontSize: '11px',
                          cursor: 'pointer'
                        }}
                      >
                        <option value="default">Default (From Preset)</option>
                        <optgroup label={`Studio Presets (${batchFontGroups.builtin.length})`}>
                          {batchFontGroups.builtin.map((f) => (
                            <option key={`builtin-${f.name}`} value={f.name}>
                              {f.name} ({f.badge || 'STUDIO'})
                            </option>
                          ))}
                        </optgroup>
                        {batchFontGroups.adobe_cc.length > 0 && (
                          <optgroup label={`Adobe Creative Cloud Fonts (${batchFontGroups.adobe_cc.length})`}>
                            {batchFontGroups.adobe_cc.map((f) => (
                              <option key={`cc-${f.name}`} value={f.name}>
                                {f.name}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {batchFontGroups.pc_system.length > 0 && (
                          <optgroup label={`Installed PC Fonts (${batchFontGroups.pc_system.length})`}>
                            {batchFontGroups.pc_system.map((f) => (
                              <option key={`pc-${f.name}`} value={f.name}>
                                {f.name}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </div>

                    {/* Font Weight Pills */}
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)', display: 'block', marginBottom: '4px' }}>
                        Font Weight
                      </label>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '4px' }}>
                        {FONT_WEIGHTS.map((fw) => {
                          const isSelected = globalSettings.fontWeight === fw.value;
                          return (
                            <button
                              key={fw.label}
                              type="button"
                              onClick={() => {
                                setGlobalSettings((prev) => ({ ...prev, fontWeight: fw.value }));
                                updatePreviewCanvas();
                              }}
                              style={{
                                padding: '5px 2px',
                                borderRadius: '4px',
                                fontSize: '9.5px',
                                fontWeight: isSelected ? '700' : '500',
                                backgroundColor: isSelected ? '#A855F7' : 'var(--bg-surface)',
                                color: isSelected ? '#FFFFFF' : 'var(--text-secondary)',
                                border: isSelected ? '1px solid #A855F7' : '1px solid var(--border-subtle)',
                                cursor: 'pointer',
                                textAlign: 'center'
                              }}
                            >
                              {fw.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Text Transform (Case) Pills */}
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)', display: 'block', marginBottom: '4px' }}>
                        Text Case / Transform
                      </label>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '4px' }}>
                        {TEXT_TRANSFORMS.map((tt) => {
                          const isSelected = globalSettings.textTransform === tt.value;
                          return (
                            <button
                              key={tt.label}
                              type="button"
                              onClick={() => {
                                setGlobalSettings((prev) => ({ ...prev, textTransform: tt.value }));
                                updatePreviewCanvas();
                              }}
                              style={{
                                padding: '5px 2px',
                                borderRadius: '4px',
                                fontSize: '9px',
                                fontWeight: isSelected ? '700' : '500',
                                backgroundColor: isSelected ? '#A855F7' : 'var(--bg-surface)',
                                color: isSelected ? '#FFFFFF' : 'var(--text-secondary)',
                                border: isSelected ? '1px solid #A855F7' : '1px solid var(--border-subtle)',
                                cursor: 'pointer',
                                textAlign: 'center'
                              }}
                            >
                              {tt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Text Alignment Row */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>
                          Text Alignment
                        </label>
                        {globalSettings.textAlign !== null && (
                          <button
                            onClick={() => {
                              setGlobalSettings((prev) => ({ ...prev, textAlign: null }));
                              updatePreviewCanvas();
                            }}
                            style={{ background: 'none', border: 'none', color: '#A855F7', fontSize: '9px', cursor: 'pointer', padding: 0 }}
                          >
                            Reset to Preset
                          </button>
                        )}
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                        {[
                          { id: 'left', label: 'Left', icon: AlignLeft },
                          { id: 'center', label: 'Center', icon: AlignCenter },
                          { id: 'right', label: 'Right', icon: AlignRight }
                        ].map((align) => {
                          const isSelected = ((globalSettings.textAlign ?? effectiveSelectedStyle?.textAlign) || 'center') === align.id;
                          const Icon = align.icon;
                          return (
                            <button
                              key={align.id}
                              type="button"
                              onClick={() => {
                                setGlobalSettings((prev) => ({ ...prev, textAlign: align.id }));
                                updatePreviewCanvas();
                              }}
                              style={{
                                padding: '6px',
                                borderRadius: 'var(--radius-sm)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '5px',
                                fontSize: '10.5px',
                                fontWeight: isSelected ? '700' : '500',
                                backgroundColor: isSelected ? 'rgba(168, 85, 247, 0.15)' : 'var(--bg-surface)',
                                color: isSelected ? '#A855F7' : 'var(--text-secondary)',
                                border: isSelected ? '1px solid #A855F7' : '1px solid var(--border-subtle)',
                                cursor: 'pointer'
                              }}
                            >
                              <Icon size={13} />
                              <span>{align.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* SCALE & POSITION SLIDERS */}
                  <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Sliders size={13} color="#A855F7" />
                      <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-tertiary)' }}>
                        Scale & Placement
                      </label>
                    </div>

                    {/* Font Scaling Slider */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>
                          Font Size Scale
                        </label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {Math.abs((globalSettings.fontSizeMultiplier || 1.0) - 1.0) > 0.001 && (
                            <button
                              onClick={() => {
                                setGlobalSettings((prev) => ({ ...prev, fontSizeMultiplier: 1.0 }));
                                updatePreviewCanvas();
                              }}
                              style={{ background: 'none', border: 'none', color: '#A855F7', fontSize: '9px', cursor: 'pointer', padding: 0 }}
                            >
                              Reset
                            </button>
                          )}
                          <span style={{ fontSize: '11px', color: '#A855F7', fontWeight: '700' }}>
                            {Math.round(globalSettings.fontSizeMultiplier * 100)}%
                          </span>
                        </div>
                      </div>
                      <input
                        type="range"
                        min="0.75"
                        max="1.35"
                        step="0.05"
                        value={globalSettings.fontSizeMultiplier}
                        onChange={(e) => {
                          setGlobalSettings((prev) => ({ ...prev, fontSizeMultiplier: parseFloat(e.target.value) }));
                          updatePreviewCanvas();
                        }}
                        style={{ width: '100%', accentColor: '#A855F7' }}
                      />
                    </div>

                    {/* Position Y Slider */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>
                          Vertical Placement (Y-Position)
                        </label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {globalSettings.positionY !== null && globalSettings.positionY !== undefined && (
                            <button
                              onClick={() => {
                                setGlobalSettings((prev) => ({ ...prev, positionY: null }));
                                updatePreviewCanvas();
                              }}
                              style={{ background: 'none', border: 'none', color: '#A855F7', fontSize: '9px', cursor: 'pointer', padding: 0 }}
                            >
                              Reset
                            </button>
                          )}
                          <span style={{ fontSize: '11px', color: '#A855F7', fontWeight: '700' }}>
                            {globalSettings.positionY ?? effectiveSelectedStyle?.positionY ?? 74}%
                          </span>
                        </div>
                      </div>
                      <input
                        type="range"
                        min="30"
                        max="90"
                        step="1"
                        value={globalSettings.positionY ?? effectiveSelectedStyle?.positionY ?? 74}
                        onChange={(e) => {
                          setGlobalSettings((prev) => ({ ...prev, positionY: parseInt(e.target.value, 10) }));
                          updatePreviewCanvas();
                        }}
                        style={{ width: '100%', accentColor: '#A855F7' }}
                      />
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '9px', color: 'var(--text-tertiary)', marginTop: '2px' }}>
                        <span>Top (30%)</span>
                        <span>Center-Low (74%)</span>
                        <span>Bottom (90%)</span>
                      </div>
                    </div>
                  </div>

                  {/* COLORS, STROKES & BACKGROUNDS OVERRIDES */}
                  <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Palette size={13} color="#A855F7" />
                      <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-tertiary)' }}>
                        Colors, Outline & Background
                      </label>
                    </div>

                    {/* Primary Text Color */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>
                          Primary Text Color
                        </label>
                        {globalSettings.primaryColor && (
                          <button
                            onClick={() => {
                              setGlobalSettings((prev) => ({ ...prev, primaryColor: null }));
                              updatePreviewCanvas();
                            }}
                            style={{ background: 'none', border: 'none', color: '#A855F7', fontSize: '9px', cursor: 'pointer', padding: 0 }}
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <input
                          type="color"
                          value={globalSettings.primaryColor || effectiveSelectedStyle?.primaryColor || '#FFFFFF'}
                          onChange={(e) => {
                            setGlobalSettings((prev) => ({ ...prev, primaryColor: e.target.value }));
                            updatePreviewCanvas();
                          }}
                          style={{ width: '28px', height: '28px', border: 'none', borderRadius: '4px', cursor: 'pointer', background: 'none' }}
                        />
                        <div style={{ display: 'flex', gap: '3px', flexWrap: 'wrap', flex: 1 }}>
                          {QUICK_COLORS.map((col) => (
                            <div
                              key={col}
                              onClick={() => {
                                setGlobalSettings((prev) => ({ ...prev, primaryColor: col }));
                                updatePreviewCanvas();
                              }}
                              style={{
                                width: '18px',
                                height: '18px',
                                borderRadius: '3px',
                                backgroundColor: col,
                                cursor: 'pointer',
                                border: (globalSettings.primaryColor || effectiveSelectedStyle?.primaryColor) === col ? '2px solid #A855F7' : '1px solid rgba(255,255,255,0.2)'
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Active Word Highlight Color */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <input
                            type="checkbox"
                            checked={(globalSettings.activeHighlightEnabled ?? effectiveSelectedStyle?.activeHighlightEnabled) !== false}
                            onChange={(e) => {
                              setGlobalSettings((prev) => ({ ...prev, activeHighlightEnabled: e.target.checked }));
                              updatePreviewCanvas();
                            }}
                            style={{ width: '13px', height: '13px', accentColor: '#A855F7', cursor: 'pointer' }}
                            title="Enable or disable spoken word karaoke highlight"
                          />
                          <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>
                            Active Spoken Word Highlight
                          </label>
                        </div>
                        {(globalSettings.activeColor || globalSettings.activeHighlightEnabled !== null) && (
                          <button
                            onClick={() => {
                              setGlobalSettings((prev) => ({ ...prev, activeColor: null, activeHighlightEnabled: null }));
                              updatePreviewCanvas();
                            }}
                            style={{ background: 'none', border: 'none', color: '#A855F7', fontSize: '9px', cursor: 'pointer', padding: 0 }}
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', opacity: (globalSettings.activeHighlightEnabled ?? effectiveSelectedStyle?.activeHighlightEnabled) !== false ? 1 : 0.5 }}>
                        <input
                          type="color"
                          disabled={(globalSettings.activeHighlightEnabled ?? effectiveSelectedStyle?.activeHighlightEnabled) === false}
                          value={globalSettings.activeColor || effectiveSelectedStyle?.activeColor || '#FFE600'}
                          onChange={(e) => {
                            setGlobalSettings((prev) => ({ ...prev, activeColor: e.target.value }));
                            updatePreviewCanvas();
                          }}
                          style={{ width: '28px', height: '28px', border: 'none', borderRadius: '4px', cursor: (globalSettings.activeHighlightEnabled ?? effectiveSelectedStyle?.activeHighlightEnabled) === false ? 'not-allowed' : 'pointer', background: 'none' }}
                        />
                        <div style={{ display: 'flex', gap: '3px', flexWrap: 'wrap', flex: 1 }}>
                          {QUICK_COLORS.map((col) => (
                            <div
                              key={col}
                              onClick={() => {
                                if ((globalSettings.activeHighlightEnabled ?? effectiveSelectedStyle?.activeHighlightEnabled) === false) return;
                                setGlobalSettings((prev) => ({ ...prev, activeColor: col }));
                                updatePreviewCanvas();
                              }}
                              style={{
                                width: '18px',
                                height: '18px',
                                borderRadius: '3px',
                                backgroundColor: col,
                                cursor: (globalSettings.activeHighlightEnabled ?? effectiveSelectedStyle?.activeHighlightEnabled) === false ? 'not-allowed' : 'pointer',
                                border: (globalSettings.activeColor || effectiveSelectedStyle?.activeColor) === col ? '2px solid #A855F7' : '1px solid rgba(255,255,255,0.2)'
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Inactive Word Opacity (Luxury Fade) */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>
                          Inactive Word Opacity
                        </label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {globalSettings.inactiveOpacity !== null && globalSettings.inactiveOpacity !== undefined && (
                            <button
                              onClick={() => {
                                setGlobalSettings((prev) => ({ ...prev, inactiveOpacity: null }));
                                updatePreviewCanvas();
                              }}
                              style={{ background: 'none', border: 'none', color: '#A855F7', fontSize: '9px', cursor: 'pointer', padding: 0 }}
                            >
                              Reset
                            </button>
                          )}
                          <span style={{ fontSize: '11px', color: '#A855F7', fontWeight: '700' }}>
                            {globalSettings.inactiveOpacity !== null && globalSettings.inactiveOpacity !== undefined
                              ? `${globalSettings.inactiveOpacity}%`
                              : `Default (${effectiveSelectedStyle?.inactiveOpacity ?? 100}%)`}
                          </span>
                        </div>
                      </div>
                      <input
                        type="range"
                        min="15"
                        max="100"
                        step="1"
                        value={globalSettings.inactiveOpacity ?? effectiveSelectedStyle?.inactiveOpacity ?? 100}
                        onChange={(e) => {
                          setGlobalSettings((prev) => ({ ...prev, inactiveOpacity: parseInt(e.target.value, 10) }));
                          updatePreviewCanvas();
                        }}
                        style={{ width: '100%', accentColor: '#A855F7' }}
                      />
                    </div>

                    {/* Stroke / Outline Width & Color */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>
                          Outline / Stroke Width
                        </label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {globalSettings.strokeWidth !== null && globalSettings.strokeWidth !== undefined && (
                            <button
                              onClick={() => {
                                setGlobalSettings((prev) => ({ ...prev, strokeWidth: null }));
                                updatePreviewCanvas();
                              }}
                              style={{ background: 'none', border: 'none', color: '#A855F7', fontSize: '9px', cursor: 'pointer', padding: 0 }}
                            >
                              Reset
                            </button>
                          )}
                          <span style={{ fontSize: '11px', color: '#A855F7', fontWeight: '700' }}>
                            {globalSettings.strokeWidth !== null
                              ? `${globalSettings.strokeWidth}px`
                              : `Default (${effectiveSelectedStyle?.strokeEnabled !== false ? (effectiveSelectedStyle?.strokeWidth ?? 5) : 0}px)`}
                          </span>
                        </div>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="14"
                        step="1"
                        value={globalSettings.strokeWidth !== null
                          ? globalSettings.strokeWidth
                          : (effectiveSelectedStyle?.strokeEnabled !== false ? (effectiveSelectedStyle?.strokeWidth ?? 5) : 0)}
                        onChange={(e) => {
                          setGlobalSettings((prev) => ({ ...prev, strokeWidth: parseInt(e.target.value, 10) }));
                          updatePreviewCanvas();
                        }}
                        style={{ width: '100%', accentColor: '#A855F7' }}
                      />
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px' }}>
                        <span style={{ fontSize: '10px', color: 'var(--text-tertiary)' }}>Stroke Color:</span>
                        <input
                          type="color"
                          value={globalSettings.strokeColor || effectiveSelectedStyle?.strokeColor || '#000000'}
                          onChange={(e) => {
                            setGlobalSettings((prev) => ({ ...prev, strokeColor: e.target.value }));
                            updatePreviewCanvas();
                          }}
                          style={{ width: '22px', height: '22px', border: 'none', borderRadius: '4px', cursor: 'pointer', background: 'none' }}
                        />
                        <div style={{ display: 'flex', gap: '3px', flexWrap: 'wrap', flex: 1 }}>
                          {['#000000', '#111827', '#FFFFFF', '#FF0055', '#38BDF8'].map((col) => (
                            <div
                              key={col}
                              onClick={() => {
                                setGlobalSettings((prev) => ({ ...prev, strokeColor: col }));
                                updatePreviewCanvas();
                              }}
                              style={{
                                width: '16px',
                                height: '16px',
                                borderRadius: '3px',
                                backgroundColor: col,
                                cursor: 'pointer',
                                border: (globalSettings.strokeColor || effectiveSelectedStyle?.strokeColor) === col ? '2px solid #A855F7' : '1px solid rgba(255,255,255,0.2)'
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Background Box / Pill */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>
                          Background Pill Box
                        </label>
                        {globalSettings.backgroundColor !== null && (
                          <button
                            onClick={() => {
                              setGlobalSettings((prev) => ({ ...prev, backgroundColor: null }));
                              updatePreviewCanvas();
                            }}
                            style={{ background: 'none', border: 'none', color: '#A855F7', fontSize: '9px', cursor: 'pointer', padding: 0 }}
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '4px' }}>
                        {BACKGROUND_BOX_PRESETS.map((bg) => {
                          const isSelected = globalSettings.backgroundColor === bg.value;
                          return (
                            <button
                              key={bg.label}
                              type="button"
                              onClick={() => {
                                setGlobalSettings((prev) => ({ ...prev, backgroundColor: bg.value }));
                                updatePreviewCanvas();
                              }}
                              style={{
                                padding: '5px 2px',
                                borderRadius: '4px',
                                fontSize: '9.5px',
                                fontWeight: isSelected ? '700' : '500',
                                backgroundColor: isSelected ? '#A855F7' : 'var(--bg-surface)',
                                color: isSelected ? '#FFFFFF' : 'var(--text-secondary)',
                                border: isSelected ? '1px solid #A855F7' : '1px solid var(--border-subtle)',
                                cursor: 'pointer',
                                textAlign: 'center'
                              }}
                            >
                              {bg.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* ANIMATION OVERRIDES */}
                  <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Flame size={13} color="#A855F7" />
                      <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-tertiary)' }}>
                        Active Word Animation
                      </label>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                      {ANIMATION_TYPES.map((anim) => {
                        const isSelected = globalSettings.animationType === anim.value;
                        return (
                          <button
                            key={anim.id}
                            type="button"
                            onClick={() => {
                              setGlobalSettings((prev) => ({ ...prev, animationType: anim.value }));
                              updatePreviewCanvas();
                            }}
                            style={{
                              padding: '6px 4px',
                              borderRadius: 'var(--radius-sm)',
                              fontSize: '10px',
                              fontWeight: isSelected ? '700' : '500',
                              backgroundColor: isSelected ? 'rgba(168, 85, 247, 0.15)' : 'var(--bg-surface)',
                              color: isSelected ? '#A855F7' : 'var(--text-secondary)',
                              border: isSelected ? '1px solid #A855F7' : '1px solid var(--border-subtle)',
                              cursor: 'pointer',
                              textAlign: 'center'
                            }}
                          >
                            {anim.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              {/* TAB 2: AI SPEECH & CHUNKING */}
              {activeTab === 'ai' && (
                <>
                  {/* Whisper AI Model */}
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-tertiary)', display: 'block', marginBottom: '6px' }}>
                      Whisper AI Speech Model
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                      {WHISPER_MODELS.map((m) => {
                        const isSelected = globalSettings.whisperModel === m.id;
                        return (
                          <div
                            key={m.id}
                            onClick={() => setGlobalSettings((prev) => ({ ...prev, whisperModel: m.id }))}
                            style={{
                              padding: '6px 10px',
                              borderRadius: 'var(--radius-sm)',
                              border: isSelected ? '1px solid #A855F7' : '1px solid var(--border-subtle)',
                              backgroundColor: isSelected ? 'rgba(168, 85, 247, 0.08)' : 'var(--bg-surface)',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between'
                            }}
                          >
                            <div>
                              <div style={{ fontSize: '11px', fontWeight: '600', color: isSelected ? '#A855F7' : 'var(--text-primary)' }}>
                                {m.name}
                              </div>
                              <div style={{ fontSize: '9px', color: 'var(--text-tertiary)' }}>
                                {m.badge} • {m.size}
                              </div>
                            </div>
                            {isSelected && <Check size={12} color="#A855F7" />}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Spoken Language */}
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)', display: 'block', marginBottom: '4px' }}>
                      Audio Language
                    </label>
                    <select
                      value={globalSettings.language}
                      onChange={(e) => setGlobalSettings((prev) => ({ ...prev, language: e.target.value }))}
                      style={{
                        width: '100%',
                        padding: '6px 8px',
                        borderRadius: 'var(--radius-sm)',
                        backgroundColor: 'var(--bg-surface)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-primary)',
                        fontSize: '11px'
                      }}
                    >
                      {LANGUAGE_OPTIONS.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Words Per Line */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>
                        Words Per Caption Block
                      </label>
                      <span style={{ fontSize: '11px', fontWeight: '700', color: '#A855F7' }}>
                        {globalSettings.maxWordsPerLine} {globalSettings.maxWordsPerLine === 1 ? 'Word (MrBeast)' : 'Words'}
                      </span>
                    </div>
                    <input
                      type="range"
                      min="1"
                      max="5"
                      step="1"
                      value={globalSettings.maxWordsPerLine}
                      onChange={(e) => setGlobalSettings((prev) => ({ ...prev, maxWordsPerLine: parseInt(e.target.value, 10) }))}
                      style={{ width: '100%', accentColor: '#A855F7' }}
                    />
                  </div>

                  {/* AI Smart Toggles */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingTop: '4px' }}>
                    <div>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '11px', color: 'var(--text-primary)' }}>
                        <input
                          type="checkbox"
                          checked={globalSettings.autoEmojiEnabled}
                          onChange={(e) => {
                            setGlobalSettings((prev) => ({ ...prev, autoEmojiEnabled: e.target.checked }));
                            updatePreviewCanvas();
                          }}
                          style={{ accentColor: '#A855F7', width: '14px', height: '14px' }}
                        />
                        <span>Auto-Assign Animated Emojis (🔥, 💰, 🚀)</span>
                      </label>

                      {/* Emoji Style Selection */}
                      {globalSettings.autoEmojiEnabled && (
                        <div style={{ marginLeft: '22px', marginTop: '6px', display: 'flex', gap: '6px' }}>
                          <button
                            type="button"
                            onClick={() => {
                              setGlobalSettings((prev) => ({ ...prev, autoEmojiStyle: 'apple' }));
                              updatePreviewCanvas();
                            }}
                            style={{
                              flex: 1,
                              padding: '4px 6px',
                              borderRadius: '4px',
                              fontSize: '9.5px',
                              fontWeight: (globalSettings.autoEmojiStyle || 'apple') === 'apple' ? '700' : '500',
                              backgroundColor: (globalSettings.autoEmojiStyle || 'apple') === 'apple' ? 'rgba(168, 85, 247, 0.15)' : 'var(--bg-surface)',
                              color: (globalSettings.autoEmojiStyle || 'apple') === 'apple' ? '#A855F7' : 'var(--text-secondary)',
                              border: (globalSettings.autoEmojiStyle || 'apple') === 'apple' ? '1px solid #A855F7' : '1px solid var(--border-subtle)',
                              cursor: 'pointer'
                            }}
                          >
                            🍎 Apple 3D Emojis
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setGlobalSettings((prev) => ({ ...prev, autoEmojiStyle: 'native' }));
                              updatePreviewCanvas();
                            }}
                            style={{
                              flex: 1,
                              padding: '4px 6px',
                              borderRadius: '4px',
                              fontSize: '9.5px',
                              fontWeight: globalSettings.autoEmojiStyle === 'native' ? '700' : '500',
                              backgroundColor: globalSettings.autoEmojiStyle === 'native' ? 'rgba(168, 85, 247, 0.15)' : 'var(--bg-surface)',
                              color: globalSettings.autoEmojiStyle === 'native' ? '#A855F7' : 'var(--text-secondary)',
                              border: globalSettings.autoEmojiStyle === 'native' ? '1px solid #A855F7' : '1px solid var(--border-subtle)',
                              cursor: 'pointer'
                            }}
                          >
                            🔤 Native Emojis
                          </button>
                        </div>
                      )}
                    </div>

                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '11px', color: 'var(--text-primary)' }}>
                      <input
                        type="checkbox"
                        checked={globalSettings.autoEmphasisEnabled}
                        onChange={(e) => {
                          setGlobalSettings((prev) => ({ ...prev, autoEmphasisEnabled: e.target.checked }));
                          updatePreviewCanvas();
                        }}
                        style={{ accentColor: '#A855F7', width: '14px', height: '14px' }}
                      />
                      <span>Highlight Power Keywords with Accent Colors</span>
                    </label>

                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '11px', color: 'var(--text-primary)' }}>
                      <input
                        type="checkbox"
                        checked={globalSettings.removePunctuation}
                        onChange={(e) => setGlobalSettings((prev) => ({ ...prev, removePunctuation: e.target.checked }))}
                        style={{ accentColor: '#A855F7', width: '14px', height: '14px' }}
                      />
                      <span>Remove Punctuation Marks</span>
                    </label>

                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '11px', color: 'var(--text-primary)' }}>
                      <input
                        type="checkbox"
                        checked={globalSettings.applyCleanupRules !== false}
                        onChange={(e) => setGlobalSettings((prev) => ({ ...prev, applyCleanupRules: e.target.checked }))}
                        style={{ accentColor: '#A855F7', width: '14px', height: '14px' }}
                      />
                      <span>Apply Saved Transcript Cleanup Rules ({(cleanupRules || []).filter((r) => r.enabled).length} active)</span>
                    </label>
                  </div>
                </>
              )}

              {/* TAB 3: EXPORT FORMAT, QUALITY & HARDWARE ENGINES */}
              {activeTab === 'export' && (
                <>
                  {/* Export Destination & Backend Disk Space */}
                  <div
                    style={{
                      padding: '10px',
                      borderRadius: 'var(--radius-md)',
                      border: globalSettings.outputDir ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid var(--border-subtle)',
                      backgroundColor: globalSettings.outputDir ? 'rgba(16, 185, 129, 0.06)' : 'var(--bg-surface)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                      <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-tertiary)' }}>
                        Export Destination & Disk Space
                      </label>
                      {globalSettings.outputDir && (
                        <span style={{ fontSize: '9px', fontWeight: '700', color: '#10B981', backgroundColor: 'rgba(16, 185, 129, 0.12)', padding: '2px 6px', borderRadius: '4px' }}>
                          Direct to PC • 0 MB backend
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        padding: '6px 8px',
                        borderRadius: 'var(--radius-sm)',
                        backgroundColor: 'var(--bg-canvas)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: '10.5px',
                        color: globalSettings.outputDir ? 'var(--text-primary)' : 'var(--text-tertiary)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                      title={globalSettings.outputDir || 'Default: Browser Download (temporary backend storage)'}
                    >
                      {globalSettings.outputDir || 'Default: Browser Download (temp backend)'}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <button
                        type="button"
                        onClick={handleChooseOutputFolder}
                        disabled={!backendAvailable || isProcessing}
                        className="btn-secondary"
                        style={{ flex: 1, fontSize: '10.5px', padding: '5px 8px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}
                      >
                        <Folder size={12} color="#A855F7" />
                        <span>Choose Folder</span>
                      </button>
                      {globalSettings.outputDir && (
                        <>
                          <button
                            type="button"
                            onClick={() => openLocalFolder(globalSettings.outputDir).catch(() => {})}
                            className="btn-secondary"
                            style={{ fontSize: '10.5px', padding: '5px 8px', display: 'flex', alignItems: 'center', gap: '4px', color: '#10B981' }}
                            title="Open output folder"
                          >
                            <FolderOpen size={12} />
                            <span>Open</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setGlobalSettings({ outputDir: '' })}
                            disabled={isProcessing}
                            className="btn-ghost"
                            style={{ fontSize: '10.5px', padding: '5px 8px', color: 'var(--text-tertiary)' }}
                            title="Clear custom folder"
                          >
                            Clear
                          </button>
                        </>
                      )}
                    </div>

                    <label style={{ display: 'flex', alignItems: 'center', gap: '7px', cursor: 'pointer', fontSize: '10.5px', color: 'var(--text-primary)' }}>
                      <input
                        type="checkbox"
                        checked={globalSettings.autoCleanupBackendExports !== false}
                        onChange={(e) => setGlobalSettings({ autoCleanupBackendExports: e.target.checked })}
                        style={{ accentColor: '#A855F7', width: '13px', height: '13px' }}
                      />
                      <span>Auto-delete backend temp exports after download / ZIP</span>
                    </label>

                    {!globalSettings.outputDir && (
                      <label style={{ display: 'flex', alignItems: 'center', gap: '7px', cursor: 'pointer', fontSize: '10.5px', color: 'var(--text-primary)' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(globalSettings.autoDownloadOnComplete)}
                          onChange={(e) => setGlobalSettings({ autoDownloadOnComplete: e.target.checked })}
                          style={{ accentColor: '#A855F7', width: '13px', height: '13px' }}
                        />
                        <span>Auto-download each video &amp; free backend space immediately</span>
                      </label>
                    )}

                    {backendAvailable && (
                      <div
                        style={{
                          paddingTop: '6px',
                          borderTop: '1px solid var(--border-subtle)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '10px', color: 'var(--text-secondary)' }}>
                          <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <HardDrive size={11} color="#A855F7" />
                            <span>
                              Exports: <strong>{storageStats?.exports?.mb ?? 0} MB</strong>
                              {' • '}
                              Unused Uploads: <strong>{storageStats?.unused_uploads?.mb ?? 0} MB</strong>
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={fetchStorageStats}
                            className="btn-ghost"
                            style={{ padding: '2px', color: 'var(--text-tertiary)' }}
                            title="Refresh backend storage stats"
                          >
                            <RefreshCw size={11} />
                          </button>
                        </div>

                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button
                            type="button"
                            onClick={() => handleCleanBackendStorage(['exports'])}
                            disabled={isCleaningStorage || isProcessing || !(storageStats?.exports?.bytes > 0)}
                            className="btn-secondary"
                            style={{ flex: 1, fontSize: '10px', padding: '4px 6px' }}
                          >
                            Clear Exports
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCleanBackendStorage(['unused_uploads'])}
                            disabled={isCleaningStorage || isProcessing || !(storageStats?.unused_uploads?.bytes > 0)}
                            className="btn-secondary"
                            style={{ flex: 1, fontSize: '10px', padding: '4px 6px' }}
                          >
                            Clear Unused Uploads
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Render Engine Selector */}
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-tertiary)', display: 'block', marginBottom: '6px' }}>
                      Render Engine
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      <div
                        onClick={() => setGlobalSettings((prev) => ({ ...prev, engineType: 'hybrid' }))}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 'var(--radius-md)',
                          border: globalSettings.engineType === 'hybrid' ? '2px solid #A855F7' : '1px solid var(--border-subtle)',
                          backgroundColor: globalSettings.engineType === 'hybrid' ? 'rgba(168, 85, 247, 0.08)' : 'var(--bg-surface)',
                          cursor: 'pointer'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: '11px', fontWeight: '700', color: globalSettings.engineType === 'hybrid' ? '#A855F7' : 'var(--text-primary)' }}>
                            ✨ Hybrid Studio (Canvas 2D Alpha + NVENC)
                          </span>
                          <span style={{ fontSize: '9px', fontWeight: '700', color: '#10B981', backgroundColor: 'rgba(16, 185, 129, 0.1)', padding: '1px 5px', borderRadius: '4px' }}>
                            RECOMMENDED
                          </span>
                        </div>
                        <div style={{ fontSize: '10px', color: 'var(--text-tertiary)', marginTop: '2px' }}>
                          100% preview design parity (Adobe CC fonts, pills, emojis) + untouched native video color via FFmpeg NVENC
                        </div>
                      </div>

                      <div
                        onClick={() => setGlobalSettings((prev) => ({ ...prev, engineType: 'client_canvas' }))}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 'var(--radius-md)',
                          border: globalSettings.engineType === 'client_canvas' ? '2px solid #A855F7' : '1px solid var(--border-subtle)',
                          backgroundColor: globalSettings.engineType === 'client_canvas' ? 'rgba(168, 85, 247, 0.08)' : 'var(--bg-surface)',
                          cursor: 'pointer'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: '11px', fontWeight: '700', color: globalSettings.engineType === 'client_canvas' ? '#A855F7' : 'var(--text-primary)' }}>
                            🚀 Client Canvas (Browser WebCodecs)
                          </span>
                        </div>
                        <div style={{ fontSize: '10px', color: 'var(--text-tertiary)', marginTop: '2px' }}>
                          Exact 1:1 Canvas 2D frame composition & audio sync 100% in browser
                        </div>
                      </div>

                      <div
                        onClick={() => !queueRequiresCanvasEngine && setGlobalSettings((prev) => ({ ...prev, engineType: 'ass' }))}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 'var(--radius-md)',
                          border: globalSettings.engineType === 'ass' ? '2px solid #A855F7' : '1px solid var(--border-subtle)',
                          backgroundColor: globalSettings.engineType === 'ass' ? 'rgba(168, 85, 247, 0.08)' : 'var(--bg-surface)',
                          cursor: queueRequiresCanvasEngine ? 'not-allowed' : 'pointer',
                          opacity: queueRequiresCanvasEngine ? 0.42 : 1
                        }}
                        title={queueRequiresCanvasEngine ? 'Disabled: queue contains Dynamic Grid / AI Director items' : 'Hardware libass subtitle burn-in'}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: '11px', fontWeight: '700', color: globalSettings.engineType === 'ass' ? '#A855F7' : 'var(--text-primary)' }}>
                            ⚡ ASS Fast Burn (FFmpeg)
                          </span>
                          {queueRequiresCanvasEngine && (
                            <span style={{ fontSize: '8px', fontWeight: '700', color: '#F3D06B', backgroundColor: 'rgba(243, 208, 107, 0.14)', padding: '1px 5px', borderRadius: '4px' }}>
                              DISABLED
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '10px', color: 'var(--text-tertiary)', marginTop: '2px' }}>
                          {queueRequiresCanvasEngine ? 'Unavailable for Dynamic Grid / AI Director' : 'Hardware libass subtitle burn-in'}
                        </div>
                      </div>

                      <div
                        onClick={() => !queueRequiresCanvasEngine && setGlobalSettings((prev) => ({ ...prev, engineType: 'dom' }))}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 'var(--radius-md)',
                          border: globalSettings.engineType === 'dom' ? '2px solid #A855F7' : '1px solid var(--border-subtle)',
                          backgroundColor: globalSettings.engineType === 'dom' ? 'rgba(168, 85, 247, 0.08)' : 'var(--bg-surface)',
                          cursor: queueRequiresCanvasEngine ? 'not-allowed' : 'pointer',
                          opacity: queueRequiresCanvasEngine ? 0.42 : 1
                        }}
                        title={queueRequiresCanvasEngine ? 'Disabled: queue contains Dynamic Grid / AI Director items' : 'Server-side headless Chrome frame renderer'}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: '11px', fontWeight: '700', color: globalSettings.engineType === 'dom' ? '#A855F7' : 'var(--text-primary)' }}>
                            🌐 Backend Chrome DOM Engine
                          </span>
                          {queueRequiresCanvasEngine && (
                            <span style={{ fontSize: '8px', fontWeight: '700', color: '#F3D06B', backgroundColor: 'rgba(243, 208, 107, 0.14)', padding: '1px 5px', borderRadius: '4px' }}>
                              DISABLED
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '10px', color: 'var(--text-tertiary)', marginTop: '2px' }}>
                          {queueRequiresCanvasEngine ? 'Unavailable for Dynamic Grid / AI Director' : 'Server-side headless Chrome frame renderer'}
                        </div>
                      </div>
                    </div>
                    {queueRequiresCanvasEngine && (
                      <div style={{
                        marginTop: '6px',
                        padding: '7px 9px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'rgba(243, 208, 107, 0.1)',
                        border: '1px solid rgba(243, 208, 107, 0.35)',
                        fontSize: '10px',
                        color: '#F3D06B',
                        lineHeight: '1.35'
                      }}>
                        Queue contains Dynamic Grid / AI Director items — ASS &amp; legacy DOM engines are disabled and routed to <strong>Hybrid Studio</strong> or <strong>Client Canvas</strong>.
                      </div>
                    )}
                  </div>

                  {/* Hardware Acceleration Mode (for Backend) */}
                  {globalSettings.engineType !== 'client_canvas' && (
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-tertiary)', display: 'block', marginBottom: '6px' }}>
                        Hardware Acceleration
                      </label>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px' }}>
                        <button
                          type="button"
                          onClick={() => setGlobalSettings((prev) => ({ ...prev, encoderMode: 'gpu_nvenc' }))}
                          style={{
                            padding: '6px 8px',
                            borderRadius: 'var(--radius-sm)',
                            fontSize: '10px',
                            fontWeight: globalSettings.encoderMode === 'gpu_nvenc' ? '700' : '500',
                            backgroundColor: globalSettings.encoderMode === 'gpu_nvenc' ? 'rgba(168, 85, 247, 0.15)' : 'var(--bg-surface)',
                            color: globalSettings.encoderMode === 'gpu_nvenc' ? '#A855F7' : 'var(--text-secondary)',
                            border: globalSettings.encoderMode === 'gpu_nvenc' ? '1px solid #A855F7' : '1px solid var(--border-subtle)',
                            cursor: 'pointer',
                            textAlign: 'center'
                          }}
                        >
                          ⚡ GPU NVENC (Fast)
                        </button>
                        <button
                          type="button"
                          onClick={() => setGlobalSettings((prev) => ({ ...prev, encoderMode: 'cpu' }))}
                          style={{
                            padding: '6px 8px',
                            borderRadius: 'var(--radius-sm)',
                            fontSize: '10px',
                            fontWeight: globalSettings.encoderMode === 'cpu' ? '700' : '500',
                            backgroundColor: globalSettings.encoderMode === 'cpu' ? 'rgba(168, 85, 247, 0.15)' : 'var(--bg-surface)',
                            color: globalSettings.encoderMode === 'cpu' ? '#A855F7' : 'var(--text-secondary)',
                            border: globalSettings.encoderMode === 'cpu' ? '1px solid #A855F7' : '1px solid var(--border-subtle)',
                            cursor: 'pointer',
                            textAlign: 'center'
                          }}
                        >
                          🖥️ CPU libx264 (Safe)
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Video Quality / Bitrate */}
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-tertiary)', display: 'block', marginBottom: '6px' }}>
                      Video Quality & Encoding Bitrate
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                      {VIDEO_QUALITY_OPTIONS.map((q) => {
                        const isSelected = (globalSettings.videoQuality || 'crf18') === q.id;
                        return (
                          <div
                            key={q.id}
                            onClick={() => setGlobalSettings((prev) => ({ ...prev, videoQuality: q.id }))}
                            style={{
                              padding: '6px 10px',
                              borderRadius: 'var(--radius-sm)',
                              border: isSelected ? '1px solid #A855F7' : '1px solid var(--border-subtle)',
                              backgroundColor: isSelected ? 'rgba(168, 85, 247, 0.08)' : 'var(--bg-surface)',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between'
                            }}
                          >
                            <div>
                              <div style={{ fontSize: '11px', fontWeight: '600', color: isSelected ? '#A855F7' : 'var(--text-primary)' }}>
                                {q.label}
                              </div>
                              <div style={{ fontSize: '9px', color: 'var(--text-tertiary)' }}>
                                {q.sub}
                              </div>
                            </div>
                            {isSelected && <Check size={12} color="#A855F7" />}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Target Frame Rate (FPS) */}
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-tertiary)', display: 'block', marginBottom: '6px' }}>
                      Target Frame Rate (FPS)
                    </label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                      {FPS_OPTIONS.map((f) => {
                        const isSelected = (globalSettings.targetFps || 'source') === f.id;
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setGlobalSettings((prev) => ({ ...prev, targetFps: f.id }))}
                            style={{
                              padding: '6px 4px',
                              borderRadius: 'var(--radius-sm)',
                              fontSize: '10px',
                              fontWeight: isSelected ? '700' : '500',
                              backgroundColor: isSelected ? 'rgba(168, 85, 247, 0.15)' : 'var(--bg-surface)',
                              color: isSelected ? '#A855F7' : 'var(--text-secondary)',
                              border: isSelected ? '1px solid #A855F7' : '1px solid var(--border-subtle)',
                              cursor: 'pointer',
                              textAlign: 'center'
                            }}
                          >
                            {f.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Target Export Resolution */}
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-tertiary)', display: 'block', marginBottom: '6px' }}>
                      Target Export Resolution
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                      {RESOLUTION_OPTIONS.map((res) => {
                        const isSelected = globalSettings.resolution === res.id;
                        return (
                          <div
                            key={res.id}
                            onClick={() => setGlobalSettings((prev) => ({ ...prev, resolution: res.id }))}
                            style={{
                              padding: '6px 10px',
                              borderRadius: 'var(--radius-sm)',
                              border: isSelected ? '1px solid #A855F7' : '1px solid var(--border-subtle)',
                              backgroundColor: isSelected ? 'rgba(168, 85, 247, 0.08)' : 'var(--bg-surface)',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between'
                            }}
                          >
                            <div>
                              <div style={{ fontSize: '11px', fontWeight: '600', color: isSelected ? '#A855F7' : 'var(--text-primary)' }}>
                                {res.label}
                              </div>
                              <div style={{ fontSize: '9px', color: 'var(--text-tertiary)' }}>
                                {res.sub}
                              </div>
                            </div>
                            {isSelected && <Check size={12} color="#A855F7" />}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Output Filename Pattern */}
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-tertiary)', display: 'block', marginBottom: '6px' }}>
                      Output Filename Pattern
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                      {FILENAME_PATTERNS.map((p) => {
                        const isSelected = (globalSettings.filenamePattern || '{name}_captioned') === p.id;
                        return (
                          <div
                            key={p.id}
                            onClick={() => setGlobalSettings((prev) => ({ ...prev, filenamePattern: p.id }))}
                            style={{
                              padding: '6px 10px',
                              borderRadius: 'var(--radius-sm)',
                              border: isSelected ? '1px solid #A855F7' : '1px solid var(--border-subtle)',
                              backgroundColor: isSelected ? 'rgba(168, 85, 247, 0.08)' : 'var(--bg-surface)',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between'
                            }}
                          >
                            <div style={{ fontSize: '11px', fontWeight: isSelected ? '700' : '500', color: isSelected ? '#A855F7' : 'var(--text-primary)', fontFamily: 'monospace' }}>
                              {p.label}
                            </div>
                            {isSelected && <Check size={12} color="#A855F7" />}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* EXISTING PROJECTS PICKER MODAL / OVERLAY                                   */}
        {/* ========================================================================= */}
        {isProjectPickerOpen && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              backgroundColor: 'rgba(0, 0, 0, 0.85)',
              backdropFilter: 'blur(10px)',
              zIndex: 100,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '24px'
            }}
          >
            <div
              style={{
                width: '90%',
                maxWidth: '900px',
                height: '80%',
                maxHeight: '680px',
                backgroundColor: 'var(--bg-panel)',
                borderRadius: 'var(--radius-xl)',
                border: '1px solid var(--border-hover)',
                boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden'
              }}
            >
              {/* Header */}
              <div
                style={{
                  padding: '14px 20px',
                  borderBottom: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: 'var(--bg-surface)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <BookOpen size={18} color="#A855F7" />
                  <div>
                    <h3 style={{ margin: 0, fontSize: '15px', fontWeight: '700', color: 'var(--text-primary)' }}>
                      Add From Existing Saved Projects
                    </h3>
                    <p style={{ margin: 0, fontSize: '11px', color: 'var(--text-secondary)' }}>
                      Select projects to queue up for batch processing with their custom subtitles & styles preserved.
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => setIsProjectPickerOpen(false)}
                  className="btn-ghost"
                  style={{ padding: '6px', color: 'var(--text-tertiary)' }}
                >
                  <X size={16} />
                </button>
              </div>

              {/* Search & Bulk Selection Bar */}
              <div
                style={{
                  padding: '12px 20px',
                  borderBottom: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  backgroundColor: 'var(--bg-canvas)'
                }}
              >
                <div style={{ position: 'relative', flex: 1, maxWidth: '360px' }}>
                  <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-tertiary)' }} />
                  <input
                    type="text"
                    placeholder="Search projects by title..."
                    value={projectSearchQuery}
                    onChange={(e) => setProjectSearchQuery(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '6px 10px 6px 32px',
                      fontSize: '12px',
                      borderRadius: 'var(--radius-md)',
                      backgroundColor: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-primary)',
                      outline: 'none'
                    }}
                  />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <button
                    onClick={selectAllProjects}
                    className="btn-secondary"
                    style={{ fontSize: '11px', padding: '5px 10px' }}
                  >
                    Select All
                  </button>
                  <button
                    onClick={deselectAllProjects}
                    className="btn-ghost"
                    style={{ fontSize: '11px', padding: '5px 10px', color: 'var(--text-tertiary)' }}
                  >
                    Deselect All
                  </button>
                </div>
              </div>

              {/* Projects Grid */}
              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 20px' }}>
                {filteredPickerProjects.length === 0 ? (
                  <div style={{ textAlign: 'center', color: 'var(--text-tertiary)', padding: '40px 20px' }}>
                    <BookOpen size={32} style={{ opacity: 0.3, marginBottom: '8px' }} />
                    <div style={{ fontSize: '13px', fontWeight: '600' }}>No Projects Found</div>
                    <div style={{ fontSize: '11px' }}>Create projects in the Projects Hub first or upload videos above.</div>
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '12px' }}>
                    {filteredPickerProjects.map((proj) => {
                      const isSelected = selectedProjectPickerIds.has(proj.id);
                      const isAlreadyQueued = queue.some((q) => q.projectId === proj.id);
                      const captionCount = Array.isArray(proj.segments)
                        ? proj.segments.length
                        : Number(proj.linesCount || 0);
                      const hasCaptions = captionCount > 0;
                      const aspect = proj.aspectRatio || '9:16';
                      const durText = typeof proj.duration === 'number' ? formatDuration(proj.duration) : (proj.duration || '00:30');

                      const thumbUrl = proj.thumbnailUrl || (proj.linkedSourcePath || proj.videoFilename
                        ? `${BACKEND_URL}/api/media/thumbnail?filename=${encodeURIComponent(proj.videoFilename || '')}&path=${encodeURIComponent(proj.linkedSourcePath || '')}&time_offset=0`
                        : null);

                      return (
                        <div
                          key={proj.id}
                          onClick={() => {
                            if (!isAlreadyQueued) toggleProjectSelection(proj.id);
                          }}
                          style={{
                            borderRadius: 'var(--radius-md)',
                            backgroundColor: isSelected ? 'rgba(168, 85, 247, 0.08)' : 'var(--bg-panel)',
                            border: isSelected ? '2px solid #A855F7' : '1px solid var(--border-subtle)',
                            padding: '10px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '8px',
                            cursor: isAlreadyQueued ? 'not-allowed' : 'pointer',
                            opacity: isAlreadyQueued ? 0.5 : 1,
                            position: 'relative',
                            transition: 'all 120ms ease'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div
                              style={{
                                width: '48px',
                                height: '48px',
                                borderRadius: '6px',
                                backgroundColor: '#000000',
                                flexShrink: 0,
                                overflow: 'hidden',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center'
                              }}
                            >
                              {thumbUrl ? (
                                <img src={thumbUrl} alt="thumb" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                              ) : (
                                <Film size={18} color="var(--text-tertiary)" />
                              )}
                            </div>

                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {proj.title || 'Untitled Project'}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '10px', color: 'var(--text-tertiary)', marginTop: '2px' }}>
                                <span style={{ backgroundColor: 'var(--bg-surface)', padding: '1px 5px', borderRadius: '3px' }}>{aspect}</span>
                                <span>•</span>
                                <span>{durText}</span>
                              </div>
                              <div style={{ fontSize: '9.5px', color: hasCaptions ? '#10B981' : 'var(--text-tertiary)', marginTop: '2px' }}>
                                {hasCaptions ? `✓ ${captionCount} caption blocks` : '• No captions yet'}
                              </div>
                            </div>

                            <div style={{ flexShrink: 0 }}>
                              {isAlreadyQueued ? (
                                <span style={{ fontSize: '9px', fontWeight: '700', color: 'var(--text-tertiary)', backgroundColor: 'var(--bg-surface)', padding: '2px 5px', borderRadius: '4px' }}>
                                  QUEUED
                                </span>
                              ) : isSelected ? (
                                <CheckSquare size={16} color="#A855F7" />
                              ) : (
                                <Square size={16} color="var(--text-tertiary)" />
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Footer */}
              <div
                style={{
                  padding: '12px 20px',
                  borderTop: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: 'var(--bg-surface)'
                }}
              >
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                  Selected: <strong>{selectedProjectPickerIds.size}</strong> project{selectedProjectPickerIds.size === 1 ? '' : 's'}
                </div>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    onClick={() => setIsProjectPickerOpen(false)}
                    className="btn-secondary"
                    style={{ fontSize: '11px', padding: '6px 12px' }}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleImportSelectedProjects}
                    disabled={selectedProjectPickerIds.size === 0}
                    className="btn-primary"
                    style={{
                      fontSize: '11px',
                      padding: '6px 16px',
                      background: selectedProjectPickerIds.size === 0 ? 'var(--bg-surface-active)' : 'linear-gradient(135deg, #A855F7 0%, #6366F1 100%)',
                      border: 'none',
                      color: selectedProjectPickerIds.size === 0 ? 'var(--text-tertiary)' : '#FFFFFF',
                      cursor: selectedProjectPickerIds.size === 0 ? 'not-allowed' : 'pointer'
                    }}
                  >
                    Add Selected to Queue ({selectedProjectPickerIds.size})
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
