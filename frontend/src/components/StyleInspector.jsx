import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Palette, 
  Type, 
  Sparkles, 
  Sliders, 
  Check,
  Zap,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Italic,
  Box,
  Sun,
  Shield,
  Layers,
  Smile,
  Flame,
  Wand2,
  Star,
  BookOpen,
  Search,
  RefreshCw,
  BookmarkPlus,
  Copy,
  Trash2,
  Edit3,
  Download,
  Upload,
  Save,
  X,
  LayoutGrid,
  Shuffle,
  Volume2,
  VolumeX,
  Play,
  Code,
  RotateCcw,
  Settings2
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '../store/useEditorStore';
import {
  PRESETS,
  colorWithOpacity,
  GRID_TEMPLATES,
  GRID_CHOREOGRAPHIES,
  GRID_EASINGS,
  GRID_TRANSITION_STYLES,
  GRID_FONT_PACKS
} from '../engine/presets';
import { getAppleEmojiUrl } from '../engine/appleEmojiHelper';
import { BUILT_IN_FONTS, FONT_PACKS, ensureFontLoaded, ensureFontPackLoaded, ensureMotionDirectionFontsLoaded } from '../engine/fontLoader';
import { ALLOWED_BEAT_MODES, ALLOWED_SFX_CUES } from '../engine/motionDirectionSanitizer';

const FONTS = [
  { 
    name: 'Montserrat', 
    badge: 'BOLD SANS', 
    value: 'Montserrat', 
    sampleText: 'VIRAL HOOK',
    desc: 'Impactful geometric sans with strong readability' 
  },
  { 
    name: 'Russo One', 
    badge: 'HEAVY PUNCH', 
    value: 'Russo One', 
    sampleText: 'EXPLOSIVE HOOK',
    desc: 'Heavy geometric weight with ultra-high contrast' 
  },
  { 
    name: 'Bebas Neue', 
    badge: 'CONDENSED', 
    value: 'Bebas Neue', 
    sampleText: 'CINEMATIC SHORT',
    desc: 'Tall vertical letterforms that maximize screen area' 
  },
  { 
    name: 'Outfit', 
    badge: 'TECH SANS', 
    value: 'Outfit', 
    sampleText: 'STUDIO PRO',
    desc: 'Clean rounded neo-grotesque typography' 
  },
  { 
    name: 'Bangers', 
    badge: 'EXPRESSIVE', 
    value: 'Bangers', 
    sampleText: 'STORY POP!',
    desc: 'Dynamic hand-drawn comic style' 
  },
  { 
    name: 'Plus Jakarta Sans', 
    badge: 'GEOMETRIC', 
    value: 'Plus Jakarta Sans', 
    sampleText: 'PRO LUXURY',
    desc: 'Contemporary geometric sans with elegant proportions' 
  },
  { 
    name: 'Inter', 
    badge: 'CLEAN', 
    value: 'Inter', 
    sampleText: 'NEUTRAL VOICE',
    desc: 'High-legibility interface typography' 
  }
];

const FONT_WEIGHTS = [
  { label: 'Regular', value: '400' },
  { label: 'Semi', value: '600' },
  { label: 'Bold', value: '700' },
  { label: 'Extra', value: '800' },
  { label: 'Black', value: '900' }
];

const TEMPLATE_LABELS = {
  bento_editorial: { label: 'Swiss Bento', sub: 'Frosted asymmetric cards' },
  kinetic_collage: { label: 'Kinetic Collage', sub: 'Poster lockup & pill' },
  brutalist_hud: { label: 'Brutalist HUD', sub: '0px wireframe + index' },
  fullframe_takeover: { label: 'Full-Frame', sub: 'Center-stage takeover' }
};

const TRANSITION_STYLE_LABELS = {
  luxury_editorial: 'Luxury Editorial',
  char_slit_ae: 'Char Slit AE',
  silk_camera: 'Silk Camera',
  chromatic_snap: 'Chromatic Snap'
};

const EASING_LABELS = {
  editorial: 'Editorial',
  spring: 'Spring',
  expo: 'Snappy Expo',
  back: 'Elastic Back'
};

const DEMO_BLUEPRINTS = [
  { id: 'editorial_hook', label: 'Ref 1 Editorial' },
  { id: 'kinetic_slides', label: 'Ref 3 Kinetic Slides' },
  { id: 'quiet_luxury_reel', label: 'Ref 2+4 Quiet Luxury' }
];

export const StyleInspector = () => {
  const [activeTab, setActiveTab] = useState('presets'); // 'presets' | 'typography' | 'colors' | 'animation' | 'ai_effects'
  const [presetFilter, setPresetFilter] = useState('all'); // 'all' | 'classic' | 'dynamic_grid' | 'ai_director'
  const [enhancedResult, setEnhancedResult] = useState(null);
  const [fontSourceFilter, setFontSourceFilter] = useState('all'); // 'all' | 'builtin' | 'adobe_cc' | 'pc_system'
  const [fontSearchQuery, setFontSearchQuery] = useState('');

  // AI Director Studio local draft state
  const [aiPromptDraft, setAiPromptDraft] = useState('');
  const [jsonDraft, setJsonDraft] = useState('');
  const [jsonError, setJsonError] = useState(null);
  const [showJsonEditor, setShowJsonEditor] = useState(false);

  // Custom Preset Creator / Manager UI state
  const [isCreatingPreset, setIsCreatingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [newPresetDesc, setNewPresetDesc] = useState('');
  const [newPresetBadge, setNewPresetBadge] = useState('CUSTOM');
  const [renamingPresetId, setRenamingPresetId] = useState(null);
  const [renameDraft, setRenameDraft] = useState('');
  const importPresetsInputRef = useRef(null);

  const { 
    style, 
    activePresetId,
    updateStyle, 
    applyPreset, 
    pushHistoryState,
    stripAllPunctuation,
    rechunkSegments,
    removePunctuation,
    setRemovePunctuation,
    autoEnhanceWithAI,
    customKeywordRules,
    setKeywordLibraryModalOpen,
    fontLibrary,
    fontLibraryCounts,
    fontLibraryLoading,
    fetchFontLibrary,
    customPresets,
    fetchCustomPresets,
    saveCurrentStyleAsPreset,
    updateCustomPreset,
    duplicateCustomPreset,
    deleteCustomPreset,
    importCustomPresets,
    exportCustomPresets,
    showStudioToast,
    motionDirection,
    aiSettingsSummary,
    aiDirectorLoading,
    aiDirectorError,
    generateMotionDirection,
    setMotionDirection,
    updateBeat,
    loadDemoMotionDirection,
    shuffleGlobalGridSeed,
    seekTo,
    setSettingsModalOpen
  } = useEditorStore(useShallow((s) => ({
    style: s.style,
    activePresetId: s.activePresetId,
    updateStyle: s.updateStyle,
    applyPreset: s.applyPreset,
    pushHistoryState: s.pushHistoryState,
    stripAllPunctuation: s.stripAllPunctuation,
    rechunkSegments: s.rechunkSegments,
    removePunctuation: s.removePunctuation,
    setRemovePunctuation: s.setRemovePunctuation,
    autoEnhanceWithAI: s.autoEnhanceWithAI,
    customKeywordRules: s.customKeywordRules,
    setKeywordLibraryModalOpen: s.setKeywordLibraryModalOpen,
    fontLibrary: s.fontLibrary,
    fontLibraryCounts: s.fontLibraryCounts,
    fontLibraryLoading: s.fontLibraryLoading,
    fetchFontLibrary: s.fetchFontLibrary,
    customPresets: s.customPresets,
    fetchCustomPresets: s.fetchCustomPresets,
    saveCurrentStyleAsPreset: s.saveCurrentStyleAsPreset,
    updateCustomPreset: s.updateCustomPreset,
    duplicateCustomPreset: s.duplicateCustomPreset,
    deleteCustomPreset: s.deleteCustomPreset,
    importCustomPresets: s.importCustomPresets,
    exportCustomPresets: s.exportCustomPresets,
    showStudioToast: s.showStudioToast,
    motionDirection: s.motionDirection,
    aiSettingsSummary: s.aiSettingsSummary,
    aiDirectorLoading: s.aiDirectorLoading,
    aiDirectorError: s.aiDirectorError,
    generateMotionDirection: s.generateMotionDirection,
    setMotionDirection: s.setMotionDirection,
    updateBeat: s.updateBeat,
    loadDemoMotionDirection: s.loadDemoMotionDirection,
    shuffleGlobalGridSeed: s.shuffleGlobalGridSeed,
    seekTo: s.seekTo,
    setSettingsModalOpen: s.setSettingsModalOpen
  })));

  const activeBeatId = useEditorStore((s) => {
    const beats = s.motionDirection?.beats;
    if (!Array.isArray(beats) || beats.length === 0) return null;
    const t = s.currentTime || 0;
    const found = beats.find((b, i) => t >= b.start && (t < b.end || i === beats.length - 1));
    return found?.id || null;
  });

  useEffect(() => {
    if (motionDirection) {
      if (motionDirection.prompt && !aiPromptDraft) {
        setAiPromptDraft(motionDirection.prompt);
      }
      setJsonDraft(JSON.stringify(motionDirection, null, 2));
      setJsonError(null);
    } else {
      setJsonDraft('');
    }
  }, [motionDirection]);

  useEffect(() => {
    if ((fontLibrary || []).length <= BUILT_IN_FONTS.length && !fontLibraryLoading) {
      fetchFontLibrary(false);
    }
    fetchCustomPresets();
  }, []);

  const filteredFonts = useMemo(() => {
    const list = Array.isArray(fontLibrary) && fontLibrary.length > 0 ? fontLibrary : BUILT_IN_FONTS;
    const q = fontSearchQuery.trim().toLowerCase();
    return list.filter((f) => {
      if (fontSourceFilter !== 'all' && (f.source || 'builtin') !== fontSourceFilter) {
        return false;
      }
      if (!q) return true;
      return (
        String(f.name || '').toLowerCase().includes(q) ||
        String(f.badge || '').toLowerCase().includes(q)
      );
    });
  }, [fontLibrary, fontSourceFilter, fontSearchQuery]);

  // Preload built-in & custom preset fonts so cards preview in their true typeface (including Adobe CC & PC fonts)
  useEffect(() => {
    if (activeTab === 'presets') {
      BUILT_IN_FONTS.forEach((f) => {
        ensureFontLoaded(f.name, '600', 'normal').catch(() => {});
        ensureFontLoaded(f.name, '700', 'normal').catch(() => {});
        ensureFontLoaded(f.name, '800', 'normal').catch(() => {});
      });
      (customPresets || []).forEach((p) => {
        if (p?.style?.fontFamily) {
          ensureFontLoaded(p.style.fontFamily, p.style.fontWeight || '900', p.style.fontStyle || 'normal').catch(() => {});
        }
      });
      return;
    }
    if (activeTab !== 'typography') return;
    filteredFonts.slice(0, 18).forEach((f) => {
      ensureFontLoaded(f.value || f.name, style?.fontWeight || '900', style?.fontStyle || 'normal').catch(() => {});
    });
  }, [activeTab, filteredFonts, customPresets, style?.fontWeight, style?.fontStyle]);

  const activeCustomPreset = useMemo(
    () => (customPresets || []).find((p) => p.id === activePresetId) || null,
    [customPresets, activePresetId]
  );

  const handleSaveNewPreset = async (e) => {
    if (e) e.preventDefault();
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    const res = await saveCurrentStyleAsPreset({
      name: trimmed,
      description: newPresetDesc.trim() || `${style.fontFamily} ${style.fontSize}px custom style`,
      badge: newPresetBadge.trim() || 'CUSTOM'
    });
    if (res?.success) {
      setNewPresetName('');
      setNewPresetDesc('');
      setNewPresetBadge('CUSTOM');
      setIsCreatingPreset(false);
    }
  };

  const handleImportPresetsFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await importCustomPresets(parsed, false);
    } catch (err) {
      if (typeof showStudioToast === 'function') {
        showStudioToast(`Invalid preset JSON file: ${err.message}`, { type: 'error' });
      }
    }
  };

  const handleCommitPresetRename = async (presetId) => {
    const nextName = renameDraft.trim();
    setRenamingPresetId(null);
    setRenameDraft('');
    if (!nextName) return;
    await updateCustomPreset(presetId, { name: nextName });
  };

  const handleSyncFonts = async () => {
    const res = await fetchFontLibrary(true);
    if (res?.success && typeof showStudioToast === 'function') {
      const c = res.counts || {};
      showStudioToast(
        `Synced ${c.adobe_cc || 0} Adobe CC & ${c.pc_system || 0} PC fonts`,
        { type: 'success' }
      );
    }
  };

  const handleStyleChange = (key, value) => {
    updateStyle({ [key]: value });
  };

  const isPillEnabled = Boolean(style.backgroundEnabled && style.backgroundColor && style.backgroundColor !== 'transparent');
  const currentRadius = Number(style.borderRadius ?? 0);
  const safeShadowPickerHex = /^#[0-9a-f]{6}$/i.test(String(style.shadowColor || ''))
    ? style.shadowColor
    : '#000000';

  const enablePillWithColor = (colorHex) => {
    const nextColor = colorHex && colorHex !== 'transparent' ? colorHex : '#1C1C1E';
    const hasPadding = (Number(style.backgroundPaddingX || 0) > 0) || (Number(style.backgroundPaddingY || 0) > 0) || (Number(style.backgroundPadding || 0) > 0);
    updateStyle({
      backgroundEnabled: true,
      backgroundColor: nextColor,
      backgroundOpacity: Number(style.backgroundOpacity ?? 85) > 0 ? Number(style.backgroundOpacity ?? 85) : 85,
      backgroundPadding: hasPadding ? style.backgroundPadding : 12,
      backgroundPaddingX: Number(style.backgroundPaddingX || 0) > 0 ? style.backgroundPaddingX : 18,
      backgroundPaddingY: Number(style.backgroundPaddingY || 0) > 0 ? style.backgroundPaddingY : 10,
      borderRadius: currentRadius > 0 ? currentRadius : 999
    });
  };

  const handleRunAIEnhance = (e) => {
    if (e && e.currentTarget) {
      e.currentTarget.blur();
    }
    const res = autoEnhanceWithAI();
    if (!res || !res.success) {
      return;
    }
    setEnhancedResult(res);
    setTimeout(() => setEnhancedResult(null), 3500);
  };

  const layoutMode = style?.layoutMode || 'standard';
  const availableFontOptions = useMemo(() => {
    const list = Array.isArray(fontLibrary) && fontLibrary.length > 0 ? fontLibrary : BUILT_IN_FONTS;
    const seen = new Set();
    return list.filter((f) => {
      const name = String(f?.value || f?.name || '').trim();
      if (!name || seen.has(name.toLowerCase())) return false;
      seen.add(name.toLowerCase());
      return true;
    });
  }, [fontLibrary]);

  const filteredBuiltInPresets = useMemo(() => {
    if (presetFilter === 'all') return PRESETS;
    return PRESETS.filter((p) => {
      const mode = p?.style?.layoutMode || 'standard';
      if (presetFilter === 'classic') return mode === 'standard';
      return mode === presetFilter;
    });
  }, [presetFilter]);

  const handleLayoutModeSwitch = (nextMode) => {
    updateStyle({ layoutMode: nextMode });
    if (nextMode === 'dynamic_grid') {
      ensureFontPackLoaded(style).catch(() => {});
      if (activeTab === 'presets') setPresetFilter('dynamic_grid');
    } else if (nextMode === 'ai_director') {
      if (motionDirection) {
        ensureMotionDirectionFontsLoaded(motionDirection).catch(() => {});
      }
      if (activeTab === 'presets') setPresetFilter('ai_director');
    } else if (activeTab === 'presets' && (presetFilter === 'dynamic_grid' || presetFilter === 'ai_director')) {
      setPresetFilter('all');
    }
  };

  const handleFontPackChange = (packId) => {
    const pack = FONT_PACKS[packId] || FONT_PACKS.swiss_editorial;
    const patch = {
      gridFontPack: pack.id,
      gridPrimaryFont: pack.primaryFont,
      gridHeroFont: pack.heroFont,
      gridEditorialFont: pack.editorialFont,
      gridMonoFont: pack.monoFont
    };
    updateStyle(patch);
    ensureFontPackLoaded({ ...style, ...patch }).catch(() => {});
  };

  const handleApplyJson = () => {
    try {
      const parsed = JSON.parse(jsonDraft);
      const nextMd = setMotionDirection(parsed, { strict: true, activateMode: true });
      setJsonError(null);
      if (typeof showStudioToast === 'function') {
        showStudioToast(`Applied ${nextMd?.beats?.length || 0} beat(s) from JSON`, { type: 'success' });
      }
    } catch (err) {
      setJsonError(err.message || 'Invalid Motion Direction JSON');
    }
  };

  const handleResetJson = () => {
    if (motionDirection) {
      setJsonDraft(JSON.stringify(motionDirection, null, 2));
    } else {
      setJsonDraft('');
    }
    setJsonError(null);
  };

  const toggleBeatSfx = (beat, cue) => {
    const existing = Array.isArray(beat.sfx) ? beat.sfx : [];
    const next = existing.includes(cue)
      ? existing.filter((c) => c !== cue)
      : [...existing, cue];
    updateBeat(beat.id, { sfx: next });
  };

  const renderDynamicGridStudio = () => (
    <div style={{
      padding: '10px',
      borderRadius: 'var(--radius-md)',
      background: 'var(--bg-surface)',
      border: '1px solid rgba(243, 208, 107, 0.35)',
      display: 'flex',
      flexDirection: 'column',
      gap: '10px'
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <LayoutGrid size={13} color="#F3D06B" />
          <span style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Dynamic Grid Studio
          </span>
        </div>
        <button
          type="button"
          onClick={() => shuffleGlobalGridSeed()}
          className="btn-secondary"
          style={{
            padding: '3px 8px',
            fontSize: '10px',
            fontWeight: '700',
            gap: '4px',
            background: '#F3D06B',
            color: '#0B0D12',
            border: 'none'
          }}
          title="Shuffle layout seed deterministically"
        >
          <Shuffle size={10} />
          <span>Seed #{style.gridSeed ?? 42}</span>
        </button>
      </div>

      {/* Template Picker */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <span style={{ fontSize: '10px', color: 'var(--text-tertiary)', fontWeight: '600' }}>Grid Template</span>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px' }}>
          {GRID_TEMPLATES.map((tpl) => {
            const isSel = (style.gridTemplate || 'bento_editorial') === tpl;
            const info = TEMPLATE_LABELS[tpl] || { label: tpl, sub: '' };
            return (
              <button
                key={tpl}
                type="button"
                onClick={() => handleStyleChange('gridTemplate', tpl)}
                style={{
                  padding: '6px 7px',
                  borderRadius: 'var(--radius-sm)',
                  border: isSel ? '1.5px solid #F3D06B' : '1px solid var(--border-subtle)',
                  background: isSel ? '#F3D06B' : 'var(--bg-panel)',
                  color: isSel ? '#0B0D12' : 'var(--text-primary)',
                  cursor: 'pointer',
                  textAlign: 'left',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '1px'
                }}
              >
                <span style={{ fontSize: '10.5px', fontWeight: '700' }}>{info.label}</span>
                <span style={{ fontSize: '8.5px', opacity: isSel ? 0.8 : 0.6 }}>{info.sub}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Choreography & Transition Style */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span style={{ fontSize: '10px', color: 'var(--text-tertiary)', fontWeight: '600' }}>Choreography</span>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '3px' }}>
            {GRID_CHOREOGRAPHIES.map((ch) => {
              const isSel = (style.gridChoreography || 'progressive') === ch;
              return (
                <button
                  key={ch}
                  type="button"
                  onClick={() => handleStyleChange('gridChoreography', ch)}
                  style={{
                    padding: '5px 4px',
                    fontSize: '9.5px',
                    fontWeight: isSel ? '700' : '500',
                    borderRadius: '4px',
                    border: isSel ? '1px solid #F3D06B' : '1px solid var(--border-subtle)',
                    background: isSel ? 'rgba(243, 208, 107, 0.16)' : 'var(--bg-panel)',
                    color: isSel ? '#F3D06B' : 'var(--text-secondary)',
                    cursor: 'pointer',
                    textTransform: 'capitalize'
                  }}
                >
                  {ch}
                </button>
              );
            })}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span style={{ fontSize: '10px', color: 'var(--text-tertiary)', fontWeight: '600' }}>Transition Style</span>
          <select
            value={style.gridTransitionStyle || 'luxury_editorial'}
            onChange={(e) => handleStyleChange('gridTransitionStyle', e.target.value)}
            style={{
              padding: '5px 6px',
              borderRadius: '4px',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-panel)',
              color: 'var(--text-primary)',
              fontSize: '10px',
              outline: 'none'
            }}
          >
            {GRID_TRANSITION_STYLES.map((ts) => (
              <option key={ts} value={ts}>{TRANSITION_STYLE_LABELS[ts] || ts}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Motion Easing */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <span style={{ fontSize: '10px', color: 'var(--text-tertiary)', fontWeight: '600' }}>Motion Easing</span>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '3px' }}>
          {GRID_EASINGS.map((ez) => {
            const isSel = (style.gridEasing || 'spring') === ez;
            return (
              <button
                key={ez}
                type="button"
                onClick={() => handleStyleChange('gridEasing', ez)}
                style={{
                  padding: '4px 3px',
                  fontSize: '9.5px',
                  fontWeight: isSel ? '700' : '500',
                  borderRadius: '4px',
                  border: isSel ? '1px solid #F3D06B' : '1px solid var(--border-subtle)',
                  background: isSel ? 'rgba(243, 208, 107, 0.16)' : 'var(--bg-panel)',
                  color: isSel ? '#F3D06B' : 'var(--text-secondary)',
                  cursor: 'pointer'
                }}
              >
                {EASING_LABELS[ez] || ez}
              </button>
            );
          })}
        </div>
      </div>

      {/* Font Pairing Pack + Custom Role Font Pickers */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', paddingTop: '4px', borderTop: '1px solid var(--border-subtle)' }}>
        <span style={{ fontSize: '10px', color: 'var(--text-tertiary)', fontWeight: '600' }}>Font Pairing Pack</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
          {GRID_FONT_PACKS.map((packId) => {
            const pack = FONT_PACKS[packId];
            const isSel = (style.gridFontPack || 'swiss_editorial') === packId;
            return (
              <button
                key={packId}
                type="button"
                onClick={() => handleFontPackChange(packId)}
                style={{
                  padding: '4px 7px',
                  fontSize: '9.5px',
                  fontWeight: isSel ? '700' : '500',
                  borderRadius: 'var(--radius-pill)',
                  border: isSel ? '1px solid #F3D06B' : '1px solid var(--border-subtle)',
                  background: isSel ? '#F3D06B' : 'var(--bg-panel)',
                  color: isSel ? '#0B0D12' : 'var(--text-secondary)',
                  cursor: 'pointer'
                }}
              >
                {pack?.name || packId}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px', marginTop: '2px' }}>
          {[
            { key: 'gridPrimaryFont', label: 'Primary Role' },
            { key: 'gridHeroFont', label: 'Hero Role' },
            { key: 'gridEditorialFont', label: 'Editorial Role' },
            { key: 'gridMonoFont', label: 'Mono Role' }
          ].map((role) => (
            <div key={role.key} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <span style={{ fontSize: '9px', color: 'var(--text-tertiary)' }}>{role.label}</span>
              <select
                value={style[role.key] || ''}
                onChange={(e) => {
                  const val = e.target.value;
                  handleStyleChange(role.key, val);
                  ensureFontLoaded(val, '700', role.key === 'gridEditorialFont' ? 'italic' : 'normal').catch(() => {});
                }}
                style={{
                  padding: '4px 5px',
                  borderRadius: '4px',
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-panel)',
                  color: 'var(--text-primary)',
                  fontSize: '9.5px',
                  outline: 'none'
                }}
              >
                {availableFontOptions.map((f) => {
                  const v = f.value || f.name;
                  return <option key={v} value={v}>{f.name}</option>;
                })}
              </select>
            </div>
          ))}
        </div>
      </div>

      {/* Accent / Surface / Border Colors */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '5px', paddingTop: '4px', borderTop: '1px solid var(--border-subtle)' }}>
        {[
          { key: 'gridAccentColor', label: 'Accent', fallback: '#E5FF00' },
          { key: 'gridAccentTextColor', label: 'Ink', fallback: '#0A0B0F' },
          { key: 'gridSurfaceColor', label: 'Surface', fallback: '#141720' },
          { key: 'gridBorderColor', label: 'Border', fallback: '#FFFFFF' }
        ].map((c) => {
          const val = style[c.key] || c.fallback;
          const pickerVal = /^#[0-9a-f]{6}$/i.test(val) ? val : c.fallback;
          return (
            <div key={c.key} style={{
              padding: '5px',
              borderRadius: '4px',
              background: 'var(--bg-panel)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '3px'
            }}>
              <span style={{ fontSize: '8.5px', color: 'var(--text-tertiary)' }}>{c.label}</span>
              <input
                type="color"
                value={pickerVal}
                onChange={(e) => handleStyleChange(c.key, e.target.value)}
                style={{ width: '24px', height: '20px', border: 'none', background: 'none', cursor: 'pointer', padding: 0 }}
              />
            </div>
          );
        })}
      </div>

      {/* Sliders: Backdrop Dim, Surface Opacity, Tile Radius, Tile Gap */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '9.5px', color: 'var(--text-secondary)' }}>
            <span>Backdrop Dim</span>
            <span>{Math.round(style.gridBackdropDim ?? 0)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={90}
            step={2}
            value={style.gridBackdropDim ?? 0}
            onChange={(e) => handleStyleChange('gridBackdropDim', parseInt(e.target.value, 10))}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '9.5px', color: 'var(--text-secondary)' }}>
            <span>Card Opacity</span>
            <span>{Math.round(style.gridSurfaceOpacity ?? 82)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={2}
            value={style.gridSurfaceOpacity ?? 82}
            onChange={(e) => handleStyleChange('gridSurfaceOpacity', parseInt(e.target.value, 10))}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '9.5px', color: 'var(--text-secondary)' }}>
            <span>Tile Radius</span>
            <span>{Math.round(style.gridTileRadius ?? 32)}px</span>
          </div>
          <input
            type="range"
            min={0}
            max={48}
            step={2}
            value={style.gridTileRadius ?? 32}
            onChange={(e) => handleStyleChange('gridTileRadius', parseInt(e.target.value, 10))}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '9.5px', color: 'var(--text-secondary)' }}>
            <span>Tile Gap</span>
            <span>{Math.round(style.gridTileGap ?? 24)}px</span>
          </div>
          <input
            type="range"
            min={0}
            max={48}
            step={2}
            value={style.gridTileGap ?? 24}
            onChange={(e) => handleStyleChange('gridTileGap', parseInt(e.target.value, 10))}
          />
        </div>
      </div>

      {/* Motion Blur, Camera Drift, Index Badges, Hollow Outline Toggles */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px' }}>
        {[
          { key: 'gridMotionBlurEnabled', label: 'Motion Blur' },
          { key: 'gridCameraDrift', label: 'Camera Z-Drift' },
          { key: 'gridShowIndices', label: 'Index Badges' },
          { key: 'gridHollowOutline', label: 'Hollow Outline' }
        ].map((tog) => {
          const active = Boolean(style[tog.key]);
          return (
            <label
              key={tog.key}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '5px 7px',
                borderRadius: '4px',
                background: 'var(--bg-panel)',
                border: active ? '1px solid rgba(243, 208, 107, 0.4)' : '1px solid var(--border-subtle)',
                fontSize: '9.5px',
                color: active ? '#F3D06B' : 'var(--text-secondary)',
                cursor: 'pointer'
              }}
            >
              <span>{tog.label}</span>
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => handleStyleChange(tog.key, e.target.checked)}
                style={{ accentColor: '#F3D06B' }}
              />
            </label>
          );
        })}
      </div>
    </div>
  );

  const renderAiDirectorStudio = () => {
    const beats = Array.isArray(motionDirection?.beats) ? motionDirection.beats : [];
    const cutSfxEnabled = Boolean(motionDirection?.audio?.cutSfxEnabled);
    const masterGain = Number(motionDirection?.audio?.masterGain ?? 0.42);
    const tier2Enabled = Boolean(motionDirection?.tier2Enabled);
    const providerLabel = (aiSettingsSummary?.provider || 'mcp').toUpperCase();

    return (
      <div style={{
        padding: '10px',
        borderRadius: 'var(--radius-md)',
        background: 'linear-gradient(180deg, rgba(243, 208, 107, 0.08) 0%, var(--bg-surface) 100%)',
        border: '1px solid rgba(243, 208, 107, 0.38)',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px'
      }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Wand2 size={13} color="#F3D06B" />
            <span style={{ fontSize: '11px', fontWeight: '700', color: '#F3D06B', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              AI Director Studio
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSettingsModalOpen(true)}
            className="btn-ghost"
            style={{
              padding: '2px 6px',
              fontSize: '9px',
              fontWeight: '700',
              color: '#F3D06B',
              border: '1px solid rgba(243, 208, 107, 0.3)',
              borderRadius: 'var(--radius-pill)',
              gap: '4px'
            }}
            title="Configure AI Motion Director Provider"
          >
            <Settings2 size={9} />
            <span>{providerLabel}</span>
          </button>
        </div>

        {/* 3-row Wrapping AI Prompt Textarea */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <textarea
            rows={3}
            value={aiPromptDraft}
            onChange={(e) => setAiPromptDraft(e.target.value)}
            placeholder="Describe human-craft editorial clusters, kinetic slides, quiet luxury beats, or custom scenes..."
            style={{
              width: '100%',
              padding: '7px 9px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-panel)',
              color: 'var(--text-primary)',
              fontSize: '11px',
              lineHeight: '1.45',
              resize: 'vertical',
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              outline: 'none'
            }}
          />

          <button
            type="button"
            disabled={aiDirectorLoading}
            onClick={() => generateMotionDirection(aiPromptDraft)}
            className="btn-primary"
            style={{
              width: '100%',
              justifyContent: 'center',
              padding: '7px 12px',
              fontSize: '11px',
              fontWeight: '700',
              gap: '6px',
              background: '#F3D06B',
              color: '#0B0D12',
              border: 'none',
              opacity: aiDirectorLoading ? 0.7 : 1
            }}
          >
            <Wand2 size={12} />
            <span>{aiDirectorLoading ? 'Directing Scene...' : 'Direct Scene with AI'}</span>
          </button>

          {aiDirectorError && (
            <div style={{
              padding: '6px 8px',
              borderRadius: '4px',
              background: 'rgba(255, 69, 58, 0.12)',
              border: '1px solid rgba(255, 69, 58, 0.3)',
              color: 'var(--system-error)',
              fontSize: '10px',
              lineHeight: '1.35'
            }}>
              {aiDirectorError}
            </div>
          )}
        </div>

        {/* Quick-Load Demo Blueprints */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span style={{ fontSize: '9.5px', fontWeight: '600', color: 'var(--text-tertiary)', textTransform: 'uppercase' }}>
            Quick-Load Demo Blueprints
          </span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '4px' }}>
            {DEMO_BLUEPRINTS.map((bp) => {
              const isActive = motionDirection?.id === bp.id;
              return (
                <button
                  key={bp.id}
                  type="button"
                  onClick={() => {
                    const loaded = loadDemoMotionDirection(bp.id);
                    if (loaded?.prompt) setAiPromptDraft(loaded.prompt);
                  }}
                  style={{
                    padding: '5px 4px',
                    fontSize: '9.5px',
                    fontWeight: isActive ? '700' : '600',
                    borderRadius: '4px',
                    border: isActive ? '1px solid #F3D06B' : '1px solid var(--border-subtle)',
                    background: isActive ? '#F3D06B' : 'var(--bg-panel)',
                    color: isActive ? '#0B0D12' : 'var(--text-secondary)',
                    cursor: 'pointer',
                    textAlign: 'center'
                  }}
                >
                  {bp.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Cut SFX + Master Volume + Tier-2 Toggle */}
        {motionDirection && (
          <div style={{
            padding: '8px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--bg-panel)',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: '7px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '10.5px', fontWeight: '600', color: 'var(--text-primary)', cursor: 'pointer' }}>
                {cutSfxEnabled ? <Volume2 size={12} color="#F3D06B" /> : <VolumeX size={12} color="var(--text-tertiary)" />}
                <span>Cut SFX Audio</span>
              </label>
              <input
                type="checkbox"
                checked={cutSfxEnabled}
                onChange={(e) => {
                  setMotionDirection({
                    ...motionDirection,
                    audio: { ...(motionDirection.audio || {}), cutSfxEnabled: e.target.checked }
                  }, { activateMode: false });
                }}
                style={{ accentColor: '#F3D06B' }}
              />
            </div>

            {cutSfxEnabled && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '9.5px', color: 'var(--text-tertiary)', minWidth: '46px' }}>SFX Gain</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={masterGain}
                  onChange={(e) => {
                    setMotionDirection({
                      ...motionDirection,
                      audio: { ...(motionDirection.audio || {}), masterGain: parseFloat(e.target.value) }
                    }, { skipHistory: true, activateMode: false });
                  }}
                  style={{ flex: 1 }}
                />
                <span style={{ fontSize: '9.5px', fontFamily: 'SF Mono, monospace', color: 'var(--text-secondary)', minWidth: '30px', textAlign: 'right' }}>
                  {Math.round(masterGain * 100)}%
                </span>
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', paddingTop: '4px', borderTop: '1px solid var(--border-subtle)' }}>
              <span style={{ fontSize: '10.5px', fontWeight: '600', color: 'var(--text-primary)' }}>
                Tier-2 Custom Scene Layers
              </span>
              <input
                type="checkbox"
                checked={tier2Enabled}
                onChange={(e) => {
                  setMotionDirection({
                    ...motionDirection,
                    tier2Enabled: e.target.checked
                  }, { activateMode: false });
                }}
                style={{ accentColor: '#F3D06B' }}
              />
            </div>
          </div>
        )}

        {/* Clickable Beat Cards */}
        {beats.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
            <span style={{ fontSize: '9.5px', fontWeight: '600', color: 'var(--text-tertiary)', textTransform: 'uppercase' }}>
              Motion Beats ({beats.length})
            </span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', maxHeight: '220px', overflowY: 'auto', paddingRight: '2px' }}>
              {beats.map((beat, idx) => {
                const isActive = activeBeatId === beat.id;
                const sfxList = Array.isArray(beat.sfx) ? beat.sfx : [];
                return (
                  <div
                    key={beat.id || idx}
                    onClick={() => seekTo((Number(beat.start) || 0) + 0.04)}
                    style={{
                      padding: '7px 8px',
                      borderRadius: 'var(--radius-sm)',
                      border: isActive ? '1.5px solid #F3D06B' : '1px solid var(--border-subtle)',
                      background: isActive ? 'rgba(243, 208, 107, 0.12)' : 'var(--bg-panel)',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '5px'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '5px', minWidth: 0 }}>
                        <span style={{
                          fontSize: '9px',
                          fontWeight: '700',
                          padding: '1px 5px',
                          borderRadius: '3px',
                          background: isActive ? '#F3D06B' : 'var(--bg-surface)',
                          color: isActive ? '#0B0D12' : 'var(--text-secondary)'
                        }}>
                          B{idx + 1}
                        </span>
                        <span style={{ fontSize: '10.5px', fontWeight: '600', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {beat.label || beat.id}
                        </span>
                      </div>
                      <span style={{ fontSize: '9px', fontFamily: 'SF Mono, monospace', color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}>
                        <Play size={8} />
                        {Number(beat.start).toFixed(1)}s–{Number(beat.end).toFixed(1)}s
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '5px' }} onClick={(e) => e.stopPropagation()}>
                      <select
                        value={beat.mode || 'editorial_cluster'}
                        onChange={(e) => updateBeat(beat.id, { mode: e.target.value })}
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
                        {ALLOWED_BEAT_MODES.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
                        {ALLOWED_SFX_CUES.map((cue) => {
                          const hasCue = sfxList.includes(cue);
                          return (
                            <button
                              key={cue}
                              type="button"
                              onClick={() => toggleBeatSfx(beat, cue)}
                              style={{
                                padding: '2px 5px',
                                fontSize: '8.5px',
                                fontWeight: hasCue ? '700' : '500',
                                borderRadius: '3px',
                                border: hasCue ? '1px solid #F3D06B' : '1px solid var(--border-subtle)',
                                background: hasCue ? '#F3D06B' : 'var(--bg-surface)',
                                color: hasCue ? '#0B0D12' : 'var(--text-tertiary)',
                                cursor: 'pointer'
                              }}
                              title={`Toggle ${cue} SFX on beat entry`}
                            >
                              {cue}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Live Editable MOTION_DIRECTION_JSON Inspector */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', borderTop: '1px solid var(--border-subtle)', paddingTop: '6px' }}>
          <button
            type="button"
            onClick={() => setShowJsonEditor((v) => !v)}
            className="btn-ghost"
            style={{ justifyContent: 'space-between', padding: '4px 6px', fontSize: '10px', fontWeight: '700', color: 'var(--text-secondary)' }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
              <Code size={11} color="#F3D06B" />
              <span>MOTION_DIRECTION_JSON</span>
            </span>
            <span>{showJsonEditor ? 'Hide' : 'Inspect / Edit'}</span>
          </button>

          {showJsonEditor && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
              <textarea
                rows={7}
                value={jsonDraft}
                onChange={(e) => setJsonDraft(e.target.value)}
                spellCheck={false}
                placeholder='{ "schemaVersion": "autocaption.motion_director.v4", "beats": [...] }'
                style={{
                  width: '100%',
                  padding: '7px 8px',
                  borderRadius: 'var(--radius-sm)',
                  border: jsonError ? '1px solid var(--system-error)' : '1px solid var(--border-subtle)',
                  background: '#090B10',
                  color: '#E5E7EB',
                  fontSize: '10px',
                  fontFamily: 'SF Mono, Consolas, monospace',
                  lineHeight: '1.4',
                  resize: 'vertical',
                  outline: 'none'
                }}
              />
              {jsonError && (
                <div style={{ fontSize: '9.5px', color: 'var(--system-error)' }}>
                  {jsonError}
                </div>
              )}
              <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  onClick={handleResetJson}
                  className="btn-secondary"
                  style={{ padding: '4px 8px', fontSize: '10px', gap: '4px' }}
                >
                  <RotateCcw size={10} />
                  <span>Reset</span>
                </button>
                <button
                  type="button"
                  onClick={handleApplyJson}
                  className="btn-primary"
                  style={{
                    padding: '4px 10px',
                    fontSize: '10px',
                    fontWeight: '700',
                    gap: '4px',
                    background: '#F3D06B',
                    color: '#0B0D12',
                    border: 'none'
                  }}
                >
                  <Check size={10} />
                  <span>Apply JSON</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <aside className="studio-panel" style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {/* Top 3-Way Layout Mode Segmented Switch */}
      <div style={{
        padding: '7px 8px 5px 8px',
        borderBottom: '1px solid var(--border-subtle)',
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: '5px'
      }}>
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: '3px',
          padding: '2px',
          borderRadius: 'var(--radius-md)',
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)'
        }}>
          {[
            { id: 'standard', label: 'Standard' },
            { id: 'dynamic_grid', label: 'Dynamic Grid' },
            { id: 'ai_director', label: 'AI Director' }
          ].map((m) => {
            const isSel = layoutMode === m.id;
            const isGold = isSel && m.id !== 'standard';
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => handleLayoutModeSwitch(m.id)}
                style={{
                  padding: '5px 4px',
                  fontSize: '10px',
                  fontWeight: isSel ? '700' : '600',
                  borderRadius: 'calc(var(--radius-md) - 2px)',
                  border: 'none',
                  cursor: 'pointer',
                  background: isGold ? '#F3D06B' : isSel ? 'var(--accent-primary)' : 'transparent',
                  color: isGold ? '#0B0D12' : isSel ? '#FFFFFF' : 'var(--text-secondary)',
                  whiteSpace: 'nowrap'
                }}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        {/* 5-Tab Sub-Navigator */}
        <div className="segmented-control" style={{ width: '100%', display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '2px' }}>
          <button
            onClick={() => setActiveTab('presets')}
            className={`segmented-control-item ${activeTab === 'presets' ? 'active' : ''}`}
            title="Style Presets"
            style={{ padding: '6px 2px', fontSize: '10.5px' }}
          >
            <Sparkles size={11} />
            <span>Presets</span>
          </button>

          <button
            onClick={() => setActiveTab('typography')}
            className={`segmented-control-item ${activeTab === 'typography' ? 'active' : ''}`}
            title="Typography Settings"
            style={{ padding: '6px 2px', fontSize: '10.5px' }}
          >
            <Type size={11} />
            <span>Type</span>
          </button>

          <button
            onClick={() => setActiveTab('colors')}
            className={`segmented-control-item ${activeTab === 'colors' ? 'active' : ''}`}
            title="Colors & Effects"
            style={{ padding: '6px 2px', fontSize: '10.5px' }}
          >
            <Palette size={11} />
            <span>Styles</span>
          </button>

          <button
            onClick={() => setActiveTab('animation')}
            className={`segmented-control-item ${activeTab === 'animation' ? 'active' : ''}`}
            title="Motion & Layout"
            style={{ padding: '6px 2px', fontSize: '10.5px' }}
          >
            <Zap size={11} />
            <span>Motion</span>
          </button>

          <button
            onClick={() => setActiveTab('ai_effects')}
            className={`segmented-control-item ${activeTab === 'ai_effects' ? 'active' : ''}`}
            title="AI Viral Emojis & Keyword Emphasis"
            style={{ padding: '6px 2px', fontSize: '10.5px' }}
          >
            <Wand2 size={11} />
            <span>AI Viral</span>
          </button>
        </div>
      </div>

      {/* Tab Content Body */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '12px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {/* =========================================================================
            TAB 1: PRESETS
           ========================================================================= */}
        {activeTab === 'presets' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {layoutMode === 'ai_director' && renderAiDirectorStudio()}

            {layoutMode === 'dynamic_grid' && (
              <div style={{
                padding: '8px 10px',
                borderRadius: 'var(--radius-md)',
                border: '1px solid rgba(243, 208, 107, 0.35)',
                background: 'rgba(243, 208, 107, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '6px'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <LayoutGrid size={12} color="#F3D06B" />
                  <span style={{ fontSize: '10.5px', fontWeight: '700', color: '#F3D06B' }}>
                    {TEMPLATE_LABELS[style.gridTemplate]?.label || 'Dynamic Grid'} · Seed #{style.gridSeed ?? 42}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '4px' }}>
                  <button
                    type="button"
                    onClick={() => shuffleGlobalGridSeed()}
                    className="btn-ghost"
                    style={{ padding: '3px 6px', fontSize: '9.5px', color: '#F3D06B' }}
                    title="Shuffle grid seed"
                  >
                    <Shuffle size={10} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('animation')}
                    style={{
                      padding: '3px 8px',
                      fontSize: '9.5px',
                      fontWeight: '700',
                      borderRadius: '4px',
                      border: 'none',
                      background: '#F3D06B',
                      color: '#0B0D12',
                      cursor: 'pointer'
                    }}
                  >
                    Grid Controls
                  </button>
                </div>
              </div>
            )}

            {/* Custom Preset Creator & Actions Bar */}
            <div style={{
              padding: '9px 10px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-surface)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                <span style={{ fontSize: '10px', fontWeight: '700', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  My Custom Presets ({(customPresets || []).length})
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <button
                    type="button"
                    onClick={() => importPresetsInputRef.current?.click()}
                    className="btn-ghost"
                    style={{ padding: '3px 6px', fontSize: '9.5px', color: 'var(--text-secondary)' }}
                    title="Import custom presets JSON"
                  >
                    <Upload size={10} />
                    <span>Import</span>
                  </button>
                  {(customPresets || []).length > 0 && (
                    <button
                      type="button"
                      onClick={() => exportCustomPresets()}
                      className="btn-ghost"
                      style={{ padding: '3px 6px', fontSize: '9.5px', color: 'var(--text-secondary)' }}
                      title="Export all custom presets to JSON"
                    >
                      <Download size={10} />
                      <span>Export</span>
                    </button>
                  )}
                  <input
                    ref={importPresetsInputRef}
                    type="file"
                    accept="application/json,.json"
                    style={{ display: 'none' }}
                    onChange={handleImportPresetsFile}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '5px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setIsCreatingPreset(!isCreatingPreset);
                    if (!isCreatingPreset && !newPresetName) {
                      setNewPresetName(`${style.fontFamily || 'Custom'} Style`);
                    }
                  }}
                  className="btn-primary"
                  style={{ flex: 1, justifyContent: 'center', padding: '6px 8px', fontSize: '11px', gap: '5px' }}
                  title="Save current editor font, spacing, placement, colors, pill & animation as a reusable preset"
                >
                  <BookmarkPlus size={12} />
                  <span>{isCreatingPreset ? 'Cancel' : 'Save Current Style'}</span>
                </button>

                {activeCustomPreset && !isCreatingPreset && (
                  <button
                    type="button"
                    onClick={() => updateCustomPreset(activeCustomPreset.id, { style })}
                    className="btn-secondary"
                    style={{ padding: '6px 9px', fontSize: '10.5px', gap: '4px' }}
                    title={`Overwrite "${activeCustomPreset.name}" with current style settings`}
                  >
                    <Save size={11} />
                    <span>Update</span>
                  </button>
                )}
              </div>

              {isCreatingPreset && (
                <form onSubmit={handleSaveNewPreset} style={{ display: 'flex', flexDirection: 'column', gap: '6px', paddingTop: '4px', borderTop: '1px solid var(--border-subtle)' }}>
                  <input
                    type="text"
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    placeholder="Preset name (e.g. Alphabet Soup Viral)"
                    autoFocus
                    style={{
                      width: '100%',
                      padding: '6px 8px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-hover)',
                      background: 'var(--bg-panel)',
                      color: 'var(--text-primary)',
                      fontSize: '11.5px',
                      outline: 'none'
                    }}
                  />
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: '5px' }}>
                    <input
                      type="text"
                      value={newPresetDesc}
                      onChange={(e) => setNewPresetDesc(e.target.value)}
                      placeholder="Short description (optional)"
                      style={{
                        width: '100%',
                        padding: '5px 8px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-subtle)',
                        background: 'var(--bg-panel)',
                        color: 'var(--text-primary)',
                        fontSize: '10.5px',
                        outline: 'none'
                      }}
                    />
                    <input
                      type="text"
                      value={newPresetBadge}
                      onChange={(e) => setNewPresetBadge(e.target.value.slice(0, 14))}
                      placeholder="Badge"
                      style={{
                        width: '100%',
                        padding: '5px 7px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-subtle)',
                        background: 'var(--bg-panel)',
                        color: 'var(--text-primary)',
                        fontSize: '10px',
                        textTransform: 'uppercase',
                        outline: 'none'
                      }}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '9.5px', color: 'var(--text-tertiary)' }}>
                    <span>Captures {style.fontFamily} • {style.fontSize}px • Y:{style.positionY}%</span>
                    <button
                      type="submit"
                      disabled={!newPresetName.trim()}
                      className="btn-primary"
                      style={{ padding: '4px 10px', fontSize: '10.5px', opacity: !newPresetName.trim() ? 0.5 : 1 }}
                    >
                      <Check size={11} />
                      <span>Save Preset</span>
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Saved Custom Presets List */}
            {(customPresets || []).length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                {customPresets.map((preset) => {
                  const isSelected = activePresetId === preset.id;
                  const isRenaming = renamingPresetId === preset.id;

                  return (
                    <div
                      key={preset.id}
                      onClick={() => !isRenaming && applyPreset(preset.id)}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-md)',
                        cursor: isRenaming ? 'default' : 'pointer',
                        border: isSelected ? '1.5px solid var(--accent-primary)' : '1px solid var(--border-subtle)',
                        background: isSelected ? 'var(--bg-active)' : 'var(--bg-panel)',
                        boxShadow: isSelected ? '0 1px 4px rgba(0, 0, 0, 0.1)' : 'var(--shadow-subtle)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        transition: 'all var(--transition-fast)'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                        {isRenaming ? (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            style={{ display: 'flex', alignItems: 'center', gap: '4px', flex: 1 }}
                          >
                            <input
                              type="text"
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleCommitPresetRename(preset.id);
                                if (e.key === 'Escape') {
                                  setRenamingPresetId(null);
                                  setRenameDraft('');
                                }
                              }}
                              autoFocus
                              style={{
                                flex: 1,
                                padding: '3px 6px',
                                fontSize: '11.5px',
                                borderRadius: '4px',
                                border: '1px solid var(--accent-primary)',
                                background: 'var(--bg-surface)',
                                color: 'var(--text-primary)',
                                outline: 'none'
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => handleCommitPresetRename(preset.id)}
                              className="btn-primary"
                              style={{ padding: '3px 6px', fontSize: '10px' }}
                            >
                              <Check size={10} />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingPresetId(null);
                                setRenameDraft('');
                              }}
                              className="btn-ghost"
                              style={{ padding: '3px' }}
                            >
                              <X size={10} />
                            </button>
                          </div>
                        ) : (
                          <>
                            <span style={{ fontSize: '12px', fontWeight: isSelected ? '700' : '600', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {preset.name}
                            </span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '3px', flexShrink: 0 }} onClick={(e) => e.stopPropagation()}>
                              <span style={{
                                fontSize: '8px',
                                fontWeight: '700',
                                padding: '1px 5px',
                                borderRadius: '3px',
                                background: isSelected ? 'var(--accent-primary)' : 'rgba(168, 85, 247, 0.14)',
                                color: isSelected ? '#FFFFFF' : '#A855F7',
                                border: isSelected ? 'none' : '1px solid rgba(168, 85, 247, 0.3)'
                              }}>
                                {preset.badge || 'CUSTOM'}
                              </span>
                              <button
                                type="button"
                                onClick={() => updateCustomPreset(preset.id, { style })}
                                className="btn-ghost"
                                style={{ padding: '3px', color: 'var(--text-tertiary)' }}
                                title="Update this preset with current editor style"
                              >
                                <Save size={10} />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingPresetId(preset.id);
                                  setRenameDraft(preset.name);
                                }}
                                className="btn-ghost"
                                style={{ padding: '3px', color: 'var(--text-tertiary)' }}
                                title="Rename preset"
                              >
                                <Edit3 size={10} />
                              </button>
                              <button
                                type="button"
                                onClick={() => duplicateCustomPreset(preset.id)}
                                className="btn-ghost"
                                style={{ padding: '3px', color: 'var(--text-tertiary)' }}
                                title="Duplicate preset"
                              >
                                <Copy size={10} />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteCustomPreset(preset.id)}
                                className="btn-ghost"
                                style={{ padding: '3px', color: 'var(--system-error)' }}
                                title="Delete custom preset"
                              >
                                <Trash2 size={10} />
                              </button>
                            </div>
                          </>
                        )}
                      </div>

                      {/* Visual Style Mini Preview */}
                      <div style={{
                        padding: '10px 10px',
                        borderRadius: 'var(--radius-sm)',
                        backgroundColor: '#0A0B0F',
                        display: 'flex',
                        justifyContent: 'center',
                        alignItems: 'center',
                        overflow: 'hidden'
                      }}>
                        <div style={{
                          padding: preset.style.backgroundEnabled ? '5px 12px' : '2px 4px',
                          borderRadius: preset.style.backgroundEnabled ? `${Math.min(14, preset.style.borderRadius || 10)}px` : '0px',
                          backgroundColor: (preset.style.backgroundEnabled && preset.style.backgroundColor !== 'transparent')
                            ? colorWithOpacity(preset.style.backgroundColor, preset.style.backgroundOpacity ?? 85)
                            : 'transparent',
                          border: (preset.style.backgroundEnabled && preset.style.backgroundBorderEnabled)
                            ? `1px solid ${preset.style.backgroundBorderColor || 'rgba(255,255,255,0.18)'}`
                            : 'none',
                          textAlign: preset.style.textAlign || 'center',
                          fontFamily: `"${preset.style.fontFamily}", sans-serif`,
                          fontSize: '15px',
                          fontWeight: preset.style.fontWeight,
                          fontStyle: preset.style.fontStyle || 'normal',
                          textTransform: preset.style.textTransform,
                          letterSpacing: `${preset.style.letterSpacing ?? 0}px`,
                          lineHeight: preset.style.lineHeight || 1.15,
                          textShadow: preset.style.shadowEnabled
                            ? `0 2px ${Math.max(4, Math.round((preset.style.shadowBlur || 8) / 2))}px ${preset.style.shadowColor || 'rgba(0,0,0,0.6)'}`
                            : 'none'
                        }}>
                          <span style={{
                            color: preset.style.primaryColor,
                            opacity: (preset.style.inactiveOpacity ?? 100) / 100,
                            WebkitTextStroke: (preset.style.strokeEnabled && preset.style.strokeWidth)
                              ? `${(preset.style.strokeWidth / 2)}px ${preset.style.strokeColor}`
                              : 'none',
                            paintOrder: 'stroke fill'
                          }}>
                            Caption{' '}
                          </span>
                          <span style={{
                            color: preset.style.activeHighlightEnabled !== false ? preset.style.activeColor : preset.style.primaryColor,
                            WebkitTextStroke: (preset.style.strokeEnabled && preset.style.strokeWidth)
                              ? `${(preset.style.strokeWidth / 2)}px ${preset.style.strokeColor}`
                              : 'none',
                            paintOrder: 'stroke fill'
                          }}>
                            Style
                          </span>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', fontSize: '9.5px', color: 'var(--text-tertiary)' }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {preset.description || `${preset.style.fontFamily} • ${preset.style.fontSize}px`}
                        </span>
                        <span style={{ flexShrink: 0, fontFamily: 'SF Mono, monospace', opacity: 0.8 }}>
                          {preset.style.fontFamily}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', marginTop: '2px' }}>
              <span style={{ fontSize: '10px', fontWeight: '600', color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Built-in Styles ({filteredBuiltInPresets.length})
              </span>
            </div>

            {/* Preset Category Filter Pills */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '3px' }}>
              {[
                { id: 'all', label: 'All' },
                { id: 'classic', label: 'Classic' },
                { id: 'dynamic_grid', label: 'Motion Grid' },
                { id: 'ai_director', label: 'AI Director' }
              ].map((pf) => {
                const isSel = presetFilter === pf.id;
                const isGold = isSel && (pf.id === 'dynamic_grid' || pf.id === 'ai_director');
                return (
                  <button
                    key={pf.id}
                    type="button"
                    onClick={() => setPresetFilter(pf.id)}
                    style={{
                      padding: '4px 3px',
                      fontSize: '9.5px',
                      fontWeight: isSel ? '700' : '500',
                      borderRadius: '4px',
                      border: isSel ? (isGold ? '1px solid #F3D06B' : '1px solid var(--accent-primary)') : '1px solid var(--border-subtle)',
                      background: isGold ? '#F3D06B' : isSel ? 'var(--accent-primary)' : 'var(--bg-surface)',
                      color: isGold ? '#0B0D12' : isSel ? '#FFFFFF' : 'var(--text-secondary)',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis'
                    }}
                  >
                    {pf.label}
                  </button>
                );
              })}
            </div>

            {filteredBuiltInPresets.map((preset) => {
              const isSelected = activePresetId === preset.id;
              const isDirectorPreset = preset?.style?.layoutMode === 'ai_director' || preset?.style?.layoutMode === 'dynamic_grid';

              return (
                <div
                  key={preset.id}
                  onClick={() => applyPreset(preset.id)}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-md)',
                    cursor: 'pointer',
                    border: isSelected ? '1.5px solid var(--border-hover)' : '1px solid var(--border-subtle)',
                    background: isSelected ? 'var(--bg-active)' : 'var(--bg-panel)',
                    boxShadow: isSelected ? '0 1px 3px rgba(0, 0, 0, 0.08)' : 'var(--shadow-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                    transition: 'all var(--transition-fast)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '12px', fontWeight: isSelected ? '700' : '600', color: 'var(--text-primary)' }}>
                      {preset.name}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          duplicateCustomPreset(preset.id);
                        }}
                        className="btn-ghost"
                        style={{ padding: '2px 4px', color: 'var(--text-tertiary)' }}
                        title={`Duplicate "${preset.name}" into My Custom Presets`}
                      >
                        <Copy size={10} />
                      </button>
                      <span style={{
                        fontSize: '8px',
                        fontWeight: '700',
                        padding: '1px 5px',
                        borderRadius: '3px',
                        background: isSelected ? (isDirectorPreset ? '#F3D06B' : 'var(--accent-primary)') : 'var(--bg-surface)',
                        color: isSelected ? (isDirectorPreset ? '#0B0D12' : '#FFFFFF') : (isDirectorPreset ? '#F3D06B' : 'var(--text-secondary)'),
                        border: isSelected ? 'none' : (isDirectorPreset ? '1px solid rgba(243, 208, 107, 0.35)' : '1px solid var(--border-subtle)')
                      }}>
                        {preset.badge}
                      </span>
                    </div>
                  </div>

                  {/* Visual Style Mini Preview */}
                  <div style={{
                    padding: '10px 10px',
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: '#0A0B0F',
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                    overflow: 'hidden'
                  }}>
                    <div style={{
                      padding: preset.style.backgroundEnabled ? '5px 12px' : '2px 4px',
                      borderRadius: preset.style.backgroundEnabled ? `${Math.min(14, preset.style.borderRadius || 10)}px` : '0px',
                      backgroundColor: (preset.style.backgroundEnabled && preset.style.backgroundColor !== 'transparent')
                        ? colorWithOpacity(preset.style.backgroundColor, preset.style.backgroundOpacity ?? 85)
                        : 'transparent',
                      border: (preset.style.backgroundEnabled && preset.style.backgroundBorderEnabled)
                        ? `1px solid ${preset.style.backgroundBorderColor || 'rgba(255,255,255,0.18)'}`
                        : 'none',
                      textAlign: preset.style.textAlign || 'center',
                      fontFamily: `"${preset.style.fontFamily}", sans-serif`,
                      fontSize: '15px',
                      fontWeight: preset.style.fontWeight,
                      fontStyle: preset.style.fontStyle || 'normal',
                      textTransform: preset.style.textTransform,
                      letterSpacing: `${preset.style.letterSpacing ?? 0}px`,
                      lineHeight: preset.style.lineHeight || 1.15,
                      textShadow: preset.style.shadowEnabled
                        ? `0 2px ${Math.max(4, Math.round((preset.style.shadowBlur || 8) / 2))}px ${preset.style.shadowColor || 'rgba(0,0,0,0.6)'}`
                        : 'none'
                    }}>
                      <span style={{
                        color: preset.style.primaryColor,
                        opacity: (preset.style.inactiveOpacity ?? 100) / 100,
                        WebkitTextStroke: (preset.style.strokeEnabled && preset.style.strokeWidth)
                          ? `${(preset.style.strokeWidth / 2)}px ${preset.style.strokeColor}`
                          : 'none',
                        paintOrder: 'stroke fill'
                      }}>
                        Caption{' '}
                      </span>
                      <span style={{
                        color: preset.style.activeHighlightEnabled !== false ? preset.style.activeColor : preset.style.primaryColor,
                        WebkitTextStroke: (preset.style.strokeEnabled && preset.style.strokeWidth)
                          ? `${(preset.style.strokeWidth / 2)}px ${preset.style.strokeColor}`
                          : 'none',
                        paintOrder: 'stroke fill'
                      }}>
                        Style
                      </span>
                    </div>
                  </div>

                  <span style={{ fontSize: '10px', color: 'var(--text-tertiary)', lineHeight: '1.3' }}>
                    {preset.description}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* =========================================================================
            TAB 2: TYPOGRAPHY
           ========================================================================= */}
        {activeTab === 'typography' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* Font Family Selection */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                <span style={{ fontSize: '10px', fontWeight: '600', color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Font Family ({filteredFonts.length}/{fontLibraryCounts?.total || FONTS.length})
                </span>
                <button
                  type="button"
                  onClick={handleSyncFonts}
                  disabled={fontLibraryLoading}
                  title="Rescan Adobe Creative Cloud & Windows PC fonts"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '3px 7px',
                    borderRadius: '4px',
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-surface)',
                    color: 'var(--text-secondary)',
                    fontSize: '9.5px',
                    fontWeight: '600',
                    cursor: fontLibraryLoading ? 'wait' : 'pointer'
                  }}
                >
                  <RefreshCw size={10} className={fontLibraryLoading ? 'spin' : ''} />
                  <span>{fontLibraryLoading ? 'Syncing...' : 'Sync Adobe CC & PC'}</span>
                </button>
              </div>

              {/* Category Filter Pills */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '3px' }}>
                {[
                  { id: 'all', label: `All (${fontLibraryCounts?.total || FONTS.length})` },
                  { id: 'builtin', label: `Studio (${fontLibraryCounts?.builtin || 7})` },
                  { id: 'adobe_cc', label: `Adobe (${fontLibraryCounts?.adobe_cc || 0})` },
                  { id: 'pc_system', label: `PC (${fontLibraryCounts?.pc_system || 0})` }
                ].map((cat) => {
                  const active = fontSourceFilter === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setFontSourceFilter(cat.id)}
                      style={{
                        padding: '4px 3px',
                        fontSize: '9.5px',
                        fontWeight: active ? '700' : '500',
                        borderRadius: '4px',
                        border: active ? '1px solid var(--accent-primary)' : '1px solid var(--border-subtle)',
                        background: active ? 'var(--accent-primary)' : 'var(--bg-surface)',
                        color: active ? '#FFFFFF' : 'var(--text-secondary)',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>

              {/* Search Input */}
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <Search size={12} style={{ position: 'absolute', left: '8px', color: 'var(--text-tertiary)', pointerEvents: 'none' }} />
                <input
                  type="text"
                  value={fontSearchQuery}
                  onChange={(e) => setFontSearchQuery(e.target.value)}
                  placeholder="Search Adobe CC & PC fonts..."
                  style={{
                    width: '100%',
                    padding: '6px 8px 6px 26px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-surface)',
                    color: 'var(--text-primary)',
                    fontSize: '11px',
                    outline: 'none'
                  }}
                />
              </div>

              {/* Scrollable Font List */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', maxHeight: '260px', overflowY: 'auto', paddingRight: '2px' }}>
                {filteredFonts.length === 0 ? (
                  <div style={{ padding: '14px 8px', textAlign: 'center', fontSize: '11px', color: 'var(--text-tertiary)' }}>
                    No fonts match &ldquo;{fontSearchQuery}&rdquo;
                  </div>
                ) : (
                  filteredFonts.map((f) => {
                    const fontVal = f.value || f.name;
                    const isSelected = style.fontFamily === fontVal;
                    const src = f.source || 'builtin';
                    const weightCount = Array.isArray(f.weights) ? f.weights.length : 1;
                    const badgeStyle = src === 'adobe_cc'
                      ? { color: '#F43F5E', background: 'rgba(244, 63, 94, 0.12)' }
                      : src === 'pc_system'
                        ? { color: '#38BDF8', background: 'rgba(56, 189, 248, 0.12)' }
                        : {
                            color: isSelected ? 'var(--text-primary)' : 'var(--text-tertiary)',
                            background: isSelected ? 'var(--bg-surface-elevated)' : 'transparent'
                          };

                    return (
                      <button
                        key={`${src}-${fontVal}`}
                        type="button"
                        onClick={() => {
                          ensureFontLoaded(fontVal, style?.fontWeight || '900', style?.fontStyle || 'normal').catch(() => {});
                          handleStyleChange('fontFamily', fontVal);
                        }}
                        style={{
                          padding: '7px 10px',
                          borderRadius: 'var(--radius-sm)',
                          border: isSelected ? '1.5px solid var(--border-hover)' : '1px solid var(--border-subtle)',
                          background: isSelected ? 'var(--bg-active)' : 'var(--bg-panel)',
                          boxShadow: isSelected ? '0 1px 3px rgba(0, 0, 0, 0.08)' : 'none',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '6px',
                          textAlign: 'left',
                          transition: 'all var(--transition-fast)'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                          <span style={{ 
                            fontFamily: `"${fontVal}", sans-serif`, 
                            fontSize: '13px', 
                            fontWeight: '700',
                            color: 'var(--text-primary)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}>
                            {f.name}
                          </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                          <span style={{ fontSize: '8.5px', color: 'var(--text-tertiary)' }}>
                            {f.is_variable ? 'Var' : `${weightCount}w`}
                          </span>
                          <span style={{ 
                            fontSize: '8px', 
                            fontWeight: '700',
                            color: badgeStyle.color,
                            background: badgeStyle.background,
                            padding: '1px 5px',
                            borderRadius: '3px'
                          }}>{f.badge || (src === 'adobe_cc' ? 'ADOBE CC' : src === 'pc_system' ? 'PC FONT' : 'STUDIO')}</span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Font Weight & Style Row */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span style={{ fontSize: '10px', fontWeight: '600', color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Weight & Formatting
              </span>
              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                {FONT_WEIGHTS.map((w) => {
                  const isWeightActive = style.fontWeight === w.value;
                  return (
                    <button
                      key={w.value}
                      onClick={() => handleStyleChange('fontWeight', w.value)}
                      style={{
                        flex: 1,
                        padding: '6px 4px',
                        fontSize: '11px',
                        fontWeight: isWeightActive ? '700' : '500',
                        borderRadius: 'var(--radius-sm)',
                        background: isWeightActive ? 'var(--accent-primary)' : 'var(--bg-surface)',
                        color: isWeightActive ? '#FFFFFF' : 'var(--text-secondary)',
                        border: isWeightActive ? '1px solid var(--accent-primary)' : '1px solid var(--border-subtle)',
                        boxShadow: isWeightActive ? '0 1px 3px rgba(0, 0, 0, 0.15)' : 'none',
                        cursor: 'pointer',
                        transition: 'all var(--transition-fast)'
                      }}
                    >
                      {w.label}
                    </button>
                  );
                })}
              </div>

              {/* Text Alignment & Case */}
              <div style={{ display: 'flex', gap: '4px', marginTop: '2px' }}>
                {/* Alignment */}
                <div className="segmented-control" style={{ flex: 1 }}>
                  <button
                    onClick={() => handleStyleChange('textAlign', 'left')}
                    className={`segmented-control-item ${style.textAlign === 'left' ? 'active' : ''}`}
                    style={{ flex: 1 }}
                    title="Align Left"
                  >
                    <AlignLeft size={12} />
                  </button>
                  <button
                    onClick={() => handleStyleChange('textAlign', 'center')}
                    className={`segmented-control-item ${style.textAlign === 'center' ? 'active' : ''}`}
                    style={{ flex: 1 }}
                    title="Align Center"
                  >
                    <AlignCenter size={12} />
                  </button>
                  <button
                    onClick={() => handleStyleChange('textAlign', 'right')}
                    className={`segmented-control-item ${style.textAlign === 'right' ? 'active' : ''}`}
                    style={{ flex: 1 }}
                    title="Align Right"
                  >
                    <AlignRight size={12} />
                  </button>
                </div>

                {/* Case */}
                <div className="segmented-control" style={{ flex: 1 }}>
                  <button
                    onClick={() => handleStyleChange('textTransform', 'uppercase')}
                    className={`segmented-control-item ${style.textTransform === 'uppercase' ? 'active' : ''}`}
                    style={{ flex: 1, fontSize: '10px', fontWeight: '700' }}
                    title="UPPERCASE"
                  >
                    AA
                  </button>
                  <button
                    onClick={() => handleStyleChange('textTransform', 'capitalize')}
                    className={`segmented-control-item ${style.textTransform === 'capitalize' ? 'active' : ''}`}
                    style={{ flex: 1, fontSize: '10px' }}
                    title="Capitalize Words"
                  >
                    Aa
                  </button>
                  <button
                    onClick={() => handleStyleChange('textTransform', 'none')}
                    className={`segmented-control-item ${style.textTransform === 'none' ? 'active' : ''}`}
                    style={{ flex: 1, fontSize: '10px' }}
                    title="As Typed"
                  >
                    aa
                  </button>
                </div>

                {/* Italic */}
                <button
                  onClick={() => handleStyleChange('fontStyle', style.fontStyle === 'italic' ? 'normal' : 'italic')}
                  className="btn-secondary"
                  style={{
                    padding: '4px 8px',
                    background: style.fontStyle === 'italic' ? 'var(--bg-active)' : 'var(--btn-secondary-bg)',
                    borderColor: style.fontStyle === 'italic' ? 'var(--border-hover)' : 'var(--border-subtle)',
                    color: style.fontStyle === 'italic' ? 'var(--text-primary)' : 'var(--text-secondary)'
                  }}
                  title="Italic Toggle"
                >
                  <Italic size={12} />
                </button>
              </div>
            </div>

            {/* Font Size Slider */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Font Size</span>
                <span style={{ fontSize: '11px', fontFamily: 'SF Mono, monospace', color: 'var(--text-primary)' }}>{style.fontSize}px</span>
              </div>
              <input
                type="range"
                min={18}
                max={90}
                value={style.fontSize}
                onChange={(e) => handleStyleChange('fontSize', parseInt(e.target.value))}
              />
            </div>

            {/* Word Spacing & Letter Spacing */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>Word Spacing</span>
                  <span style={{ fontSize: '10px', fontFamily: 'SF Mono, monospace', color: 'var(--text-tertiary)' }}>{style.wordSpacing ?? 8}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={36}
                  step={1}
                  value={style.wordSpacing ?? 8}
                  onChange={(e) => handleStyleChange('wordSpacing', parseInt(e.target.value))}
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>Letter Spacing</span>
                  <span style={{ fontSize: '10px', fontFamily: 'SF Mono, monospace', color: 'var(--text-tertiary)' }}>{style.letterSpacing ?? 0}px</span>
                </div>
                <input
                  type="range"
                  min={-3}
                  max={12}
                  step={0.1}
                  value={style.letterSpacing ?? 0}
                  onChange={(e) => handleStyleChange('letterSpacing', parseFloat(e.target.value))}
                />
              </div>
            </div>

            {/* Line Height */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>Line Height (Leading)</span>
                <span style={{ fontSize: '10px', fontFamily: 'SF Mono, monospace', color: 'var(--text-tertiary)' }}>{style.lineHeight ?? 1.05}x</span>
              </div>
              <input
                type="range"
                min={0.85}
                max={1.8}
                step={0.05}
                value={style.lineHeight ?? 1.05}
                onChange={(e) => handleStyleChange('lineHeight', parseFloat(e.target.value))}
              />
            </div>

            {/* Max Words Per Segment */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Words Per Screen</span>
                <span style={{ fontSize: '11px', fontFamily: 'SF Mono, monospace', color: 'var(--text-primary)' }}>{style.maxWordsPerSegment || 3}</span>
              </div>
              <input
                type="range"
                min={1}
                max={8}
                value={style.maxWordsPerSegment || 3}
                onChange={(e) => handleStyleChange('maxWordsPerSegment', parseInt(e.target.value))}
              />
            </div>

            {/* Quick Clean Action: Strip Punctuation */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '9px 12px',
              background: 'rgba(255, 255, 255, 0.03)',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-subtle)',
              marginTop: '4px'
            }}>
              <div>
                <div style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>
                  Strip Punctuation
                </div>
                <div style={{ fontSize: '10px', color: 'var(--text-tertiary)' }}>
                  Remove commas, periods, & quotes
                </div>
              </div>
              <button
                type="button"
                onClick={stripAllPunctuation}
                className="btn-secondary"
                style={{ fontSize: '11px', padding: '5px 10px', color: 'var(--accent-primary)', borderColor: 'var(--border-subtle)' }}
                title="Remove all punctuation marks from existing captions"
              >
                Clean Text
              </button>
            </div>
          </div>
        )}

        {/* =========================================================================
            TAB 3: COLORS & EFFECTS
           ========================================================================= */}
        {activeTab === 'colors' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* Base Colors */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span style={{ fontSize: '10px', fontWeight: '600', color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Text Colors
              </span>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                {/* Primary Color */}
                <div style={{
                  padding: '8px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between'
                }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <span style={{ fontSize: '10px', color: 'var(--text-tertiary)' }}>Primary</span>
                    <span style={{ fontSize: '11px', fontFamily: 'SF Mono, monospace', color: 'var(--text-primary)' }}>{style.primaryColor}</span>
                  </div>
                  <input
                    type="color"
                    value={style.primaryColor}
                    onChange={(e) => handleStyleChange('primaryColor', e.target.value)}
                    style={{ width: '26px', height: '26px', border: 'none', borderRadius: '4px', cursor: 'pointer', background: 'none' }}
                  />
                </div>

                {/* Highlight Active Word Color */}
                <div style={{
                  padding: '8px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  opacity: style.activeHighlightEnabled !== false ? 1 : 0.6
                }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <input
                        type="checkbox"
                        checked={style.activeHighlightEnabled !== false}
                        onChange={(e) => handleStyleChange('activeHighlightEnabled', e.target.checked)}
                        style={{ width: '12px', height: '12px', cursor: 'pointer', accentColor: 'var(--accent-primary)' }}
                        title="Toggle Spoken Word Karaoke Highlight"
                      />
                      <span style={{ fontSize: '10px', color: 'var(--text-tertiary)' }}>Active Word</span>
                    </div>
                    <span style={{ fontSize: '11px', fontFamily: 'SF Mono, monospace', color: 'var(--text-primary)' }}>
                      {style.activeHighlightEnabled !== false ? style.activeColor : 'Off'}
                    </span>
                  </div>
                  <input
                    type="color"
                    value={style.activeColor || '#FFE600'}
                    disabled={style.activeHighlightEnabled === false}
                    onChange={(e) => handleStyleChange('activeColor', e.target.value)}
                    style={{ width: '26px', height: '26px', border: 'none', borderRadius: '4px', cursor: style.activeHighlightEnabled === false ? 'not-allowed' : 'pointer', background: 'none' }}
                  />
                </div>
              </div>
            </div>

            {/* Inactive Word Opacity (Luxury / Apple Spotlight) */}
            <div style={{
              padding: '10px',
              borderRadius: 'var(--radius-md)',
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>
                  Inactive Word Opacity
                </span>
                <span style={{ fontSize: '10px', fontFamily: 'SF Mono, monospace', color: 'var(--text-tertiary)' }}>
                  {style.inactiveOpacity ?? 100}%
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input
                  type="range"
                  min={15}
                  max={100}
                  step={5}
                  value={style.inactiveOpacity ?? 100}
                  onChange={(e) => handleStyleChange('inactiveOpacity', parseInt(e.target.value, 10))}
                  style={{ flex: 1 }}
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '4px' }}>
                {[
                  { val: 35, label: '35% Ghost' },
                  { val: 50, label: '50% Dim' },
                  { val: 100, label: '100% Solid' }
                ].map((opt) => {
                  const isSel = Math.round(style.inactiveOpacity ?? 100) === opt.val;
                  return (
                    <button
                      key={opt.val}
                      type="button"
                      onClick={() => handleStyleChange('inactiveOpacity', opt.val)}
                      className="btn-secondary"
                      style={{
                        padding: '3px 4px',
                        fontSize: '9.5px',
                        fontWeight: isSel ? '700' : '500',
                        background: isSel ? 'var(--accent-blue-subtle)' : 'transparent',
                        borderColor: isSel ? 'var(--accent-primary)' : 'var(--border-subtle)',
                        color: isSel ? 'var(--accent-primary)' : 'var(--text-secondary)'
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Stroke Outline */}
            <div style={{
              padding: '10px',
              borderRadius: 'var(--radius-md)',
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>Stroke Outline</span>
                <input
                  type="color"
                  value={style.strokeColor || '#000000'}
                  onChange={(e) => handleStyleChange('strokeColor', e.target.value)}
                  style={{ width: '22px', height: '22px', border: 'none', borderRadius: '4px', cursor: 'pointer', background: 'none' }}
                />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input
                  type="range"
                  min={0}
                  max={16}
                  value={style.strokeWidth ?? 6}
                  onChange={(e) => handleStyleChange('strokeWidth', parseInt(e.target.value))}
                  style={{ flex: 1 }}
                />
                <span style={{ fontSize: '10px', fontFamily: 'SF Mono, monospace', color: 'var(--text-tertiary)', minWidth: '24px' }}>
                  {style.strokeWidth ?? 6}px
                </span>
              </div>
            </div>

            {/* Drop Shadow */}
            <div style={{
              padding: '10px',
              borderRadius: 'var(--radius-md)',
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>Drop Shadow</span>
                <input
                  type="color"
                  value={safeShadowPickerHex}
                  onChange={(e) => updateStyle({ shadowColor: e.target.value, shadowEnabled: true })}
                  style={{ width: '22px', height: '22px', border: 'none', borderRadius: '4px', cursor: 'pointer', background: 'none' }}
                />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input
                  type="range"
                  min={0}
                  max={24}
                  value={style.shadowBlur ?? 8}
                  onChange={(e) => {
                    const val = parseInt(e.target.value, 10);
                    updateStyle({ shadowBlur: val, shadowEnabled: val > 0 || Number(style.shadowOffsetX || 0) !== 0 || Number(style.shadowOffsetY || 0) !== 0 });
                  }}
                  style={{ flex: 1 }}
                />
                <span style={{ fontSize: '10px', fontFamily: 'SF Mono, monospace', color: 'var(--text-tertiary)', minWidth: '24px' }}>
                  {style.shadowBlur ?? 8}px
                </span>
              </div>
            </div>

            {/* Background Pill */}
            <div style={{
              padding: '10px',
              borderRadius: 'var(--radius-md)',
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' }}>Background Pill</span>
                <input
                  type="color"
                  value={!style.backgroundColor || style.backgroundColor === 'transparent' ? '#1c1c1e' : style.backgroundColor}
                  onChange={(e) => enablePillWithColor(e.target.value)}
                  style={{ width: '22px', height: '22px', border: 'none', borderRadius: '4px', cursor: 'pointer', background: 'none' }}
                />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    if (isPillEnabled) {
                      updateStyle({ backgroundEnabled: false, backgroundColor: 'transparent' });
                    } else {
                      enablePillWithColor(style.backgroundColor);
                    }
                  }}
                  className="btn-secondary"
                  style={{
                    flex: 1,
                    padding: '4px 8px',
                    fontSize: '10px',
                    background: isPillEnabled ? 'var(--accent-blue-subtle)' : 'transparent',
                    borderColor: isPillEnabled ? 'var(--accent-primary)' : 'var(--border-subtle)',
                    color: isPillEnabled ? 'var(--accent-primary)' : 'var(--text-secondary)'
                  }}
                >
                  {isPillEnabled ? 'Pill Enabled' : 'Pill Disabled'}
                </button>
              </div>
              {isPillEnabled && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '4px' }}>
                    {[
                      { label: 'Square', val: 0 },
                      { label: 'Soft', val: 14 },
                      { label: 'Rounded', val: 999 }
                    ].map((opt) => {
                      const isSel = opt.val === 0
                        ? currentRadius === 0
                        : opt.val === 999
                          ? currentRadius >= 28
                          : (currentRadius > 0 && currentRadius < 28);
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={(e) => {
                            e.currentTarget.blur();
                            handleStyleChange('borderRadius', opt.val);
                          }}
                          className="btn-secondary"
                          style={{
                            padding: '3px 6px',
                            fontSize: '10px',
                            fontWeight: isSel ? '700' : '500',
                            background: isSel ? 'var(--accent-blue-subtle)' : 'transparent',
                            borderColor: isSel ? 'var(--accent-primary)' : 'var(--border-subtle)',
                            color: isSel ? 'var(--accent-primary)' : 'var(--text-secondary)'
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '10px', color: 'var(--text-tertiary)', minWidth: '40px' }}>Radius</span>
                    <input
                      type="range"
                      min={0}
                      max={40}
                      step={2}
                      value={currentRadius >= 40 ? 40 : currentRadius}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        handleStyleChange('borderRadius', val >= 40 ? 999 : val);
                      }}
                      style={{ flex: 1 }}
                    />
                    <span style={{ fontSize: '10px', fontFamily: 'SF Mono, monospace', color: 'var(--text-tertiary)', minWidth: '30px', textAlign: 'right' }}>
                      {currentRadius >= 40 ? 'Pill' : `${currentRadius}px`}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '10px', color: 'var(--text-tertiary)', minWidth: '40px' }}>Opacity</span>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={2}
                      value={Math.round(style.backgroundOpacity ?? 85)}
                      onChange={(e) => handleStyleChange('backgroundOpacity', parseInt(e.target.value, 10))}
                      style={{ flex: 1 }}
                    />
                    <span style={{ fontSize: '10px', fontFamily: 'SF Mono, monospace', color: 'var(--text-tertiary)', minWidth: '30px', textAlign: 'right' }}>
                      {Math.round(style.backgroundOpacity ?? 85)}%
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* =========================================================================
            TAB 4: MOTION & POSITION
           ========================================================================= */}
        {activeTab === 'animation' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {layoutMode === 'ai_director' && renderAiDirectorStudio()}
            {layoutMode === 'dynamic_grid' && renderDynamicGridStudio()}

            {/* Word Animation Mode */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span style={{ fontSize: '10px', fontWeight: '600', color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Word Animation
              </span>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px' }}>
                {[
                  { id: 'pop', label: 'Pop Scale' },
                  { id: 'bounce', label: 'Bounce Up' },
                  { id: 'glow', label: 'Color Glow' },
                  { id: 'fade', label: 'Smooth Fade' },
                  { id: 'none', label: 'Static' }
                ].map((anim) => {
                  const isSelected = style.animationType === anim.id;
                  return (
                    <button
                      key={anim.id}
                      onClick={() => handleStyleChange('animationType', anim.id)}
                      className="segmented-control-item"
                      style={{
                        padding: '6px 8px',
                        fontSize: '11px',
                        fontWeight: isSelected ? '700' : '500',
                        background: isSelected ? 'var(--bg-active)' : 'var(--bg-surface)',
                        color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                        border: isSelected ? '1.5px solid var(--border-hover)' : '1px solid var(--border-subtle)',
                        borderRadius: 'var(--radius-sm)',
                        transition: 'all var(--transition-fast)'
                      }}
                    >
                      {anim.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Vertical Position (Y) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Vertical Position (Y)</span>
                <span style={{ fontSize: '11px', fontFamily: 'SF Mono, monospace', color: 'var(--text-primary)' }}>{Math.round(style.positionY)}%</span>
              </div>
              <input
                type="range"
                min={10}
                max={90}
                value={style.positionY}
                onChange={(e) => handleStyleChange('positionY', parseInt(e.target.value))}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '9px', color: 'var(--text-tertiary)' }}>
                <span>Top (10%)</span>
                <span>Center (50%)</span>
                <span>Bottom (80%)</span>
              </div>
            </div>

            {/* Horizontal Position (X) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Horizontal Position (X)</span>
                <span style={{ fontSize: '11px', fontFamily: 'SF Mono, monospace', color: 'var(--text-primary)' }}>{Math.round(style.positionX)}%</span>
              </div>
              <input
                type="range"
                min={10}
                max={90}
                value={style.positionX}
                onChange={(e) => handleStyleChange('positionX', parseInt(e.target.value))}
              />
            </div>

            {/* Container Max Width */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Container Width</span>
                <span style={{ fontSize: '11px', fontFamily: 'SF Mono, monospace', color: 'var(--text-primary)' }}>{style.containerWidthPercent || 90}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={100}
                value={style.containerWidthPercent || 90}
                onChange={(e) => handleStyleChange('containerWidthPercent', parseInt(e.target.value))}
              />
            </div>
          </div>
        )}

        {/* =========================================================================
            TAB 5: AI VIRAL EFFECTS (AUTO-EMOJI & KEYWORD EMPHASIS)
           ========================================================================= */}
        {activeTab === 'ai_effects' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {/* 1-Click AI Auto-Enhance Banner */}
            <div style={{
              background: 'linear-gradient(135deg, rgba(0, 255, 102, 0.12) 0%, rgba(0, 113, 227, 0.16) 100%)',
              border: '1px solid rgba(0, 255, 102, 0.3)',
              borderRadius: 'var(--radius-md)',
              padding: '12px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Sparkles size={14} color="var(--accent-bright-blue)" />
                <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--text-primary)' }}>
                  AI Instant Viral Enhancer
                </span>
              </div>
              <p style={{ fontSize: '11px', color: 'var(--text-secondary)', lineHeight: '1.4', margin: 0 }}>
                Automatically scans transcript to attach matching kinetic emojis &amp; highlight high-retention hook words.
              </p>
              <button
                onClick={handleRunAIEnhance}
                className="btn-primary"
                style={{
                  width: '100%',
                  padding: '9px 16px',
                  fontSize: '12px',
                  fontWeight: '600',
                  background: 'var(--btn-primary-bg)',
                  color: 'var(--btn-primary-text)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  border: 'none',
                  borderRadius: 'var(--radius-pill)',
                  cursor: 'pointer',
                  boxShadow: 'var(--shadow-subtle)',
                  transition: 'all var(--transition-fast)'
                }}
              >
                {enhancedResult ? (
                  <>
                    <Check size={14} />
                    <span>Enhanced ({enhancedResult.emojiCount} Emojis, {enhancedResult.emphasisCount} Hooks)</span>
                  </>
                ) : (
                  <>
                    <Wand2 size={14} />
                    <span>Auto-Enhance Captions (AI)</span>
                  </>
                )}
              </button>
            </div>

            {/* SECTION: Auto-Emoji & Kinetic Stickers */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', borderTop: '1px solid var(--border-subtle)', paddingTop: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Smile size={13} color="var(--accent-primary)" />
                  <span style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Auto-Emoji Stickers
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(style.autoEmojiEnabled)}
                  onChange={(e) => handleStyleChange('autoEmojiEnabled', e.target.checked)}
                />
              </div>

              {Boolean(style.autoEmojiEnabled) && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingLeft: '4px' }}>
                  {/* Emoji Aesthetic (Apple iOS vs System) */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <span style={{ fontSize: '10.5px', color: 'var(--text-secondary)' }}>Emoji Aesthetic</span>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px' }}>
                      {[
                        { id: 'apple', label: '🍎 Apple (iOS Glossy)' },
                        { id: 'system', label: '🔤 System Font' }
                      ].map((aes) => {
                        const isSelected = (style.emojiStyle || 'apple') === aes.id;
                        return (
                          <button
                            key={aes.id}
                            type="button"
                            onClick={() => handleStyleChange('emojiStyle', aes.id)}
                            className="segmented-control-item"
                            style={{
                              padding: '5px 6px',
                              fontSize: '10.5px',
                              fontWeight: isSelected ? '700' : '500',
                              background: isSelected ? 'var(--bg-active)' : 'var(--bg-surface)',
                              color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                              border: isSelected ? '1.5px solid var(--border-hover)' : '1px solid var(--border-subtle)',
                              borderRadius: 'var(--radius-sm)'
                            }}
                          >
                            {aes.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Emoji Animation Physics */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <span style={{ fontSize: '10.5px', color: 'var(--text-secondary)' }}>Emoji Motion Style</span>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px' }}>
                      {[
                        { id: 'pop', label: '🚀 Pop Scale' },
                        { id: 'bounce', label: '⬆️ Bounce Jump' },
                        { id: 'float', label: '✨ Hover Float' },
                        { id: 'none', label: 'Static' }
                      ].map((anim) => {
                        const isSelected = (style.emojiAnimation || 'pop') === anim.id;
                        return (
                          <button
                            key={anim.id}
                            onClick={() => handleStyleChange('emojiAnimation', anim.id)}
                            className="segmented-control-item"
                            style={{
                              padding: '6px 8px',
                              fontSize: '11px',
                              fontWeight: isSelected ? '700' : '500',
                              background: isSelected ? 'var(--bg-active)' : 'var(--bg-surface)',
                              color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                              border: isSelected ? '1.5px solid var(--border-hover)' : '1px solid var(--border-subtle)',
                              borderRadius: 'var(--radius-sm)'
                            }}
                          >
                            {anim.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Emoji Position */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <span style={{ fontSize: '10.5px', color: 'var(--text-secondary)' }}>Positioning</span>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '4px' }}>
                      {[
                        { id: 'above_word', label: 'Above Word' },
                        { id: 'inline', label: 'Inline' },
                        { id: 'top_center', label: 'Top Center' }
                      ].map((pos) => {
                        const isSelected = (style.emojiPosition || 'above_word') === pos.id;
                        return (
                          <button
                            key={pos.id}
                            onClick={() => handleStyleChange('emojiPosition', pos.id)}
                            className="segmented-control-item"
                            style={{
                              padding: '5px 4px',
                              fontSize: '10.5px',
                              fontWeight: isSelected ? '700' : '500',
                              background: isSelected ? 'var(--bg-active)' : 'var(--bg-surface)',
                              color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                              border: isSelected ? '1.5px solid var(--border-hover)' : '1px solid var(--border-subtle)',
                              borderRadius: 'var(--radius-sm)'
                            }}
                          >
                            {pos.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Emoji Size */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: '10.5px', color: 'var(--text-secondary)' }}>Sticker Size</span>
                      <span style={{ fontSize: '10.5px', fontFamily: 'SF Mono, monospace', color: 'var(--text-primary)' }}>
                        {style.emojiSize || 42}px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={20}
                      max={80}
                      value={style.emojiSize || 42}
                      onChange={(e) => handleStyleChange('emojiSize', parseInt(e.target.value))}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* SECTION: AI Keyword Emphasis */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', borderTop: '1px solid var(--border-subtle)', paddingTop: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Flame size={13} color="var(--text-primary)" />
                  <span style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Smart Keyword Emphasis
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(style.autoEmphasisEnabled)}
                  onChange={(e) => handleStyleChange('autoEmphasisEnabled', e.target.checked)}
                />
              </div>

              {Boolean(style.autoEmphasisEnabled) && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingLeft: '4px' }}>
                  {/* Emphasis Highlight Accent Color */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <span style={{ fontSize: '10.5px', color: 'var(--text-secondary)' }}>Accent Punch Color</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      {[
                        { color: '#00FF66', label: 'Neon Green' },
                        { color: '#FFE600', label: 'Cyber Yellow' },
                        { color: '#FF3B30', label: 'Electric Red' },
                        { color: '#00FFFF', label: 'Cyan Glow' },
                        { color: '#FF9900', label: 'Hot Orange' },
                        { color: '#FF007F', label: 'Punch Pink' },
                        { color: '#FFFFFF', label: 'Crisp White' }
                      ].map((swatch) => (
                        <button
                          key={swatch.color}
                          onClick={() => handleStyleChange('emphasisColor', swatch.color)}
                          style={{
                            width: '22px',
                            height: '22px',
                            borderRadius: '50%',
                            background: swatch.color,
                            border: (style.emphasisColor || '#00FF66') === swatch.color ? '2px solid white' : '1px solid rgba(255,255,255,0.2)',
                            boxShadow: (style.emphasisColor || '#00FF66') === swatch.color ? `0 0 8px ${swatch.color}` : 'none',
                            cursor: 'pointer'
                          }}
                          title={swatch.label}
                        />
                      ))}
                      <input
                        type="color"
                        value={style.emphasisColor || '#00FF66'}
                        onChange={(e) => handleStyleChange('emphasisColor', e.target.value)}
                        style={{
                          width: '24px',
                          height: '24px',
                          padding: 0,
                          borderRadius: '4px',
                          border: '1px solid var(--border-subtle)',
                          cursor: 'pointer',
                          background: 'transparent'
                        }}
                      />
                    </div>
                  </div>

                  {/* Emphasis Font Scale Multiplier */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: '10.5px', color: 'var(--text-secondary)' }}>Word Scale Boost</span>
                      <span style={{ fontSize: '10.5px', fontFamily: 'SF Mono, monospace', color: 'var(--text-primary)' }}>
                        {style.emphasisScale || 1.15}x
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1.0}
                      max={1.35}
                      step={0.05}
                      value={style.emphasisScale || 1.15}
                      onChange={(e) => handleStyleChange('emphasisScale', parseFloat(e.target.value))}
                    />
                  </div>

                  {/* Emphasis Timing Mode */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <span style={{ fontSize: '10.5px', color: 'var(--text-secondary)' }}>Emphasis Timing</span>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '4px' }}>
                      {[
                        { id: 'active_only', label: 'Spoken Punch' },
                        { id: 'always', label: 'Always Visible' }
                      ].map((mode) => {
                        const isSelected = (style.emphasisMode || 'active_only') === mode.id;
                        return (
                          <button
                            key={mode.id}
                            type="button"
                            onClick={() => handleStyleChange('emphasisMode', mode.id)}
                            className="btn-ghost"
                            style={{
                              padding: '5px 8px',
                              fontSize: '10px',
                              fontWeight: isSelected ? '600' : '400',
                              background: isSelected ? 'var(--bg-active)' : 'var(--bg-surface)',
                              color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                              border: isSelected ? '1.5px solid var(--border-hover)' : '1px solid var(--border-subtle)',
                              borderRadius: 'var(--radius-sm)'
                            }}
                          >
                            {mode.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* SECTION: Custom Keyword Library Manager */}
            <div style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              borderTop: '1px solid var(--border-subtle)',
              paddingTop: '10px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <BookOpen size={13} color="var(--accent-bright-blue)" />
                  <span style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Keyword & Emoji Library
                  </span>
                </div>
                <span style={{
                  fontSize: '9.5px',
                  fontWeight: '600',
                  padding: '2px 6px',
                  borderRadius: '10px',
                  background: 'var(--accent-blue-subtle)',
                  color: 'var(--accent-bright-blue)'
                }}>
                  {customKeywordRules?.length || 0} Rules
                </span>
              </div>

              <p style={{ fontSize: '10px', color: 'var(--text-tertiary)', lineHeight: '1.4' }}>
                Map custom words (e.g. CRACK, PAIN, SUDDEN) to specific Apple emojis & auto-emphasis highlights.
              </p>

              <button
                type="button"
                onClick={() => setKeywordLibraryModalOpen(true)}
                className="btn-primary"
                style={{
                  padding: '6px 12px',
                  fontSize: '11px',
                  justifyContent: 'center',
                  gap: '6px'
                }}
              >
                <BookOpen size={13} />
                <span>Open Keyword Library</span>
              </button>

              {/* Quick Tags Preview */}
              {customKeywordRules && customKeywordRules.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3px', marginTop: '2px' }}>
                  {customKeywordRules.slice(0, 6).map((r) => (
                    <span
                      key={r.id || r.keyword}
                      style={{
                        fontSize: '9.5px',
                        padding: '2px 5px',
                        borderRadius: '3px',
                        background: 'var(--bg-surface)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-primary)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px'
                      }}
                    >
                      {r.emoji && <span>{r.emoji}</span>}
                      <span>{r.keyword}</span>
                    </span>
                  ))}
                  {customKeywordRules.length > 6 && (
                    <span style={{ fontSize: '9px', color: 'var(--text-tertiary)', alignSelf: 'center' }}>
                      +{customKeywordRules.length - 6} more
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
