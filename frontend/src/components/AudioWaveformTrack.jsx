import React, { useRef, useEffect, useCallback } from 'react';
import { Volume2, Loader2, Music } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '../store/useEditorStore';
import { contentXToTime, snapTime } from '../engine/timelineGeometry';
import { timelineToSourceTime, getCutMarkerTimes } from '../engine/clipTimeline';

const MAX_CANVAS_BACKING_PX = 8192;

export const AudioWaveformTrack = ({
  totalDuration,
  pps,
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

  // Draw static Audio Waveform on Canvas (independent of currentTime so 60fps playback never redraws)
  const drawWaveform = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = Math.max(10, Math.floor(trackWidth));
    const height = trackHeight;

    // Cap backing store to browser-safe limit (8192px) so ultra-zoomed long timelines never go blank
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const desiredBackingW = width * dpr;
    const scaleRatio = desiredBackingW > MAX_CANVAS_BACKING_PX ? (MAX_CANVAS_BACKING_PX / desiredBackingW) : 1;
    const backingW = Math.max(1, Math.floor(desiredBackingW * scaleRatio));
    const backingH = Math.max(1, Math.floor(height * dpr));

    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    ctx.save();
    ctx.scale(dpr * scaleRatio, dpr);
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
      const step = Math.max(4, Math.ceil(width / 2048));
      for (let x = 0; x < width; x += step) {
        const h = 4 + Math.sin(x * 0.05) * 3;
        ctx.fillRect(x, centerY - h / 2, 2, h);
      }
      ctx.restore();
      return;
    }

    const totalSamples = audioPeaks.length;
    const rawDuration = Math.max(0.1, sourceDuration || totalDuration);
    const samplesPerSec = totalSamples / rawDuration;

    // Render bar-by-bar mapped through active Video V1 clips so cut sections ripple seamlessly
    const barWidth = pps > 100 ? 2 : pps > 40 ? 1.5 : 1;
    const minStep = Math.max(barWidth + (barWidth <= 1 ? 1 : 2), width / 4096);

    ctx.fillStyle = barColor;
    for (let x = 0; x < width; x += minStep) {
      const timeAtX = x / pps;
      const { sourceTime } = timelineToSourceTime(timeAtX, videoClips, rawDuration);
      const sampleIdx = Math.floor(sourceTime * samplesPerSec);

      if (sampleIdx >= 0 && sampleIdx < totalSamples) {
        const amp = audioPeaks[sampleIdx] || 0.05;
        const barHeight = Math.max(2, amp * (height - 6));
        const topY = centerY - barHeight / 2;
        ctx.fillRect(x, topY, barWidth, barHeight);
      }
    }

    // Draw vertical cut-seam dividers matching V1 clip boundaries
    const cutTimes = getCutMarkerTimes(videoClips);
    if (cutTimes.length > 0) {
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
      ctx.lineWidth = 1.5;
      for (const ct of cutTimes) {
        const seamX = Math.round(ct * pps);
        ctx.beginPath();
        ctx.moveTo(seamX, 1);
        ctx.lineTo(seamX, height - 1);
        ctx.stroke();
      }
    }

    ctx.restore();
  }, [trackWidth, trackHeight, pps, totalDuration, sourceDuration, videoClips, audioPeaks, theme]);

  useEffect(() => {
    drawWaveform();
  }, [drawWaveform]);

  // Lightweight 60fps played-progress overlay via direct store subscription (zero React re-renders)
  useEffect(() => {
    const updateProgressOverlay = (timeVal) => {
      if (!progressOverlayRef.current) return;
      const px = Math.max(0, Math.min(trackWidth, (Number(timeVal) || 0) * pps));
      progressOverlayRef.current.style.width = `${px}px`;
    };
    updateProgressOverlay(useEditorStore.getState().currentTime);
    return useEditorStore.subscribe((state, prevState) => {
      if (state.currentTime !== prevState.currentTime) {
        updateProgressOverlay(state.currentTime);
      }
    });
  }, [pps, trackWidth]);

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
      {/* Waveform Canvas */}
      <canvas
        ref={canvasRef}
        style={{
          display: 'block',
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none'
        }}
      />

      {/* Lightweight GPU-friendly Played Region Tint */}
      <div
        ref={progressOverlayRef}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          width: '0px',
          backgroundColor: theme === 'light' ? 'rgba(15, 23, 42, 0.10)' : 'rgba(56, 189, 248, 0.14)',
          pointerEvents: 'none',
          willChange: 'width'
        }}
      />

      {/* Only display loading indicator during extraction */}
      {isExtractingAudio && (
        <div style={{
          position: 'absolute',
          left: '8px',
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
};
