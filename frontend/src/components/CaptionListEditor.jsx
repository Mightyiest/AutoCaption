import React, { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { 
  Play, 
  Trash2, 
  Scissors, 
  Plus, 
  Edit3, 
  Check, 
  X, 
  Sparkles, 
  Loader2,
  FileText,
  ChevronDown,
  ChevronUp,
  Copy,
  Combine,
  Search,
  Zap,
  Smile,
  Filter,
  Download,
  LayoutGrid,
  Shuffle
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '../store/useEditorStore';
import { GRID_TEMPLATES } from '../engine/presets';
import { formatTimecode, findActiveSegmentId, findActiveWordId } from '../engine/animator';
import { isPowerKeyword } from '../engine/emphasisEngine';
import { FullEmojiPicker } from './FullEmojiPicker';
import { TranscriptionProgressPanel } from './TranscriptionProgressPanel';
import { getAppleEmojiUrl } from '../engine/appleEmojiHelper';
import { downloadSubtitleFile } from '../engine/subtitleExporter';

const ESTIMATED_CARD_HEIGHT = 96;
const CARD_GAP = 6;
const VIRTUAL_OVERSCAN = 6;

const ExpandedWordBadges = React.memo(({
  seg,
  isSegActive,
  style,
  seekTo,
  splitSegmentAtWord,
  setActiveEmojiPicker,
  toggleWordEmphasis
}) => {
  // Subscribe ONLY to active word ID when this segment is actively playing (never raw 60fps currentTime)
  const activeWordId = useEditorStore((s) => (
    isSegActive ? findActiveWordId(seg.words, s.currentTime) : null
  ));
  const wordCount = seg.words?.length || 0;

  return (
    <div style={{
      marginTop: '4px',
      padding: '5px',
      background: 'var(--bg-canvas)',
      border: '1px solid var(--border-subtle)',
      borderRadius: 'var(--radius-sm)',
      display: 'flex',
      flexWrap: 'wrap',
      gap: '4px',
      position: 'relative'
    }}>
      {(seg.words || []).map((w, wIdx) => {
        const isWordActive = isSegActive && activeWordId === (w.id ?? wIdx);
        const isEmphasized = (style?.autoEmphasisEnabled !== false) && (w.isEmphasized !== undefined ? Boolean(w.isEmphasized) : isPowerKeyword(w.word));

        return (
          <div
            key={w.id || wIdx}
            style={{ position: 'relative', display: 'inline-flex' }}
          >
            <div
              onClick={(e) => {
                e.stopPropagation();
                seekTo(w.start);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '3px',
                padding: '2px 5px',
                borderRadius: '4px',
                background: isWordActive
                  ? 'var(--accent-primary)'
                  : isEmphasized
                  ? 'var(--accent-subtle)'
                  : 'var(--bg-panel)',
                border: isEmphasized ? '1px solid var(--border-hover)' : '1px solid var(--border-subtle)',
                color: isWordActive ? '#FFFFFF' : isEmphasized ? (style?.emphasisColor || 'var(--text-primary)') : 'var(--text-secondary)',
                fontSize: '10px',
                fontWeight: isEmphasized ? '700' : '500',
                cursor: 'pointer',
                transition: 'all var(--transition-fast)'
              }}
              title={`Jump to ${formatTimecode(w.start)}`}
            >
              <span>{w.word}</span>

              {/* Emoji Badge / Trigger */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveEmojiPicker({ segId: seg.id, wordId: w.id, currentEmoji: w.emoji });
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  opacity: w.emoji ? 1 : 0.4
                }}
                title={w.emoji ? `Emoji: ${w.emoji}` : 'Add Apple emoji'}
              >
                {w.emoji ? (
                  <img
                    src={getAppleEmojiUrl(w.emoji)}
                    alt={w.emoji}
                    style={{ width: '13px', height: '13px', objectFit: 'contain' }}
                    onError={(evt) => {
                      evt.currentTarget.style.display = 'none';
                      if (evt.currentTarget.nextSibling) {
                        evt.currentTarget.nextSibling.style.display = 'inline';
                      }
                    }}
                  />
                ) : (
                  <Smile size={10} />
                )}
                {w.emoji && (
                  <span style={{ display: 'none', fontSize: '11px', lineHeight: 1 }}>{w.emoji}</span>
                )}
              </button>

              {wIdx > 0 && wIdx < wordCount && splitSegmentAtWord && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    splitSegmentAtWord(seg.id, wIdx);
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    color: isWordActive ? '#FFFFFF' : 'var(--text-tertiary)',
                    opacity: 0.7
                  }}
                  title="Split caption line before this word"
                >
                  <Scissors size={9} />
                </button>
              )}

              {/* Emphasis 1-Click Toggle */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleWordEmphasis(seg.id, w.id);
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  color: isEmphasized ? (style?.emphasisColor || 'var(--accent-primary)') : 'var(--text-tertiary)',
                  opacity: isEmphasized ? 1 : 0.4
                }}
                title={isEmphasized ? 'Remove emphasis' : 'Add keyword punch emphasis'}
              >
                <Zap size={9} fill={isEmphasized ? (style?.emphasisColor || 'var(--accent-primary)') : 'none'} />
              </button>

              <span style={{ fontSize: '8px', opacity: 0.5, fontFamily: 'SF Mono, monospace' }}>
                {w.start.toFixed(1)}s
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
});

const CaptionCard = React.memo(({
  seg,
  isLastSegment,
  isCurrentlyPlaying,
  isSelected,
  isEditing,
  draftText,
  isWordsExpanded,
  style,
  onSelect,
  onSeek,
  onStartEdit,
  onDraftChange,
  onSaveEdit,
  onCancelEdit,
  onMergeNext,
  onDuplicate,
  onSplitAtPlayhead,
  onSplitAtWord,
  onDelete,
  onToggleWordsExpanded,
  onOpenEmojiPicker,
  onToggleWordEmphasis,
  isGridPopoverOpen,
  onToggleGridPopover,
  onSetSegmentGridOverride,
  onShuffleSegmentGridSeed
}) => {
  const hasGridOverride = Boolean(
    (seg.gridMode && seg.gridMode !== 'auto') ||
    seg.gridTemplate ||
    seg.gridSeed !== undefined
  );
  const segGridMode = seg.gridMode || 'auto';

  return (
    <div
      onClick={() => onSelect(seg.id)}
      style={{
        borderRadius: 'var(--radius-md)',
        padding: '8px 10px',
        border: isSelected 
          ? '1px solid var(--accent-primary)' 
          : isCurrentlyPlaying 
          ? '1px solid var(--accent-primary)' 
          : '1px solid var(--border-subtle)',
        backgroundColor: isSelected 
          ? 'var(--accent-blue-subtle)' 
          : isCurrentlyPlaying 
          ? 'var(--accent-blue-subtle)' 
          : 'var(--bg-surface)',
        boxShadow: isSelected ? '0 1px 4px var(--accent-blue-subtle)' : 'none',
        transition: 'background var(--transition-fast), border-color var(--transition-fast)',
        display: 'flex',
        flexDirection: 'column',
        gap: '5px',
        cursor: 'pointer'
      }}
    >
      {/* Line Card Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
          {/* Timecode & Seek Trigger */}
          <button
            onClick={(e) => {
              e.stopPropagation();
              onSeek(seg.start);
            }}
            style={{
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '4px',
              padding: '2px 5px',
              color: isCurrentlyPlaying ? 'var(--accent-bright-blue)' : 'var(--text-secondary)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '10px',
              fontFamily: 'SF Mono, Menlo, monospace',
              fontWeight: '500'
            }}
            title="Jump playhead to start"
          >
            <Play size={8} fill={isCurrentlyPlaying ? 'currentColor' : 'none'} />
            {formatTimecode(seg.start)} ➔ {formatTimecode(seg.end)}
          </button>

          {/* Segment Emoji Sticker Badge */}
          {seg.emoji && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '2px',
                padding: '1px 4px',
                borderRadius: '4px',
                background: 'var(--bg-active)',
                border: '1px solid var(--border-subtle)',
                fontSize: '11px',
                lineHeight: 1
              }}
              title={`Viral Sticker: ${seg.emoji}`}
            >
              <img
                src={getAppleEmojiUrl(seg.emoji)}
                alt={seg.emoji}
                style={{ width: '12px', height: '12px', objectFit: 'contain' }}
                onError={(evt) => {
                  evt.currentTarget.style.display = 'none';
                  if (evt.currentTarget.nextSibling) evt.currentTarget.nextSibling.style.display = 'inline';
                }}
              />
              <span style={{ display: 'none' }}>{seg.emoji}</span>
            </span>
          )}
        </div>

        {/* Actions Row */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
          {/* Per-Segment Grid Override Popover Button */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleGridPopover(seg.id);
            }}
            className="btn-ghost"
            style={{
              padding: '2px 5px',
              height: '18px',
              borderRadius: '4px',
              background: isGridPopoverOpen ? '#F3D06B' : hasGridOverride ? 'rgba(243, 208, 107, 0.16)' : 'transparent',
              color: isGridPopoverOpen ? '#0B0D12' : hasGridOverride ? '#F3D06B' : 'var(--text-tertiary)',
              border: hasGridOverride && !isGridPopoverOpen ? '1px solid rgba(243, 208, 107, 0.35)' : '1px solid transparent',
              fontSize: '9px',
              fontWeight: '700',
              gap: '3px'
            }}
            title="Per-segment Dynamic Grid override, template & seed"
          >
            <LayoutGrid size={10} />
            {hasGridOverride && <span>{segGridMode === 'standard' || segGridMode === 'off' ? 'STD' : 'GRID'}</span>}
          </button>

          {/* Merge with Next */}
          {!isLastSegment && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onMergeNext(seg.id);
              }}
              className="btn-ghost"
              style={{ padding: '2px 4px', height: '18px' }}
              title="Merge with next line"
            >
              <Combine size={10} />
            </button>
          )}

          {/* Duplicate Line */}
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDuplicate(seg.id);
            }}
            className="btn-ghost"
            style={{ padding: '2px 4px', height: '18px' }}
            title="Duplicate line"
          >
            <Copy size={10} />
          </button>

          {/* Split Line at Playhead */}
          <button
            onClick={(e) => {
              e.stopPropagation();
              onSplitAtPlayhead(seg.id);
            }}
            className="btn-ghost"
            style={{ padding: '2px 4px', height: '18px' }}
            title="Split line at playhead"
          >
            <Scissors size={10} />
          </button>

          {/* Delete Line */}
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDelete(seg.id);
            }}
            className="btn-ghost"
            style={{ padding: '2px 4px', height: '18px', color: 'var(--system-error)' }}
            title="Delete line"
          >
            <Trash2 size={10} />
          </button>
        </div>
      </div>

      {/* Compact Per-Segment Grid Override Popover */}
      {isGridPopoverOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            padding: '7px 8px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--bg-canvas)',
            border: '1px solid rgba(243, 208, 107, 0.4)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
            <span style={{ fontSize: '9px', fontWeight: '700', color: '#F3D06B', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Segment Grid Override
            </span>
            {hasGridOverride && (
              <button
                type="button"
                onClick={() => onSetSegmentGridOverride(seg.id, { gridMode: null, gridTemplate: null, gridSeed: null, gridHeroWordIndex: null })}
                className="btn-ghost"
                style={{ padding: '1px 5px', fontSize: '8.5px', color: 'var(--text-tertiary)' }}
              >
                Reset
              </button>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '3px' }}>
            {[
              { id: 'auto', label: 'Auto' },
              { id: 'grid', label: 'Grid' },
              { id: 'standard', label: 'Standard' }
            ].map((m) => {
              const active = segGridMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSetSegmentGridOverride(seg.id, { gridMode: m.id })}
                  style={{
                    padding: '3px 4px',
                    fontSize: '9px',
                    fontWeight: active ? '700' : '500',
                    borderRadius: '4px',
                    border: active ? '1px solid #F3D06B' : '1px solid var(--border-subtle)',
                    background: active ? '#F3D06B' : 'var(--bg-surface)',
                    color: active ? '#0B0D12' : 'var(--text-secondary)',
                    cursor: 'pointer'
                  }}
                >
                  {m.label}
                </button>
              );
            })}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <select
              value={seg.gridTemplate || ''}
              onChange={(e) => onSetSegmentGridOverride(seg.id, { gridTemplate: e.target.value || null })}
              style={{
                flex: 1,
                padding: '3px 5px',
                borderRadius: '4px',
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-surface)',
                color: 'var(--text-primary)',
                fontSize: '9.5px',
                outline: 'none'
              }}
            >
              <option value="">Template: Global ({style?.gridTemplate || 'bento_editorial'})</option>
              {GRID_TEMPLATES.map((tpl) => (
                <option key={tpl} value={tpl}>{tpl}</option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => onShuffleSegmentGridSeed(seg.id)}
              className="btn-secondary"
              style={{
                padding: '3px 7px',
                fontSize: '9px',
                fontWeight: '700',
                gap: '3px',
                background: 'rgba(243, 208, 107, 0.14)',
                borderColor: 'rgba(243, 208, 107, 0.35)',
                color: '#F3D06B'
              }}
              title="Shuffle layout seed for this segment"
            >
              <Shuffle size={9} />
              <span>#{seg.gridSeed ?? style?.gridSeed ?? 42}</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Line Text */}
      {isEditing ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '2px' }}>
          <textarea
            value={draftText}
            autoFocus
            rows={2}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                onSaveEdit(seg.id);
              } else if (e.key === 'Escape') {
                onCancelEdit();
              }
            }}
            style={{
              width: '100%',
              background: 'var(--bg-canvas)',
              border: '1px solid var(--accent-primary)',
              color: 'var(--text-primary)',
              fontSize: '12px',
              fontFamily: 'inherit',
              fontWeight: '500',
              padding: '6px 8px',
              borderRadius: 'var(--radius-sm)',
              resize: 'vertical',
              outline: 'none'
            }}
            placeholder="Type caption line text..."
          />

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '9px', color: 'var(--text-tertiary)' }}>
              Ctrl+Enter to save
            </span>

            <div style={{ display: 'flex', gap: '4px' }}>
              <button
                onClick={onCancelEdit}
                className="btn-ghost"
                style={{ padding: '2px 6px', fontSize: '10px' }}
              >
                Cancel
              </button>

              <button
                onClick={() => onSaveEdit(seg.id)}
                className="btn-primary"
                style={{ padding: '2px 8px', fontSize: '10px' }}
              >
                <Check size={10} /> Save
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div
          onClick={() => onStartEdit(seg)}
          style={{
            padding: '4px 6px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--bg-canvas)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-primary)',
            fontSize: '12px',
            fontWeight: '500',
            lineHeight: '1.4',
            cursor: 'text',
            minHeight: '24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}
          title="Click to edit text"
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3px', alignItems: 'center' }}>
            {seg.words && seg.words.length > 0 ? (
              seg.words.map((w, wIdx) => {
                const isEmph = (style?.autoEmphasisEnabled !== false) && Boolean(w.isEmphasized);
                return (
                  <span
                    key={w.id || wIdx}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '2px',
                      color: isEmph ? (style?.emphasisColor || 'var(--text-primary)') : 'var(--text-primary)',
                      fontWeight: isEmph ? '700' : '500',
                      backgroundColor: isEmph ? 'var(--accent-subtle)' : 'transparent',
                      padding: isEmph ? '0 3px' : '0',
                      borderRadius: '3px'
                    }}
                  >
                    <span>{w.word || w.text}</span>
                    {style?.autoEmojiEnabled !== false && w.emoji && (
                      <img
                        src={getAppleEmojiUrl(w.emoji)}
                        alt={w.emoji}
                        style={{ width: '11px', height: '11px', objectFit: 'contain', verticalAlign: 'middle' }}
                        onError={(evt) => {
                          evt.currentTarget.style.display = 'none';
                          if (evt.currentTarget.nextSibling) evt.currentTarget.nextSibling.style.display = 'inline';
                        }}
                      />
                    )}
                    {style?.autoEmojiEnabled !== false && w.emoji && <span style={{ display: 'none', fontSize: '9px' }}>{w.emoji}</span>}
                  </span>
                );
              })
            ) : (
              <span>{seg.text}</span>
            )}
          </div>
          <Edit3 size={10} style={{ opacity: 0.35, flexShrink: 0, marginLeft: '4px' }} />
        </div>
      )}

      {/* Expandable Words Sub-Section */}
      <div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleWordsExpanded(seg.id);
          }}
          className="btn-ghost"
          style={{
            padding: '1px 3px',
            fontSize: '9px',
            fontWeight: '500',
            color: 'var(--text-tertiary)'
          }}
        >
          {isWordsExpanded ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
          <span>Words ({seg.words?.length || 0})</span>
        </button>

        {isWordsExpanded && (
          <ExpandedWordBadges
            seg={seg}
            isSegActive={isCurrentlyPlaying}
            style={style}
            seekTo={onSeek}
            splitSegmentAtWord={onSplitAtWord}
            setActiveEmojiPicker={onOpenEmojiPicker}
            toggleWordEmphasis={onToggleWordEmphasis}
          />
        )}
      </div>
    </div>
  );
});

const VirtualCaptionRow = React.memo(({ itemKey, offsetTop, onMeasure, children }) => {
  const rowRef = useRef(null);

  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;

    const report = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 0) {
        onMeasure(itemKey, h, offsetTop);
      }
    };

    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [itemKey, offsetTop, onMeasure]);

  return (
    <div
      ref={rowRef}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        transform: `translateY(${offsetTop}px)`
      }}
    >
      {children}
    </div>
  );
});

export const CaptionListEditor = () => {
  const {
    segments,
    seekTo,
    selectedSegmentId,
    setSelectedSegmentId,
    updateSegmentText,
    deleteSegment,
    mergeSegmentWithNext,
    duplicateSegment,
    splitSegmentAtPlayhead,
    splitSegmentAtWord,
    setSegments,
    isTranscribing,
    videoFile,
    videoFilename,
    style,
    pushHistoryState,
    selectedModel,
    triggerVideoPicker,
    setTranscribeModalOpen,
    clearAllSegments,
    autoEnhanceWithAI,
    toggleWordEmphasis,
    setWordEmoji,
    duration,
    activeProjectTitle,
    cleanupRules,
    setKeywordLibraryInitialTab,
    setKeywordLibraryModalOpen,
    setSegmentGridOverride,
    shuffleSegmentGridSeed
  } = useEditorStore(useShallow((s) => ({
    segments: s.segments,
    seekTo: s.seekTo,
    selectedSegmentId: s.selectedSegmentId,
    setSelectedSegmentId: s.setSelectedSegmentId,
    updateSegmentText: s.updateSegmentText,
    deleteSegment: s.deleteSegment,
    mergeSegmentWithNext: s.mergeSegmentWithNext,
    duplicateSegment: s.duplicateSegment,
    splitSegmentAtPlayhead: s.splitSegmentAtPlayhead,
    splitSegmentAtWord: s.splitSegmentAtWord,
    setSegments: s.setSegments,
    isTranscribing: s.isTranscribing,
    videoFile: s.videoFile,
    videoFilename: s.videoFilename,
    style: s.style,
    pushHistoryState: s.pushHistoryState,
    selectedModel: s.selectedModel,
    triggerVideoPicker: s.triggerVideoPicker,
    setTranscribeModalOpen: s.setTranscribeModalOpen,
    clearAllSegments: s.clearAllSegments,
    autoEnhanceWithAI: s.autoEnhanceWithAI,
    toggleWordEmphasis: s.toggleWordEmphasis,
    setWordEmoji: s.setWordEmoji,
    duration: s.duration,
    activeProjectTitle: s.activeProjectTitle,
    cleanupRules: s.cleanupRules,
    setKeywordLibraryInitialTab: s.setKeywordLibraryInitialTab,
    setKeywordLibraryModalOpen: s.setKeywordLibraryModalOpen,
    setSegmentGridOverride: s.setSegmentGridOverride,
    shuffleSegmentGridSeed: s.shuffleSegmentGridSeed
  })));
  const activeSegmentId = useEditorStore((s) => findActiveSegmentId(s.segments, s.currentTime));

  const [editingSegmentId, setEditingSegmentId] = useState(null);
  const [draftText, setDraftText] = useState('');
  const [expandedWordSegmentIds, setExpandedWordSegmentIds] = useState(() => new Set());
  const [searchFilter, setSearchFilter] = useState('');
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [activeEmojiPicker, setActiveEmojiPicker] = useState(null); // { segId, wordId, currentEmoji }
  const [openGridPopoverSegId, setOpenGridPopoverSegId] = useState(null);

  const handleToggleGridPopover = useCallback((segId) => {
    setOpenGridPopoverSegId((prev) => (prev === segId ? null : segId));
  }, []);

  // Virtualized scroll container state
  const scrollContainerRef = useRef(null);
  const heightsMapRef = useRef(new Map());
  const measureRafRef = useRef(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(500);
  const [rowHeights, setRowHeights] = useState(() => new Map());

  // Measure scroll viewport height & listen to passive scroll (RAF-throttled)
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const resizeObs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.height > 0) {
          setViewportHeight(Math.round(entry.contentRect.height));
        }
      }
    });
    resizeObs.observe(el);

    let scrollRafId = null;
    const onScroll = () => {
      if (scrollRafId !== null) return;
      scrollRafId = requestAnimationFrame(() => {
        scrollRafId = null;
        if (scrollContainerRef.current) {
          setScrollTop(scrollContainerRef.current.scrollTop);
        }
      });
    };

    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      resizeObs.disconnect();
      el.removeEventListener('scroll', onScroll);
      if (scrollRafId !== null) cancelAnimationFrame(scrollRafId);
      if (measureRafRef.current !== null) {
        cancelAnimationFrame(measureRafRef.current);
        measureRafRef.current = null;
      }
    };
  }, []);

  // Reset scroll to top when search filter changes
  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
      setScrollTop(0);
    }
  }, [searchFilter]);

  const handleRowMeasure = useCallback((itemKey, nextHeight, rowOffsetTop) => {
    const prevHeight = heightsMapRef.current.get(itemKey);
    const baseline = prevHeight ?? ESTIMATED_CARD_HEIGHT;
    if (Math.abs(baseline - nextHeight) <= 1) return;

    const delta = nextHeight - baseline;
    heightsMapRef.current.set(itemKey, nextHeight);

    // Prevent visual scroll jump if a row completely above the viewport changed height
    const container = scrollContainerRef.current;
    if (container && rowOffsetTop + baseline < container.scrollTop) {
      container.scrollTop = Math.max(0, container.scrollTop + delta);
    }

    if (measureRafRef.current === null) {
      measureRafRef.current = requestAnimationFrame(() => {
        measureRafRef.current = null;
        setRowHeights(new Map(heightsMapRef.current));
      });
    }
  }, []);

  const draftTextRef = useRef('');

  const handleStartEdit = useCallback((seg) => {
    setEditingSegmentId(seg.id);
    draftTextRef.current = seg.text;
    setDraftText(seg.text);
    setSelectedSegmentId(seg.id);
  }, [setSelectedSegmentId]);

  const handleDraftChange = useCallback((val) => {
    draftTextRef.current = val;
    setDraftText(val);
  }, []);

  const handleSaveEdit = useCallback((segmentId) => {
    const trimmed = draftTextRef.current.trim();
    if (trimmed) {
      // updateSegmentText already calls pushHistoryState() internally
      updateSegmentText(segmentId, trimmed);
    }
    setEditingSegmentId(null);
  }, [updateSegmentText]);

  const handleCancelEdit = useCallback(() => {
    setEditingSegmentId(null);
    draftTextRef.current = '';
    setDraftText('');
  }, []);

  const toggleWordsExpanded = useCallback((segmentId) => {
    setExpandedWordSegmentIds((prev) => {
      const next = new Set(prev);
      if (next.has(segmentId)) {
        next.delete(segmentId);
      } else {
        next.add(segmentId);
      }
      return next;
    });
  }, []);

  const handleAddNewSegment = useCallback(() => {
    pushHistoryState();
    const newStart = Math.round(Math.max(0, useEditorStore.getState().currentTime) * 100) / 100;
    const newEnd = Math.round((newStart + 1.5) * 100) / 100;
    const newSeg = {
      id: `seg-${Math.random().toString(36).substring(2, 9)}`,
      start: newStart,
      end: newEnd,
      text: 'NEW CAPTION LINE',
      words: [
        { id: `w-${Math.random().toString(36).substring(2, 7)}`, word: 'NEW', start: newStart, end: newStart + 0.4, confidence: 1.0 },
        { id: `w-${Math.random().toString(36).substring(2, 7)}`, word: 'CAPTION', start: newStart + 0.45, end: newStart + 0.95, confidence: 1.0 },
        { id: `w-${Math.random().toString(36).substring(2, 7)}`, word: 'LINE', start: newStart + 1.0, end: newEnd, confidence: 1.0 }
      ]
    };
    setSegments([...useEditorStore.getState().segments, newSeg].sort((a, b) => a.start - b.start));
    setSelectedSegmentId(newSeg.id);
  }, [pushHistoryState, setSegments, setSelectedSegmentId]);

  const handleTranscribeCurrent = useCallback(() => {
    if (!videoFile && !videoFilename) {
      triggerVideoPicker();
      return;
    }
    setTranscribeModalOpen(true);
  }, [videoFile, videoFilename, triggerVideoPicker, setTranscribeModalOpen]);

  const handleExpandTranscribeModal = useCallback(() => {
    setTranscribeModalOpen(true);
  }, [setTranscribeModalOpen]);

  const handleClearAll = useCallback(() => {
    if (showClearConfirm) {
      clearAllSegments();
      setShowClearConfirm(false);
    } else {
      setShowClearConfirm(true);
      setTimeout(() => {
        setShowClearConfirm(false);
      }, 4000);
    }
  }, [showClearConfirm, clearAllSegments]);

  const filteredSegments = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    if (!q) return segments;
    return segments.filter((seg) => (seg.text || '').toLowerCase().includes(q));
  }, [segments, searchFilter]);

  const activeCleanupCount = useMemo(
    () => (cleanupRules || []).filter((r) => r.enabled).length,
    [cleanupRules]
  );

  // Prefix-sum vertical layout offsets for variable-height virtualization
  const virtualMetrics = useMemo(() => {
    const count = filteredSegments.length;
    const offsets = new Float64Array(count + 1);
    let running = 0;
    for (let i = 0; i < count; i++) {
      offsets[i] = running;
      const key = filteredSegments[i].id || `idx-${i}`;
      const h = rowHeights.get(key) ?? ESTIMATED_CARD_HEIGHT;
      running += h + CARD_GAP;
    }
    offsets[count] = running;
    const totalHeight = count > 0 ? Math.max(0, running - CARD_GAP) : 0;
    return { offsets, totalHeight, count };
  }, [filteredSegments, rowHeights]);

  // Binary search visible window [startIdx, endIdx]
  const visibleSlice = useMemo(() => {
    const { offsets, count } = virtualMetrics;
    if (count === 0) return { startIdx: 0, endIdx: -1 };

    // First index with bottom (offsets[i+1]) >= scrollTop
    let lo = 0;
    let hi = count - 1;
    let firstVis = count;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid + 1] >= scrollTop) {
        firstVis = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }

    const viewBottom = scrollTop + Math.max(200, viewportHeight);
    lo = Math.min(firstVis, count - 1);
    hi = count - 1;
    let lastVis = lo;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid] <= viewBottom) {
        lastVis = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    const startIdx = Math.max(0, firstVis - VIRTUAL_OVERSCAN);
    const endIdx = Math.min(count - 1, lastVis + VIRTUAL_OVERSCAN);
    return { startIdx, endIdx };
  }, [virtualMetrics, scrollTop, viewportHeight]);

  const visibleItems = useMemo(() => {
    const items = [];
    for (let i = visibleSlice.startIdx; i <= visibleSlice.endIdx; i++) {
      const seg = filteredSegments[i];
      if (!seg) continue;
      items.push({
        seg,
        index: i,
        key: seg.id || `idx-${i}`,
        offsetTop: virtualMetrics.offsets[i]
      });
    }
    return items;
  }, [filteredSegments, visibleSlice, virtualMetrics.offsets]);

  return (
    <aside className="studio-panel" style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {/* Sidebar Header */}
      <div style={{
        padding: '10px 14px',
        borderBottom: '1px solid var(--border-subtle)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexShrink: 0
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
          <FileText size={14} color="var(--accent-bright-blue)" />
          <span style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-primary)' }}>Captions</span>
          <span style={{ 
            fontSize: '10px', 
            fontWeight: '600',
            background: 'var(--border-subtle)', 
            padding: '1px 6px', 
            borderRadius: 'var(--radius-pill)', 
            color: 'var(--text-tertiary)' 
          }}>
            {segments.length}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
          {segments.length > 0 && (
            <button
              onClick={() => autoEnhanceWithAI()}
              className="btn-ghost"
              style={{
                padding: '4px 8px',
                fontSize: '11px',
                fontWeight: '600',
                color: 'var(--text-primary)',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-sm)',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                cursor: 'pointer'
              }}
              title="AI Auto-Enhance captions with viral emojis & hook highlights"
            >
              <Sparkles size={11} color="var(--accent-bright-blue)" />
              <span>Enhance</span>
            </button>
          )}

          {segments.length > 0 && (
            <button
              onClick={handleClearAll}
              className="btn-ghost"
              style={{
                padding: '4px 7px',
                fontSize: '10px',
                fontWeight: '600',
                color: showClearConfirm ? '#FFFFFF' : 'var(--system-error)',
                backgroundColor: showClearConfirm ? 'var(--system-error)' : 'rgba(255, 69, 58, 0.1)',
                borderColor: showClearConfirm ? 'var(--system-error)' : 'rgba(255, 69, 58, 0.25)',
                borderRadius: 'var(--radius-sm)',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                transition: 'all 120ms ease'
              }}
              title={showClearConfirm ? 'Click again to confirm delete all' : 'Delete all generated captions (Ctrl+Z to undo)'}
            >
              <Trash2 size={11} />
              <span>{showClearConfirm ? 'Confirm?' : 'Clear'}</span>
            </button>
          )}

          <button
            onClick={handleAddNewSegment}
            className="btn-secondary"
            style={{ padding: '3px 8px', fontSize: '11px' }}
            title="Add caption line at playhead"
          >
            <Plus size={11} />
            <span>Add</span>
          </button>
        </div>
      </div>

      {/* Apple-Style Search Field */}
      <div style={{
        padding: '8px 12px',
        borderBottom: '1px solid var(--border-subtle)',
        flexShrink: 0
      }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          background: 'var(--bg-surface)',
          borderRadius: 'var(--radius-md)',
          padding: '4px 8px',
          border: '1px solid var(--border-subtle)'
        }}>
          <Search size={12} color="var(--text-tertiary)" />
          <input
            type="text"
            placeholder="Filter transcript..."
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            style={{
              flex: 1,
              background: 'none',
              border: 'none',
              outline: 'none',
              color: 'var(--text-primary)',
              fontSize: '11px',
              fontFamily: 'inherit'
            }}
          />
          {searchFilter && (
            <button
              onClick={() => setSearchFilter('')}
              style={{ background: 'none', border: 'none', color: 'var(--text-tertiary)', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
            >
              <X size={11} />
            </button>
          )}
        </div>

        {/* Quick Tools Row: Cleanup Rules + SRT / VTT Export */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', marginTop: '6px' }}>
          <button
            type="button"
            onClick={() => {
              setKeywordLibraryInitialTab('cleanup');
              setKeywordLibraryModalOpen(true);
            }}
            className="btn-secondary"
            style={{ fontSize: '10px', padding: '3px 7px', gap: '4px' }}
            title="Manage saved auto-replace & word-removal cleanup rules"
          >
            <Filter size={10} />
            <span>Cleanup Rules{activeCleanupCount > 0 ? ` (${activeCleanupCount})` : ''}</span>
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <button
              type="button"
              disabled={!segments || segments.length === 0}
              onClick={() => downloadSubtitleFile({
                segments,
                format: 'srt',
                baseName: activeProjectTitle || videoFilename || 'subtitles',
                maxDuration: duration > 0 ? duration : null
              })}
              className="btn-ghost"
              style={{
                fontSize: '10px',
                padding: '3px 6px',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-sm)',
                opacity: (!segments || segments.length === 0) ? 0.4 : 1
              }}
              title="Export edited captions as .SRT"
            >
              <Download size={9} />
              <span>SRT</span>
            </button>
            <button
              type="button"
              disabled={!segments || segments.length === 0}
              onClick={() => downloadSubtitleFile({
                segments,
                format: 'vtt',
                baseName: activeProjectTitle || videoFilename || 'subtitles',
                maxDuration: duration > 0 ? duration : null
              })}
              className="btn-ghost"
              style={{
                fontSize: '10px',
                padding: '3px 6px',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-sm)',
                opacity: (!segments || segments.length === 0) ? 0.4 : 1
              }}
              title="Export edited captions as .VTT"
            >
              <Download size={9} />
              <span>VTT</span>
            </button>
          </div>
        </div>
      </div>

      {/* Live Compact Transcription Progress Banner (sticky above empty state or caption list) */}
      {isTranscribing && (
        <div style={{
          padding: '8px 8px 0 8px',
          flexShrink: 0,
          position: 'sticky',
          top: 0,
          zIndex: 10
        }}>
          <TranscriptionProgressPanel
            variant="compact"
            onExpand={handleExpandTranscribeModal}
          />
        </div>
      )}

      {/* Virtualized Caption Cards List */}
      <div
        ref={scrollContainerRef}
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '8px',
          position: 'relative'
        }}
      >
        {segments.length === 0 ? (
          <div style={{
            margin: '16px 4px',
            padding: '24px 16px',
            borderRadius: 'var(--radius-lg)',
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '10px'
          }}>
            <div style={{
              width: '36px',
              height: '36px',
              borderRadius: 'var(--radius-md)',
              background: 'var(--bg-active)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}>
              <Sparkles size={18} color="var(--text-primary)" />
            </div>

            <div>
              <p style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-primary)', margin: 0 }}>
                No Captions Yet
              </p>
              <p style={{ fontSize: '11px', color: 'var(--text-tertiary)', margin: '4px 0 0 0', lineHeight: '1.4' }}>
                {!videoFile && !videoFilename
                  ? 'Import a video to begin transcribing and styling captions.'
                  : 'Transcribe spoken audio into word-timed caption blocks.'}
              </p>
            </div>

            <button
              onClick={handleTranscribeCurrent}
              className="btn-primary"
              disabled={isTranscribing}
              style={{
                marginTop: '4px',
                padding: '7px 16px',
                fontSize: '11.5px',
                width: '100%',
                justifyContent: 'center',
                boxShadow: '0 2px 6px rgba(0, 0, 0, 0.2)'
              }}
            >
              {isTranscribing ? (
                <>
                  <Loader2 size={13} className="animate-spin" />
                  <span>Transcribing...</span>
                </>
              ) : !videoFile && !videoFilename ? (
                <>
                  <Sparkles size={13} />
                  <span>Import Video to Caption</span>
                </>
              ) : (
                <>
                  <Sparkles size={13} />
                  <span>Auto-Caption ({selectedModel})</span>
                </>
              )}
            </button>
          </div>
        ) : filteredSegments.length === 0 ? (
          <div style={{
            margin: '16px 4px',
            padding: '18px 12px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            textAlign: 'center',
            fontSize: '11.5px',
            color: 'var(--text-tertiary)'
          }}>
            No caption lines match "{searchFilter}".
          </div>
        ) : (
          <div
            style={{
              position: 'relative',
              width: '100%',
              height: `${virtualMetrics.totalHeight}px`
            }}
          >
            {visibleItems.map(({ seg, index, key, offsetTop }) => {
              const isEditing = editingSegmentId === seg.id;
              return (
                <VirtualCaptionRow
                  key={key}
                  itemKey={key}
                  offsetTop={offsetTop}
                  onMeasure={handleRowMeasure}
                >
                  <CaptionCard
                    seg={seg}
                    isLastSegment={index >= filteredSegments.length - 1}
                    isCurrentlyPlaying={activeSegmentId === seg.id}
                    isSelected={selectedSegmentId === seg.id}
                    isEditing={isEditing}
                    draftText={isEditing ? draftText : ''}
                    isWordsExpanded={expandedWordSegmentIds.has(seg.id)}
                    style={style}
                    onSelect={setSelectedSegmentId}
                    onSeek={seekTo}
                    onStartEdit={handleStartEdit}
                    onDraftChange={handleDraftChange}
                    onSaveEdit={handleSaveEdit}
                    onCancelEdit={handleCancelEdit}
                    onMergeNext={mergeSegmentWithNext}
                    onDuplicate={duplicateSegment}
                    onSplitAtPlayhead={splitSegmentAtPlayhead}
                    onSplitAtWord={splitSegmentAtWord}
                    onDelete={deleteSegment}
                    onToggleWordsExpanded={toggleWordsExpanded}
                    onOpenEmojiPicker={setActiveEmojiPicker}
                    onToggleWordEmphasis={toggleWordEmphasis}
                    isGridPopoverOpen={openGridPopoverSegId === seg.id}
                    onToggleGridPopover={handleToggleGridPopover}
                    onSetSegmentGridOverride={setSegmentGridOverride}
                    onShuffleSegmentGridSeed={shuffleSegmentGridSeed}
                  />
                </VirtualCaptionRow>
              );
            })}
          </div>
        )}
      </div>

      {/* Full 1,000+ Apple Emoji Picker Modal */}
      {activeEmojiPicker && (
        <FullEmojiPicker
          title="Select Apple Emoji for Word"
          selectedEmoji={activeEmojiPicker.currentEmoji}
          onSelect={(emoji) => {
            setWordEmoji(activeEmojiPicker.segId, activeEmojiPicker.wordId, emoji);
            setActiveEmojiPicker(null);
          }}
          onClear={() => {
            setWordEmoji(activeEmojiPicker.segId, activeEmojiPicker.wordId, null);
            setActiveEmojiPicker(null);
          }}
          onClose={() => setActiveEmojiPicker(null)}
        />
      )}
    </aside>
  );
};
