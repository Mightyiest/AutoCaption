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

const MAX_THUMBS = 180;
const _thumbnailLru = new Map();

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

export const VideoClipTrack = ({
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

  const [thumbVersion, setThumbVersion] = useState(0);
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

  const sourceKey = useMemo(() => {
    if (videoFile) return `file:${videoFile.name}:${videoFile.size}:${videoFile.lastModified}`;
    if (videoUrl) return `url:${videoUrl}`;
    return 'none';
  }, [videoFile, videoUrl]);

  // Compute needed filmstrip thumbnail buckets for currently visible clips only
  const missingThumbJobs = useMemo(() => {
    if (!canExtractThumbs) return [];
    const jobs = [];
    const seenBuckets = new Set();
    const TILE_W = 54;

    for (const clip of clipsToRender) {
      const clipLeft = clip.start * pps;
      const clipWidth = Math.max(22, (clip.end - clip.start) * pps);
      if (trackPadding + clipLeft + clipWidth < visibleStartPx || trackPadding + clipLeft > visibleEndPx) {
        continue;
      }

      const numTiles = Math.min(28, Math.max(1, Math.ceil(clipWidth / TILE_W)));
      const clipDur = Math.max(0.05, clip.end - clip.start);
      for (let i = 0; i < numTiles; i++) {
        const frac = (i + 0.5) / numTiles;
        const srcTime = roundMs(clip.sourceStart + frac * clipDur);
        const bucket = Math.round(srcTime * 2) / 2;
        const key = `${sourceKey}::${bucket.toFixed(1)}`;
        if (!_thumbnailLru.has(key) && !seenBuckets.has(key)) {
          seenBuckets.add(key);
          jobs.push({ key, time: bucket });
        }
      }
    }
    return jobs;
  }, [canExtractThumbs, clipsToRender, pps, visibleStartPx, visibleEndPx, trackPadding, sourceKey, thumbVersion]);

  useEffect(() => {
    if (!canExtractThumbs || missingThumbJobs.length === 0) return;

    let cancelled = false;
    const queue = missingThumbJobs.slice(0, 12);

    const runExtraction = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 72;
      canvas.height = 42;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      for (const job of queue) {
        if (cancelled) break;
        if (_thumbnailLru.has(job.key)) continue;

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
              // Cover-crop into 72x42 tile
              const scale = Math.max(canvas.width / fw, canvas.height / fh);
              const drawW = fw * scale;
              const drawH = fh * scale;
              const dx = (canvas.width - drawW) / 2;
              const dy = (canvas.height - drawH) / 2;
              ctx.clearRect(0, 0, canvas.width, canvas.height);
              ctx.drawImage(frame, dx, dy, drawW, drawH);
              const dataUrl = canvas.toDataURL('image/jpeg', 0.62);
              setCachedThumb(job.key, dataUrl);
              if (!cancelled) {
                setThumbVersion((v) => v + 1);
              }
            }
          }
        } catch (_) {
          // Ignore transient decode or tainted frame errors
        }

        await new Promise((r) => setTimeout(r, 24));
      }

      canvas.width = 0;
      canvas.height = 0;
    };

    const startTimer = setTimeout(runExtraction, 40);
    return () => {
      cancelled = true;
      clearTimeout(startTimer);
    };
  }, [canExtractThumbs, missingThumbJobs, videoFile, videoUrl]);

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

    const baseClips = JSON.parse(JSON.stringify(clipsToRender));
    const baseSegments = JSON.parse(JSON.stringify(segments || []));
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

    const onMove = (moveEvent) => {
      const deltaX = moveEvent.clientX - drag.startX;
      let deltaSec = deltaX / Math.max(1, pps);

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

    const cleanup = () => {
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
          const tileW = 54;
          const numTiles = canExtractThumbs ? Math.min(28, Math.max(1, Math.ceil(clipWidth / tileW))) : 0;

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
              {/* Filmstrip Frame Tiles Background */}
              {numTiles > 0 && (
                <div style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  pointerEvents: 'none',
                  opacity: isSelected ? 0.92 : 0.78
                }}>
                  {Array.from({ length: numTiles }, (_, tIdx) => {
                    const frac = (tIdx + 0.5) / numTiles;
                    const srcTime = roundMs(clip.sourceStart + frac * clipDur);
                    const bucket = Math.round(srcTime * 2) / 2;
                    const url = _thumbnailLru.get(`${sourceKey}::${bucket.toFixed(1)}`);
                    return (
                      <div
                        key={tIdx}
                        style={{
                          flex: 1,
                          height: '100%',
                          backgroundImage: url ? `url(${url})` : 'none',
                          backgroundSize: 'cover',
                          backgroundPosition: 'center',
                          borderRight: tIdx < numTiles - 1 ? '1px solid rgba(255,255,255,0.06)' : 'none'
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

        {/* Internal Cut-Seam Dividers */}
        {cutTimes.map((t, idx) => (
          <div
            key={`seam-${idx}-${t}`}
            style={{
              position: 'absolute',
              left: `${t * pps}px`,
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
        ))}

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
};
