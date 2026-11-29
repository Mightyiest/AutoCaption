import React, { useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '../store/useEditorStore';
import { formatTimecode, findActiveSegmentId, findVisibleSegmentRange } from '../engine/animator';
import { 
  getFitPixelsPerSecond,
  getPixelsPerSecond, 
  snapTime, 
  calculateVisibleRulerTicks,
  formatAdaptiveTimecode
} from '../engine/timelineGeometry';
import { AudioWaveformTrack } from './AudioWaveformTrack';
import { VideoClipTrack } from './VideoClipTrack';
import { TimelineToolbar } from './TimelineToolbar';
import { TimelineTrackHeaders } from './TimelineTrackHeaders';
import { isTimelineEdited } from '../engine/clipTimeline';

const TRACK_PADDING = 16; // Exact subpixel track margin in pixels

// GPU-composited 60fps playhead updated directly via Zustand subscription (zero React re-renders)
const PlayheadNeedle = React.memo(({ pps, trackPadding, onPointerDown }) => {
  const needleRef = useRef(null);
  const timeBubbleRef = useRef(null);

  useEffect(() => {
    const syncNeedle = (t) => {
      const safeT = Number(t) || 0;
      const playheadX = trackPadding + (safeT * pps);
      if (needleRef.current) {
        needleRef.current.style.transform = `translate3d(${playheadX}px, 0, 0) translateX(-50%)`;
      }
      if (timeBubbleRef.current) {
        timeBubbleRef.current.textContent = formatTimecode(safeT);
      }
    };
    syncNeedle(useEditorStore.getState().currentTime);
    return useEditorStore.subscribe((next, prev) => {
      if (next.currentTime !== prev.currentTime) {
        syncNeedle(next.currentTime);
      }
    });
  }, [pps, trackPadding]);

  const initialTime = useEditorStore.getState().currentTime;
  const initialX = trackPadding + ((Number(initialTime) || 0) * pps);

  return (
    <div
      ref={needleRef}
      onPointerDown={onPointerDown}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        bottom: 0,
        width: '1.5px',
        background: 'var(--accent-primary)',
        zIndex: 30,
        cursor: 'ew-resize',
        transform: `translate3d(${initialX}px, 0, 0) translateX(-50%)`,
        willChange: 'transform',
        pointerEvents: 'auto',
        touchAction: 'none'
      }}
    >
      {/* Playhead Top Needle Marker with Micro Time Bubble */}
      <div style={{
        position: 'absolute',
        top: '-1px',
        left: '50%',
        transform: 'translateX(-50%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center'
      }}>
        <div
          ref={timeBubbleRef}
          style={{
            background: 'var(--accent-primary)',
            color: '#FFFFFF',
            fontSize: '9px',
            fontWeight: '700',
            fontFamily: 'SF Mono, monospace',
            padding: '1px 4px',
            borderRadius: '3px',
            boxShadow: '0 2px 6px rgba(0,0,0,0.3)',
            whiteSpace: 'nowrap',
            userSelect: 'none'
          }}
        >
          {formatTimecode(initialTime)}
        </div>
        <div style={{
          width: '8px',
          height: '6px',
          background: 'var(--accent-primary)',
          clipPath: 'polygon(0% 0%, 100% 0%, 50% 100%)'
        }} />
      </div>
    </div>
  );
});

// Isolated Caption Blocks Track: subscribes to activeSegmentId here so HorizontalTimeline & sibling tracks never re-render during playback
const CaptionBlocksTrack = React.memo(({
  segments,
  totalDuration,
  pps,
  visibleStartPx,
  visibleEndPx,
  selectedSegmentId,
  dragSegmentId,
  onTrackBackgroundPointerDown,
  onSegmentPointerDown,
  onTrimLeftPointerDown,
  onTrimRightPointerDown
}) => {
  const activeSegmentId = useEditorStore((s) => findActiveSegmentId(s.segments, s.currentTime));

  const visibleSegments = useMemo(() => {
    if (!Array.isArray(segments) || segments.length === 0) return [];
    const safePps = Math.max(0.15, pps);
    // Include generous time margin for minimum 24px block widths
    const minWidthSec = 28 / safePps;
    const minTime = Math.max(0, (visibleStartPx - TRACK_PADDING) / safePps - minWidthSec);
    const maxTime = Math.max(minTime, (visibleEndPx - TRACK_PADDING) / safePps);

    const { startIdx, endIdx } = findVisibleSegmentRange(segments, minTime, maxTime);
    const result = [];
    let draggedIncluded = !dragSegmentId;

    if (endIdx >= startIdx) {
      for (let i = startIdx; i <= endIdx; i++) {
        const seg = segments[i];
        if (!seg) continue;
        const segLeft = seg.start * pps;
        const segWidth = Math.max(24, (seg.end - seg.start) * pps);
        const isBeingDragged = dragSegmentId === seg.id;
        if (isBeingDragged) draggedIncluded = true;
        if (!isBeingDragged && ((TRACK_PADDING + segLeft + segWidth) < visibleStartPx || (TRACK_PADDING + segLeft) > visibleEndPx)) {
          continue;
        }
        result.push(seg);
      }
    }

    if (!draggedIncluded && dragSegmentId) {
      const dragged = segments.find((s) => s.id === dragSegmentId);
      if (dragged) result.push(dragged);
    }

    return result;
  }, [segments, pps, visibleStartPx, visibleEndPx, dragSegmentId]);

  return (
    <div style={{
      height: '42px',
      position: 'relative'
    }}>
      <div
        onPointerDown={onTrackBackgroundPointerDown}
        style={{
          position: 'absolute',
          left: `${TRACK_PADDING}px`,
          width: `${totalDuration * pps}px`,
          height: '100%',
          borderRadius: 'var(--radius-sm)',
          background: 'var(--bg-panel)',
          border: '1px solid var(--border-subtle)',
          cursor: 'pointer'
        }}
      >
        {visibleSegments.map((seg) => {
          const segLeft = seg.start * pps;
          const segWidth = Math.max(24, (seg.end - seg.start) * pps);
          const segDuration = (seg.end - seg.start).toFixed(2);
          const isSelected = selectedSegmentId === seg.id;
          const isActive = activeSegmentId === seg.id;

          return (
            <div
              key={seg.id}
              onPointerDown={(e) => onSegmentPointerDown(e, seg)}
              style={{
                position: 'absolute',
                left: `${segLeft}px`,
                width: `${segWidth}px`,
                top: '2px',
                bottom: '2px',
                borderRadius: '6px',
                background: isSelected 
                  ? 'var(--accent-primary)' 
                  : isActive 
                  ? 'var(--accent-primary)' 
                  : 'var(--accent-blue-subtle)',
                border: isSelected 
                  ? '1.5px solid var(--text-primary)' 
                  : isActive 
                  ? '1px solid var(--accent-primary)' 
                  : '1px solid var(--border-hover)',
                color: isSelected || isActive ? '#FFFFFF' : 'var(--text-primary)',
                boxShadow: isSelected ? '0 2px 8px rgba(0,0,0,0.25)' : 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: '11px',
                fontWeight: '600',
                cursor: 'grab',
                zIndex: isSelected ? 15 : 5,
                userSelect: 'none',
                touchAction: 'none'
              }}
              title={`[${formatTimecode(seg.start)} - ${formatTimecode(seg.end)}] (${segDuration}s) • ${seg.text}`}
            >
              {/* Left Trim Handle */}
              <div
                onPointerDown={(e) => onTrimLeftPointerDown(e, seg)}
                style={{
                  width: '9px',
                  height: '100%',
                  cursor: 'ew-resize',
                  background: isSelected ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.08)',
                  borderRadius: '5px 0 0 5px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
                title="Trim start"
              >
                <div style={{ width: '1.5px', height: '10px', background: isSelected ? '#000' : 'rgba(255,255,255,0.7)', borderRadius: '1px' }} />
              </div>

              {/* Caption Text Label & Duration */}
              <div style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '4px',
                overflow: 'hidden',
                padding: '0 4px',
                pointerEvents: 'none'
              }}>
                <span style={{
                  overflow: 'hidden',
                  whiteSpace: 'nowrap',
                  textOverflow: 'ellipsis',
                  fontSize: '11px',
                  fontWeight: '600'
                }}>
                  {seg.text}
                </span>
                {segWidth > 80 && (
                  <span style={{
                    fontSize: '9px',
                    fontWeight: '500',
                    opacity: 0.75,
                    fontFamily: 'SF Mono, monospace'
                  }}>
                    {segDuration}s
                  </span>
                )}
              </div>

              {/* Right Trim Handle */}
              <div
                onPointerDown={(e) => onTrimRightPointerDown(e, seg)}
                style={{
                  width: '9px',
                  height: '100%',
                  cursor: 'ew-resize',
                  background: isSelected ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.08)',
                  borderRadius: '0 5px 5px 0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
                title="Trim end"
              >
                <div style={{ width: '1.5px', height: '10px', background: isSelected ? '#000' : 'rgba(255,255,255,0.7)', borderRadius: '1px' }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});

export const HorizontalTimeline = () => {
  const scrollContainerRef = useRef(null);
  const trackContainerRef = useRef(null);

  const {
    duration,
    sourceDuration,
    videoClips,
    videoUrl,
    videoFile,
    videoFps,
    segments,
    selectedSegmentId,
    selectedClipId,
    linkCaptionsToVideo,
    timelineZoom,
    timelineSnapEnabled,
    followPlayhead,
    historyPast,
    historyFuture,
    isMuted,
    setTimelineZoom,
    toggleTimelineSnap,
    toggleFollowPlayhead,
    toggleLinkCaptionsToVideo,
    seekTo,
    setSelectedSegmentId,
    setSelectedWordId,
    setSelectedClipId,
    moveSegment,
    trimSegmentStart,
    trimSegmentEnd,
    splitSegmentAtPlayhead,
    deleteSegment,
    splitClipAtPlayhead,
    trimActiveClipToPlayhead,
    deleteClip,
    resetVideoClips,
    pushHistoryState,
    undo,
    redo,
    setIsMuted
  } = useEditorStore(useShallow((s) => ({
    duration: s.duration,
    sourceDuration: s.sourceDuration,
    videoClips: s.videoClips,
    videoUrl: s.videoUrl,
    videoFile: s.videoFile,
    videoFps: s.videoFps,
    segments: s.segments,
    selectedSegmentId: s.selectedSegmentId,
    selectedClipId: s.selectedClipId,
    linkCaptionsToVideo: s.linkCaptionsToVideo,
    timelineZoom: s.timelineZoom,
    timelineSnapEnabled: s.timelineSnapEnabled,
    followPlayhead: s.followPlayhead,
    historyPast: s.historyPast,
    historyFuture: s.historyFuture,
    isMuted: s.isMuted,
    setTimelineZoom: s.setTimelineZoom,
    toggleTimelineSnap: s.toggleTimelineSnap,
    toggleFollowPlayhead: s.toggleFollowPlayhead,
    toggleLinkCaptionsToVideo: s.toggleLinkCaptionsToVideo,
    seekTo: s.seekTo,
    setSelectedSegmentId: s.setSelectedSegmentId,
    setSelectedWordId: s.setSelectedWordId,
    setSelectedClipId: s.setSelectedClipId,
    moveSegment: s.moveSegment,
    trimSegmentStart: s.trimSegmentStart,
    trimSegmentEnd: s.trimSegmentEnd,
    splitSegmentAtPlayhead: s.splitSegmentAtPlayhead,
    deleteSegment: s.deleteSegment,
    splitClipAtPlayhead: s.splitClipAtPlayhead,
    trimActiveClipToPlayhead: s.trimActiveClipToPlayhead,
    deleteClip: s.deleteClip,
    resetVideoClips: s.resetVideoClips,
    pushHistoryState: s.pushHistoryState,
    undo: s.undo,
    redo: s.redo,
    setIsMuted: s.setIsMuted
  })));

  const maxSegEnd = useMemo(() => {
    if (!Array.isArray(segments) || segments.length === 0) return 0;
    return segments.reduce((m, s) => Math.max(m, Number(s?.end) || 0), 0);
  }, [segments]);

  const hasLoadedMediaClips = Boolean((videoUrl || videoFile) && Array.isArray(videoClips) && videoClips.length > 0);
  const totalDuration = hasLoadedMediaClips
    ? Math.max(0.1, Number(duration) || 0)
    : Math.max(0.1, duration || 0, maxSegEnd || 14.52);
  const isVideoEdited = useMemo(
    () => isTimelineEdited(videoClips, sourceDuration || totalDuration),
    [videoClips, sourceDuration, totalDuration]
  );
  const [viewportWidth, setViewportWidth] = useState(800);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [isFitToView, setIsFitToView] = useState(false);
  const [dragState, setDragState] = useState(null);
  const dragMoveRafRef = useRef(null);
  const pendingDragClientXRef = useRef(0);

  // Measure container viewport width & horizontal scroll for culling
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setViewportWidth(Math.round(entry.contentRect.width));
        }
      }
    });

    let rafId = null;
    const onScroll = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (scrollContainerRef.current) {
          setScrollLeft(scrollContainerRef.current.scrollLeft);
        }
      });
    };

    observer.observe(el);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', onScroll);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (dragMoveRafRef.current !== null) {
        cancelAnimationFrame(dragMoveRafRef.current);
      }
    };
  }, []);

  const fitPps = useMemo(
    () => getFitPixelsPerSecond(totalDuration, viewportWidth - TRACK_PADDING * 2),
    [totalDuration, viewportWidth]
  );

  const pps = isFitToView
    ? fitPps
    : getPixelsPerSecond({
        duration: totalDuration,
        viewportWidth: viewportWidth - TRACK_PADDING * 2,
        zoom: timelineZoom,
        minPps: Math.min(12, fitPps)
      });

  const contentWidth = Math.max(viewportWidth, totalDuration * pps + TRACK_PADDING * 2);
  const visibleStartPx = scrollLeft - 200;
  const visibleEndPx = scrollLeft + viewportWidth + 200;
  const visibleStartTime = Math.max(0, (visibleStartPx - TRACK_PADDING) / Math.max(0.15, pps));
  const visibleEndTime = Math.min(totalDuration, Math.max(visibleStartTime, (visibleEndPx - TRACK_PADDING) / Math.max(0.15, pps)));

  const { ticks, step } = useMemo(
    () => calculateVisibleRulerTicks(totalDuration, pps, visibleStartTime, visibleEndTime),
    [totalDuration, pps, visibleStartTime, visibleEndTime]
  );

  // Auto-follow playhead during playback without re-rendering HorizontalTimeline
  useEffect(() => {
    if (!followPlayhead) return;
    return useEditorStore.subscribe((next, prev) => {
      if (next.currentTime === prev.currentTime) return;
      const container = scrollContainerRef.current;
      if (!container) return;
      const playheadPx = TRACK_PADDING + (next.currentTime * pps);
      const viewLeft = container.scrollLeft;
      const viewRight = viewLeft + container.clientWidth;

      if (playheadPx < viewLeft + 60 || playheadPx > viewRight - 60) {
        container.scrollLeft = Math.max(0, playheadPx - container.clientWidth * 0.3);
      }
    });
  }, [followPlayhead, pps]);

  // Non-passive Wheel zoom (Ctrl + Wheel) on timeline
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const onWheel = (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        if (e.deltaY < 0) {
          if (isFitToView) {
            setIsFitToView(false);
            setTimelineZoom(0.5);
          } else {
            setTimelineZoom(timelineZoom * 1.2);
          }
        } else {
          if (!isFitToView && timelineZoom <= 0.52) {
            setIsFitToView(true);
            el.scrollLeft = 0;
          } else if (!isFitToView) {
            setTimelineZoom(timelineZoom * 0.83);
          }
        }
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [timelineZoom, setTimelineZoom, isFitToView]);

  // Scrub helper reading live container bounds so auto-scroll never invalidates rect
  const scrubAtClientX = useCallback((clientX) => {
    if (!trackContainerRef.current) return;
    const rect = trackContainerRef.current.getBoundingClientRect();
    const rawX = clientX - rect.left - TRACK_PADDING;
    const targetTime = Math.max(0, Math.min(totalDuration, rawX / Math.max(0.15, pps)));
    seekTo(targetTime);
  }, [totalDuration, pps, seekTo]);

  // Ruler pointer down -> Scrub playhead
  const handleRulerPointerDown = useCallback((e) => {
    if (e.button !== 0 || !trackContainerRef.current) return;
    e.preventDefault();

    const handleMove = (moveEvent) => {
      scrubAtClientX(moveEvent.clientX);
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      window.removeEventListener('blur', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    window.addEventListener('blur', handleUp);
    handleMove(e);
  }, [scrubAtClientX]);

  // Playhead needle scrub handler
  const handlePlayheadPointerDown = useCallback((e) => {
    if (e.button !== 0 || !trackContainerRef.current) return;
    e.preventDefault();
    e.stopPropagation();

    const handleMove = (moveEvent) => {
      scrubAtClientX(moveEvent.clientX);
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      window.removeEventListener('blur', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    window.addEventListener('blur', handleUp);
  }, [scrubAtClientX]);

  const handleCaptionTrackBgPointerDown = useCallback((e) => {
    setSelectedSegmentId(null);
    setSelectedClipId(null);
    handleRulerPointerDown(e);
  }, [setSelectedSegmentId, setSelectedClipId, handleRulerPointerDown]);

  // Segment Block Pointer Down -> Drag/Move
  const handleSegmentPointerDown = useCallback((e, seg) => {
    if (e.button !== 0) return;
    e.stopPropagation();

    setSelectedSegmentId(seg.id);
    setSelectedWordId(null);
    pushHistoryState();

    setDragState({
      type: 'move',
      segmentId: seg.id,
      initialStart: seg.start,
      initialEnd: seg.end,
      startX: e.clientX
    });
  }, [setSelectedSegmentId, setSelectedWordId, pushHistoryState]);

  // Trim Left Handle Pointer Down
  const handleTrimLeftPointerDown = useCallback((e, seg) => {
    if (e.button !== 0) return;
    e.stopPropagation();

    setSelectedSegmentId(seg.id);
    pushHistoryState();

    setDragState({
      type: 'trim_left',
      segmentId: seg.id,
      initialStart: seg.start,
      initialEnd: seg.end,
      startX: e.clientX
    });
  }, [setSelectedSegmentId, pushHistoryState]);

  // Trim Right Handle Pointer Down
  const handleTrimRightPointerDown = useCallback((e, seg) => {
    if (e.button !== 0) return;
    e.stopPropagation();

    setSelectedSegmentId(seg.id);
    pushHistoryState();

    setDragState({
      type: 'trim_right',
      segmentId: seg.id,
      initialStart: seg.start,
      initialEnd: seg.end,
      startX: e.clientX
    });
  }, [setSelectedSegmentId, pushHistoryState]);

  // RAF-throttled Global Pointer Move & Up handlers for dragging
  const handlePointerMove = useCallback((e) => {
    if (!dragState) return;
    pendingDragClientXRef.current = e.clientX;
    if (dragMoveRafRef.current !== null) return;

    dragMoveRafRef.current = requestAnimationFrame(() => {
      dragMoveRafRef.current = null;
      const latestSegments = useEditorStore.getState().segments || [];
      const deltaX = pendingDragClientXRef.current - dragState.startX;
      const deltaSeconds = deltaX / Math.max(0.15, pps);
      const targetSeg = latestSegments.find((s) => s.id === dragState.segmentId);
      if (!targetSeg) return;

      if (dragState.type === 'move') {
        let newStart = Math.max(0, dragState.initialStart + deltaSeconds);
        if (timelineSnapEnabled) {
          newStart = snapTime({
            targetTime: newStart,
            currentTime: useEditorStore.getState().currentTime,
            segments: latestSegments,
            ignoreSegmentId: targetSeg.id,
            enabled: true
          });
        }
        moveSegment(targetSeg.id, newStart - targetSeg.start);
      } else if (dragState.type === 'trim_left') {
        let newStart = Math.max(0, dragState.initialStart + deltaSeconds);
        if (timelineSnapEnabled) {
          newStart = snapTime({
            targetTime: newStart,
            currentTime: useEditorStore.getState().currentTime,
            segments: latestSegments,
            ignoreSegmentId: targetSeg.id,
            enabled: true
          });
        }
        trimSegmentStart(targetSeg.id, newStart);
      } else if (dragState.type === 'trim_right') {
        let newEnd = Math.min(totalDuration, dragState.initialEnd + deltaSeconds);
        if (timelineSnapEnabled) {
          newEnd = snapTime({
            targetTime: newEnd,
            currentTime: useEditorStore.getState().currentTime,
            segments: latestSegments,
            ignoreSegmentId: targetSeg.id,
            enabled: true
          });
        }
        trimSegmentEnd(targetSeg.id, newEnd);
      }
    });
  }, [dragState, pps, timelineSnapEnabled, totalDuration, moveSegment, trimSegmentStart, trimSegmentEnd]);

  const handlePointerUp = useCallback(() => {
    if (!dragState) return;
    if (dragMoveRafRef.current !== null) {
      cancelAnimationFrame(dragMoveRafRef.current);
      dragMoveRafRef.current = null;
    }
    setDragState(null);
  }, [dragState]);

  const handleZoomFit = useCallback(() => {
    setIsFitToView(true);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollLeft = 0;
    }
  }, []);

  const handleZoomIn = useCallback(() => {
    if (isFitToView) {
      setIsFitToView(false);
      setTimelineZoom(0.5);
    } else {
      setTimelineZoom(timelineZoom * 1.25);
    }
  }, [isFitToView, timelineZoom, setTimelineZoom]);

  const handleZoomOut = useCallback(() => {
    if (isFitToView) return;
    if (timelineZoom <= 0.55) {
      setIsFitToView(true);
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollLeft = 0;
      }
    } else {
      setTimelineZoom(timelineZoom * 0.8);
    }
  }, [isFitToView, timelineZoom, setTimelineZoom]);

  const selectedSegment = useMemo(
    () => (selectedSegmentId ? segments.find((s) => s.id === selectedSegmentId) : null),
    [segments, selectedSegmentId]
  );

  const handleFocusSelection = useCallback(() => {
    if (!selectedSegment || !scrollContainerRef.current) return;
    const segCenterPx = TRACK_PADDING + (((selectedSegment.start + selectedSegment.end) / 2) * pps);
    scrollContainerRef.current.scrollLeft = Math.max(0, segCenterPx - scrollContainerRef.current.clientWidth / 2);
  }, [selectedSegment, pps]);

  const selectedClipIndex = useMemo(
    () => (Array.isArray(videoClips) && selectedClipId ? videoClips.findIndex((c) => c.id === selectedClipId) : -1),
    [videoClips, selectedClipId]
  );
  const selectedClip = selectedClipIndex >= 0 ? videoClips[selectedClipIndex] : null;
  const effectiveClipsCount = Array.isArray(videoClips) && videoClips.length > 0 ? videoClips.length : 1;

  const handleSplitSelected = useCallback(() => {
    if (selectedSegment) {
      splitSegmentAtPlayhead(selectedSegment.id);
    }
  }, [selectedSegment, splitSegmentAtPlayhead]);

  const handleDeleteSelected = useCallback(() => {
    if (selectedSegment) {
      deleteSegment(selectedSegment.id);
    }
  }, [selectedSegment, deleteSegment]);

  const handleSplitClip = useCallback(() => {
    splitClipAtPlayhead(selectedClip?.id || null);
  }, [selectedClip, splitClipAtPlayhead]);

  const handleTrimClipIn = useCallback(() => {
    trimActiveClipToPlayhead('start');
  }, [trimActiveClipToPlayhead]);

  const handleTrimClipOut = useCallback(() => {
    trimActiveClipToPlayhead('end');
  }, [trimActiveClipToPlayhead]);

  const handleDeleteClip = useCallback(() => {
    if (selectedClip) {
      deleteClip(selectedClip.id);
    }
  }, [selectedClip, deleteClip]);

  const handleToggleMute = useCallback(() => {
    setIsMuted(!isMuted);
  }, [isMuted, setIsMuted]);

  return (
    <div 
      className="studio-panel" 
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        position: 'relative'
      }}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {/* 1. Modular Top Toolbar */}
      <TimelineToolbar
        totalDuration={totalDuration}
        historyPast={historyPast}
        historyFuture={historyFuture}
        selectedSegment={selectedSegment}
        selectedClip={selectedClip}
        selectedClipIndex={selectedClipIndex}
        segmentsCount={segments.length}
        clipsCount={effectiveClipsCount}
        isVideoEdited={isVideoEdited}
        linkCaptionsToVideo={linkCaptionsToVideo}
        timelineSnapEnabled={timelineSnapEnabled}
        followPlayhead={followPlayhead}
        timelineZoom={timelineZoom}
        isFitToView={isFitToView}
        onUndo={undo}
        onRedo={redo}
        onSplitSelected={handleSplitSelected}
        onDeleteSelected={handleDeleteSelected}
        onFocusSelected={handleFocusSelection}
        onSplitClip={handleSplitClip}
        onTrimClipIn={handleTrimClipIn}
        onTrimClipOut={handleTrimClipOut}
        onDeleteClip={handleDeleteClip}
        onResetVideoClips={resetVideoClips}
        onToggleLinkCaptions={toggleLinkCaptionsToVideo}
        onToggleSnap={toggleTimelineSnap}
        onToggleFollowPlayhead={toggleFollowPlayhead}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onZoomFit={handleZoomFit}
      />

      {/* 2. Main Multi-Track NLE Layout (Left Header Column + Right Scrollable Tracks) */}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden', position: 'relative' }}>
        {/* Modular Left Track Headers */}
        <TimelineTrackHeaders
          isMuted={isMuted}
          segmentsCount={segments.length}
          clipsCount={effectiveClipsCount}
          onToggleMute={handleToggleMute}
        />

        {/* Right-Side Virtual Scrollable Track Area */}
        <div
          ref={scrollContainerRef}
          style={{
            flex: 1,
            overflowX: 'auto',
            overflowY: 'hidden',
            position: 'relative',
            background: 'var(--bg-canvas)',
            userSelect: 'none'
          }}
        >
          <div
            ref={trackContainerRef}
            style={{
              width: `${contentWidth}px`,
              minWidth: '100%',
              height: '100%',
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-around'
            }}
          >
            {/* Time Ruler Track (windowed O(visible ticks) rendering) */}
            <div
              onPointerDown={handleRulerPointerDown}
              style={{
                position: 'relative',
                height: '24px',
                borderBottom: '1px solid var(--border-subtle)',
                background: 'var(--bg-panel)',
                cursor: 'pointer',
                userSelect: 'none'
              }}
            >
              {ticks.map((t) => {
                const tickX = TRACK_PADDING + (t.time * pps);
                return (
                  <div
                    key={t.time}
                    style={{
                      position: 'absolute',
                      left: `${tickX}px`,
                      bottom: 0,
                      transform: 'translateX(-50%)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      pointerEvents: 'none'
                    }}
                  >
                    <span style={{ fontSize: '10px', fontWeight: '600', fontFamily: 'SF Mono, monospace', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                      {formatAdaptiveTimecode(t.time, step)}
                    </span>
                    <div style={{
                      width: t.isMajor ? '1.5px' : '1px',
                      height: t.isMajor ? '7px' : '4px',
                      background: t.isMajor ? 'var(--text-secondary)' : 'var(--border-hover)'
                    }} />
                  </div>
                );
              })}
            </div>

            {/* Subtitle / Caption Blocks Track (C1 - isolated activeSegmentId & O(log N) culling) */}
            <CaptionBlocksTrack
              segments={segments}
              totalDuration={totalDuration}
              pps={pps}
              visibleStartPx={visibleStartPx}
              visibleEndPx={visibleEndPx}
              selectedSegmentId={selectedSegmentId}
              dragSegmentId={dragState?.segmentId || null}
              onTrackBackgroundPointerDown={handleCaptionTrackBgPointerDown}
              onSegmentPointerDown={handleSegmentPointerDown}
              onTrimLeftPointerDown={handleTrimLeftPointerDown}
              onTrimRightPointerDown={handleTrimRightPointerDown}
            />

            {/* Video Clips Filmstrip Track (V1 - Middle Lane) */}
            <VideoClipTrack
              totalDuration={totalDuration}
              pps={pps}
              visibleStartPx={visibleStartPx}
              visibleEndPx={visibleEndPx}
              trackPadding={TRACK_PADDING}
              onScrubBackground={handleRulerPointerDown}
            />

            {/* Audio Waveform Track (A1 - Viewport-Sized Crisp Canvas) */}
            <div style={{ position: 'relative', height: '36px' }}>
              <div style={{ position: 'absolute', left: `${TRACK_PADDING}px` }}>
                <AudioWaveformTrack
                  totalDuration={totalDuration}
                  pps={pps}
                  visibleStartPx={visibleStartPx}
                  visibleEndPx={visibleEndPx}
                  trackPadding={TRACK_PADDING}
                  onSeek={seekTo}
                />
              </div>
            </div>

            {/* Vertical Playhead Needle */}
            <PlayheadNeedle
              pps={pps}
              trackPadding={TRACK_PADDING}
              onPointerDown={handlePlayheadPointerDown}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
