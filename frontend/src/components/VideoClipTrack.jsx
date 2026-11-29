import React, { useRef, useState, useEffect, useMemo } from 'react';
import { Film } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '../store/useEditorStore';
import { formatTimecode } from '../engine/animator';
import { snapTime } from '../engine/timelineGeometry';
import { videoSourceCache } from '../engine/videoSourceCache';
import {
  MIN_CLIP_DURATION,
  createDefaultVideoClips,
  getCutMarkerTimes,
  roundMs
} from '../engine/clipTimeline';

const BACKEND_URL = 'http://127.0.0.1:8000';
const MAX_THUMBS = 220;
const MAX_LOCAL_DECODE_BYTES = 150 * 1024 * 1024;
const TILE_W = 54;
const MAX_VISIBLE_TILES_PER_CLIP = 28;
const _thumbnailLru = new Map();
const _failedThumbKeys = new Set();

function setCachedThumb(key, dataUrl) {
  if (_thumbnailLru.has(key)) {
    _thumbnailLru.delete(key);
  }
  _thumbnailLru.set(key, dataUrl);
  if (_thumbnailLru.size > MAX_THUMBS) {
    const oldestKey = _thumbnailLru.keys().next().value;
    if (oldestKey) _thumbnailLru.delete(oldestKey);
  }
}

function markFailedThumb(key) {
  if (_failedThumbKeys.size > 400) {
    _failedThumbKeys.clear();
  }
  _failedThumbKeys.add(key);
}

function loadImageUrl(url, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const onAbort = () => {
      img.onload = null;
      img.onerror = null;
      img.src = '';
      resolve(false);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    img.onload = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(true);
    };
    img.onerror = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(false);
    };
    img.src = url;
  });
}

export const VideoClipTrack = React.memo(({
  totalDuration = 10,
  pps = 60,
  visibleStartPx = 0,
  visibleEndPx = 1200,
  trackPadding = 16,
  onScrubBackground
}) => {
  const {
    videoClips,
    sourceDuration,
    selectedClipId,
    videoFile,
    videoUrl,
    videoFilename,
    linkedSourcePath,
    backendAvailable,
    isMediaLinked,
    mediaOffline,
    timelineSnapEnabled,
    segments,
    videoFps,
    isPlaying,
    setIsPlaying,
    setSelectedClipId,
    pushHistoryState,
    applyClipTrimSnapshot,
    seekTo
  } = useEditorStore(useShallow((s) => ({
    videoClips: s.videoClips,
    sourceDuration: s.sourceDuration,
    selectedClipId: s.selectedClipId,
    videoFile: s.videoFile,
    videoUrl: s.videoUrl,
    videoFilename: s.videoFilename,
    linkedSourcePath: s.linkedSourcePath,
    backendAvailable: s.backendAvailable,
    isMediaLinked: s.isMediaLinked,
    mediaOffline: s.mediaOffline,
    timelineSnapEnabled: s.timelineSnapEnabled,
    segments: s.segments,
    videoFps: s.videoFps,
    isPlaying: s.isPlaying,
    setIsPlaying: s.setIsPlaying,
    setSelectedClipId: s.setSelectedClipId,
    pushHistoryState: s.pushHistoryState,
    applyClipTrimSnapshot: s.applyClipTrimSnapshot,
    seekTo: s.seekTo
  })));

  const [, setThumbVersion] = useState(0);
  const [activeTrimBadge, setActiveTrimBadge] = useState(null);
  const dragCleanupRef = useRef(null);

  const clipsToRender = useMemo(() => {
    if (Array.isArray(videoClips) && videoClips.length > 0) return videoClips;
    const raw = Math.max(0.1, sourceDuration || totalDuration);
    return createDefaultVideoClips(raw);
  }, [videoClips, sourceDuration, totalDuration]);

  const isAudioOnly = Boolean(
    (videoFile && videoFile.type && videoFile.type.startsWith('audio/')) ||
    (videoFilename && /\.(wav|mp3|m4a|aac|flac)$/i.test(videoFilename)) ||
    (videoUrl && (/\.(wav|mp3|m4a|aac|flac)$/i.test(videoUrl) || videoUrl.includes('demo_audio')))
  );

  const canExtractThumbs = Boolean(
    !isAudioOnly &&
    (videoFile || videoUrl) &&
    !(isMediaLinked && mediaOffline)
  );

  const useBackendThumbs = Boolean(
    backendAvailable &&
    (linkedSourcePath || (videoFilename && (!videoUrl || !videoUrl.startsWith('blob:'))))
  );

  const sourceKey = useMemo(() => {
    if (linkedSourcePath) return `path:${linkedSourcePath}`;
    if (videoFile) return `file:${videoFile.name}:${videoFile.size}:${videoFile.lastModified}`;
    if (videoUrl) return `url:${videoUrl}`;
    return 'none';
  }, [linkedSourcePath, videoFile, videoUrl]);

  // Compute visible filmstrip tile geometry & required thumbnail buckets (decoupled from thumbVersion)
  const visibleClipTileLayout = useMemo(() => {
    const clipTiles = new Map();
    const jobs = [];
    if (!canExtractThumbs) return { clipTiles, jobs };

    const seenBuckets = new Set();
    const viewLeftTrack = Math.max(0, visibleStartPx - trackPadding);
    const viewRightTrack = Math.max(viewLeftTrack + 100, visibleEndPx - trackPadding);

    for (const clip of clipsToRender) {
      const clipLeft = clip.start * pps;
      const clipWidth = Math.max(22, (clip.end - clip.start) * pps);
      if (trackPadding + clipLeft + clipWidth < visibleStartPx || trackPadding + clipLeft > visibleEndPx) {
        continue;
      }

      const clipDur = Math.max(0.05, clip.end - clip.start);
      const visLocalLeft = Math.max(0, viewLeftTrack - clipLeft);
      const visLocalRight = Math.min(clipWidth, viewRightTrack - clipLeft);
      const firstTileIdx = Math.max(0, Math.floor(visLocalLeft / TILE_W));
      const rawLastTileIdx = Math.max(firstTileIdx, Math.ceil(visLocalRight / TILE_W) - 1);
      const lastTileIdx = Math.min(firstTileIdx + MAX_VISIBLE_TILES_PER_CLIP - 1, rawLastTileIdx);

      const tiles = [];
      for (let tIdx = firstTileIdx; tIdx <= lastTileIdx; tIdx++) {
        const left = tIdx * TILE_W;
        const width = Math.min(TILE_W, clipWidth - left);
        if (width <= 0) break;
        const centerFrac = Math.max(0, Math.min(1, (left + width * 0.5) / clipWidth));
        const srcTime = roundMs(clip.sourceStart + centerFrac * clipDur);
        const bucket = Math.round(srcTime * 2) / 2;
        const key = `${sourceKey}::${bucket.toFixed(1)}`;
        tiles.push({ tIdx, left, width, key, bucket });

        if (!_thumbnailLru.has(key) && !_failedThumbKeys.has(key) && !seenBuckets.has(key)) {
          seenBuckets.add(key);
          jobs.push({ key, time: bucket });
        }
      }

      clipTiles.set(clip.id, tiles);
    }

    return { clipTiles, jobs };
  }, [canExtractThumbs, clipsToRender, pps, visibleStartPx, visibleEndPx, trackPadding, sourceKey]);

  // Background thumbnail extraction: paused while playing, uses backend FFmpeg /api/media/thumbnail?width=144 (max 2 concurrent)
  useEffect(() => {
    if (!canExtractThumbs || isPlaying || visibleClipTileLayout.jobs.length === 0) return;

    const controller = new AbortController();
    let cancelled = false;
    const queue = visibleClipTileLayout.jobs
      .filter((job) => !_thumbnailLru.has(job.key) && !_failedThumbKeys.has(job.key))
      .slice(0, 16);

    if (queue.length === 0) return;

    const runBackendExtraction = async () => {
      let completedSinceCommit = 0;
      let cursor = 0;
      const CONCURRENCY = 2;

      const worker = async () => {
        while (!cancelled && cursor < queue.length) {
          const job = queue[cursor++];
          if (!job || _thumbnailLru.has(job.key) || _failedThumbKeys.has(job.key)) continue;

          const thumbUrl = `${BACKEND_URL}/api/media/thumbnail?width=144&time_offset=${job.time.toFixed(1)}&path=${encodeURIComponent(linkedSourcePath || '')}&filename=${encodeURIComponent(videoFilename || '')}`;
          const ok = await loadImageUrl(thumbUrl, controller.signal);
          if (cancelled) break;

          if (ok) {
            setCachedThumb(job.key, thumbUrl);
            completedSinceCommit++;
            if (completedSinceCommit >= 4) {
              completedSinceCommit = 0;
              setThumbVersion((v) => v + 1);
            }
          } else {
            markFailedThumb(job.key);
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, () => worker()));
      if (!cancelled && completedSinceCommit > 0) {
        setThumbVersion((v) => v + 1);
      }
    };

    const runLocalExtraction = async () => {
      // Avoid spawning a competing heavy decoder for huge local files when backend isn't available
      if (videoFile && typeof videoFile.size === 'number' && videoFile.size > MAX_LOCAL_DECODE_BYTES) {
        return;
      }

      const canvas = document.createElement('canvas');
      canvas.width = 72;
      canvas.height = 42;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      let completedSinceCommit = 0;
      for (const job of queue) {
        if (cancelled) break;
        if (_thumbnailLru.has(job.key) || _failedThumbKeys.has(job.key)) continue;

        try {
          const frame = await videoSourceCache.getFrameAt({
            file: videoFile,
            url: videoUrl,
            time: job.time
          });
          if (cancelled) break;

          if (frame) {
            const fw = frame instanceof HTMLVideoElement ? frame.videoWidth : frame.width;
            const fh = frame instanceof HTMLVideoElement ? frame.videoHeight : frame.height;
            if (fw > 0 && fh > 0) {
              const scale = Math.max(canvas.width / fw, canvas.height / fh);
              const drawW = fw * scale;
              const drawH = fh * scale;
              const dx = (canvas.width - drawW) / 2;
              const dy = (canvas.height - drawH) / 2;
              ctx.clearRect(0, 0, canvas.width, canvas.height);
              ctx.drawImage(frame, dx, dy, drawW, drawH);
              const dataUrl = canvas.toDataURL('image/jpeg', 0.62);
              setCachedThumb(job.key, dataUrl);
              completedSinceCommit++;
              if (completedSinceCommit >= 4 && !cancelled) {
                completedSinceCommit = 0;
                setThumbVersion((v) => v + 1);
              }
            }
          }
        } catch (_) {
          markFailedThumb(job.key);
        }

        await new Promise((r) => setTimeout(r, 24));
      }

      if (!cancelled && completedSinceCommit > 0) {
        setThumbVersion((v) => v + 1);
      }
      canvas.width = 0;
      canvas.height = 0;
    };

    const startTimer = setTimeout(() => {
      if (cancelled) return;
      if (useBackendThumbs) {
        runBackendExtraction();
      } else {
        runLocalExtraction();
      }
    }, 60);

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(startTimer);
    };
  }, [canExtractThumbs, isPlaying, visibleClipTileLayout, useBackendThumbs, linkedSourcePath, videoFilename, videoFile, videoUrl]);

  useEffect(() => {
    return () => {
      if (dragCleanupRef.current) {
        dragCleanupRef.current();
      }
    };
  }, []);

  const handleTrimPointerDown = (e, clip, edge) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    if (dragCleanupRef.current) {
      dragCleanupRef.current();
    }

    if (isPlaying) {
      setIsPlaying(false);
    }

    setSelectedClipId(clip.id);
    pushHistoryState();

    // Structural sharing: applyClipSourceTrim is pure and never mutates base arrays
    const baseClips = clipsToRender;
    const baseSegments = segments || [];
    const clipIdx = baseClips.findIndex((c) => c.id === clip.id);
    const minSrc = clipIdx > 0 ? baseClips[clipIdx - 1].sourceEnd : 0;
    const rawDur = sourceDuration || totalDuration;
    const maxSrc = clipIdx + 1 < baseClips.length ? baseClips[clipIdx + 1].sourceStart : rawDur;

    const drag = {
      clipId: clip.id,
      edge,
      startX: e.clientX,
      initialSourceStart: clip.sourceStart,
      initialSourceEnd: clip.sourceEnd,
      initialTimelineEdge: edge === 'start' ? clip.start : clip.end,
      minSrc,
      maxSrc
    };

    let rafId = null;
    let latestClientX = e.clientX;

    const flushMove = () => {
      rafId = null;
      const deltaX = latestClientX - drag.startX;
      let deltaSec = deltaX / Math.max(0.15, pps);

      if (timelineSnapEnabled) {
        const candidateTl = Math.max(0, drag.initialTimelineEdge + deltaSec);
        const snapped = snapTime({
          targetTime: candidateTl,
          currentTime: useEditorStore.getState().currentTime,
          segments: baseSegments,
          fps: videoFps || 30,
          enabled: true
        });
        deltaSec = snapped - drag.initialTimelineEdge;
      }

      const baseEdgeSrc = drag.edge === 'start' ? drag.initialSourceStart : drag.initialSourceEnd;
      const clampedSrcTarget = drag.edge === 'start'
        ? Math.max(drag.minSrc, Math.min(drag.initialSourceEnd - MIN_CLIP_DURATION, baseEdgeSrc + deltaSec))
        : Math.min(drag.maxSrc, Math.max(drag.initialSourceStart + MIN_CLIP_DURATION, baseEdgeSrc + deltaSec));

      const result = applyClipTrimSnapshot({
        baseVideoClips: baseClips,
        baseSegments,
        clipId: drag.clipId,
        edge: drag.edge,
        targetSourceTime: clampedSrcTarget
      });

      const updatedClip = result?.videoClips?.find((c) => c.id === drag.clipId);
      if (updatedClip) {
        const previewTl = drag.edge === 'start'
          ? updatedClip.start
          : Math.max(updatedClip.start, updatedClip.end - 0.02);
        seekTo(previewTl);
        setActiveTrimBadge({
          clipId: drag.clipId,
          edge: drag.edge,
          xPx: drag.edge === 'start' ? updatedClip.start * pps : updatedClip.end * pps,
          label: `${drag.edge === 'start' ? 'In' : 'Out'} ${formatTimecode(clampedSrcTarget)} • ${(updatedClip.end - updatedClip.start).toFixed(2)}s`
        });
      }
    };

    const onMove = (moveEvent) => {
      latestClientX = moveEvent.clientX;
      if (rafId === null) {
        rafId = requestAnimationFrame(flushMove);
      }
    };

    const cleanup = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      window.removeEventListener('blur', cleanup);
      dragCleanupRef.current = null;
      setActiveTrimBadge(null);
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const trackWidth = Math.max(10, totalDuration * pps);
  const cutTimes = getCutMarkerTimes(clipsToRender);

  return (
    <div style={{ height: '46px', position: 'relative' }}>
      <div
        onPointerDown={(e) => {
          setSelectedClipId(null);
          if (onScrubBackground) onScrubBackground(e);
        }}
        style={{
          position: 'absolute',
          left: `${trackPadding}px`,
          width: `${trackWidth}px`,
          height: '100%',
          borderRadius: 'var(--radius-sm)',
          background: 'var(--bg-panel)',
          border: '1px solid var(--border-subtle)',
          cursor: 'pointer'
        }}
      >
        {clipsToRender.map((clip, idx) => {
          const clipLeft = clip.start * pps;
          const clipWidth = Math.max(22, (clip.end - clip.start) * pps);
          const isBeingDragged = activeTrimBadge?.clipId === clip.id;

          if (!isBeingDragged && ((trackPadding + clipLeft + clipWidth) < visibleStartPx || (trackPadding + clipLeft) > visibleEndPx)) {
            return null;
          }

          const isSelected = selectedClipId === clip.id;
          const clipDur = clip.end - clip.start;
          const visibleTiles = visibleClipTileLayout.clipTiles.get(clip.id) || [];

          return (
            <div
              key={clip.id}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                setSelectedClipId(clip.id);
                if (onScrubBackground) onScrubBackground(e);
              }}
              style={{
                position: 'absolute',
                left: `${clipLeft}px`,
                width: `${clipWidth}px`,
                top: '2px',
                bottom: '2px',
                borderRadius: '6px',
                overflow: 'hidden',
                background: isAudioOnly
                  ? 'linear-gradient(135deg, rgba(245, 158, 11, 0.22), rgba(59, 130, 246, 0.16))'
                  : 'linear-gradient(180deg, rgba(30, 41, 59, 0.92), rgba(15, 23, 42, 0.96))',
                border: isSelected ? '1.5px solid #F59E0B' : '1px solid var(--border-hover)',
                boxShadow: isSelected ? '0 0 0 1px rgba(245, 158, 11, 0.35), 0 3px 10px rgba(0,0,0,0.3)' : 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                zIndex: isSelected ? 16 : 6,
                userSelect: 'none',
                touchAction: 'none'
              }}
              title={`Clip ${idx + 1} • Source [${formatTimecode(clip.sourceStart)} - ${formatTimecode(clip.sourceEnd)}] (${clipDur.toFixed(2)}s)`}
            >
              {/* Visible-Only Filmstrip Frame Tiles Background */}
              {visibleTiles.length > 0 && (
                <div style={{
                  position: 'absolute',
                  inset: 0,
                  pointerEvents: 'none',
                  opacity: isSelected ? 0.92 : 0.78
                }}>
                  {visibleTiles.map((tile) => {
                    const url = _thumbnailLru.get(tile.key);
                    return (
                      <div
                        key={tile.tIdx}
                        style={{
                          position: 'absolute',
                          left: `${tile.left}px`,
                          top: 0,
                          width: `${tile.width}px`,
                          height: '100%',
                          backgroundImage: url ? `url(${url})` : 'none',
                          backgroundSize: 'cover',
                          backgroundPosition: 'center',
                          borderRight: '1px solid rgba(255,255,255,0.06)'
                        }}
                      />
                    );
                  })}
                  <div style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'linear-gradient(180deg, rgba(0,0,0,0.42) 0%, rgba(0,0,0,0.10) 55%, rgba(0,0,0,0.45) 100%)'
                  }} />
                </div>
              )}

              {/* Left [ Trim Handle */}
              <div
                onPointerDown={(e) => handleTrimPointerDown(e, clip, 'start')}
                style={{
                  position: 'relative',
                  zIndex: 2,
                  width: '10px',
                  height: '100%',
                  cursor: 'ew-resize',
                  background: isSelected ? 'rgba(245, 158, 11, 0.92)' : 'rgba(255, 255, 255, 0.22)',
                  borderRadius: '4px 0 0 4px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  transition: 'background 0.12s ease'
                }}
                title="Drag to trim clip start (or press [)"
              >
                <div style={{
                  width: '2px',
                  height: '14px',
                  borderRadius: '1px',
                  background: isSelected ? '#111827' : 'rgba(255,255,255,0.85)'
                }} />
              </div>

              {/* Clip Metadata Overlay */}
              <div style={{
                position: 'relative',
                zIndex: 2,
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '6px',
                padding: '0 6px',
                overflow: 'hidden',
                pointerEvents: 'none',
                color: '#FFFFFF',
                textShadow: '0 1px 3px rgba(0,0,0,0.85)'
              }}>
                <span style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '10px',
                  fontWeight: '700',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }}>
                  <Film size={10} color={isSelected ? '#FDE68A' : '#FBBF24'} />
                  {clipWidth > 72 ? `Clip ${idx + 1}` : `${idx + 1}`}
                </span>
                {clipWidth > 95 && (
                  <span style={{
                    fontSize: '9px',
                    fontWeight: '600',
                    fontFamily: 'SF Mono, monospace',
                    background: 'rgba(0,0,0,0.52)',
                    padding: '1px 4px',
                    borderRadius: '3px',
                    color: '#F8FAFC',
                    flexShrink: 0
                  }}>
                    {clipDur.toFixed(2)}s
                  </span>
                )}
              </div>

              {/* Right ] Trim Handle */}
              <div
                onPointerDown={(e) => handleTrimPointerDown(e, clip, 'end')}
                style={{
                  position: 'relative',
                  zIndex: 2,
                  width: '10px',
                  height: '100%',
                  cursor: 'ew-resize',
                  background: isSelected ? 'rgba(245, 158, 11, 0.92)' : 'rgba(255, 255, 255, 0.22)',
                  borderRadius: '0 4px 4px 0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  transition: 'background 0.12s ease'
                }}
                title="Drag to trim clip end (or press ])"
              >
                <div style={{
                  width: '2px',
                  height: '14px',
                  borderRadius: '1px',
                  background: isSelected ? '#111827' : 'rgba(255,255,255,0.85)'
                }} />
              </div>
            </div>
          );
        })}

        {/* Internal Cut-Seam Dividers (visible only) */}
        {cutTimes.map((t, idx) => {
          const seamX = t * pps;
          if (trackPadding + seamX < visibleStartPx || trackPadding + seamX > visibleEndPx) return null;
          return (
            <div
              key={`seam-${idx}-${t}`}
              style={{
                position: 'absolute',
                left: `${seamX}px`,
                top: 0,
                bottom: 0,
                width: '2px',
                background: '#FDE68A',
                transform: 'translateX(-50%)',
                pointerEvents: 'none',
                zIndex: 20,
                boxShadow: '0 0 4px rgba(0,0,0,0.6)'
              }}
            />
          );
        })}

        {/* Live Trim Tooltip Pill */}
        {activeTrimBadge && (
          <div style={{
            position: 'absolute',
            left: `${Math.max(40, activeTrimBadge.xPx)}px`,
            top: '-22px',
            transform: 'translateX(-50%)',
            background: '#F59E0B',
            color: '#111827',
            fontSize: '9.5px',
            fontWeight: '700',
            fontFamily: 'SF Mono, monospace',
            padding: '2px 6px',
            borderRadius: '4px',
            whiteSpace: 'nowrap',
            boxShadow: '0 2px 8px rgba(0,0,0,0.35)',
            pointerEvents: 'none',
            zIndex: 35
          }}>
            {activeTrimBadge.label}
          </div>
        )}
      </div>
    </div>
  );
});
