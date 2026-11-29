import React, { useRef, useEffect, useCallback } from 'react';
import { Loader2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '../store/useEditorStore';
import { contentXToTime, snapTime } from '../engine/timelineGeometry';
import { getCutMarkerTimes } from '../engine/clipTimeline';

const MAX_SLICE_CANVAS_PX = 4096;

export const AudioWaveformTrack = React.memo(({
  totalDuration,
  pps,
  visibleStartPx = 0,
  visibleEndPx = 1200,
  trackPadding = 16,
  onSeek
}) => {
  const canvasRef = useRef(null);
  const trackRef = useRef(null);
  const progressOverlayRef = useRef(null);

  const {
    audioPeaks,
    isExtractingAudio,
    videoFps,
    timelineSnapEnabled,
    segments,
    videoClips,
    sourceDuration,
    theme
  } = useEditorStore(useShallow((state) => ({
    audioPeaks: state.audioPeaks,
    isExtractingAudio: state.isExtractingAudio,
    videoFps: state.videoFps,
    timelineSnapEnabled: state.timelineSnapEnabled,
    segments: state.segments,
    videoClips: state.videoClips,
    sourceDuration: state.sourceDuration,
    theme: state.theme
  })));

  const trackWidth = Math.max(10, totalDuration * pps);
  const trackHeight = 36;

  // Compute exact visible horizontal slice within this track so the canvas stays viewport-sized
  // and razor-sharp at 1:1 DPR even on 37-minute timelines zoomed to 20x.
  const rawSliceStart = Math.max(0, Math.floor(visibleStartPx - trackPadding));
  const rawSliceEnd = Math.min(Math.ceil(trackWidth), Math.ceil(visibleEndPx - trackPadding));
  const sliceLeft = Math.min(rawSliceStart, Math.max(0, Math.floor(trackWidth - 10)));
  const sliceWidth = Math.max(10, Math.min(MAX_SLICE_CANVAS_PX, Math.max(10, rawSliceEnd - sliceLeft)));

  // Draw ONLY the visible Audio Waveform slice on a viewport-sized Canvas
  const drawWaveform = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = sliceWidth;
    const height = trackHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const backingW = Math.max(1, Math.floor(width * dpr));
    const backingH = Math.max(1, Math.floor(height * dpr));

    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const centerY = height / 2;

    // Read theme styling from computed style
    const computed = window.getComputedStyle(canvas);
    const themeBg = computed.getPropertyValue('--bg-surface').trim() || (theme === 'light' ? '#F8F8FA' : '#1c1c1e');
    const barColor = theme === 'light' ? 'rgba(15, 23, 42, 0.34)' : 'rgba(226, 232, 240, 0.42)';
    const placeholderColor = theme === 'light' ? 'rgba(0, 0, 0, 0.10)' : 'rgba(255, 255, 255, 0.12)';
    const centerLineColor = theme === 'light' ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.06)';

    // Background track fill
    ctx.fillStyle = themeBg;
    ctx.fillRect(0, 0, width, height);

    // Subtle Center Reference Line
    ctx.strokeStyle = centerLineColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, centerY);
    ctx.lineTo(width, centerY);
    ctx.stroke();

    if (!audioPeaks || audioPeaks.length === 0) {
      // Empty or loading state placeholder bars
      ctx.fillStyle = placeholderColor;
      const step = 4;
      const firstGlobalX = Math.floor(sliceLeft / step) * step;
      for (let gx = firstGlobalX; gx < sliceLeft + width; gx += step) {
        const localX = gx - sliceLeft;
        const h = 4 + Math.sin(gx * 0.05) * 3;
        ctx.fillRect(localX, centerY - h / 2, 2, h);
      }
      ctx.restore();
      return;
    }

    const totalSamples = audioPeaks.length;
    const rawDuration = Math.max(0.1, sourceDuration || totalDuration);
    const samplesPerSec = totalSamples / rawDuration;
    const hasClips = Array.isArray(videoClips) && videoClips.length > 0;
    let clipCursor = 0;

    // Render bar-by-bar aligned to global grid so bars never shimmer while scrolling
    const barWidth = pps > 100 ? 2 : pps > 40 ? 1.5 : 1;
    const step = barWidth + (barWidth <= 1 ? 1 : 2);
    const firstGlobalX = Math.floor(sliceLeft / step) * step;
    const endGlobalX = Math.min(trackWidth, sliceLeft + width);

    ctx.fillStyle = barColor;
    for (let gx = firstGlobalX; gx < endGlobalX; gx += step) {
      const localX = gx - sliceLeft;
      const timeAtX = gx / pps;
      let sourceTime = timeAtX;

      if (hasClips) {
        while (clipCursor + 1 < videoClips.length && timeAtX >= videoClips[clipCursor].end - 0.0005) {
          clipCursor++;
        }
        const clip = videoClips[clipCursor];
        const offset = Math.max(0, Math.min(clip.end - clip.start, timeAtX - clip.start));
        sourceTime = clip.sourceStart + offset;
      }

      const sampleIdx = Math.floor(sourceTime * samplesPerSec);
      if (sampleIdx >= 0 && sampleIdx < totalSamples) {
        const amp = audioPeaks[sampleIdx] || 0.05;
        const barHeight = Math.max(2, amp * (height - 6));
        const topY = centerY - barHeight / 2;
        ctx.fillRect(localX, topY, barWidth, barHeight);
      }
    }

    // Draw vertical cut-seam dividers inside the visible slice only
    const cutTimes = getCutMarkerTimes(videoClips);
    if (cutTimes.length > 0) {
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
      ctx.lineWidth = 1.5;
      for (const ct of cutTimes) {
        const seamGlobalX = Math.round(ct * pps);
        if (seamGlobalX < sliceLeft - 2 || seamGlobalX > sliceLeft + width + 2) continue;
        const seamLocalX = seamGlobalX - sliceLeft;
        ctx.beginPath();
        ctx.moveTo(seamLocalX, 1);
        ctx.lineTo(seamLocalX, height - 1);
        ctx.stroke();
      }
    }

    ctx.restore();
  }, [sliceLeft, sliceWidth, trackWidth, trackHeight, pps, totalDuration, sourceDuration, videoClips, audioPeaks, theme]);

  useEffect(() => {
    drawWaveform();
  }, [drawWaveform]);

  // GPU-composited 60fps played-progress overlay via transform: scaleX (zero layout reflow, zero React re-renders)
  useEffect(() => {
    const safeDur = Math.max(0.001, totalDuration);
    const updateProgressOverlay = (timeVal) => {
      if (!progressOverlayRef.current) return;
      const ratio = Math.max(0, Math.min(1, (Number(timeVal) || 0) / safeDur));
      progressOverlayRef.current.style.transform = `scaleX(${ratio})`;
    };
    updateProgressOverlay(useEditorStore.getState().currentTime);
    return useEditorStore.subscribe((state, prevState) => {
      if (state.currentTime !== prevState.currentTime) {
        updateProgressOverlay(state.currentTime);
      }
    });
  }, [totalDuration]);

  // Direct Click/Drag Scrub on Waveform
  const handlePointerDown = (e) => {
    if (e.button !== 0 || !trackRef.current) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = trackRef.current.getBoundingClientRect();
    const handleMove = (moveEvent) => {
      const x = moveEvent.clientX - rect.left;
      let targetTime = contentXToTime(x, pps);

      if (timelineSnapEnabled) {
        targetTime = snapTime({ targetTime, currentTime: -999, segments, fps: videoFps || 30, enabled: true });
      }

      onSeek(Math.max(0, Math.min(totalDuration, targetTime)));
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
  };

  return (
    <div
      ref={trackRef}
      onPointerDown={handlePointerDown}
      style={{
        height: `${trackHeight}px`,
        borderRadius: 'var(--radius-xs)',
        position: 'relative',
        cursor: 'pointer',
        userSelect: 'none',
        overflow: 'hidden',
        border: '1px solid var(--border-subtle)',
        width: `${trackWidth}px`,
        backgroundColor: 'var(--bg-surface)'
      }}
      title="Audio Waveform Track (Click/Drag to scrub)"
    >
      {/* Viewport-Sized Crisp Waveform Canvas */}
      <canvas
        ref={canvasRef}
        style={{
          display: 'block',
          position: 'absolute',
          left: 0,
          top: 0,
          transform: `translate3d(${sliceLeft}px, 0, 0)`,
          pointerEvents: 'none'
        }}
      />

      {/* GPU-Composited Played Region Tint (scaleX, zero layout reflow) */}
      <div
        ref={progressOverlayRef}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          width: '100%',
          transformOrigin: 'left center',
          transform: 'scaleX(0)',
          backgroundColor: theme === 'light' ? 'rgba(15, 23, 42, 0.10)' : 'rgba(56, 189, 248, 0.14)',
          pointerEvents: 'none',
          willChange: 'transform'
        }}
      />

      {/* Only display loading indicator during extraction */}
      {isExtractingAudio && (
        <div style={{
          position: 'absolute',
          left: `${sliceLeft + 8}px`,
          top: '6px',
          display: 'flex',
          alignItems: 'center',
          gap: '5px',
          fontSize: '10px',
          fontWeight: '600',
          color: '#FFFFFF',
          background: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          padding: '2px 7px',
          borderRadius: '4px',
          pointerEvents: 'none',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          boxShadow: '0 2px 5px rgba(0,0,0,0.5)'
        }}>
          <Loader2 size={10} className="animate-spin" color="var(--accent-bright-blue)" />
          <span>Analyzing Audio Waveform...</span>
        </div>
      )}
    </div>
  );
});
