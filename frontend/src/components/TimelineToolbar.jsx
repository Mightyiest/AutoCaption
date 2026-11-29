import React, { useRef, useEffect } from 'react';
import { 
  Layers, 
  Trash2, 
  Scissors, 
  ZoomIn, 
  ZoomOut, 
  Magnet, 
  Maximize2, 
  Undo2, 
  Redo2, 
  Navigation,
  Link2,
  RotateCcw,
  Film
} from 'lucide-react';
import { formatTimecode } from '../engine/animator';
import { useEditorStore } from '../store/useEditorStore';

const TimecodeBadge = React.memo(({ propCurrentTime, totalDuration }) => {
  const currentSpanRef = useRef(null);

  useEffect(() => {
    const syncText = (t) => {
      if (currentSpanRef.current) {
        currentSpanRef.current.textContent = formatTimecode(t);
      }
    };
    if (propCurrentTime !== undefined) {
      syncText(propCurrentTime);
      return;
    }
    syncText(useEditorStore.getState().currentTime);
    return useEditorStore.subscribe((next, prev) => {
      if (next.currentTime !== prev.currentTime) {
        syncText(next.currentTime);
      }
    });
  }, [propCurrentTime]);

  const initialTime = propCurrentTime !== undefined
    ? propCurrentTime
    : useEditorStore.getState().currentTime;

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      gap: '5px',
      background: 'var(--bg-surface)',
      padding: '2px 8px',
      borderRadius: 'var(--radius-sm)',
      border: '1px solid var(--border-subtle)',
      fontFamily: 'SF Mono, Menlo, monospace'
    }}>
      <span ref={currentSpanRef} style={{ color: 'var(--accent-primary)', fontWeight: '700', fontSize: '11px' }}>
        {formatTimecode(initialTime)}
      </span>
      <span style={{ color: 'var(--text-tertiary)', fontSize: '10px' }}>/</span>
      <span style={{ color: 'var(--text-secondary)', fontWeight: '600', fontSize: '11px' }}>
        {formatTimecode(totalDuration)}
      </span>
    </div>
  );
});

export const TimelineToolbar = React.memo(({
  currentTime,
  totalDuration = 10,
  historyPast = [],
  historyFuture = [],
  selectedSegment = null,
  selectedClip = null,
  selectedClipIndex = -1,
  segmentsCount = 0,
  clipsCount = 1,
  isVideoEdited = false,
  linkCaptionsToVideo = true,
  timelineSnapEnabled = true,
  followPlayhead = false,
  timelineZoom = 1.0,
  isFitToView = false,
  onUndo,
  onRedo,
  onSplitSelected,
  onDeleteSelected,
  onFocusSelected,
  onSplitClip,
  onTrimClipIn,
  onTrimClipOut,
  onDeleteClip,
  onResetVideoClips,
  onToggleLinkCaptions,
  onToggleSnap,
  onToggleFollowPlayhead,
  onZoomIn,
  onZoomOut,
  onZoomFit
}) => {
  return (
    <div style={{
      padding: '5px 12px',
      borderBottom: '1px solid var(--border-subtle)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      background: 'var(--bg-panel)',
      fontSize: '11px',
      gap: '8px',
      flexWrap: 'wrap',
      flexShrink: 0
    }}>
      {/* Left: Title, Timecode & Undo/Redo */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: 'var(--text-primary)', fontWeight: '600' }}>
          <Layers size={13} color="var(--accent-primary)" />
          <span>Timeline</span>
        </div>

        {/* Prominent Timecode Badge */}
        <TimecodeBadge propCurrentTime={currentTime} totalDuration={totalDuration} />

        {/* Undo / Redo */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '1px', marginLeft: '4px' }}>
          <button
            onClick={onUndo}
            disabled={historyPast.length === 0}
            className="btn-ghost"
            style={{ padding: '2px 5px', opacity: historyPast.length === 0 ? 0.3 : 1 }}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 size={11} />
          </button>
          <button
            onClick={onRedo}
            disabled={historyFuture.length === 0}
            className="btn-ghost"
            style={{ padding: '2px 5px', opacity: historyFuture.length === 0 ? 0.3 : 1 }}
            title="Redo (Ctrl+Shift+Z)"
          >
            <Redo2 size={11} />
          </button>
        </div>
      </div>

      {/* Center: Context-Aware Clip / Caption Controls */}
      {selectedClip ? (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '5px',
          background: 'rgba(245, 158, 11, 0.14)',
          padding: '2px 8px',
          borderRadius: 'var(--radius-sm)',
          border: '1px solid rgba(245, 158, 11, 0.4)'
        }}>
          <Film size={11} color="#F59E0B" />
          <span style={{ fontSize: '11px', color: 'var(--text-primary)', fontWeight: '600' }}>
            Clip #{selectedClipIndex >= 0 ? selectedClipIndex + 1 : 1} ({(selectedClip.end - selectedClip.start).toFixed(2)}s)
          </span>
          <button
            onClick={(e) => { e.currentTarget.blur(); onSplitClip?.(); }}
            className="btn-ghost"
            style={{ padding: '1px 5px', fontSize: '10px', height: '18px' }}
            title="Split clip at playhead (S / B)"
          >
            <Scissors size={10} /> Split
          </button>
          <button
            onClick={(e) => { e.currentTarget.blur(); onTrimClipIn?.(); }}
            className="btn-ghost"
            style={{ padding: '1px 5px', fontSize: '10px', height: '18px', fontFamily: 'SF Mono, monospace' }}
            title="Trim clip start to playhead ([)"
          >
            [ In
          </button>
          <button
            onClick={(e) => { e.currentTarget.blur(); onTrimClipOut?.(); }}
            className="btn-ghost"
            style={{ padding: '1px 5px', fontSize: '10px', height: '18px', fontFamily: 'SF Mono, monospace' }}
            title="Trim clip end to playhead (])"
          >
            Out ]
          </button>
          <button
            onClick={(e) => { e.currentTarget.blur(); onDeleteClip?.(); }}
            disabled={clipsCount <= 1}
            className="btn-ghost"
            style={{ padding: '1px 4px', fontSize: '10px', height: '18px', color: 'var(--system-error)', opacity: clipsCount <= 1 ? 0.35 : 1 }}
            title={clipsCount <= 1 ? 'Drag handles to trim single clip' : 'Ripple delete selected clip (Del)'}
          >
            <Trash2 size={10} /> Delete
          </button>
          {isVideoEdited && (
            <button
              onClick={(e) => { e.currentTarget.blur(); onResetVideoClips?.(); }}
              className="btn-ghost"
              style={{ padding: '1px 5px', fontSize: '10px', height: '18px', color: '#F59E0B' }}
              title="Restore full untrimmed video"
            >
              <RotateCcw size={10} /> Reset
            </button>
          )}
        </div>
      ) : selectedSegment ? (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          background: 'var(--bg-active)',
          padding: '2px 8px',
          borderRadius: 'var(--radius-sm)',
          border: '1px solid var(--border-subtle)'
        }}>
          <span style={{ fontSize: '11px', color: 'var(--text-primary)', fontWeight: '600' }}>
            Selected: "{selectedSegment.text.slice(0, 18)}..."
          </span>
          <button
            onClick={(e) => { e.currentTarget.blur(); onSplitSelected?.(); }}
            className="btn-ghost"
            style={{ padding: '1px 4px', fontSize: '10px', height: '18px' }}
            title="Split at playhead (S)"
          >
            <Scissors size={10} /> Split
          </button>
          <button
            onClick={(e) => { e.currentTarget.blur(); onDeleteSelected?.(); }}
            className="btn-ghost"
            style={{ padding: '1px 4px', fontSize: '10px', height: '18px', color: 'var(--system-error)' }}
            title="Delete block (Del)"
          >
            <Trash2 size={10} /> Delete
          </button>
          <button
            onClick={(e) => { e.currentTarget.blur(); onFocusSelected?.(); }}
            className="btn-ghost"
            style={{ padding: '1px 4px', fontSize: '10px', height: '18px', color: 'var(--text-primary)' }}
            title="Zoom & focus block"
          >
            <Maximize2 size={10} /> Focus
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '11px', fontWeight: '500', color: 'var(--text-secondary)' }}>
          <button
            onClick={(e) => { e.currentTarget.blur(); onSplitClip?.(); }}
            className="btn-ghost"
            style={{
              padding: '2px 7px',
              fontSize: '10.5px',
              height: '20px',
              color: 'var(--text-primary)',
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)'
            }}
            title="Split video clip at playhead (S / B)"
          >
            <Scissors size={10} color="#F59E0B" /> Split Clip
          </button>
          <span>{clipsCount} {clipsCount === 1 ? 'Clip' : 'Clips'} • {segmentsCount} Captions</span>
          {isVideoEdited && (
            <button
              onClick={(e) => { e.currentTarget.blur(); onResetVideoClips?.(); }}
              className="btn-ghost"
              style={{ padding: '2px 6px', fontSize: '10px', height: '20px', color: '#F59E0B' }}
              title="Reset all video trim/split edits"
            >
              <RotateCcw size={10} /> Reset Trim
            </button>
          )}
        </div>
      )}

      {/* Right: Link Captions, Snapping, Follow Playhead, & Zoom Toolbar */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
        {/* Link Captions Toggle */}
        <button
          onClick={(e) => { e.currentTarget.blur(); onToggleLinkCaptions?.(); }}
          className="btn-ghost"
          style={{
            padding: '2px 6px',
            fontSize: '10px',
            color: linkCaptionsToVideo ? '#F59E0B' : 'var(--text-tertiary)',
            background: linkCaptionsToVideo ? 'rgba(245, 158, 11, 0.14)' : 'transparent',
            border: linkCaptionsToVideo ? '1px solid rgba(245, 158, 11, 0.35)' : '1px solid transparent'
          }}
          title={linkCaptionsToVideo
            ? 'Captions Linked: Video trims & cuts auto-ripple captions (Click to unlink)'
            : 'Captions Unlinked: Video trims & cuts keep captions fixed in place'}
        >
          <Link2 size={11} /> Link Captions
        </button>

        {/* Snapping Toggle */}
        <button
          onClick={onToggleSnap}
          className="btn-ghost"
          style={{
            padding: '2px 6px',
            fontSize: '10px',
            color: timelineSnapEnabled ? 'var(--text-primary)' : 'var(--text-tertiary)',
            background: timelineSnapEnabled ? 'var(--bg-active)' : 'transparent'
          }}
          title={timelineSnapEnabled ? 'Snapping ON' : 'Snapping OFF'}
        >
          <Magnet size={11} /> Snap
        </button>

        {/* Follow Playhead Toggle */}
        <button
          onClick={onToggleFollowPlayhead}
          className="btn-ghost"
          style={{
            padding: '2px 6px',
            fontSize: '10px',
            color: followPlayhead ? 'var(--system-success)' : 'var(--text-tertiary)',
            background: followPlayhead ? 'rgba(48, 209, 88, 0.12)' : 'transparent'
          }}
          title={followPlayhead ? 'Auto-Follow ON' : 'Auto-Follow OFF'}
        >
          <Navigation size={11} /> Follow
        </button>

        {/* Zoom Controls */}
        <div style={{ 
          display: 'flex', 
          alignItems: 'center', 
          gap: '1px', 
          background: 'var(--bg-surface)', 
          padding: '1px 3px', 
          borderRadius: 'var(--radius-sm)', 
          border: '1px solid var(--border-subtle)' 
        }}>
          <button
            onClick={onZoomOut}
            disabled={isFitToView}
            className="btn-ghost"
            style={{ padding: '1px 3px', height: '18px', opacity: isFitToView ? 0.35 : 1 }}
            title="Zoom Out"
          >
            <ZoomOut size={10} />
          </button>

          <span style={{ 
            fontSize: '10px', 
            fontWeight: '600', 
            fontFamily: 'SF Mono, monospace', 
            minWidth: '28px', 
            textAlign: 'center', 
            color: 'var(--text-secondary)' 
          }}>
            {isFitToView ? 'Fit' : `${timelineZoom.toFixed(1)}x`}
          </span>

          <button
            onClick={onZoomIn}
            disabled={!isFitToView && timelineZoom >= 20.0}
            className="btn-ghost"
            style={{ padding: '1px 3px', height: '18px' }}
            title="Zoom In"
          >
            <ZoomIn size={10} />
          </button>

          <button
            onClick={onZoomFit}
            className="btn-ghost"
            style={{
              padding: '1px 4px',
              height: '18px',
              fontSize: '10px',
              fontWeight: '600',
              color: isFitToView ? '#FFFFFF' : 'var(--accent-primary)',
              background: isFitToView ? 'var(--accent-primary)' : 'transparent',
              borderRadius: '3px'
            }}
            title="Fit entire duration"
          >
            Fit
          </button>
        </div>
      </div>
    </div>
  );
});
