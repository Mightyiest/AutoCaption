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
  X
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '../store/useEditorStore';
import { PRESETS, colorWithOpacity } from '../engine/presets';
import { getAppleEmojiUrl } from '../engine/appleEmojiHelper';
import { BUILT_IN_FONTS, ensureFontLoaded } from '../engine/fontLoader';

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

export const StyleInspector = () => {
  const [activeTab, setActiveTab] = useState('presets'); // 'presets' | 'typography' | 'colors' | 'animation' | 'ai_effects'
  const [enhancedResult, setEnhancedResult] = useState(null);
  const [fontSourceFilter, setFontSourceFilter] = useState('all'); // 'all' | 'builtin' | 'adobe_cc' | 'pc_system'
  const [fontSearchQuery, setFontSearchQuery] = useState('');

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
    showStudioToast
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
    showStudioToast: s.showStudioToast
  })));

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

  return (
    <aside className="studio-panel" style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {/* Top Segmented Tab Switcher */}
      <div style={{
        padding: '6px 8px',
        borderBottom: '1px solid var(--border-subtle)',
        flexShrink: 0
      }}>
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

            <span style={{ fontSize: '10px', fontWeight: '600', color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em', marginTop: '2px' }}>
              Built-in Styles
            </span>

            {PRESETS.map((preset) => {
              const isSelected = activePresetId === preset.id;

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
                        fontWeight: '600',
                        padding: '1px 5px',
                        borderRadius: '3px',
                        background: isSelected ? 'var(--accent-primary)' : 'var(--bg-surface)',
                        color: isSelected ? '#FFFFFF' : 'var(--text-secondary)',
                        border: isSelected ? 'none' : '1px solid var(--border-subtle)'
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
