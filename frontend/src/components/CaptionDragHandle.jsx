import React from 'react';
import { Move, Lock } from 'lucide-react';
import { shouldUseDynamicGrid } from '../engine/captionCanvasRenderer';

export const CaptionDragHandle = ({
  style,
  activeSegment = null,
  activeBeat = null,
  isDragging = false,
  onMouseDown
}) => {
  const layoutMode = style?.layoutMode || 'standard';
  const isAiDirector = layoutMode === 'ai_director' && Boolean(activeBeat);
  const isGridMode = !isAiDirector && shouldUseDynamicGrid(style, activeSegment);
  const effectiveTemplate = activeSegment?.gridTemplate || style?.gridTemplate || 'bento_editorial';

  const isBeatAnchorable = isAiDirector && (activeBeat.mode === 'editorial_cluster' || activeBeat.mode === 'minimal_story');
  const isLocked =
    (isAiDirector && !isBeatAnchorable) ||
    (isGridMode && effectiveTemplate === 'fullframe_takeover');

  let leftPct = style?.positionX ?? 50;
  let topPct = style?.positionY ?? 75;
  let label = `Y: ${Math.round(topPct)}%`;

  if (isLocked) {
    leftPct = 50;
    topPct = 50;
    label = isAiDirector ? `${activeBeat.mode} (Locked)` : 'Full-Frame Centered (Locked)';
  } else if (isBeatAnchorable) {
    const defaultX = activeBeat.mode === 'minimal_story' ? 270 : 88;
    const defaultY = activeBeat.mode === 'minimal_story' ? 632 : 518;
    const ax = activeBeat.anchorX !== undefined ? Number(activeBeat.anchorX) : defaultX;
    const ay = activeBeat.anchorY !== undefined ? Number(activeBeat.anchorY) : defaultY;
    leftPct = Math.max(10, Math.min(90, (ax / 540) * 100));
    topPct = Math.max(12, Math.min(88, (ay / 960) * 100));
    label = `Anchor X: ${Math.round(leftPct)}% · Y: ${Math.round(topPct)}%`;
  } else if (isGridMode) {
    leftPct = Math.max(20, Math.min(80, Number(style?.positionX ?? 50)));
    topPct = Math.max(18, Math.min(82, Number(style?.positionY ?? 50)));
    label = `Grid X: ${Math.round(leftPct)}% · Y: ${Math.round(topPct)}%`;
  }

  return (
    <div
      onMouseDown={(e) => {
        if (isLocked) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (onMouseDown) onMouseDown(e);
      }}
      style={{
        position: 'absolute',
        top: `${topPct}%`,
        left: `${leftPct}%`,
        transform: 'translate(-50%, -50%)',
        width: isLocked ? 'auto' : `${style?.containerWidthPercent || 90}%`,
        height: isLocked ? 'auto' : '60px',
        zIndex: 25,
        cursor: isLocked ? 'not-allowed' : (isDragging ? 'grabbing' : 'grab'),
        display: 'flex',
        alignItems: isLocked ? 'center' : 'flex-start',
        justifyContent: 'center',
        pointerEvents: 'auto'
      }}
      title={isLocked ? 'Centered full-frame layout (drag locked)' : 'Drag to reposition'}
    >
      <div style={{
        background: isLocked ? 'rgba(11, 13, 18, 0.85)' : 'rgba(28, 28, 30, 0.85)',
        backdropFilter: 'blur(10px)',
        border: (isGridMode || isAiDirector)
          ? '1px solid rgba(243, 208, 107, 0.45)'
          : '1px solid rgba(255, 255, 255, 0.15)',
        padding: '2px 8px',
        borderRadius: 'var(--radius-pill)',
        fontSize: '9px',
        color: (isGridMode || isAiDirector) ? '#F3D06B' : 'var(--text-secondary)',
        display: 'flex',
        alignItems: 'center',
        gap: '4px',
        userSelect: 'none',
        opacity: isDragging ? 1 : 0.72,
        transform: isLocked ? 'none' : 'translateY(-14px)',
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.4)',
        whiteSpace: 'nowrap'
      }}>
        {isLocked ? <Lock size={9} /> : <Move size={9} />}
        <span>{label}</span>
      </div>
    </div>
  );
};
