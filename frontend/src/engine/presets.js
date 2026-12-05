import builtinPresetsData from './builtinPresets.json' with { type: 'json' };

export const LAYOUT_MODES = ['standard', 'dynamic_grid', 'ai_director'];
export const GRID_TEMPLATES = ['bento_editorial', 'kinetic_collage', 'brutalist_hud', 'fullframe_takeover'];
export const GRID_CHOREOGRAPHIES = ['progressive', 'spotlight'];
export const GRID_EASINGS = ['editorial', 'spring', 'expo', 'back'];
export const GRID_TRANSITION_STYLES = ['luxury_editorial', 'char_slit_ae', 'silk_camera', 'chromatic_snap'];
export const GRID_FONT_PACKS = ['swiss_editorial', 'viral_bold', 'tech_brutalist', 'luxury_serif', 'human_craft'];

export const DEFAULT_STYLE = {
  ...builtinPresetsData.defaultStyle
};

function toNum(val, fallback) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function cleanStr(val, fallback) {
  const s = String(val ?? '').trim();
  return s || fallback;
}

function pickEnum(val, allowed, fallback) {
  const s = String(val || '').trim().toLowerCase();
  return allowed.includes(s) ? s : fallback;
}

export function sanitizeStyle(style = {}) {
  const s = style || {};
  const rawFont = String(s.fontFamily ?? '').trim();
  return {
    ...DEFAULT_STYLE,
    ...s,
    fontFamily: rawFont || DEFAULT_STYLE.fontFamily,
    fontSize: Math.max(12, Math.min(120, toNum(s.fontSize, DEFAULT_STYLE.fontSize))),
    fontWeight: String(s.fontWeight || DEFAULT_STYLE.fontWeight),
    fontStyle: s.fontStyle === 'italic' ? 'italic' : 'normal',
    textTransform: ['uppercase', 'lowercase', 'capitalize', 'none'].includes(String(s.textTransform || '').toLowerCase())
      ? String(s.textTransform).toLowerCase()
      : DEFAULT_STYLE.textTransform,
    textAlign: ['center', 'left', 'right'].includes(String(s.textAlign || '').toLowerCase())
      ? String(s.textAlign).toLowerCase()
      : DEFAULT_STYLE.textAlign,
    wordSpacing: Math.max(0, Math.min(40, toNum(s.wordSpacing, DEFAULT_STYLE.wordSpacing))),
    letterSpacing: Math.max(-5, Math.min(20, toNum(s.letterSpacing, DEFAULT_STYLE.letterSpacing))),
    lineHeight: Math.max(0.7, Math.min(3.0, toNum(s.lineHeight, DEFAULT_STYLE.lineHeight))),
    containerWidthPercent: Math.max(40, Math.min(100, toNum(s.containerWidthPercent, DEFAULT_STYLE.containerWidthPercent))),
    primaryColor: s.primaryColor || DEFAULT_STYLE.primaryColor,
    activeColor: s.activeColor || (s.primaryColor || DEFAULT_STYLE.activeColor),
    inactiveOpacity: Math.max(15, Math.min(100, toNum(s.inactiveOpacity, DEFAULT_STYLE.inactiveOpacity))),
    activeHighlightEnabled: s.activeHighlightEnabled !== undefined ? Boolean(s.activeHighlightEnabled) : DEFAULT_STYLE.activeHighlightEnabled,

    // Stroke
    strokeEnabled: s.strokeEnabled !== undefined ? Boolean(s.strokeEnabled) : (toNum(s.strokeWidth, 6) > 0),
    strokeColor: s.strokeColor || DEFAULT_STYLE.strokeColor,
    strokeWidth: Math.max(0, Math.min(24, toNum(s.strokeWidth, DEFAULT_STYLE.strokeWidth))),

    // Shadow
    shadowEnabled: s.shadowEnabled !== undefined
      ? Boolean(s.shadowEnabled)
      : ((toNum(s.shadowBlur, 0) > 0 || toNum(s.shadowOffsetX, 0) !== 0 || toNum(s.shadowOffsetY, 0) !== 0) && s.shadowColor !== 'transparent'),
    shadowColor: s.shadowColor || DEFAULT_STYLE.shadowColor,
    shadowBlur: Math.max(0, Math.min(40, toNum(s.shadowBlur, DEFAULT_STYLE.shadowBlur))),
    shadowOffsetX: toNum(s.shadowOffsetX, DEFAULT_STYLE.shadowOffsetX),
    shadowOffsetY: toNum(s.shadowOffsetY, DEFAULT_STYLE.shadowOffsetY),

    // Glow
    glowEnabled: Boolean(s.glowEnabled),
    glowColor: s.glowColor || DEFAULT_STYLE.glowColor,
    glowBlur: Math.max(0, Math.min(50, toNum(s.glowBlur, DEFAULT_STYLE.glowBlur))),

    // Background Pill Box
    ...(() => {
      const rawBg = s.backgroundColor || DEFAULT_STYLE.backgroundColor;
      const rgbaMatch = typeof rawBg === 'string' && rawBg.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
      let normalizedBgColor = rawBg;
      let parsedOpacity = s.backgroundOpacity;
      if (rgbaMatch) {
        const r = Math.max(0, Math.min(255, Math.round(toNum(rgbaMatch[1], 0))));
        const g = Math.max(0, Math.min(255, Math.round(toNum(rgbaMatch[2], 0))));
        const b = Math.max(0, Math.min(255, Math.round(toNum(rgbaMatch[3], 0))));
        const toHex = (n) => n.toString(16).padStart(2, '0').toUpperCase();
        normalizedBgColor = `#${toHex(r)}${toHex(g)}${toHex(b)}`;
        if (parsedOpacity === undefined && rgbaMatch[4] !== undefined) {
          parsedOpacity = Math.round(toNum(rgbaMatch[4], 1) * 100);
        }
      }
      return {
        backgroundEnabled: s.backgroundEnabled !== undefined ? Boolean(s.backgroundEnabled) : (Boolean(rawBg) && rawBg !== 'transparent'),
        backgroundColor: normalizedBgColor,
        backgroundOpacity: Math.max(0, Math.min(100, toNum(parsedOpacity, DEFAULT_STYLE.backgroundOpacity))),
      };
    })(),
    backgroundPadding: Math.max(0, Math.min(50, toNum(s.backgroundPadding, DEFAULT_STYLE.backgroundPadding))),
    backgroundPaddingX: Math.max(0, Math.min(60, toNum(s.backgroundPaddingX, toNum(s.backgroundPadding, DEFAULT_STYLE.backgroundPaddingX)))),
    backgroundPaddingY: Math.max(0, Math.min(40, toNum(s.backgroundPaddingY, toNum(s.backgroundPadding, DEFAULT_STYLE.backgroundPaddingY)))),
    borderRadius: Math.max(0, Math.min(999, toNum(s.borderRadius, DEFAULT_STYLE.borderRadius))),
    backgroundBorderEnabled: Boolean(s.backgroundBorderEnabled),
    backgroundBorderWidth: Math.max(0, Math.min(12, toNum(s.backgroundBorderWidth, DEFAULT_STYLE.backgroundBorderWidth))),
    backgroundBorderColor: s.backgroundBorderColor || DEFAULT_STYLE.backgroundBorderColor,
    backgroundBlur: Math.max(0, Math.min(30, toNum(s.backgroundBlur, DEFAULT_STYLE.backgroundBlur))),

    positionX: Math.max(5, Math.min(95, toNum(s.positionX, DEFAULT_STYLE.positionX))),
    positionY: Math.max(5, Math.min(95, toNum(s.positionY, DEFAULT_STYLE.positionY))),
    animationType: s.animationType || DEFAULT_STYLE.animationType,
    maxWordsPerSegment: Math.max(1, Math.min(8, Math.round(toNum(s.maxWordsPerSegment, DEFAULT_STYLE.maxWordsPerSegment)))),

    // Auto-Emoji & Kinetic Stickers
    autoEmojiEnabled: s.autoEmojiEnabled !== undefined ? Boolean(s.autoEmojiEnabled) : DEFAULT_STYLE.autoEmojiEnabled,
    emojiStyle: ['apple', 'system'].includes(String(s.emojiStyle || '').toLowerCase())
      ? String(s.emojiStyle).toLowerCase()
      : 'apple',
    emojiAnimation: ['pop', 'bounce', 'float', 'none'].includes(String(s.emojiAnimation || '').toLowerCase())
      ? String(s.emojiAnimation).toLowerCase()
      : DEFAULT_STYLE.emojiAnimation,
    emojiPosition: ['above_word', 'inline', 'top_center'].includes(String(s.emojiPosition || '').toLowerCase())
      ? String(s.emojiPosition).toLowerCase()
      : DEFAULT_STYLE.emojiPosition,
    emojiSize: Math.max(16, Math.min(96, toNum(s.emojiSize, DEFAULT_STYLE.emojiSize))),

    // AI Smart Keyword Emphasis
    autoEmphasisEnabled: s.autoEmphasisEnabled !== undefined ? Boolean(s.autoEmphasisEnabled) : DEFAULT_STYLE.autoEmphasisEnabled,
    emphasisColor: s.emphasisColor || DEFAULT_STYLE.emphasisColor,
    emphasisScale: Math.max(1.0, Math.min(1.4, toNum(s.emphasisScale, DEFAULT_STYLE.emphasisScale))),
    emphasisGlowEnabled: s.emphasisGlowEnabled !== undefined ? Boolean(s.emphasisGlowEnabled) : DEFAULT_STYLE.emphasisGlowEnabled,
    emphasisMode: ['active_only', 'always'].includes(String(s.emphasisMode || '').toLowerCase())
      ? String(s.emphasisMode).toLowerCase()
      : DEFAULT_STYLE.emphasisMode,

    // Dynamic Grid & AI Motion Director (v3 / v4)
    layoutMode: pickEnum(s.layoutMode, LAYOUT_MODES, DEFAULT_STYLE.layoutMode),
    gridTemplate: pickEnum(s.gridTemplate, GRID_TEMPLATES, DEFAULT_STYLE.gridTemplate),
    gridChoreography: pickEnum(s.gridChoreography, GRID_CHOREOGRAPHIES, DEFAULT_STYLE.gridChoreography),
    gridEasing: pickEnum(s.gridEasing, GRID_EASINGS, DEFAULT_STYLE.gridEasing),
    gridTransitionStyle: pickEnum(s.gridTransitionStyle, GRID_TRANSITION_STYLES, DEFAULT_STYLE.gridTransitionStyle),
    gridMotionBlurEnabled: s.gridMotionBlurEnabled !== undefined ? Boolean(s.gridMotionBlurEnabled) : DEFAULT_STYLE.gridMotionBlurEnabled,
    gridCameraDrift: s.gridCameraDrift !== undefined ? Boolean(s.gridCameraDrift) : DEFAULT_STYLE.gridCameraDrift,
    gridFontPack: pickEnum(s.gridFontPack, GRID_FONT_PACKS, DEFAULT_STYLE.gridFontPack),
    gridPrimaryFont: cleanStr(s.gridPrimaryFont, DEFAULT_STYLE.gridPrimaryFont),
    gridHeroFont: cleanStr(s.gridHeroFont, DEFAULT_STYLE.gridHeroFont),
    gridEditorialFont: cleanStr(s.gridEditorialFont, DEFAULT_STYLE.gridEditorialFont),
    gridMonoFont: cleanStr(s.gridMonoFont, DEFAULT_STYLE.gridMonoFont),
    gridAccentColor: cleanStr(s.gridAccentColor, DEFAULT_STYLE.gridAccentColor),
    gridAccentTextColor: cleanStr(s.gridAccentTextColor, DEFAULT_STYLE.gridAccentTextColor),
    gridSurfaceColor: cleanStr(s.gridSurfaceColor, DEFAULT_STYLE.gridSurfaceColor),
    gridSurfaceOpacity: Math.max(0, Math.min(100, toNum(s.gridSurfaceOpacity, DEFAULT_STYLE.gridSurfaceOpacity))),
    gridBorderColor: cleanStr(s.gridBorderColor, DEFAULT_STYLE.gridBorderColor),
    gridTileRadius: Math.max(0, Math.min(48, toNum(s.gridTileRadius, DEFAULT_STYLE.gridTileRadius))),
    gridTileGap: Math.max(0, Math.min(48, toNum(s.gridTileGap, DEFAULT_STYLE.gridTileGap))),
    gridBackdropDim: Math.max(0, Math.min(90, toNum(s.gridBackdropDim, DEFAULT_STYLE.gridBackdropDim))),
    gridSeed: Math.max(1, Math.min(99999, Math.round(toNum(s.gridSeed, DEFAULT_STYLE.gridSeed)))),
    gridShowIndices: s.gridShowIndices !== undefined ? Boolean(s.gridShowIndices) : DEFAULT_STYLE.gridShowIndices,
    gridHollowOutline: s.gridHollowOutline !== undefined ? Boolean(s.gridHollowOutline) : DEFAULT_STYLE.gridHollowOutline
  };
}

export const PRESETS = (builtinPresetsData.presets || []).map((p) => ({
  id: p.id,
  name: p.name,
  description: p.description || '',
  badge: p.badge || 'BUILTIN',
  isCustom: false,
  style: sanitizeStyle(p.style || {})
}));

let registeredCustomPresets = [];

export function normalizeCustomPreset(p) {
  if (!p || typeof p !== 'object' || !p.id || !p.name) return null;
  return {
    id: String(p.id),
    name: String(p.name).trim(),
    description: String(p.description || '').trim(),
    badge: (String(p.badge || 'CUSTOM').trim().toUpperCase().slice(0, 16)) || 'CUSTOM',
    isCustom: true,
    createdAt: p.createdAt || p.created_at || '',
    updatedAt: p.updatedAt || p.updated_at || '',
    style: sanitizeStyle(p.style || {})
  };
}

export function registerCustomPresets(list = []) {
  registeredCustomPresets = (Array.isArray(list) ? list : [])
    .map(normalizeCustomPreset)
    .filter(Boolean);
  return registeredCustomPresets;
}

export function getRegisteredCustomPresets() {
  return registeredCustomPresets;
}

export function getAllPresets(customPresets = null) {
  const customList = Array.isArray(customPresets)
    ? customPresets.map(normalizeCustomPreset).filter(Boolean)
    : registeredCustomPresets;
  return [...customList, ...PRESETS];
}

/** Converts hex/rgb/rgba color strings with a 0..100 opacity percentage into a CSS rgba() string. */
export function colorWithOpacity(color, opacityPct = 100) {
  if (!color || String(color).toLowerCase() === 'transparent') return 'transparent';
  const op = Math.max(0, Math.min(1, Number(opacityPct ?? 100) / 100));
  const raw = String(color).trim();

  const rgbaMatch = raw.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/i);
  if (rgbaMatch) {
    const a = rgbaMatch[4] !== undefined ? Math.max(0, Math.min(1, Number(rgbaMatch[4]))) : 1;
    return `rgba(${rgbaMatch[1]}, ${rgbaMatch[2]}, ${rgbaMatch[3]}, ${Number((a * op).toFixed(3))})`;
  }

  let hex = raw.replace(/^#/, '');
  if (hex.length === 3) {
    hex = hex.split('').map((c) => c + c).join('');
  }
  if (hex.length === 6 || hex.length === 8) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return `rgba(${r}, ${g}, ${b}, ${Number((a * op).toFixed(3))})`;
    }
  }
  return raw;
}

export function getPresetById(id, customPresets = null) {
  if (!id) return PRESETS[0];
  const raw = String(id).trim();
  const normalized = raw.toLowerCase();
  const all = getAllPresets(customPresets);
  if (normalized === 'beast') return all.find(p => p.id === 'mrbeast') || PRESETS[0];
  return (
    all.find(p => p.id === raw) ||
    all.find(p => p.id.toLowerCase() === normalized) ||
    all.find(p => p.name.trim().toLowerCase() === normalized) ||
    PRESETS[0]
  );
}
