import React, { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import { 
  UploadCloud, 
  Sparkles, 
  Film, 
  Eye, 
  EyeOff, 
  Maximize, 
  Music,
  RotateCcw,
  Hand,
  Link2,
  AlertTriangle,
  RefreshCw,
  FolderOpen,
  Sliders,
  Sun,
  Check
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '../store/useEditorStore';
import { renderPreviewOverlay, findActiveSegment, shouldUseDynamicGrid } from '../engine/captionCanvasRenderer';
import { createCaptionScene } from '../engine/captionScene';
import { findActiveSegmentId } from '../engine/animator';
import { ensureFontLoaded, ensureFontPackLoaded, ensureMotionDirectionFontsLoaded, onFontLoaded } from '../engine/fontLoader';
import { createBeatSfxTracker, unlockSfxAudio } from '../engine/sfxSynthesizer';
import { TransportControls } from './TransportControls';
import { CaptionDragHandle } from './CaptionDragHandle';
import {
  AUDIO_SEAM_FADE_SEC,
  timelineToSourceTime,
  sourceToTimelineTime,
  getCutMarkerTimes,
  isTimelineEdited
} from '../engine/clipTimeline';

function findActiveBeatAtTime(motionDirection, currentTime) {
  const beats = Array.isArray(motionDirection?.beats) ? motionDirection.beats : [];
  if (beats.length === 0) return null;
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    if (currentTime >= b.start && (currentTime < b.end || (i === beats.length - 1 && currentTime <= b.end))) {
      return b;
    }
  }
  return null;
}

const CaptionDragHandleLayer = React.memo(({ style, isDragging, onMouseDown }) => {
  const activeSegmentId = useEditorStore((s) => findActiveSegmentId(s.segments, s.currentTime));
  const activeSegment = useEditorStore((s) => (
    activeSegmentId ? (s.segments || []).find((seg) => seg.id === activeSegmentId) || null : null
  ));
  const activeBeat = useEditorStore((s) => (
    s.style?.layoutMode === 'ai_director' ? findActiveBeatAtTime(s.motionDirection, s.currentTime) : null
  ));

  if (!activeSegment && !(style?.layoutMode === 'ai_director' && activeBeat)) return null;
  return (
    <CaptionDragHandle
      style={style}
      activeSegment={activeSegment}
      activeBeat={activeBeat}
      isDragging={isDragging}
      onMouseDown={onMouseDown}
    />
  );
});

export const VideoPlayer = () => {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const stageViewportRef = useRef(null);
  const isRenderingRef = useRef(false);
  const lastDrawnTimeRef = useRef(-1);
  const wasCanvasEmptyRef = useRef(false);

  const {
    videoFile,
    videoUrl,
    videoFilename,
    videoFps,
    videoWidth,
    videoHeight,
    seekRequestTime,
    duration,
    sourceDuration,
    videoClips,
    isPlaying,
    volume,
    isMuted,
    playbackRate,
    aspectRatio,
    setAspectRatio,
    showSafeZones,
    studioColorMatch,
    toggleStudioColorMatch,
    videoBrightness,
    videoContrast,
    videoColorSpace,
    setVideoBrightness,
    setVideoContrast,
    setVideoColorSpace,
    resetVideoPicture,
    matchColorSpaceRec709,
    isColorTagged,
    segments,
    style,
    motionDirection,
    setSourceDuration,
    splitClipAtPlayhead,
    resetVideoClips,
    setVideoDimensions,
    setCurrentTime,
    setIsPlaying,
    setVolume,
    setIsMuted,
    setPlaybackRate,
    updateStyle,
    updateBeat,
    pushHistoryState,
    triggerAutoSave,
    triggerVideoPicker,
    handleFileSelected,
    loadDemoData,
    setMediaElement,
    togglePlay,
    // Premiere Pro Zero-Copy Media Linking state & actions
    isMediaLinked,
    linkedSourcePath,
    mediaOffline,
    activeProjectId,
    linkLocalVideoFile,
    relinkProjectMedia,
    customKeywordRules,
    getCustomDictionary,
    getCustomEmphasisKeywords
  } = useEditorStore(useShallow((s) => ({
    videoFile: s.videoFile,
    videoUrl: s.videoUrl,
    videoFilename: s.videoFilename,
    videoFps: s.videoFps,
    videoWidth: s.videoWidth,
    videoHeight: s.videoHeight,
    seekRequestTime: s.seekRequestTime,
    duration: s.duration,
    sourceDuration: s.sourceDuration,
    videoClips: s.videoClips,
    isPlaying: s.isPlaying,
    volume: s.volume,
    isMuted: s.isMuted,
    playbackRate: s.playbackRate,
    aspectRatio: s.aspectRatio,
    setAspectRatio: s.setAspectRatio,
    showSafeZones: s.showSafeZones,
    studioColorMatch: s.studioColorMatch,
    toggleStudioColorMatch: s.toggleStudioColorMatch,
    videoBrightness: s.videoBrightness,
    videoContrast: s.videoContrast,
    videoColorSpace: s.videoColorSpace,
    setVideoBrightness: s.setVideoBrightness,
    setVideoContrast: s.setVideoContrast,
    setVideoColorSpace: s.setVideoColorSpace,
    resetVideoPicture: s.resetVideoPicture,
    matchColorSpaceRec709: s.matchColorSpaceRec709,
    isColorTagged: s.isColorTagged,
    segments: s.segments,
    style: s.style,
    motionDirection: s.motionDirection,
    setSourceDuration: s.setSourceDuration,
    splitClipAtPlayhead: s.splitClipAtPlayhead,
    resetVideoClips: s.resetVideoClips,
    setVideoDimensions: s.setVideoDimensions,
    setCurrentTime: s.setCurrentTime,
    setIsPlaying: s.setIsPlaying,
    setVolume: s.setVolume,
    setIsMuted: s.setIsMuted,
    setPlaybackRate: s.setPlaybackRate,
    updateStyle: s.updateStyle,
    updateBeat: s.updateBeat,
    pushHistoryState: s.pushHistoryState,
    triggerAutoSave: s.triggerAutoSave,
    triggerVideoPicker: s.triggerVideoPicker,
    handleFileSelected: s.handleFileSelected,
    loadDemoData: s.loadDemoData,
    setMediaElement: s.setMediaElement,
    togglePlay: s.togglePlay,
    isMediaLinked: s.isMediaLinked,
    linkedSourcePath: s.linkedSourcePath,
    mediaOffline: s.mediaOffline,
    activeProjectId: s.activeProjectId,
    linkLocalVideoFile: s.linkLocalVideoFile,
    relinkProjectMedia: s.relinkProjectMedia,
    customKeywordRules: s.customKeywordRules,
    getCustomDictionary: s.getCustomDictionary,
    getCustomEmphasisKeywords: s.getCustomEmphasisKeywords
  })));

  // Drag and Drop Import State
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const dragCounterRef = useRef(0);

  // Display Viewport & Zoom State
  const [viewportDims, setViewportDims] = useState({ width: 380, height: 560 });
  const [previewZoom, setPreviewZoom] = useState(1.0); // 1.0 = Fit scale
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [isDraggingCaption, setIsDraggingCaption] = useState(false);
  const [mediaLoadError, setMediaLoadError] = useState(false);
  const [showPicturePopover, setShowPicturePopover] = useState(false);
  const [isTaggingColorSpace, setIsTaggingColorSpace] = useState(false);
  const [colorSpaceSuccessMsg, setColorSpaceSuccessMsg] = useState('');
  const picturePopoverRef = useRef(null);
  const panStartRef = useRef({ x: 0, y: 0 });
  const pendingSeekTimeRef = useRef(null);
  const pendingSeekSetAtRef = useRef(0);
  const seekSafetyTimerRef = useRef(null);
  const seamFadeTimerRef = useRef(null);
  const errorRetryCountRef = useRef(0);
  const sfxTrackerRef = useRef(null);
  if (!sfxTrackerRef.current) {
    sfxTrackerRef.current = createBeatSfxTracker();
  }

  useEffect(() => {
    if (!isPlaying) {
      sfxTrackerRef.current?.reset();
    } else if (useEditorStore.getState().motionDirection?.audio?.cutSfxEnabled) {
      unlockSfxAudio();
    }
  }, [isPlaying]);

  const handleUserTogglePlay = useCallback(() => {
    if (useEditorStore.getState().motionDirection?.audio?.cutSfxEnabled) {
      unlockSfxAudio();
    }
    togglePlay();
  }, [togglePlay]);

  useEffect(() => {
    setMediaLoadError(false);
    errorRetryCountRef.current = 0;
    pendingSeekTimeRef.current = null;
    pendingSeekSetAtRef.current = 0;
    if (seekSafetyTimerRef.current) {
      clearTimeout(seekSafetyTimerRef.current);
      seekSafetyTimerRef.current = null;
    }
    if (seamFadeTimerRef.current) {
      clearTimeout(seamFadeTimerRef.current);
      seamFadeTimerRef.current = null;
    }
  }, [videoUrl]);

  const effectiveDuration = useMemo(() => {
    const hasClips = Boolean((videoUrl || videoFile) && Array.isArray(videoClips) && videoClips.length > 0);
    if (hasClips) {
      return Math.max(0.1, Number(duration) || 0);
    }
    const maxSegEnd = Array.isArray(segments) && segments.length > 0
      ? segments.reduce((m, s) => Math.max(m, Number(s?.end) || 0), 0)
      : 0;
    return Math.max(0.1, Number(duration) || 0, maxSegEnd);
  }, [duration, segments, videoUrl, videoFile, videoClips]);

  // Close picture popover on click outside
  useEffect(() => {
    if (!showPicturePopover) return;
    const handleClickOutside = (e) => {
      if (picturePopoverRef.current && !picturePopoverRef.current.contains(e.target)) {
        setShowPicturePopover(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showPicturePopover]);

  const videoFilterStyle = useMemo(() => {
    if (videoBrightness === 100 && videoContrast === 100) return 'none';
    const parts = [];
    if (videoBrightness !== 100) parts.push(`brightness(${videoBrightness}%)`);
    if (videoContrast !== 100) parts.push(`contrast(${videoContrast}%)`);
    return parts.length > 0 ? parts.join(' ') : 'none';
  }, [videoBrightness, videoContrast]);

  // Determine media type (Video vs Audio-Only)
  const isAudioOnly = Boolean(
    (videoFile && videoFile.type && videoFile.type.startsWith('audio/')) ||
    (videoFilename && (videoFilename.endsWith('.wav') || videoFilename.endsWith('.mp3') || videoFilename.endsWith('.m4a') || videoFilename.endsWith('.aac'))) ||
    (videoUrl && (videoUrl.includes('.wav') || videoUrl.includes('.mp3') || videoUrl.includes('demo_audio')))
  );

  // ResizeObserver for the exact middle stage viewport area (No cyclic reflows)
  useEffect(() => {
    const el = stageViewportRef.current;
    if (!el) return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const newW = Math.floor(entry.contentRect.width);
        const newH = Math.floor(entry.contentRect.height);
        if (newW > 50 && newH > 50) {
          setViewportDims((prev) => {
            if (Math.abs(prev.width - newW) > 2 || Math.abs(prev.height - newH) > 2) {
              return { width: newW, height: newH };
            }
            return prev;
          });
        }
      }
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Canonical resolution metrics matching source video natively
  const canonical = useMemo(() => {
    const w = videoWidth > 0 ? videoWidth : 0;
    const h = videoHeight > 0 ? videoHeight : 0;

    if (w > 0 && h > 0) {
      const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
      const divisor = gcd(w, h);
      let ratioLabel = `${w / divisor}:${h / divisor}`;
      const ratioVal = w / h;
      if (Math.abs(ratioVal - 9 / 16) < 0.03) ratioLabel = '9:16';
      else if (Math.abs(ratioVal - 16 / 9) < 0.03) ratioLabel = '16:9';
      else if (Math.abs(ratioVal - 1.0) < 0.03) ratioLabel = '1:1';
      else if (Math.abs(ratioVal - 3 / 4) < 0.03) ratioLabel = '3:4';
      else if (Math.abs(ratioVal - 4 / 3) < 0.03) ratioLabel = '4:3';
      else if (Math.abs(ratioVal - 4 / 5) < 0.03) ratioLabel = '4:5';

      return {
        aspect: `${w}/${h}`,
        ratioLabel,
        exportW: w,
        exportH: h,
        cssAspect: w / h
      };
    }

    // Default fallback when no video is loaded yet
    switch (aspectRatio) {
      case '16:9':
        return { aspect: '16/9', ratioLabel: '16:9', exportW: 1920, exportH: 1080, cssAspect: 16 / 9 };
      case '1:1':
        return { aspect: '1/1', ratioLabel: '1:1', exportW: 1080, exportH: 1080, cssAspect: 1 / 1 };
      case '3:4':
        return { aspect: '3/4', ratioLabel: '3:4', exportW: 1080, exportH: 1440, cssAspect: 3 / 4 };
      case '4:3':
        return { aspect: '4/3', ratioLabel: '4:3', exportW: 1440, exportH: 1080, cssAspect: 4 / 3 };
      case '4:5':
        return { aspect: '4/5', ratioLabel: '4:5', exportW: 1080, exportH: 1350, cssAspect: 4 / 5 };
      case '9:16':
      default:
        return { aspect: '9/16', ratioLabel: '9:16', exportW: 1080, exportH: 1920, cssAspect: 9 / 16 };
    }
  }, [videoWidth, videoHeight, aspectRatio]);

  // Scaled Stage Transform (Maximized full-bleed canvas)
  const transform = useMemo(() => {
    const padding = 10;
    const availW = Math.max(80, viewportDims.width - padding * 2);
    const availH = Math.max(80, viewportDims.height - padding * 2);

    let fitW, fitH;
    if (availW / availH > canonical.cssAspect) {
      fitH = availH;
      fitW = fitH * canonical.cssAspect;
    } else {
      fitW = availW;
      fitH = fitW / canonical.cssAspect;
    }

    const scale = previewZoom;
    const displayW = Math.round(fitW * scale);
    const displayH = Math.round(fitH * scale);

    return {
      displayW,
      displayH,
      pan: panOffset
    };
  }, [viewportDims, canonical, previewZoom, panOffset]);

  // Handle Wheel Zoom
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onWheel = (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.15 : -0.15;
        setPreviewZoom((prev) => Math.max(0.5, Math.min(3.0, prev + delta)));
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Cap preview overlay canvas backing pixels to viewport * dpr (preserving exact aspect ratio & scaleFactor = h / 1920)
  // so 4K videos don't clear/shadow-blur 33 MB RGBA buffers at 60fps when previewed at ~450px.
  const previewCanvasDims = useMemo(() => {
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const desiredW = Math.max(64, Math.ceil(transform.displayW * dpr));
    const desiredH = Math.max(64, Math.ceil(transform.displayH * dpr));
    const scaleDown = Math.min(
      1,
      desiredW / Math.max(1, canonical.exportW),
      desiredH / Math.max(1, canonical.exportH)
    );
    return {
      width: Math.max(64, Math.round(canonical.exportW * scaleDown)),
      height: Math.max(64, Math.round(canonical.exportH * scaleDown))
    };
  }, [transform.displayW, transform.displayH, canonical.exportW, canonical.exportH]);

  // Memoize custom dictionary & emphasis keywords directly from customKeywordRules so CaptionCanvasRenderer layoutCache achieves >98% hit rate
  const memoCustomDictionary = useMemo(() => {
    const dict = {};
    for (const r of customKeywordRules || []) {
      if (r?.keyword && r?.emoji) {
        const clean = String(r.keyword).toLowerCase().replace(/[^a-z0-9]/g, '');
        if (clean) dict[clean] = r.emoji;
      }
    }
    return dict;
  }, [customKeywordRules]);

  const memoCustomEmphasisKeywords = useMemo(() => {
    return (customKeywordRules || [])
      .filter((r) => r?.isEmphasized)
      .map((r) => String(r.keyword).toLowerCase().replace(/[^a-z0-9$%]/g, ''))
      .filter(Boolean);
  }, [customKeywordRules]);

  // Memoize base CaptionScene outside 60fps drawOverlay so sanitizeStyle() never runs per-frame
  const baseCaptionScene = useMemo(() => createCaptionScene({
    style,
    segments,
    motionDirection,
    canvasSize: {
      width: previewCanvasDims.width,
      height: previewCanvasDims.height,
      fps: videoFps || 30
    },
    currentTime: 0,
    videoInfo: {
      file: videoFile,
      url: videoUrl,
      duration
    },
    customDictionary: memoCustomDictionary,
    customEmphasisKeywords: memoCustomEmphasisKeywords
  }), [
    style,
    segments,
    motionDirection,
    previewCanvasDims.width,
    previewCanvasDims.height,
    videoFps,
    videoFile,
    videoUrl,
    duration,
    memoCustomDictionary,
    memoCustomEmphasisKeywords
  ]);

  // Render Canvas Caption Overlay Frame (reuses memoized baseCaptionScene & skips redundant empty clears)
  const drawOverlay = useCallback((time, force = false) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    try {
      const activeSegment = findActiveSegment(baseCaptionScene.segments, time);
      const hasDirectorBeats =
        baseCaptionScene.style?.layoutMode === 'ai_director' &&
        Array.isArray(baseCaptionScene.motionDirection?.beats) &&
        baseCaptionScene.motionDirection.beats.length > 0;
      if (!activeSegment && !hasDirectorBeats) {
        if (!force && wasCanvasEmptyRef.current) return;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          if (canvas.width !== baseCaptionScene.canvas.width || canvas.height !== baseCaptionScene.canvas.height) {
            canvas.width = baseCaptionScene.canvas.width;
            canvas.height = baseCaptionScene.canvas.height;
          }
          ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
        wasCanvasEmptyRef.current = true;
        return;
      }

      wasCanvasEmptyRef.current = false;
      const fps = baseCaptionScene.canvas.fps || 30;
      const frameScene = {
        ...baseCaptionScene,
        timing: {
          currentTime: Number(time) || 0,
          frameIndex: Math.max(0, Math.floor((Number(time) || 0) * fps)),
          fps
        }
      };

      renderPreviewOverlay({
        canvas,
        scene: frameScene,
        currentTime: time,
        isPlaying: useEditorStore.getState().isPlaying
      });
    } catch (err) {
      console.warn('Canvas render error:', err);
    }
  }, [baseCaptionScene]);

  // Re-render canvas when paused/seeking or on state / style / canvas resize changes
  useEffect(() => {
    lastDrawnTimeRef.current = -1;
    wasCanvasEmptyRef.current = false;
    const state = useEditorStore.getState();
    drawOverlay(state.currentTime, true);
    const unsub = useEditorStore.subscribe((next, prev) => {
      if (!next.isPlaying && (next.currentTime !== prev.currentTime || prev.isPlaying)) {
        drawOverlayRef.current?.(next.currentTime, false);
      }
    });
    return unsub;
  }, [drawOverlay]);

  // Ensure selected font (including Adobe CC / PC fonts, Grid font packs, and AI Director fonts) is loaded and redraw overlay when ready
  useEffect(() => {
    const jobs = [
      ensureFontLoaded(style?.fontFamily, style?.fontWeight || '900', style?.fontStyle || 'normal')
    ];
    if (style?.layoutMode === 'dynamic_grid' || style?.layoutMode === 'ai_director') {
      jobs.push(ensureFontPackLoaded(style));
    }
    if (style?.layoutMode === 'ai_director' && motionDirection) {
      jobs.push(ensureMotionDirectionFontsLoaded(motionDirection));
    }
    Promise.all(jobs)
      .then(() => {
        drawOverlayRef.current?.(useEditorStore.getState().currentTime, true);
      })
      .catch(() => {});
  }, [
    style?.fontFamily,
    style?.fontWeight,
    style?.fontStyle,
    style?.layoutMode,
    style?.gridFontPack,
    style?.gridPrimaryFont,
    style?.gridHeroFont,
    style?.gridEditorialFont,
    style?.gridMonoFont,
    motionDirection
  ]);

  useEffect(() => {
    return onFontLoaded((loadedFamily) => {
      const activeFamily = String(useEditorStore.getState().style?.fontFamily || '').trim().toLowerCase();
      if (!loadedFamily || String(loadedFamily).trim().toLowerCase() === activeFamily) {
        drawOverlayRef.current?.(useEditorStore.getState().currentTime, true);
      }
    });
  }, []);

  // Keep drawOverlay ref updated for animation loop without recreating RAF
  const drawOverlayRef = useRef(drawOverlay);
  useEffect(() => {
    drawOverlayRef.current = drawOverlay;
  }, [drawOverlay]);

  const flushPendingSeek = useCallback((video) => {
    const targetTimeline = pendingSeekTimeRef.current;
    if (targetTimeline === null || !video) return;

    if (video.error || mediaLoadError) {
      if (videoUrl && !(isMediaLinked && mediaOffline) && errorRetryCountRef.current < 2) {
        errorRetryCountRef.current += 1;
        setMediaLoadError(false);
        try {
          video.load();
        } catch (_) {}
      } else {
        pendingSeekTimeRef.current = null;
      }
      return;
    }

    if (video.readyState < 1) {
      // Keep targetTimeline in pendingSeekTimeRef so handleMediaLoaded/handleMediaReady applies it as soon as metadata arrives
      pendingSeekSetAtRef.current = performance.now();
      return;
    }

    const resolveSourceSeek = (tlTime) => {
      const st = useEditorStore.getState();
      const rawDur = st.sourceDuration || (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0) || effectiveDuration;
      return timelineToSourceTime(tlTime, st.videoClips, rawDur).sourceTime;
    };

    if (video.seeking) {
      // Coalesce rapid scrub seeks while an active seek is in-flight
      if (!seekSafetyTimerRef.current) {
        seekSafetyTimerRef.current = setTimeout(() => {
          seekSafetyTimerRef.current = null;
          const v = videoRef.current;
          if (v && pendingSeekTimeRef.current !== null && v.readyState >= 1) {
            const st = useEditorStore.getState();
            const rawDur = st.sourceDuration || (Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0);
            const nextSourceT = timelineToSourceTime(pendingSeekTimeRef.current, st.videoClips, rawDur).sourceTime;
            pendingSeekTimeRef.current = null;
            if (Math.abs(v.currentTime - nextSourceT) > 0.008) {
              try {
                v.currentTime = nextSourceT;
              } catch (_) {}
            }
          }
        }, 120);
      }
      return;
    }

    if (seekSafetyTimerRef.current) {
      clearTimeout(seekSafetyTimerRef.current);
      seekSafetyTimerRef.current = null;
    }

    pendingSeekTimeRef.current = null;
    const sourceTarget = resolveSourceSeek(targetTimeline);
    if (Math.abs(video.currentTime - sourceTarget) > 0.008) {
      try {
        video.currentTime = sourceTarget;
      } catch (err) {
        console.warn('Direct video seek error:', err);
      }
    }
  }, [mediaLoadError, videoUrl, isMediaLinked, mediaOffline, effectiveDuration]);

  const handleMediaSeeked = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (seekSafetyTimerRef.current) {
      clearTimeout(seekSafetyTimerRef.current);
      seekSafetyTimerRef.current = null;
    }
    const st = useEditorStore.getState();
    const rawDur = st.sourceDuration || (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0);
    if (pendingSeekTimeRef.current !== null) {
      const nextTargetTl = pendingSeekTimeRef.current;
      pendingSeekTimeRef.current = null;
      const nextSourceT = timelineToSourceTime(nextTargetTl, st.videoClips, rawDur).sourceTime;
      if (Math.abs(video.currentTime - nextSourceT) > 0.008) {
        try {
          video.currentTime = nextSourceT;
        } catch (err) {
          console.warn('Pending video seek error:', err);
        }
      }
    }
    if (
      st.isPlaying &&
      video.paused &&
      !video.seeking &&
      !video.error &&
      !isPlayPendingRef.current &&
      !video.__acPlayPending
    ) {
      isPlayPendingRef.current = true;
      video.__acPlayPending = true;
      video.play()
        .catch(() => {})
        .finally(() => {
          isPlayPendingRef.current = false;
          video.__acPlayPending = false;
        });
    }
    if (drawOverlayRef.current) {
      const tlTime = Array.isArray(st.videoClips) && st.videoClips.length > 0
        ? sourceToTimelineTime(video.currentTime, st.videoClips).timelineTime
        : video.currentTime;
      drawOverlayRef.current(tlTime);
    }
  }, []);

  const handleMediaError = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      pendingSeekTimeRef.current = null;
      setMediaLoadError(true);
      return;
    }
    if (videoUrl && !(isMediaLinked && mediaOffline) && errorRetryCountRef.current < 2) {
      errorRetryCountRef.current += 1;
      const resumeAt = pendingSeekTimeRef.current ?? useEditorStore.getState().currentTime ?? 0;
      pendingSeekTimeRef.current = resumeAt;
      pendingSeekSetAtRef.current = performance.now();
      try {
        video.load();
        return;
      } catch (_) {}
    }
    pendingSeekTimeRef.current = null;
    setMediaLoadError(true);
    setIsPlaying(false);
  }, [videoUrl, isMediaLinked, mediaOffline, setIsPlaying]);

  useEffect(() => {
    return () => {
      if (seekSafetyTimerRef.current) {
        clearTimeout(seekSafetyTimerRef.current);
        seekSafetyTimerRef.current = null;
      }
      if (seamFadeTimerRef.current) {
        clearTimeout(seamFadeTimerRef.current);
        seamFadeTimerRef.current = null;
      }
    };
  }, []);

  // Sync external seek requests (coalesced for smooth scrubbing)
  useEffect(() => {
    if (seekRequestTime !== null) {
      const targetTime = seekRequestTime;
      errorRetryCountRef.current = 0;
      setMediaLoadError(false);
      pendingSeekTimeRef.current = targetTime;
      pendingSeekSetAtRef.current = performance.now();
      const video = videoRef.current;
      if (video) {
        flushPendingSeek(video);
      }
      if (drawOverlayRef.current) {
        drawOverlayRef.current(targetTime);
      }
      // Immediately clear seekRequestTime so subsequent seeks to the same time trigger reliably
      useEditorStore.setState({ seekRequestTime: null });
    }
  }, [seekRequestTime, flushPendingSeek]);

  // Sync audio properties
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!seamFadeTimerRef.current) {
      video.volume = Math.max(0, Math.min(1, volume));
    }
    video.muted = isMuted;
    video.playbackRate = playbackRate;
  }, [volume, isMuted, playbackRate]);

  // Guard against dual-play promise collisions
  const isPlayPendingRef = useRef(false);
  const prevIsPlayingRef = useRef(isPlaying);

  // Sync isPlaying state to media element (handles external play/pause triggers)
  useEffect(() => {
    const video = videoRef.current;
    const justStartedPlaying = isPlaying && !prevIsPlayingRef.current;
    prevIsPlayingRef.current = isPlaying;
    if (!video || !videoUrl) return;

    if ((mediaLoadError || video.error) && justStartedPlaying && !(isMediaLinked && mediaOffline)) {
      errorRetryCountRef.current = 0;
      setMediaLoadError(false);
      pendingSeekTimeRef.current = useEditorStore.getState().currentTime ?? 0;
      pendingSeekSetAtRef.current = performance.now();
      try {
        video.load();
      } catch (_) {}
      return;
    }

    if ((mediaLoadError || video.error) && isPlaying) {
      if (!(isMediaLinked && mediaOffline) && errorRetryCountRef.current < 2) {
        errorRetryCountRef.current += 1;
        setMediaLoadError(false);
        pendingSeekTimeRef.current = useEditorStore.getState().currentTime ?? 0;
        pendingSeekSetAtRef.current = performance.now();
        try {
          video.load();
        } catch (_) {}
      }
      return;
    }
    if (mediaLoadError || video.error) return;

    if (isPlaying && video.paused && !isPlayPendingRef.current && !video.__acPlayPending) {
      const st = useEditorStore.getState();
      const rawDur = st.sourceDuration || (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0) || effectiveDuration;
      const lastClipEnd = Array.isArray(st.videoClips) && st.videoClips.length > 0
        ? st.videoClips[st.videoClips.length - 1].sourceEnd
        : ((Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0) || effectiveDuration);
      if (
        (effectiveDuration > 0 && st.currentTime >= effectiveDuration - 0.05) ||
        (lastClipEnd > 0 && video.currentTime >= lastClipEnd - 0.05)
      ) {
        const startSource = timelineToSourceTime(0, st.videoClips, rawDur).sourceTime;
        try {
          video.currentTime = startSource;
        } catch (_) {}
        setCurrentTime(0);
      }
      isPlayPendingRef.current = true;
      video.__acPlayPending = true;
      video.play()
        .catch((err) => {
          if (err?.name === 'AbortError') {
            if (useEditorStore.getState().isPlaying && video.paused && !video.seeking && video.readyState >= 2) {
              setIsPlaying(false);
            }
            return;
          }
          console.warn('Auto play recovery:', err);
          if (err?.name === 'NotAllowedError') {
            video.muted = true;
            setIsMuted(true);
            video.play().catch(() => {
              setIsPlaying(false);
            });
          } else {
            setIsPlaying(false);
          }
        })
        .finally(() => {
          isPlayPendingRef.current = false;
          video.__acPlayPending = false;
        });
    } else if (!isPlaying && !video.paused) {
      video.pause();
    }
  }, [isPlaying, videoUrl, mediaLoadError, isMediaLinked, mediaOffline, effectiveDuration, setCurrentTime, setIsMuted, setIsPlaying]);

  // Callback ref to guarantee media element is always registered in store
  const handleMediaRef = useCallback((el) => {
    const prevEl = videoRef.current;
    videoRef.current = el;
    if (el) {
      setMediaElement(el);
    } else if (useEditorStore.getState().mediaElement === prevEl) {
      setMediaElement(null);
    }
  }, [setMediaElement]);

  // Sync video duration, dimensions, and any deferred seek when media loads
  const handleMediaLoaded = () => {
    const video = videoRef.current;
    if (!video) return;
    errorRetryCountRef.current = 0;
    setMediaLoadError(false);
    setMediaElement(video);
    if (video.duration && !isNaN(video.duration) && video.duration > 0) {
      setSourceDuration(video.duration);
    }
    if (!seamFadeTimerRef.current) {
      video.volume = Math.max(0, Math.min(1, volume));
    }
    video.muted = isMuted;
    video.playbackRate = playbackRate;

    // Automatically synchronize video dimensions and aspect ratio to match source
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      setVideoDimensions(video.videoWidth, video.videoHeight);
    }

    if (pendingSeekTimeRef.current !== null && video.readyState >= 1) {
      flushPendingSeek(video);
    } else if (video.readyState >= 1) {
      const st = useEditorStore.getState();
      if (Array.isArray(st.videoClips) && st.videoClips.length > 0) {
        const expectedStart = timelineToSourceTime(st.currentTime || 0, st.videoClips, video.duration || st.sourceDuration).sourceTime;
        if (Math.abs(video.currentTime - expectedStart) > 0.05) {
          try { video.currentTime = expectedStart; } catch (_) {}
        }
      }
    }
    if (useEditorStore.getState().isPlaying && video.paused && !video.seeking && !isPlayPendingRef.current && !video.__acPlayPending) {
      isPlayPendingRef.current = true;
      video.__acPlayPending = true;
      video.play()
        .catch(() => {})
        .finally(() => {
          isPlayPendingRef.current = false;
          video.__acPlayPending = false;
        });
    }
  };

  // Recover readiness & deferred play/seek after load() or transient stalls
  const handleMediaReady = () => {
    const video = videoRef.current;
    if (!video) return;
    errorRetryCountRef.current = 0;
    setMediaLoadError(false);
    if (pendingSeekTimeRef.current !== null && video.readyState >= 1) {
      flushPendingSeek(video);
    }
    if (useEditorStore.getState().isPlaying && video.paused && !video.seeking && !isPlayPendingRef.current && !video.__acPlayPending) {
      isPlayPendingRef.current = true;
      video.__acPlayPending = true;
      video.play()
        .catch(() => {})
        .finally(() => {
          isPlayPendingRef.current = false;
          video.__acPlayPending = false;
        });
    }
  };

  const handleMediaPlaying = () => {
    errorRetryCountRef.current = 0;
    setMediaLoadError(false);
    pendingSeekTimeRef.current = null;
    if (useEditorStore.getState().motionDirection?.audio?.cutSfxEnabled) {
      unlockSfxAudio();
    }
    if (!useEditorStore.getState().isPlaying) {
      setIsPlaying(true);
    }
  };

  // Playback animation frame loop (Hardware Video with clip cut-jumping + Software fallback)
  useEffect(() => {
    let animFrameId;
    let lastTs = performance.now();

    const updateLoop = (now) => {
      const video = videoRef.current;
      const isOfflineFallback = !videoUrl || (isMediaLinked && mediaOffline);
      const hasHardwarePlayback = Boolean(video && !isOfflineFallback && !mediaLoadError && !video.error);
      if (hasHardwarePlayback) {
        const st = useEditorStore.getState();
        const clips = Array.isArray(st.videoClips) && st.videoClips.length > 0 ? st.videoClips : null;
        if (pendingSeekTimeRef.current !== null && video.readyState >= 1 && !video.seeking) {
          const rawDur = st.sourceDuration || (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0);
          const expectedSrc = timelineToSourceTime(pendingSeekTimeRef.current, clips, rawDur).sourceTime;
          if (Math.abs(video.currentTime - expectedSrc) <= 0.03 || now - pendingSeekSetAtRef.current > 350) {
            pendingSeekTimeRef.current = null;
          }
        }

        if (video.readyState >= 1 && !video.paused && !video.ended && !video.seeking && pendingSeekTimeRef.current === null) {
          const rawSource = video.currentTime;
          if (!clips) {
            if (Math.abs(rawSource - lastDrawnTimeRef.current) >= 0.0005) {
              lastDrawnTimeRef.current = rawSource;
              setCurrentTime(rawSource);
              drawOverlayRef.current?.(rawSource);
              sfxTrackerRef.current?.update(rawSource, st.motionDirection, true);
            }
          } else {
            const mapped = sourceToTimelineTime(rawSource, clips);
            const activeClip = clips[mapped.clipIndex];
            const atClipEnd = Boolean(activeClip && rawSource >= activeClip.sourceEnd - 0.012);

            if (mapped.inCutGap || atClipEnd) {
              const nextIdx = mapped.inCutGap
                ? mapped.nextClipIndex
                : (mapped.clipIndex + 1 < clips.length ? mapped.clipIndex + 1 : -1);

              if (nextIdx === -1) {
                const finalEnd = clips[clips.length - 1].end;
                video.pause();
                setIsPlaying(false);
                sfxTrackerRef.current?.reset();
                lastDrawnTimeRef.current = finalEnd;
                setCurrentTime(finalEnd);
                drawOverlayRef.current?.(finalEnd, true);
              } else if (nextIdx >= 0) {
                const nextClip = clips[nextIdx];
                if (Math.abs(nextClip.sourceStart - rawSource) > 0.025) {
                  // Cross-cut jump with brief 8ms micro audio de-click envelope
                  if (!st.isMuted && !seamFadeTimerRef.current) {
                    try { video.volume = 0; } catch (_) {}
                    seamFadeTimerRef.current = setTimeout(() => {
                      seamFadeTimerRef.current = null;
                      if (videoRef.current) {
                        try {
                          videoRef.current.volume = Math.max(0, Math.min(1, useEditorStore.getState().volume));
                        } catch (_) {}
                      }
                    }, Math.round(AUDIO_SEAM_FADE_SEC * 1000));
                  }
                  pendingSeekTimeRef.current = nextClip.start;
                  pendingSeekSetAtRef.current = now;
                  try {
                    video.currentTime = nextClip.sourceStart;
                  } catch (_) {}
                  lastDrawnTimeRef.current = nextClip.start;
                  setCurrentTime(nextClip.start);
                  drawOverlayRef.current?.(nextClip.start);
                  sfxTrackerRef.current?.update(nextClip.start, st.motionDirection, true);
                } else if (Math.abs(nextClip.start - lastDrawnTimeRef.current) >= 0.0005) {
                  lastDrawnTimeRef.current = nextClip.start;
                  setCurrentTime(nextClip.start);
                  drawOverlayRef.current?.(nextClip.start);
                  sfxTrackerRef.current?.update(nextClip.start, st.motionDirection, true);
                }
              }
            } else if (Math.abs(mapped.timelineTime - lastDrawnTimeRef.current) >= 0.0005) {
              lastDrawnTimeRef.current = mapped.timelineTime;
              setCurrentTime(mapped.timelineTime);
              drawOverlayRef.current?.(mapped.timelineTime);
              sfxTrackerRef.current?.update(mapped.timelineTime, st.motionDirection, true);
            }
          }
        }
      } else if (isPlaying && isOfflineFallback) {
        const delta = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
        const maxDur = effectiveDuration > 0 ? effectiveDuration : 10;
        const stOffline = useEditorStore.getState();
        const cur = stOffline.currentTime;
        const nextTime = cur + delta * (playbackRate || 1.0);
        if (nextTime >= maxDur) {
          sfxTrackerRef.current?.reset();
          lastDrawnTimeRef.current = 0;
          setCurrentTime(0);
          if (drawOverlayRef.current) drawOverlayRef.current(0);
        } else {
          lastDrawnTimeRef.current = nextTime;
          setCurrentTime(nextTime);
          if (drawOverlayRef.current) drawOverlayRef.current(nextTime);
          sfxTrackerRef.current?.update(nextTime, stOffline.motionDirection, true);
        }
      }
      lastTs = now;
      animFrameId = requestAnimationFrame(updateLoop);
    };

    if (isPlaying || (videoRef.current && !videoRef.current.paused)) {
      animFrameId = requestAnimationFrame(updateLoop);
    }
    return () => {
      if (animFrameId) cancelAnimationFrame(animFrameId);
    };
  }, [isPlaying, videoUrl, isMediaLinked, mediaOffline, mediaLoadError, effectiveDuration, playbackRate, setCurrentTime, setIsPlaying]);

  // Unified seek helper (same coalesced pipeline as timeline scrubbing)
  const seek = useCallback((time) => {
    useEditorStore.getState().seekTo(time);
  }, []);

  const handleSeekChange = useCallback((e) => {
    seek(parseFloat(e.target.value));
  }, [seek]);

  const handleTransportSplitClip = useCallback(() => {
    splitClipAtPlayhead();
  }, [splitClipAtPlayhead]);

  const handleSetPlaybackRate = useCallback((rate) => {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
  }, [setPlaybackRate]);

  const cutMarkerTimes = useMemo(() => getCutMarkerTimes(videoClips), [videoClips]);
  const isVideoEditedFlag = useMemo(
    () => isTimelineEdited(videoClips, sourceDuration || effectiveDuration),
    [videoClips, sourceDuration, effectiveDuration]
  );

  // Drag-to-position caption overlay (Standard Y, Dynamic Grid 2D X/Y, AI Director Beat Anchor, Locked on Fullframe)
  const handleCaptionMouseDown = (e) => {
    e.preventDefault();
    e.stopPropagation();

    const st = useEditorStore.getState();
    const activeSegment = findActiveSegment(st.segments, st.currentTime);
    const isAiDirector = st.style?.layoutMode === 'ai_director';
    const activeBeat = isAiDirector ? findActiveBeatAtTime(st.motionDirection, st.currentTime) : null;
    const isBeatAnchorable = Boolean(
      isAiDirector && activeBeat && (activeBeat.mode === 'editorial_cluster' || activeBeat.mode === 'minimal_story')
    );
    const isGridMode = !isAiDirector && shouldUseDynamicGrid(st.style, activeSegment);
    const effectiveTemplate = activeSegment?.gridTemplate || st.style?.gridTemplate || 'bento_editorial';

    if (isAiDirector && !isBeatAnchorable) {
      return;
    }
    if (isGridMode && effectiveTemplate === 'fullframe_takeover') {
      return;
    }

    pushHistoryState();
    setIsDraggingCaption(true);

    const handleMouseMove = (moveEvent) => {
      if (!canvasRef.current) return;
      const rect = canvasRef.current.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const rawPctX = ((moveEvent.clientX - rect.left) / rect.width) * 100;
      const rawPctY = ((moveEvent.clientY - rect.top) / rect.height) * 100;

      if (isBeatAnchorable && activeBeat) {
        const clampedX = Math.max(10, Math.min(90, rawPctX));
        const clampedY = Math.max(12, Math.min(88, rawPctY));
        const anchorX = Math.round((clampedX / 100) * 540);
        const anchorY = Math.round((clampedY / 100) * 960);
        updateBeat(activeBeat.id, { anchorX, anchorY }, { skipHistory: true, skipAutoSave: true });
      } else if (isGridMode) {
        const safeX = Math.max(20, Math.min(80, Math.round(rawPctX)));
        const safeY = Math.max(18, Math.min(82, Math.round(rawPctY)));
        updateStyle({ positionX: safeX, positionY: safeY });
      } else {
        const pctY = Math.max(10, Math.min(90, Math.round(rawPctY)));
        updateStyle({ positionY: pctY });
      }
    };

    const handleMouseUp = () => {
      setIsDraggingCaption(false);
      triggerAutoSave();
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // Pan stage handling
  const handleStageMouseDown = (e) => {
    if (spacePressed || previewZoom > 1.05) {
      if (e.button === 0 || e.button === 1) {
        setIsPanning(true);
        panStartRef.current = {
          x: e.clientX - panOffset.x,
          y: e.clientY - panOffset.y
        };
      }
    }
  };

  const handleStageMouseMove = (e) => {
    if (!isPanning) return;
    setPanOffset({
      x: e.clientX - panStartRef.current.x,
      y: e.clientY - panStartRef.current.y
    });
  };

  const handleStageMouseUp = () => {
    setIsPanning(false);
  };

  const handleResetPanZoom = () => {
    setPreviewZoom(1.0);
    setPanOffset({ x: 0, y: 0 });
  };

  const handleFullscreen = () => {
    if (!containerRef.current) return;
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      containerRef.current.requestFullscreen().catch(() => {});
    }
  };

  // Drag-and-drop video import onto stage
  const handleDragEnter = (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer?.items && e.dataTransfer.items.length > 0) {
      setIsDraggingOver(true);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsDraggingOver(false);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDraggingOver(false);

    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      const droppedFile = e.dataTransfer.files[0];
      handleFileSelected(droppedFile);
    }
  };


  return (
    <div
      ref={containerRef}
      className="studio-panel"
      onMouseMove={handleStageMouseMove}
      onMouseUp={handleStageMouseUp}
      onMouseLeave={handleStageMouseUp}
      style={{
        width: '100%',
        height: '100%',
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        cursor: spacePressed ? 'grab' : isPanning ? 'grabbing' : 'default',
        backgroundColor: 'var(--video-stage-bg)',
        userSelect: 'none'
      }}
    >
      {/* Top Floating Viewport Glass Overlay Bar */}
      <div style={{
        position: 'absolute',
        top: '12px',
        left: '50%',
        transform: 'translateX(-50%)',
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        zIndex: 35,
        pointerEvents: 'auto'
      }}>
        {/* Aspect Ratio Badge */}
        <div style={{
          background: 'var(--glass-bg)',
          backdropFilter: 'blur(16px)',
          WebkitBackdropFilter: 'blur(16px)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-pill)',
          padding: '3px 9px',
          fontSize: '11px',
          fontWeight: '600',
          color: 'var(--text-secondary)',
          display: 'flex',
          alignItems: 'center',
          gap: '4px',
          boxShadow: 'var(--shadow-subtle)'
        }}>
          <span>{canonical.ratioLabel || aspectRatio || 'Source'}</span>
          <span style={{ opacity: 0.4 }}>•</span>
          <span style={{ fontSize: '10px', opacity: 0.8 }}>
            {canonical.exportW}x{canonical.exportH}
          </span>
        </div>

        {/* Safe Zones Toggle */}
        <button
          onClick={() => useEditorStore.getState().toggleSafeZones()}
          className="btn-ghost"
          style={{
            padding: '4px 8px',
            borderRadius: 'var(--radius-pill)',
            background: showSafeZones ? 'var(--accent-blue-subtle)' : 'var(--glass-bg)',
            backdropFilter: 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            border: showSafeZones ? '1px solid var(--accent-primary)' : '1px solid var(--border-subtle)',
            color: showSafeZones ? 'var(--accent-primary)' : 'var(--text-tertiary)',
            fontSize: '11px',
            boxShadow: 'var(--shadow-subtle)'
          }}
          title={showSafeZones ? 'Hide Safe Zone Overlay' : 'Show Safe Zone Overlay'}
        >
          {showSafeZones ? <Eye size={12} /> : <EyeOff size={12} />}
          <span style={{ marginLeft: '4px' }}>Safe Zones</span>
        </button>

        {/* Video Color Space & Gamut Controls Popover */}
        <div ref={picturePopoverRef} style={{ position: 'relative' }}>
          <button
            onClick={() => setShowPicturePopover((prev) => !prev)}
            className="btn-ghost"
            style={{
              padding: '4px 10px',
              borderRadius: 'var(--radius-pill)',
              background: (videoBrightness !== 100 || videoContrast !== 100) ? 'rgba(56, 189, 248, 0.22)' : 'var(--glass-bg)',
              backdropFilter: 'blur(16px)',
              WebkitBackdropFilter: 'blur(16px)',
              border: (videoBrightness !== 100 || videoContrast !== 100) ? '1px solid #38BDF8' : '1px solid var(--border-subtle)',
              color: (videoBrightness !== 100 || videoContrast !== 100) ? '#38BDF8' : 'var(--text-secondary)',
              fontSize: '11px',
              fontWeight: '600',
              boxShadow: 'var(--shadow-subtle)',
              display: 'flex',
              alignItems: 'center',
              gap: '5px'
            }}
            title="Video Color Space (Rec.709 sRGB / After Effects Parity)"
          >
            <Sliders size={12} style={{ color: '#10B981' }} />
            <span>
              {videoBrightness !== 100 || videoContrast !== 100
                ? `🎨 Rec.709 (${videoBrightness}%)`
                : '🎨 Rec.709 Matched'}
            </span>
          </button>

          {showPicturePopover && (
            <div style={{
              position: 'absolute',
              top: 'calc(100% + 8px)',
              left: '50%',
              transform: 'translateX(-50%)',
              width: '280px',
              background: 'rgba(15, 20, 28, 0.97)',
              backdropFilter: 'blur(20px)',
              WebkitBackdropFilter: 'blur(20px)',
              border: '1px solid rgba(255, 255, 255, 0.15)',
              borderRadius: '14px',
              padding: '14px 16px',
              boxShadow: '0 16px 45px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.08)',
              zIndex: 100,
              display: 'flex',
              flexDirection: 'column',
              gap: '12px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Sliders size={13} style={{ color: '#10B981' }} />
                  <span style={{ fontSize: '11.5px', fontWeight: '700', color: '#FFFFFF' }}>
                    Color Space & Gamut
                  </span>
                </div>
                <button
                  onClick={() => resetVideoPicture()}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#94A3B8',
                    fontSize: '10.5px',
                    cursor: 'pointer',
                    padding: '2px 6px',
                    borderRadius: '4px'
                  }}
                  title="Reset to 100% Neutral (No brightness/contrast filter)"
                >
                  Reset (100%)
                </button>
              </div>

              {/* Status Banner */}
              <div style={{
                padding: '8px 10px',
                borderRadius: '8px',
                background: 'rgba(16, 185, 129, 0.12)',
                border: '1px solid rgba(16, 185, 129, 0.28)',
                display: 'flex',
                flexDirection: 'column',
                gap: '3px'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#10B981' }} />
                  <span style={{ fontSize: '11px', fontWeight: '600', color: '#10B981' }}>
                    Rec.709 ITU-R BT.709 (Matched)
                  </span>
                </div>
                <span style={{ fontSize: '9.5px', color: '#94A3B8', paddingLeft: '12px' }}>
                  1:1 Parity with Adobe After Effects & Premiere Pro. Zero CSS wash, hardware native color mapping.
                </span>
              </div>

              {/* 1-Click Match Color Space Action */}
              <button
                disabled={isTaggingColorSpace}
                onClick={async () => {
                  setIsTaggingColorSpace(true);
                  setColorSpaceSuccessMsg('');
                  const res = await matchColorSpaceRec709(false);
                  setIsTaggingColorSpace(false);
                  if (res && res.success) {
                    setColorSpaceSuccessMsg('✓ Stream matched to Rec.709');
                    setTimeout(() => setColorSpaceSuccessMsg(''), 4000);
                  }
                }}
                className="btn-ghost"
                style={{
                  padding: '7px 10px',
                  borderRadius: '8px',
                  background: 'rgba(56, 189, 248, 0.15)',
                  border: '1px solid rgba(56, 189, 248, 0.35)',
                  color: '#38BDF8',
                  fontSize: '11px',
                  fontWeight: '600',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  cursor: isTaggingColorSpace ? 'wait' : 'pointer'
                }}
                title="Losslessly injects Rec.709 VUI tags into video bitstream with zero re-encoding"
              >
                {isTaggingColorSpace ? (
                  <>
                    <RefreshCw size={12} className="spin-animate" />
                    <span>Tagging Rec.709...</span>
                  </>
                ) : (
                  <>
                    <Sparkles size={12} />
                    <span>Match Source Color Space (Rec.709)</span>
                  </>
                )}
              </button>
              {colorSpaceSuccessMsg && (
                <span style={{ fontSize: '10px', color: '#10B981', textAlign: 'center', fontWeight: '600' }}>
                  {colorSpaceSuccessMsg}
                </span>
              )}

              {/* Optional Fine-Tuning Sliders */}
              <div style={{ borderTop: '1px solid rgba(255, 255, 255, 0.08)', paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <span style={{ fontSize: '10px', color: '#64748B', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  Fine-Tune (Optional)
                </span>

                {/* Exposure Slider */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', color: '#94A3B8', marginBottom: '3px' }}>
                    <span>Exposure / Brightness</span>
                    <span style={{ fontWeight: '700', color: videoBrightness === 100 ? '#94A3B8' : '#38BDF8' }}>
                      {videoBrightness}% {videoBrightness === 100 && '(Neutral)'}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="80"
                    max="140"
                    step="1"
                    value={videoBrightness}
                    onChange={(e) => setVideoBrightness(Number(e.target.value))}
                    style={{ width: '100%', accentColor: '#38BDF8', cursor: 'pointer' }}
                  />
                </div>

                {/* Contrast Slider */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', color: '#94A3B8', marginBottom: '3px' }}>
                    <span>Contrast / Depth</span>
                    <span style={{ fontWeight: '700', color: videoContrast === 100 ? '#94A3B8' : '#38BDF8' }}>
                      {videoContrast}% {videoContrast === 100 && '(Neutral)'}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="80"
                    max="130"
                    step="1"
                    value={videoContrast}
                    onChange={(e) => setVideoContrast(Number(e.target.value))}
                    style={{ width: '100%', accentColor: '#38BDF8', cursor: 'pointer' }}
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Zoom Reset */}
        {previewZoom !== 1.0 && (
          <button
            onClick={handleResetPanZoom}
            className="btn-ghost"
            style={{
              padding: '3px 8px',
              borderRadius: 'var(--radius-pill)',
              background: 'var(--glass-bg)',
              backdropFilter: 'blur(16px)',
              WebkitBackdropFilter: 'blur(16px)',
              border: '1px solid var(--border-subtle)',
              fontSize: '11px',
              color: 'var(--accent-primary)',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              boxShadow: 'var(--shadow-subtle)'
            }}
            title="Reset Zoom to Fit (Ctrl + 0)"
          >
            <RotateCcw size={11} />
            <span>Fit ({Math.round(previewZoom * 100)}%)</span>
          </button>
        )}

        {/* Space Pan Help Badge */}
        {previewZoom > 1.05 && (
          <div style={{
            background: spacePressed ? 'var(--accent-primary)' : 'var(--glass-bg)',
            backdropFilter: 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            color: spacePressed ? '#FFFFFF' : 'var(--text-tertiary)',
            borderRadius: 'var(--radius-pill)',
            padding: '3px 8px',
            border: '1px solid var(--border-subtle)',
            fontSize: '10px',
            fontWeight: '500',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            boxShadow: 'var(--shadow-subtle)'
          }}>
            <Hand size={11} />
            <span>Space + Drag</span>
          </div>
        )}

        {/* Fullscreen Button */}
        <button
          onClick={handleFullscreen}
          className="btn-ghost"
          style={{
            padding: '4px 6px',
            borderRadius: 'var(--radius-pill)',
            background: 'var(--glass-bg)',
            backdropFilter: 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-secondary)',
            boxShadow: 'var(--shadow-subtle)'
          }}
          title="Toggle Fullscreen"
        >
          <Maximize size={12} />
        </button>
      </div>

      {/* Full-Height Scaled Stage Area */}
      <div
        ref={stageViewportRef}
        onMouseDown={handleStageMouseDown}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
          overflow: 'hidden'
        }}
      >
        {/* Dynamic Scaled Canvas Stage */}
        <div
          style={{
            position: 'relative',
            width: `${transform.displayW}px`,
            height: `${transform.displayH}px`,
            aspectRatio: canonical.aspect,
            backgroundColor: isAudioOnly ? '#FFFFFF' : (videoUrl ? '#000000' : 'var(--bg-panel)'),
            borderRadius: '16px',
            overflow: 'hidden',
            border: videoUrl ? 'none' : '1px solid var(--border-subtle)',
            boxShadow: isAudioOnly 
              ? 'var(--shadow-card)'
              : videoUrl 
                ? '0 12px 40px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,255,255,0.08)' 
                : 'var(--shadow-card)',
            transform: `translate(${transform.pan.x}px, ${transform.pan.y}px)`,
            flexShrink: 0
          }}
        >
          {/* Animated Glowing Dropzone Overlay */}
          {isDraggingOver && (
            <div style={{
              position: 'absolute',
              inset: 0,
              zIndex: 60,
              background: 'rgba(0, 113, 227, 0.28)',
              backdropFilter: 'blur(14px)',
              WebkitBackdropFilter: 'blur(14px)',
              border: '2px dashed #0071E3',
              boxShadow: 'inset 0 0 45px rgba(0, 113, 227, 0.5), 0 0 35px rgba(41, 151, 255, 0.6)',
              borderRadius: '12px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '12px',
              pointerEvents: 'none'
            }}>
              <div style={{
                width: '64px',
                height: '64px',
                borderRadius: '50%',
                background: 'rgba(0, 113, 227, 0.35)',
                border: '1px solid rgba(255, 255, 255, 0.4)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 4px 20px rgba(0, 113, 227, 0.4)'
              }}>
                <UploadCloud size={32} color="#FFFFFF" />
              </div>
              <div style={{ textAlign: 'center', padding: '0 16px' }}>
                <p style={{ fontSize: '15px', fontWeight: '700', color: '#FFFFFF', margin: 0, textShadow: '0 2px 10px rgba(0,0,0,0.7)' }}>
                  Drop Video to Import
                </p>
                <p style={{ fontSize: '12px', color: 'rgba(255, 255, 255, 0.85)', margin: '4px 0 0 0', textShadow: '0 1px 4px rgba(0,0,0,0.7)' }}>
                  Instantly loads into player & timeline
                </p>
              </div>
            </div>
          )}

          {/* HTML5 Media Player Layer (Audio or Video) */}
          {videoUrl ? (
            <>
              {isAudioOnly ? (
                <>
                  <audio
                    id="studio-main-media"
                    ref={handleMediaRef}
                    src={videoUrl}
                    preload="auto"
                    muted={isMuted}
                    onPlay={() => setIsPlaying(true)}
                    onPlaying={handleMediaPlaying}
                    onPause={() => setIsPlaying(false)}
                    onError={handleMediaError}
                    onSeeked={handleMediaSeeked}
                    onLoadedMetadata={handleMediaLoaded}
                    onLoadedData={handleMediaReady}
                    onCanPlay={handleMediaReady}
                    onDurationChange={handleMediaLoaded}
                    onEnded={() => {
                      setIsPlaying(false);
                      pendingSeekTimeRef.current = null;
                      setCurrentTime(0);
                      if (videoRef.current) {
                        const st = useEditorStore.getState();
                        const resetSrc = timelineToSourceTime(0, st.videoClips, st.sourceDuration || videoRef.current.duration || 0).sourceTime;
                        try { videoRef.current.currentTime = resetSrc; } catch (_) {}
                      }
                    }}
                  />
                  {/* Clean White Audio Stage Background */}
                  <div 
                    onClick={handleUserTogglePlay}
                    style={{
                      position: 'absolute',
                      inset: 0,
                      backgroundColor: '#FFFFFF',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'flex-start',
                      padding: '16px',
                      zIndex: 1
                    }}
                  >
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      background: 'rgba(0, 0, 0, 0.06)',
                      padding: '4px 10px',
                      borderRadius: 'var(--radius-pill)',
                      fontSize: '11px',
                      fontWeight: '600',
                      color: '#1C1C1E',
                      userSelect: 'none',
                      alignSelf: 'flex-start',
                      border: '1px solid rgba(0, 0, 0, 0.08)'
                    }}>
                      <Music size={12} color="var(--accent-bright-blue)" />
                      <span>{videoFilename || 'demo_audio.wav'}</span>
                    </div>
                  </div>
                </>
              ) : (
                <video
                  id="studio-main-media"
                  ref={handleMediaRef}
                  src={videoUrl}
                  playsInline
                  crossOrigin="anonymous"
                  preload="auto"
                  muted={isMuted}
                  onClick={handleUserTogglePlay}
                  onPlay={() => {
                    if (useEditorStore.getState().motionDirection?.audio?.cutSfxEnabled) {
                      unlockSfxAudio();
                    }
                    setIsPlaying(true);
                  }}
                  onPlaying={handleMediaPlaying}
                  onPause={() => setIsPlaying(false)}
                  onError={handleMediaError}
                  onSeeked={handleMediaSeeked}
                  onLoadedMetadata={handleMediaLoaded}
                  onLoadedData={handleMediaReady}
                  onCanPlay={handleMediaReady}
                  onDurationChange={handleMediaLoaded}
                  onEnded={() => {
                    setIsPlaying(false);
                    pendingSeekTimeRef.current = null;
                    setCurrentTime(0);
                    if (videoRef.current) {
                      const st = useEditorStore.getState();
                      const resetSrc = timelineToSourceTime(0, st.videoClips, st.sourceDuration || videoRef.current.duration || 0).sourceTime;
                      try { videoRef.current.currentTime = resetSrc; } catch (_) {}
                    }
                  }}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    cursor: 'pointer',
                    filter: videoFilterStyle,
                    transition: 'filter 0.15s cubic-bezier(0.16, 1, 0.3, 1)'
                  }}
                />
              )}
            </>
          ) : (
            <div style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              height: '100%',
              color: 'var(--text-tertiary)',
              padding: '24px',
              textAlign: 'center',
              gap: '12px'
            }}>
              <div style={{
                width: '48px',
                height: '48px',
                borderRadius: 'var(--radius-lg)',
                background: 'var(--bg-active)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <Film size={24} color="var(--text-primary)" />
              </div>

              <div>
                <p style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-primary)', margin: 0 }}>
                  No Video Loaded
                </p>
                <p style={{ fontSize: '11px', marginTop: '4px', color: 'var(--text-tertiary)', maxWidth: '280px', lineHeight: '1.4' }}>
                  Import video (.mp4, .avi, .mov, .mkv) or drop footage to begin.
                </p>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '4px', justifyContent: 'center' }}>
                <button
                  onClick={() => linkLocalVideoFile()}
                  className="btn-primary"
                  style={{ fontSize: '11px', padding: '6px 12px', gap: '5px' }}
                  title="Import video file directly"
                >
                  <FolderOpen size={13} />
                  <span>Import Video (.mp4, .avi, .mov)</span>
                </button>

                <button
                  onClick={triggerVideoPicker}
                  className="btn-secondary"
                  style={{ fontSize: '11px', padding: '6px 12px', gap: '5px' }}
                >
                  <UploadCloud size={13} />
                  <span>Upload Video</span>
                </button>

                <button
                  onClick={() => loadDemoData()}
                  className="btn-secondary"
                  style={{ fontSize: '11px', padding: '6px 12px', gap: '5px' }}
                >
                  <Sparkles size={13} />
                  <span>Load Demo</span>
                </button>
              </div>
            </div>
          )}

          {/* Premiere Pro-style Media Offline Warning Overlay */}
          {isMediaLinked && mediaOffline && (
            <div style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.94)',
              backdropFilter: 'blur(8px)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '24px',
              textAlign: 'center',
              gap: '12px',
              zIndex: 25,
              color: '#F8FAFC'
            }}>
              <div style={{
                width: '50px',
                height: '50px',
                borderRadius: 'var(--radius-lg)',
                background: 'rgba(239, 68, 68, 0.15)',
                border: '1px solid rgba(239, 68, 68, 0.35)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#EF4444'
              }}>
                <AlertTriangle size={26} />
              </div>

              <div>
                <span style={{
                  fontSize: '10px',
                  fontWeight: '700',
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  color: '#EF4444',
                  display: 'block',
                  marginBottom: '4px'
                }}>
                  Zero-Copy Media Offline
                </span>
                <h3 style={{ fontSize: '15px', fontWeight: '700', margin: 0, color: '#FFFFFF' }}>
                  Source Video File Not Found
                </h3>
                <p style={{
                  fontSize: '11px',
                  color: '#94A3B8',
                  marginTop: '6px',
                  maxWidth: '300px',
                  lineHeight: '1.4',
                  wordBreak: 'break-all',
                  fontFamily: 'monospace',
                  background: 'rgba(0,0,0,0.35)',
                  padding: '5px 8px',
                  borderRadius: '4px',
                  border: '1px solid rgba(255,255,255,0.06)'
                }}>
                  {linkedSourcePath || 'Original file location unavailable'}
                </p>
              </div>

              <button
                onClick={() => relinkProjectMedia(activeProjectId)}
                className="btn-primary"
                style={{
                  marginTop: '6px',
                  padding: '7px 16px',
                  fontSize: '11.5px',
                  background: '#FFFFFF',
                  color: '#0F172A',
                  gap: '6px'
                }}
              >
                <RefreshCw size={13} />
                <span>Locate & Relink Media</span>
              </button>
            </div>
          )}

          {/* Canvas 2D Caption Overlay (viewport-capped backing resolution for crisp 60fps performance) */}
          <canvas
            ref={canvasRef}
            width={previewCanvasDims.width}
            height={previewCanvasDims.height}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              pointerEvents: 'none',
              zIndex: 15
            }}
          />

          {/* Caption Drag Position Handle */}
          <CaptionDragHandleLayer
            style={style}
            isDragging={isDraggingCaption}
            onMouseDown={handleCaptionMouseDown}
          />

          {/* Social Safe Zones Overlay (TikTok / Reels / Shorts) */}
          {showSafeZones && videoUrl && (
            <div style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              zIndex: 20
            }}>
              {/* Top Profile / Header Safe Zone */}
              <div style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: '12%',
                borderBottom: '1px dashed rgba(255, 255, 255, 0.25)',
                background: 'rgba(255, 255, 255, 0.03)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <span style={{ fontSize: '9px', color: 'rgba(255, 255, 255, 0.4)', fontWeight: '500', letterSpacing: '0.04em' }}>
                  HEADER SAFE ZONE
                </span>
              </div>

              {/* Right Action Icons Safe Zone */}
              <div style={{
                position: 'absolute',
                top: '12%',
                bottom: '15%',
                right: 0,
                width: '15%',
                borderLeft: '1px dashed rgba(255, 255, 255, 0.25)',
                background: 'rgba(255, 255, 255, 0.03)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <span style={{ fontSize: '8px', color: 'rgba(255, 255, 255, 0.4)', fontWeight: '500', transform: 'rotate(90deg)', letterSpacing: '0.04em' }}>
                  ACTIONS
                </span>
              </div>

              {/* Bottom Caption Safe Zone */}
              <div style={{
                position: 'absolute',
                bottom: 0,
                left: 0,
                right: 0,
                height: '15%',
                borderTop: '1px dashed rgba(255, 255, 255, 0.25)',
                background: 'rgba(255, 255, 255, 0.03)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <span style={{ fontSize: '9px', color: 'rgba(255, 255, 255, 0.4)', fontWeight: '500', letterSpacing: '0.04em' }}>
                  UI / CAPTIONS
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Docked Floating Glass Transport Controls Overlay */}
      {(videoUrl || segments.length > 0) && (
        <div style={{
          position: 'absolute',
          bottom: '14px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 35,
          pointerEvents: 'auto',
          width: 'calc(100% - 28px)',
          maxWidth: `${Math.max(340, Math.min(transform.displayW, 460))}px`,
          display: 'flex',
          justifyContent: 'center'
        }}>
          <TransportControls
            duration={effectiveDuration}
            isPlaying={isPlaying}
            volume={volume}
            isMuted={isMuted}
            playbackRate={playbackRate}
            cutMarkerTimes={cutMarkerTimes}
            isVideoEdited={isVideoEditedFlag}
            onSplitClip={handleTransportSplitClip}
            onResetTrim={resetVideoClips}
            onTogglePlay={handleUserTogglePlay}
            onSeek={seek}
            onSeekChange={handleSeekChange}
            onSetVolume={setVolume}
            onSetIsMuted={setIsMuted}
            onSetPlaybackRate={handleSetPlaybackRate}
          />
        </div>
      )}
    </div>
  );
};
