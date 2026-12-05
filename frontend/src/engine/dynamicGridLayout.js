/**
 * Deterministic Dynamic Motion-Graphics Grid Layout Engine (v3 / v4)
 *
 * Pure Canvas 2D geometry + typography measurement engine.
 * Supports:
 * - Deterministic seeded PRNG (mulberry32)
 * - Exact alphabetic text measurement with finite zero-descent guard
 * - 14-step binary-search fitTextSize
 * - Multi-aspect responsive stage bounds (9:16, 4:5, 1:1, 16:9) scaled by height / 1920
 * - Strict reading-order 1..8 word blueprints across 4 templates:
 *   bento_editorial, brutalist_hud, kinetic_collage (Variants A/B/C), fullframe_takeover
 */

import {
  FONT_PACKS,
  normalizeDirectorFontFamily,
  resolveFontPack as resolveLoaderFontPack
} from './fontLoader.js';

export const REFERENCE_WIDTH = 1080;
export const REFERENCE_HEIGHT = 1920;

export const GRID_TEMPLATES = [
  'bento_editorial',
  'kinetic_collage',
  'brutalist_hud',
  'fullframe_takeover'
];

export const GRID_FONT_PACKS = {
  swiss_editorial: {
    id: 'swiss_editorial',
    label: 'Swiss Editorial',
    condensed: '"Bebas Neue", Impact, sans-serif',
    bold: '"Outfit", "Montserrat", sans-serif',
    editorial: '"Playfair Display", Georgia, "Palatino Linotype", serif',
    mono: '"JetBrains Mono", "Cascadia Mono", Consolas, monospace',
    condensedFamily: 'Bebas Neue',
    boldFamily: 'Outfit',
    editorialFamily: 'Playfair Display',
    monoFamily: 'JetBrains Mono',
    condensedUpper: true
  },
  viral_bold: {
    id: 'viral_bold',
    label: 'Viral Bold',
    condensed: '"Outfit", "Montserrat", sans-serif',
    bold: '"Montserrat", "Outfit", sans-serif',
    editorial: '"Montserrat", "Outfit", sans-serif',
    mono: '"JetBrains Mono", "Outfit", monospace',
    condensedFamily: 'Outfit',
    boldFamily: 'Montserrat',
    editorialFamily: 'Montserrat',
    monoFamily: 'JetBrains Mono',
    condensedUpper: true
  },
  tech_brutalist: {
    id: 'tech_brutalist',
    label: 'Tech Brutalist',
    condensed: '"Bebas Neue", Impact, sans-serif',
    bold: '"JetBrains Mono", "Cascadia Mono", Consolas, monospace',
    editorial: '"Playfair Display", Georgia, "Palatino Linotype", serif',
    mono: '"JetBrains Mono", "Cascadia Mono", Consolas, monospace',
    condensedFamily: 'Bebas Neue',
    boldFamily: 'JetBrains Mono',
    editorialFamily: 'Playfair Display',
    monoFamily: 'JetBrains Mono',
    condensedUpper: true
  },
  luxury_serif: {
    id: 'luxury_serif',
    label: 'Luxury Serif',
    condensed: '"Playfair Display", Georgia, "Palatino Linotype", serif',
    bold: '"Bebas Neue", Impact, sans-serif',
    editorial: '"Playfair Display", Georgia, "Palatino Linotype", serif',
    mono: '"JetBrains Mono", Georgia, serif',
    condensedFamily: 'Playfair Display',
    boldFamily: 'Bebas Neue',
    editorialFamily: 'Playfair Display',
    monoFamily: 'JetBrains Mono',
    condensedUpper: false
  },
  human_craft: {
    id: 'human_craft',
    label: 'Human Craft',
    condensed: '"UnifrakturMaguntia", "Playfair Display", Georgia, serif',
    bold: '"Inter", sans-serif',
    editorial: '"Playfair Display", Georgia, "Palatino Linotype", serif',
    mono: '"JetBrains Mono", "Cascadia Mono", Consolas, monospace',
    condensedFamily: 'UnifrakturMaguntia',
    boldFamily: 'Inter',
    editorialFamily: 'Playfair Display',
    monoFamily: 'JetBrains Mono',
    condensedUpper: false
  }
};

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'and', 'or', 'but',
  'is', 'are', 'was', 'were', 'be', 'it', 'its', 'that', 'this', 'with', 'from', 'as'
]);

/**
 * Clamp helper.
 */
export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

/**
 * Deterministic 32-bit PRNG (mulberry32).
 */
export function mulberry32(seed) {
  let a = (Number(seed) || 42) >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Resolves font pack plus optional per-role font overrides from style.
 */
export function resolveFontPack(packId = 'swiss_editorial', style = null) {
  const s = style || {};
  const resolvedId = GRID_FONT_PACKS[s.gridFontPack] ? s.gridFontPack : (GRID_FONT_PACKS[packId] ? packId : 'swiss_editorial');
  const base = GRID_FONT_PACKS[resolvedId] || GRID_FONT_PACKS.swiss_editorial;
  const loaderPack = resolveLoaderFontPack({ ...s, gridFontPack: resolvedId });

  const wrap = (fam, fallback) => {
    const clean = normalizeDirectorFontFamily(fam || '');
    return clean ? `"${clean}", ${fallback}` : null;
  };

  const heroRaw = s.gridHeroFont || s.gridDisplayFont || s.gridFontDisplay || loaderPack?.heroFont || base.condensedFamily;
  const primaryRaw = s.gridPrimaryFont || s.gridBoldFont || s.gridFontBold || loaderPack?.primaryFont || base.boldFamily;
  const editRaw = s.gridEditorialFont || s.gridFontEditorial || loaderPack?.editorialFont || base.editorialFamily;
  const monoRaw = s.gridMonoFont || s.gridFontMono || loaderPack?.monoFont || base.monoFamily;

  return {
    ...base,
    id: resolvedId,
    condensed: wrap(heroRaw, 'Impact, sans-serif') || base.condensed,
    bold: wrap(primaryRaw, 'sans-serif') || base.bold,
    editorial: wrap(editRaw, 'Georgia, serif') || base.editorial,
    mono: wrap(monoRaw, 'monospace') || base.mono,
    condensedFamily: normalizeDirectorFontFamily(heroRaw),
    boldFamily: normalizeDirectorFontFamily(primaryRaw),
    editorialFamily: normalizeDirectorFontFamily(editRaw),
    monoFamily: normalizeDirectorFontFamily(monoRaw),
    condensedUpper: FONT_PACKS[resolvedId]?.condensedUpper ?? base.condensedUpper
  };
}

/**
 * Builds Canvas 2D font string for a grid role.
 */
export function getGridFontSpec(role, sizePx, packOrId = 'swiss_editorial', style = null) {
  const p = typeof packOrId === 'object' && packOrId !== null && packOrId.condensed
    ? packOrId
    : resolveFontPack(packOrId, style);
  const sz = Math.max(1, Number(sizePx) || 16);
  switch (role) {
    case 'editorial':
      return `italic 700 ${sz}px ${p.editorial}`;
    case 'mono':
      return `700 ${sz}px ${p.mono}`;
    case 'hero':
      return `800 ${sz}px ${p.condensed}`;
    case 'micro':
    case 'standard':
    default:
      return `800 ${sz}px ${p.bold}`;
  }
}

/**
 * Measures text width and optical vertical glyph metrics with tracking.
 * Forces `textBaseline = 'alphabetic'` and guards `actualBoundingBoxDescent === 0`
 * (valid for all-caps glyphs) while falling back on non-finite values.
 */
export function measureWithTracking(ctx, text, trackingPx = 0, fontSizePx = 32) {
  const str = String(text ?? '');
  ctx.textBaseline = 'alphabetic';
  const m = ctx.measureText(str);
  const extra = trackingPx > 0 && str.length > 1 ? trackingPx * (str.length - 1) : 0;
  const ascent = Number.isFinite(m.actualBoundingBoxAscent) && m.actualBoundingBoxAscent > 0
    ? m.actualBoundingBoxAscent
    : fontSizePx * 0.72;
  const descent = Number.isFinite(m.actualBoundingBoxDescent)
    ? Math.max(0, m.actualBoundingBoxDescent)
    : fontSizePx * 0.12;
  return {
    width: (Number.isFinite(m.width) ? m.width : str.length * fontSizePx * 0.52) + extra,
    ascent,
    descent,
    height: ascent + descent
  };
}

/**
 * 14-step binary-search text auto-fitter guaranteeing zero glyph clipping.
 */
export function fitTextSize(
  ctx,
  text,
  role,
  packOrId,
  maxW,
  maxH,
  startSize,
  minSize,
  trackingRatio = 0.02,
  style = null
) {
  const safeMin = Math.max(4, Number(minSize) || 8);
  const safeMaxW = Math.max(1, Number(maxW) || 1);
  const safeMaxH = Math.max(1, Number(maxH) || 1);
  let lo = safeMin;
  let hi = Math.max(safeMin, Number(startSize) || safeMin);
  let best = lo;

  for (let iter = 0; iter < 14; iter++) {
    const mid = (lo + hi) * 0.5;
    ctx.font = getGridFontSpec(role, mid, packOrId, style);
    const m = measureWithTracking(ctx, text, mid * trackingRatio, mid);
    if (m.width <= safeMaxW && m.height <= safeMaxH) {
      best = mid;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return best;
}

/**
 * Applies text transform to a word string while respecting editorial role casing.
 */
export function formatGridWordText(rawText, role, textTransform = 'none', forceUpper = false) {
  const s = String(rawText ?? '').trim();
  if (forceUpper) return s.toUpperCase();
  if (role === 'editorial') {
    return textTransform === 'uppercase' ? s.toUpperCase() : s.toLowerCase();
  }
  if (textTransform === 'lowercase') return s.toLowerCase();
  if (textTransform === 'capitalize') return s.replace(/\b\w/g, (c) => c.toUpperCase());
  if (textTransform === 'uppercase' || role === 'hero' || role === 'accent' || role === 'micro' || role === 'standard') {
    return s.toUpperCase();
  }
  return s;
}

/**
 * Assigns semantic visual roles ('micro' | 'standard' | 'hero' | 'editorial' | 'accent')
 * to 1..8 words in a segment, respecting explicit word.role or segment.gridHeroWordIndex.
 */
export function classifyGridWords(rawWords = [], heroOverrideIdx = -1, customEmphasisKeywords = null) {
  const words = (Array.isArray(rawWords) ? rawWords : []).slice(0, 8);
  const n = words.length;
  if (n === 0) return [];

  // Determine hero index: explicit override > word.role==='hero' > isEmphasized > impact heuristic
  let heroIdx = Number.isInteger(heroOverrideIdx) && heroOverrideIdx >= 0 && heroOverrideIdx < n
    ? heroOverrideIdx
    : words.findIndex((w) => w.role === 'hero');

  if (heroIdx === -1) {
    heroIdx = words.findIndex((w) => w.isEmphasized || w.keywordEmphasized);
  }
  if (heroIdx === -1 && Array.isArray(customEmphasisKeywords) && customEmphasisKeywords.length > 0) {
    const kwSet = new Set(customEmphasisKeywords.map((k) => String(k).trim().toLowerCase()));
    heroIdx = words.findIndex((w) => kwSet.has(String(w.text || w.word || '').trim().toLowerCase()));
  }
  if (heroIdx === -1) {
    if (n === 1) {
      heroIdx = 0;
    } else if (n === 2) {
      heroIdx = (words[1]?.text || words[1]?.word || '').length >= (words[0]?.text || words[0]?.word || '').length ? 1 : 0;
    } else {
      // Score middle/impact words (prefer index 1 or 2, longer non-stopwords)
      let bestScore = -Infinity;
      heroIdx = n >= 4 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const clean = String(words[i].text || words[i].word || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
        const isStop = STOP_WORDS.has(clean);
        const posBias = (i === 1 || i === 2) ? 2.5 : (i === n - 1 ? -1.2 : 0.5);
        const score = (isStop ? -5 : clean.length * 0.9) + posBias;
        if (score > bestScore) {
          bestScore = score;
          heroIdx = i;
        }
      }
    }
  }

  return words.map((w, idx) => {
    const rawText = String(w.word ?? w.text ?? '').trim();
    if (w.role && ['micro', 'standard', 'hero', 'editorial', 'accent'].includes(w.role)) {
      return { ...w, rawText, text: rawText, role: w.role };
    }
    let role = 'standard';
    if (idx === heroIdx) {
      role = 'hero';
    } else if (n === 2) {
      role = 'accent';
    } else if (n === 3) {
      role = idx === n - 1 ? 'accent' : (idx === 0 ? 'micro' : 'editorial');
    } else if (idx === n - 1) {
      role = 'accent';
    } else if (idx === n - 2 && idx !== heroIdx) {
      role = 'editorial';
    } else if (idx === 0) {
      role = 'micro';
    } else if (idx < heroIdx) {
      role = idx % 2 === 0 ? 'micro' : 'standard';
    } else {
      role = idx === heroIdx + 1 && n >= 6 ? 'editorial' : 'standard';
    }
    return { ...w, rawText, text: rawText, role };
  });
}

function splitRow(x, y, w, h, ratios, gap) {
  const totalGap = gap * Math.max(0, ratios.length - 1);
  const usable = Math.max(1, w - totalGap);
  const boxes = [];
  let cx = x;
  for (let i = 0; i < ratios.length; i++) {
    const cw = i === ratios.length - 1 ? Math.max(1, x + w - cx) : Math.max(1, usable * ratios[i]);
    boxes.push({ x: cx, y, w: cw, h });
    cx += cw + gap;
  }
  return boxes;
}

function roleStyleForBento(role) {
  if (role === 'hero') return { style: 'acid_hero', textRole: 'hero' };
  if (role === 'editorial') return { style: 'charcoal_editorial', textRole: 'editorial' };
  if (role === 'accent') return { style: 'cyan_rim', textRole: 'mono' };
  return { style: 'glass', textRole: 'bold' };
}

function roleStyleForFullframe(role) {
  if (role === 'hero') return { style: 'ff_cobalt_hero', textRole: 'editorial' };
  if (role === 'editorial') return { style: 'ff_hollow', textRole: 'hero', forceUpper: true };
  if (role === 'accent') return { style: 'ff_mono_outline', textRole: 'mono' };
  if (role === 'standard') return { style: 'ff_inverted', textRole: 'bold' };
  return { style: 'ff_glass', textRole: 'bold' };
}

function roleStyleForHud(role) {
  if (role === 'hero') return { style: 'hud_hero', textRole: 'hero' };
  if (role === 'editorial') return { style: 'hud_cell', textRole: 'editorial' };
  if (role === 'accent') return { style: 'hud_cell', textRole: 'mono' };
  return { style: 'hud_cell', textRole: 'bold' };
}

/**
 * Computes responsive stage bounds in target canvas pixel space.
 * Canonical reference: 1080x1920 -> scaleFactor = height / 1920.
 */
export function computeDynamicGridStageBounds({
  style = {},
  canvasSize = { width: 1080, height: 1920 },
  template = null
} = {}) {
  const width = Math.max(1, Number(canvasSize?.width) || REFERENCE_WIDTH);
  const height = Math.max(1, Number(canvasSize?.height) || REFERENCE_HEIGHT);
  const sf = height / REFERENCE_HEIGHT;
  const tpl = template || style?.gridTemplate || 'bento_editorial';
  const aspect = width / height;

  const posX = clamp(Number(style?.positionX ?? 50), 10, 90) / 100;
  const posY = clamp(Number(style?.positionY ?? (tpl === 'fullframe_takeover' ? 50 : 58)), 10, 90) / 100;

  let sw;
  let sh;
  let headerH = 0;

  if (tpl === 'fullframe_takeover') {
    if (aspect < 0.85) {
      sw = Math.min(width * 0.915, 984 * Math.max(sf, width / REFERENCE_WIDTH));
      sh = Math.min(height * 0.72, 1312 * sf);
    } else if (aspect <= 1.25) {
      sw = width * 0.84;
      sh = height * 0.74;
    } else {
      sw = width * 0.76;
      sh = height * 0.74;
    }
    const sx = (width - sw) * 0.5;
    const sy = Math.max(height * 0.08, (height - sh) * 0.495);
    return { x: sx, y: sy, w: sw, h: sh, headerH: 0, gridY: sy, scaleFactor: sf, aspect };
  }

  if (tpl === 'brutalist_hud') {
    headerH = Math.round(48 * Math.max(sf, 0.55));
    if (aspect < 0.85) {
      sw = Math.min(width * 0.89, 952 * Math.max(sf, width / REFERENCE_WIDTH * 0.96));
      sh = Math.min(height * 0.46, 672 * sf);
    } else if (aspect <= 1.25) {
      sw = width * 0.84;
      sh = height * 0.50;
    } else {
      sw = width * 0.74;
      sh = height * 0.52;
    }
    const totalH = sh + headerH;
    const marginX = Math.max(16 * sf, width * 0.04);
    const marginY = Math.max(24 * sf, height * 0.05);
    const sx = clamp(width * posX - sw * 0.5, marginX, Math.max(marginX, width - sw - marginX));
    const sy = clamp(height * posY - totalH * 0.5, marginY, Math.max(marginY, height - totalH - marginY));
    return { x: sx, y: sy, w: sw, h: totalH, gridH: sh, headerH, gridY: sy + headerH, scaleFactor: sf, aspect };
  }

  if (tpl === 'kinetic_collage') {
    if (aspect < 0.85) {
      sw = Math.min(width * 0.89, 952 * Math.max(sf, width / REFERENCE_WIDTH * 0.96));
      sh = Math.min(height * 0.40, 520 * sf);
    } else if (aspect <= 1.25) {
      sw = width * 0.84;
      sh = height * 0.46;
    } else {
      sw = width * 0.72;
      sh = height * 0.50;
    }
    const marginX = Math.max(16 * sf, width * 0.04);
    const marginY = Math.max(24 * sf, height * 0.05);
    const sx = clamp(width * posX - sw * 0.5, marginX, Math.max(marginX, width - sw - marginX));
    const sy = clamp(height * posY - sh * 0.5, marginY, Math.max(marginY, height - sh - marginY));
    return { x: sx, y: sy, w: sw, h: sh, headerH: 0, gridY: sy, scaleFactor: sf, aspect };
  }

  // bento_editorial (default)
  if (aspect < 0.85) {
    sw = Math.min(width * 0.88, 944 * Math.max(sf, width / REFERENCE_WIDTH * 0.96));
    sh = Math.min(height * 0.46, 672 * sf);
  } else if (aspect <= 1.25) {
    sw = width * 0.84;
    sh = height * 0.50;
  } else {
    sw = width * 0.74;
    sh = height * 0.52;
  }
  const marginX = Math.max(16 * sf, width * 0.04);
  const marginY = Math.max(24 * sf, height * 0.05);
  const sx = clamp(width * posX - sw * 0.5, marginX, Math.max(marginX, width - sw - marginX));
  const sy = clamp(height * posY - sh * 0.5, marginY, Math.max(marginY, height - sh - marginY));
  return { x: sx, y: sy, w: sw, h: sh, headerH: 0, gridY: sy, scaleFactor: sf, aspect };
}

/**
 * Deterministic row-major packager for 1..4 and 6..8 words on boxed grids
 * (bento_editorial, brutalist_hud, fullframe_takeover).
 * Guarantees strict reading order 0..n-1, zero overlap, positive dimensions.
 */
function buildBoxGridRows(words, sx, sy, sw, sh, gap, rng, jitter, isFullframe) {
  const n = words.length;
  const heroIdx = Math.max(0, words.findIndex((w) => w.role === 'hero'));
  const boxes = [];

  if (n === 1) {
    boxes.push({ x: sx, y: sy, w: sw, h: sh });
    return boxes;
  }

  if (n === 2) {
    const r1Ratio = heroIdx === 0 ? 0.62 : 0.38;
    const r1H = (sh - gap) * clamp(r1Ratio + jitter * 0.4, 0.34, 0.66);
    const r2H = sh - r1H - gap;
    if (rng() > 0.55) {
      // Side-by-side
      const ratio = heroIdx === 0 ? [0.60 + jitter, 0.40 - jitter] : [0.40 - jitter, 0.60 + jitter];
      return splitRow(sx, sy, sw, sh, ratio, gap);
    }
    boxes.push({ x: sx, y: sy, w: sw, h: r1H });
    boxes.push({ x: sx, y: sy + r1H + gap, w: sw, h: r2H });
    return boxes;
  }

  if (n === 3) {
    const rowPattern = heroIdx === 0 ? [1, 2] : heroIdx === 2 ? [2, 1] : (rng() > 0.5 ? [1, 2] : [2, 1]);
    const topFrac = rowPattern[0] === 1 && heroIdx === 0 ? 0.56 : rowPattern[1] === 1 && heroIdx === 2 ? 0.44 : 0.48;
    const r1H = (sh - gap) * topFrac;
    const r2H = sh - r1H - gap;
    const rows = [
      rowPattern[0] === 1 ? [{ x: sx, y: sy, w: sw, h: r1H }] : splitRow(sx, sy, sw, r1H, [0.46 + jitter, 0.54 - jitter], gap),
      rowPattern[1] === 1 ? [{ x: sx, y: sy + r1H + gap, w: sw, h: r2H }] : splitRow(sx, sy + r1H + gap, sw, r2H, [0.52 - jitter, 0.48 + jitter], gap)
    ];
    return [...rows[0], ...rows[1]];
  }

  if (n === 4) {
    if (heroIdx === 1 || heroIdx === 2) {
      // 1 + 2 + 1 or 2 + 2
      const use3Rows = rng() > 0.45;
      if (!use3Rows) {
        const r1H = (sh - gap) * (heroIdx <= 1 ? 0.56 : 0.44);
        const r2H = sh - r1H - gap;
        const r1 = splitRow(sx, sy, sw, r1H, heroIdx === 0 ? [0.60 + jitter, 0.40 - jitter] : [0.40 - jitter, 0.60 + jitter], gap);
        const r2 = splitRow(sx, sy + r1H + gap, sw, r2H, heroIdx === 2 ? [0.60 + jitter, 0.40 - jitter] : [0.46 - jitter, 0.54 + jitter], gap);
        return [...r1, ...r2];
      }
    }
    const r1H = (sh - gap * 2) * (heroIdx === 0 ? 0.44 : 0.25);
    const r2H = (sh - gap * 2) * (heroIdx === 1 || heroIdx === 2 ? 0.46 : 0.38);
    const r3H = sh - r1H - r2H - gap * 2;
    const r1 = heroIdx === 0 ? [{ x: sx, y: sy, w: sw, h: r1H }] : splitRow(sx, sy, sw, r1H, [0.46 + jitter, 0.54 - jitter], gap);
    const r2 = heroIdx === 0
      ? splitRow(sx, sy + r1H + gap, sw, r2H, [0.52 - jitter, 0.48 + jitter], gap)
      : [{ x: sx, y: sy + r1H + gap, w: sw, h: r2H }];
    const r3 = heroIdx === 0
      ? [{ x: sx, y: sy + r1H + r2H + gap * 2, w: sw, h: r3H }]
      : (r1.length === 2
        ? [{ x: sx, y: sy + r1H + r2H + gap * 2, w: sw, h: r3H }]
        : splitRow(sx, sy + r1H + r2H + gap * 2, sw, r3H, [0.54 + jitter, 0.46 - jitter], gap));
    // Re-ensure exact count 4
    const combined = [...r1, ...r2, ...r3];
    if (combined.length === 4) return combined;
    const f1H = (sh - gap) * 0.52;
    return [
      ...splitRow(sx, sy, sw, f1H, [0.45 + jitter, 0.55 - jitter], gap),
      ...splitRow(sx, sy + f1H + gap, sw, sh - f1H - gap, [0.55 - jitter, 0.45 + jitter], gap)
    ];
  }

  // 6..8 words: deterministic 3-row packager (never < 2 items on a non-hero row, minCellW >= 18% stage.w)
  let rowCounts;
  if (n === 6) {
    rowCounts = heroIdx <= 1 ? [2, 2, 2] : heroIdx <= 3 ? [2, 1, 3] : [2, 2, 2];
  } else if (n === 7) {
    rowCounts = heroIdx <= 1 ? [2, 3, 2] : heroIdx === 2 ? [2, 1, 2, 2] : [2, 2, 3];
  } else {
    // n === 8
    rowCounts = heroIdx === 2 || heroIdx === 3 ? [2, 3, 3] : [3, 2, 3];
  }

  // Compute row heights: hero's row gets extra vertical weight
  let cursorIdx = 0;
  const rowSlices = rowCounts.map((count) => {
    const slice = words.slice(cursorIdx, cursorIdx + count);
    const hasHero = slice.some((w) => w.role === 'hero');
    cursorIdx += count;
    return { count, slice, hasHero };
  });

  const totalWeight = rowSlices.reduce((acc, r) => acc + (r.hasHero ? 1.55 : 0.92), 0);
  const usableH = sh - gap * (rowSlices.length - 1);
  let curY = sy;

  for (let rIdx = 0; rIdx < rowSlices.length; rIdx++) {
    const r = rowSlices[rIdx];
    const weight = r.hasHero ? 1.55 : 0.92;
    const rh = rIdx === rowSlices.length - 1
      ? Math.max(isFullframe ? 60 : 40, sy + sh - curY)
      : usableH * (weight / totalWeight);

    if (r.count === 1) {
      boxes.push({ x: sx, y: curY, w: sw, h: rh });
    } else {
      // Distribute widths smoothly giving hero extra width while keeping >= 22% per cell
      const rawWeights = r.slice.map((w, idx) => {
        if (w.role === 'hero') return 1.55;
        if (w.role === 'editorial') return 1.12;
        const len = Math.max(3, Math.min(10, (w.rawText || w.text || '').length));
        return 0.85 + len * 0.04 + (idx % 2 === 0 ? jitter * 0.35 : -jitter * 0.35);
      });
      const wSum = rawWeights.reduce((a, b) => a + b, 0);
      const ratios = rawWeights.map((rw) => clamp(rw / wSum, 0.21, 0.62));
      const rSum = ratios.reduce((a, b) => a + b, 0);
      const normRatios = ratios.map((v) => v / rSum);
      boxes.push(...splitRow(sx, curY, sw, rh, normRatios, gap));
    }
    curY += rh + gap;
  }

  return boxes;
}

/**
 * Computes exact blueprint tiles, hairlines, and stage rect for a segment.
 */
export function computeGridBlueprint({
  template = 'bento_editorial',
  segment,
  seed = 42,
  style = {},
  canvasSize = { width: 1080, height: 1920 },
  customEmphasisKeywords = null
}) {
  const tpl = GRID_TEMPLATES.includes(template) ? template : 'bento_editorial';
  const rawWords = Array.isArray(segment?.words) && segment.words.length > 0
    ? segment.words
    : String(segment?.text || '').trim().split(/\s+/).filter(Boolean).map((t, idx) => ({
      text: t,
      start: (segment?.start ?? 0) + idx * 0.3,
      end: (segment?.start ?? 0) + (idx + 1) * 0.3
    }));

  const heroOverride = Number.isInteger(segment?.gridHeroWordIndex) ? segment.gridHeroWordIndex : -1;
  const words = classifyGridWords(rawWords, heroOverride, customEmphasisKeywords);
  const n = words.length;
  const segIdNum = typeof segment?.id === 'number'
    ? segment.id
    : String(segment?.id || '1').split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7);

  const rng = mulberry32((Number(seed) || 42) * 977 + segIdNum * 131 + tpl.length * 17);
  const variantIdx = Math.floor(rng() * 4);
  const jitter = (rng() - 0.5) * 0.08;

  const stage = computeDynamicGridStageBounds({ style, canvasSize, template: tpl });
  const sf = stage.scaleFactor;
  const { x: sx, y: sy, w: sw } = stage;
  const sh = tpl === 'brutalist_hud' ? (stage.gridH ?? (stage.h - stage.headerH)) : stage.h;
  const gridY = tpl === 'brutalist_hud' ? stage.gridY : sy;

  if (n === 0) {
    return { idx: variantIdx, stage, words: [], tiles: [], hairlines: [], template: tpl, seed };
  }

  // -------------------------------------------------------------------------
  // 1. bento_editorial
  // -------------------------------------------------------------------------
  if (tpl === 'bento_editorial') {
    const defaultGap = 24 * sf;
    const rawGap = style.gridTileGap ?? style.gridGap;
    const gap = rawGap !== undefined ? clamp(Number(rawGap) * sf, 0, 48 * sf) : defaultGap;
    let boxes;

    if (n === 5) {
      const heroIsWord1 = words[1]?.role === 'hero';
      boxes = new Array(5);
      if (variantIdx === 0) {
        if (heroIsWord1) {
          const r1H = sh * (68 / 336);
          const r2H = sh * (152 / 336);
          const r3H = sh - r1H - r2H - gap * 2;
          const r2 = splitRow(sx, sy + r1H + gap, sw, r2H, [0.64 + jitter, 0.36 - jitter], gap);
          const r3 = splitRow(sx, sy + r1H + r2H + gap * 2, sw, r3H, [0.52 - jitter, 0.48 + jitter], gap);
          boxes[0] = { x: sx, y: sy, w: sw, h: r1H };
          boxes[1] = r2[0];
          boxes[2] = r2[1];
          boxes[3] = r3[0];
          boxes[4] = r3[1];
        } else {
          const r1H = sh * (74 / 336);
          const r2H = sh * (144 / 336);
          const r3H = sh - r1H - r2H - gap * 2;
          const r1 = splitRow(sx, sy, sw, r1H, [0.44 + jitter, 0.56 - jitter], gap);
          const r3 = splitRow(sx, sy + r1H + r2H + gap * 2, sw, r3H, [0.54 - jitter, 0.46 + jitter], gap);
          boxes[0] = r1[0];
          boxes[1] = r1[1];
          boxes[2] = { x: sx, y: sy + r1H + gap, w: sw, h: r2H };
          boxes[3] = r3[0];
          boxes[4] = r3[1];
        }
      } else if (variantIdx === 1) {
        const r1H = sh * (72 / 336);
        const r2H = sh * (148 / 336);
        const r3H = sh - r1H - r2H - gap * 2;
        const r2Ratio = heroIsWord1 ? [0.64 + jitter, 0.36 - jitter] : [0.38 - jitter, 0.62 + jitter];
        const r2 = splitRow(sx, sy + r1H + gap, sw, r2H, r2Ratio, gap);
        const r3 = splitRow(sx, sy + r1H + r2H + gap * 2, sw, r3H, [0.50 + jitter, 0.50 - jitter], gap);
        boxes[0] = { x: sx, y: sy, w: sw, h: r1H };
        boxes[1] = r2[0];
        boxes[2] = r2[1];
        boxes[3] = r3[0];
        boxes[4] = r3[1];
      } else if (variantIdx === 2) {
        const topH = sh * (218 / 336);
        const botH = sh - topH - gap;
        const leftW = sw * (heroIsWord1 ? 0.58 + jitter : 0.39 - jitter);
        const rightW = sw - leftW - gap;
        const bot = splitRow(sx, sy + topH + gap, sw, botH, [0.53 + jitter, 0.47 - jitter], gap);
        if (heroIsWord1) {
          const r1H = sh * (104 / 336);
          const r2H = sh * (114 / 336);
          const r3H = sh - r1H - r2H - gap * 2;
          const r1 = splitRow(sx, sy, sw, r1H, [0.36 - jitter, 0.64 + jitter], gap);
          const r2 = splitRow(sx, sy + r1H + gap, sw, r2H, [0.42 + jitter, 0.58 - jitter], gap);
          boxes[0] = r1[0];
          boxes[1] = r1[1];
          boxes[2] = r2[0];
          boxes[3] = r2[1];
          boxes[4] = { x: sx, y: sy + r1H + r2H + gap * 2, w: sw, h: r3H };
        } else {
          const microH = (topH - gap) * 0.5;
          boxes[0] = { x: sx, y: sy, w: leftW, h: microH };
          boxes[1] = { x: sx, y: sy + microH + gap, w: leftW, h: microH };
          boxes[2] = { x: sx + leftW + gap, y: sy, w: rightW, h: topH };
          boxes[3] = bot[0];
          boxes[4] = bot[1];
        }
      } else {
        const r1H = sh * (heroIsWord1 ? 118 / 336 : 76 / 336);
        const r2H = sh * (heroIsWord1 ? 116 / 336 : 156 / 336);
        const r3H = sh - r1H - r2H - gap * 2;
        const r1 = splitRow(sx, sy, sw, r1H, heroIsWord1 ? [0.36 - jitter, 0.64 + jitter] : [0.46 - jitter, 0.54 + jitter], gap);
        const r2 = splitRow(sx, sy + r1H + gap, sw, r2H, heroIsWord1 ? [0.44 + jitter, 0.56 - jitter] : [0.58 + jitter, 0.42 - jitter], gap);
        boxes[0] = r1[0];
        boxes[1] = r1[1];
        boxes[2] = r2[0];
        boxes[3] = r2[1];
        boxes[4] = { x: sx, y: sy + r1H + r2H + gap * 2, w: sw, h: r3H };
      }
    } else {
      boxes = buildBoxGridRows(words, sx, sy, sw, sh, gap, rng, jitter, false);
    }

    const tiles = words.map((w, i) => {
      const rs = roleStyleForBento(w.role);
      return { ...boxes[i], style: rs.style, role: rs.textRole, wordIdx: i };
    });
    return { idx: variantIdx, stage, words, tiles, hairlines: [], template: tpl, seed };
  }

  // -------------------------------------------------------------------------
  // 2. brutalist_hud (0px wireframe + telemetry bar)
  // -------------------------------------------------------------------------
  if (tpl === 'brutalist_hud') {
    let boxes;
    if (n === 5) {
      const heroIsWord1 = words[1]?.role === 'hero';
      boxes = new Array(5);
      if (variantIdx === 0) {
        if (heroIsWord1) {
          const r1H = sh * (72 / 336);
          const r2H = sh * (156 / 336);
          const r3H = sh - r1H - r2H;
          const w2 = sw * (0.64 + jitter);
          const w3 = sw * (0.52 - jitter);
          boxes[0] = { x: sx, y: gridY, w: sw, h: r1H };
          boxes[1] = { x: sx, y: gridY + r1H, w: w2, h: r2H };
          boxes[2] = { x: sx + w2, y: gridY + r1H, w: sw - w2, h: r2H };
          boxes[3] = { x: sx, y: gridY + r1H + r2H, w: w3, h: r3H };
          boxes[4] = { x: sx + w3, y: gridY + r1H + r2H, w: sw - w3, h: r3H };
        } else {
          const r1H = sh * (76 / 336);
          const r2H = sh * (150 / 336);
          const r3H = sh - r1H - r2H;
          const w1 = sw * (0.45 + jitter);
          const w3 = sw * (0.54 - jitter);
          boxes[0] = { x: sx, y: gridY, w: w1, h: r1H };
          boxes[1] = { x: sx + w1, y: gridY, w: sw - w1, h: r1H };
          boxes[2] = { x: sx, y: gridY + r1H, w: sw, h: r2H };
          boxes[3] = { x: sx, y: gridY + r1H + r2H, w: w3, h: r3H };
          boxes[4] = { x: sx + w3, y: gridY + r1H + r2H, w: sw - w3, h: r3H };
        }
      } else if (variantIdx === 1) {
        const topH = sh * (224 / 336);
        const botH = sh - topH;
        const wBot = sw * (0.52 - jitter);
        if (heroIsWord1) {
          const wTop = sw * (0.36 - jitter);
          const r2H = sh * (92 / 336);
          const r1H = topH - r2H;
          boxes[0] = { x: sx, y: gridY, w: wTop, h: r1H };
          boxes[1] = { x: sx + wTop, y: gridY, w: sw - wTop, h: r1H };
          boxes[2] = { x: sx, y: gridY + r1H, w: sw, h: r2H };
        } else {
          const leftW = sw * (0.40 - jitter);
          boxes[0] = { x: sx, y: gridY, w: leftW, h: topH * 0.5 };
          boxes[1] = { x: sx, y: gridY + topH * 0.5, w: leftW, h: topH * 0.5 };
          boxes[2] = { x: sx + leftW, y: gridY, w: sw - leftW, h: topH };
        }
        boxes[3] = { x: sx, y: gridY + topH, w: wBot, h: botH };
        boxes[4] = { x: sx + wBot, y: gridY + topH, w: sw - wBot, h: botH };
      } else if (variantIdx === 2) {
        const r1H = sh * (heroIsWord1 ? 124 / 336 : 84 / 336);
        const r2H = sh * (heroIsWord1 ? 116 / 336 : 152 / 336);
        const r3H = sh - r1H - r2H;
        const w1 = sw * (heroIsWord1 ? 0.37 - jitter : 0.46 + jitter);
        const w2 = sw * (heroIsWord1 ? 0.44 + jitter : 0.58 - jitter);
        boxes[0] = { x: sx, y: gridY, w: w1, h: r1H };
        boxes[1] = { x: sx + w1, y: gridY, w: sw - w1, h: r1H };
        boxes[2] = { x: sx, y: gridY + r1H, w: w2, h: r2H };
        boxes[3] = { x: sx + w2, y: gridY + r1H, w: sw - w2, h: r2H };
        boxes[4] = { x: sx, y: gridY + r1H + r2H, w: sw, h: r3H };
      } else {
        const r1H = sh * (76 / 336);
        const r2H = sh * (156 / 336);
        const r3H = sh - r1H - r2H;
        const w2 = sw * (heroIsWord1 ? 0.62 + jitter : 0.38 - jitter);
        const w3 = sw * (0.50 + jitter);
        boxes[0] = { x: sx, y: gridY, w: sw, h: r1H };
        boxes[1] = { x: sx, y: gridY + r1H, w: w2, h: r2H };
        boxes[2] = { x: sx + w2, y: gridY + r1H, w: sw - w2, h: r2H };
        boxes[3] = { x: sx, y: gridY + r1H + r2H, w: w3, h: r3H };
        boxes[4] = { x: sx + w3, y: gridY + r1H + r2H, w: sw - w3, h: r3H };
      }
    } else {
      boxes = buildBoxGridRows(words, sx, gridY, sw, sh, 0, rng, jitter, false);
    }

    const tiles = words.map((w, i) => {
      const rs = roleStyleForHud(w.role);
      return { ...boxes[i], style: rs.style, role: rs.textRole, code: `0${i + 1}`, wordIdx: i };
    });
    return { idx: variantIdx, stage, words, tiles, hairlines: [], template: tpl, seed };
  }

  // -------------------------------------------------------------------------
  // 3. fullframe_takeover (~68% frame height, locked centered)
  // -------------------------------------------------------------------------
  if (tpl === 'fullframe_takeover') {
    const gap = 22 * sf;
    let boxes;
    if (n === 5) {
      const heroIsWord1 = words[1]?.role === 'hero';
      boxes = new Array(5);
      if (variantIdx === 0) {
        if (heroIsWord1) {
          const r1H = sh * (132 / 656);
          const r2H = sh * (296 / 656);
          const r3H = sh - r1H - r2H - gap * 2;
          const r2 = splitRow(sx, sy + r1H + gap, sw, r2H, [0.62 + jitter, 0.38 - jitter], gap);
          const r3 = splitRow(sx, sy + r1H + r2H + gap * 2, sw, r3H, [0.54 - jitter, 0.46 + jitter], gap);
          boxes[0] = { x: sx, y: sy, w: sw, h: r1H };
          boxes[1] = r2[0];
          boxes[2] = r2[1];
          boxes[3] = r3[0];
          boxes[4] = r3[1];
        } else {
          const r1H = sh * (148 / 656);
          const r2H = sh * (264 / 656);
          const r3H = sh - r1H - r2H - gap * 2;
          const r1 = splitRow(sx, sy, sw, r1H, [0.44 + jitter, 0.56 - jitter], gap);
          const r3 = splitRow(sx, sy + r1H + r2H + gap * 2, sw, r3H, [0.54 - jitter, 0.46 + jitter], gap);
          boxes[0] = r1[0];
          boxes[1] = r1[1];
          boxes[2] = { x: sx, y: sy + r1H + gap, w: sw, h: r2H };
          boxes[3] = r3[0];
          boxes[4] = r3[1];
        }
      } else if (variantIdx === 1) {
        const rTopH = sh * (420 / 656);
        const rBotH = sh - rTopH - gap;
        const rBot = splitRow(sx, sy + rTopH + gap, sw, rBotH, [0.54 + jitter, 0.46 - jitter], gap);
        if (heroIsWord1) {
          const r1H = sh * (264 / 656);
          const r2H = rTopH - r1H - gap;
          const r1 = splitRow(sx, sy, sw, r1H, [0.38 - jitter, 0.62 + jitter], gap);
          boxes[0] = r1[0];
          boxes[1] = r1[1];
          boxes[2] = { x: sx, y: sy + r1H + gap, w: sw, h: r2H };
        } else {
          const leftW = sw * (0.40 - jitter);
          const rightW = sw - leftW - gap;
          const subH = (rTopH - gap) * 0.5;
          boxes[0] = { x: sx, y: sy, w: leftW, h: subH };
          boxes[1] = { x: sx, y: sy + subH + gap, w: leftW, h: subH };
          boxes[2] = { x: sx + leftW + gap, y: sy, w: rightW, h: rTopH };
        }
        boxes[3] = rBot[0];
        boxes[4] = rBot[1];
      } else if (variantIdx === 2) {
        const r1H = sh * (heroIsWord1 ? 236 / 656 : 154 / 656);
        const r2H = sh * (heroIsWord1 ? 226 / 656 : 302 / 656);
        const r3H = sh - r1H - r2H - gap * 2;
        const r1 = splitRow(sx, sy, sw, r1H, heroIsWord1 ? [0.38 - jitter, 0.62 + jitter] : [0.46 + jitter, 0.54 - jitter], gap);
        const r2 = splitRow(sx, sy + r1H + gap, sw, r2H, heroIsWord1 ? [0.44 + jitter, 0.56 - jitter] : [0.58 + jitter, 0.42 - jitter], gap);
        boxes[0] = r1[0];
        boxes[1] = r1[1];
        boxes[2] = r2[0];
        boxes[3] = r2[1];
        boxes[4] = { x: sx, y: sy + r1H + r2H + gap * 2, w: sw, h: r3H };
      } else {
        const r1H = sh * (142 / 656);
        const r2H = sh * (282 / 656);
        const r3H = sh - r1H - r2H - gap * 2;
        const r2 = splitRow(sx, sy + r1H + gap, sw, r2H, heroIsWord1 ? [0.60 + jitter, 0.40 - jitter] : [0.40 - jitter, 0.60 + jitter], gap);
        const r3 = splitRow(sx, sy + r1H + r2H + gap * 2, sw, r3H, [0.52 + jitter, 0.48 - jitter], gap);
        boxes[0] = { x: sx, y: sy, w: sw, h: r1H };
        boxes[1] = r2[0];
        boxes[2] = r2[1];
        boxes[3] = r3[0];
        boxes[4] = r3[1];
      }
    } else {
      boxes = buildBoxGridRows(words, sx, sy, sw, sh, gap, rng, jitter, true);
    }

    const tiles = words.map((w, i) => {
      const rs = roleStyleForFullframe(w.role);
      return { ...boxes[i], style: rs.style, role: rs.textRole, forceUpper: Boolean(rs.forceUpper), wordIdx: i };
    });
    return { idx: variantIdx, stage, words, tiles, hairlines: [], template: tpl, seed };
  }

  // -------------------------------------------------------------------------
  // 4. kinetic_collage (Zero-Orphan Magazine Poster Lockup, Variants A/B/C)
  // -------------------------------------------------------------------------
  const kVariant = Math.floor(rng() * 3);
  const tiles = new Array(n);
  const hairlines = [];
  const segStart = Number(segment?.start ?? 0);
  const rowGap = 14 * sf; // Tight <= 16*sf zero-void gap
  const colGap = 24 * sf;
  let actualH = sh;

  if (n === 5) {
    const heroIsWord1 = words[1]?.role === 'hero';
    if (kVariant === 0) {
      // Variant A: Masthead Split (strict reading order 0 -> 1 -> 2 -> 3 -> 4)
      if (!heroIsWord1) {
        const row1H = 256 * sf;
        const microW = Math.min(sw * 0.34, 284 * sf);
        const heroW = sw - microW - colGap;
        const microGap = 12 * sf;
        const microH = (row1H - microGap) * 0.5;

        tiles[0] = { x: sx, y: sy, w: microW, h: microH, style: 'kinetic_micro', role: 'hero', align: 'right', wordIdx: 0 };
        tiles[1] = { x: sx, y: sy + microH + microGap, w: microW, h: microH, style: 'kinetic_micro', role: 'hero', align: 'right', wordIdx: 1 };
        tiles[2] = { x: sx + microW + colGap, y: sy, w: heroW, h: row1H, style: 'kinetic_gold_hero', role: 'hero', wordIdx: 2 };

        const ruleY = sy + row1H + 14 * sf;
        hairlines.push({ x: sx, y: ruleY, w: sw, align: 'center', delay: 0.14 });

        const botY = ruleY + 16 * sf;
        const botH = 156 * sf;
        const pillW = Math.min(sw * 0.42, 372 * sf);
        const editW = sw - pillW - colGap;
        tiles[3] = { x: sx, y: botY, w: editW, h: botH, style: 'kinetic_serif', role: 'editorial', align: 'right', wordIdx: 3 };
        tiles[4] = { x: sx + editW + colGap, y: botY + 18 * sf, w: pillW, h: 120 * sf, style: 'kinetic_pill', role: 'bold', wordIdx: 4 };
        actualH = botY + botH - sy;
      } else {
        const row1H = 188 * sf;
        const microW = Math.min(sw * 0.30, 250 * sf);
        const heroW = sw - microW - colGap;
        tiles[0] = { x: sx, y: sy, w: microW, h: row1H, style: 'kinetic_micro', role: 'hero', align: 'right', wordIdx: 0 };
        tiles[1] = { x: sx + microW + colGap, y: sy, w: heroW, h: row1H, style: 'kinetic_gold_hero', role: 'hero', wordIdx: 1 };

        const kickY = sy + row1H + 12 * sf;
        const kickH = 60 * sf;
        tiles[2] = { x: sx, y: kickY, w: sw, h: kickH, style: 'kinetic_kicker', role: 'mono', align: 'center', wordIdx: 2 };

        const ruleY = kickY + kickH + 12 * sf;
        hairlines.push({ x: sx, y: ruleY, w: sw, align: 'center', delay: 0.14 });

        const botY = ruleY + 14 * sf;
        const botH = 152 * sf;
        const pillW = Math.min(sw * 0.42, 372 * sf);
        const editW = sw - pillW - colGap;
        tiles[3] = { x: sx, y: botY, w: editW, h: botH, style: 'kinetic_serif', role: 'editorial', align: 'right', wordIdx: 3 };
        tiles[4] = { x: sx + editW + colGap, y: botY + 16 * sf, w: pillW, h: 120 * sf, style: 'kinetic_pill', role: 'bold', wordIdx: 4 };
        actualH = botY + botH - sy;
      }
    } else if (kVariant === 1) {
      // Variant B: Stacked Editorial Poster
      if (!heroIsWord1) {
        const eyeH = 68 * sf;
        const insetX = Math.min(sw * 0.12, 96 * sf);
        const wordW = Math.min((sw - insetX * 2) * 0.44, 272 * sf);
        tiles[0] = { x: sx + insetX, y: sy, w: wordW, h: eyeH, style: 'kinetic_eyebrow', role: 'hero', align: 'left', wordIdx: 0 };
        tiles[1] = { x: sx + sw - insetX - wordW, y: sy, w: wordW, h: eyeH, style: 'kinetic_eyebrow', role: 'hero', align: 'right', wordIdx: 1 };
        hairlines.push({ eyebrowPair: [0, 1, 28 * sf], y: sy + eyeH * 0.5, align: 'center', triggerTime: segStart + 0.04, bright: true });

        const heroY = sy + eyeH + 12 * sf;
        const heroH = 244 * sf;
        tiles[2] = { x: sx, y: heroY, w: sw, h: heroH, style: 'kinetic_gold_hero', role: 'hero', wordIdx: 2 };

        const ruleY = heroY + heroH + 14 * sf;
        hairlines.push({ x: sx, y: ruleY, w: sw, align: 'center', triggerTime: (words[2]?.start ?? segStart) + 0.02, bright: true });

        const botY = ruleY + 16 * sf;
        const botH = 156 * sf;
        const pillW = Math.min(sw * 0.42, 372 * sf);
        const editW = sw - pillW - colGap;
        tiles[3] = { x: sx, y: botY, w: editW, h: botH, style: 'kinetic_serif', role: 'editorial', align: 'right', wordIdx: 3 };
        tiles[4] = { x: sx + editW + colGap, y: botY + 18 * sf, w: pillW, h: 120 * sf, style: 'kinetic_pill', role: 'bold', wordIdx: 4 };
        actualH = botY + botH - sy;
      } else {
        // 4-tier Seg 2 stack
        const eyeH = 64 * sf;
        tiles[0] = { x: sx, y: sy, w: sw, h: eyeH, style: 'kinetic_kicker', role: 'mono', align: 'center', wordIdx: 0 };

        const heroY = sy + eyeH + 12 * sf;
        const heroH = 208 * sf;
        tiles[1] = { x: sx, y: heroY, w: sw, h: heroH, style: 'kinetic_gold_hero', role: 'hero', wordIdx: 1 };

        const kickY = heroY + heroH + 16 * sf;
        const kickH = 64 * sf;
        tiles[2] = { x: sx, y: kickY, w: sw, h: kickH, style: 'kinetic_kicker', role: 'mono', align: 'center', wordIdx: 2 };

        const botY = kickY + kickH + 12 * sf;
        const botH = 152 * sf;
        const pillW = Math.min(sw * 0.42, 380 * sf);
        const editW = sw - pillW - colGap;
        tiles[3] = { x: sx, y: botY, w: editW, h: botH, style: 'kinetic_serif', role: 'editorial', align: 'right', wordIdx: 3 };
        tiles[4] = { x: sx + editW + colGap, y: botY + 16 * sf, w: pillW, h: 120 * sf, style: 'kinetic_pill', role: 'bold', wordIdx: 4 };
        actualH = botY + botH - sy;
      }
    } else {
      // Variant C: Asymmetric Swiss Masthead (strict reading order 0 -> 1 -> 2 -> 3 -> 4)
      if (!heroIsWord1) {
        const eyeH = 68 * sf;
        const insetX = Math.min(sw * 0.12, 96 * sf);
        const wordW = Math.min((sw - insetX * 2) * 0.44, 272 * sf);

        tiles[0] = { x: sx + insetX, y: sy, w: wordW, h: eyeH, style: 'kinetic_eyebrow', role: 'hero', align: 'left', wordIdx: 0 };
        tiles[1] = { x: sx + sw - insetX - wordW, y: sy, w: wordW, h: eyeH, style: 'kinetic_eyebrow', role: 'hero', align: 'right', wordIdx: 1 };
        hairlines.push({ eyebrowPair: [0, 1, 28 * sf], y: sy + eyeH * 0.5, align: 'center', triggerTime: segStart + 0.04, bright: true });

        const heroY = sy + eyeH + 12 * sf;
        const heroH = 248 * sf;
        tiles[2] = { x: sx, y: heroY, w: sw, h: heroH, style: 'kinetic_gold_hero', role: 'hero', wordIdx: 2 };

        const ruleY = heroY + heroH + 14 * sf;
        hairlines.push({ x: sx, y: ruleY, w: sw, align: 'center', triggerTime: (words[2]?.start ?? segStart) + 0.02, bright: true });

        const botY = ruleY + 16 * sf;
        const botH = 156 * sf;
        const pillW = Math.min(sw * ((Number(seed) || 42) % 2 === 1 ? 0.38 : 0.44), 372 * sf);
        const editW = sw - pillW - colGap;
        tiles[3] = { x: sx, y: botY, w: editW, h: botH, style: 'kinetic_serif', role: 'editorial', align: 'right', wordIdx: 3 };
        tiles[4] = { x: sx + editW + colGap, y: botY + 18 * sf, w: pillW, h: 120 * sf, style: 'kinetic_pill', role: 'bold', wordIdx: 4 };
        actualH = botY + botH - sy;
      } else {
        const kickH = 60 * sf;
        tiles[0] = { x: sx, y: sy, w: sw, h: kickH, style: 'kinetic_kicker', role: 'mono', align: 'center', wordIdx: 0 };

        const heroY = sy + kickH + 12 * sf;
        const heroH = 216 * sf;
        const rightW = Math.min(sw * 0.28, 240 * sf);
        const heroW = sw - rightW - colGap;
        tiles[1] = { x: sx, y: heroY, w: heroW, h: heroH, style: 'kinetic_gold_hero', role: 'hero', wordIdx: 1 };
        tiles[2] = { x: sx + heroW + colGap, y: heroY, w: rightW, h: heroH, style: 'kinetic_micro', role: 'hero', align: 'left', wordIdx: 2 };

        const ruleY = heroY + heroH + 14 * sf;
        hairlines.push({ x: sx, y: ruleY, w: sw, align: 'center', triggerTime: (words[1]?.start ?? segStart) + 0.02, bright: true });

        const botY = ruleY + 16 * sf;
        const botH = 152 * sf;
        const pillW = Math.min(sw * 0.42, 372 * sf);
        const editW = sw - pillW - colGap;
        tiles[3] = { x: sx, y: botY, w: editW, h: botH, style: 'kinetic_serif', role: 'editorial', align: 'right', wordIdx: 3 };
        tiles[4] = { x: sx + editW + colGap, y: botY + 16 * sf, w: pillW, h: 120 * sf, style: 'kinetic_pill', role: 'bold', wordIdx: 4 };
        actualH = botY + botH - sy;
      }
    }
  } else if (n === 1) {
    const heroH = 280 * sf;
    tiles[0] = { x: sx, y: sy, w: sw, h: heroH, style: 'kinetic_gold_hero', role: 'hero', wordIdx: 0 };
    actualH = heroH;
  } else if (n === 2) {
    const heroIdx = words[0].role === 'hero' ? 0 : 1;
    if (heroIdx === 0) {
      const heroH = 240 * sf;
      const pillH = 112 * sf;
      tiles[0] = { x: sx, y: sy, w: sw, h: heroH, style: 'kinetic_gold_hero', role: 'hero', wordIdx: 0 };
      tiles[1] = { x: sx + sw * 0.22, y: sy + heroH + rowGap, w: sw * 0.56, h: pillH, style: 'kinetic_pill', role: 'bold', wordIdx: 1 };
      actualH = heroH + rowGap + pillH;
    } else {
      const kickH = 68 * sf;
      const heroH = 248 * sf;
      tiles[0] = { x: sx, y: sy, w: sw, h: kickH, style: 'kinetic_kicker', role: 'mono', align: 'center', wordIdx: 0 };
      tiles[1] = { x: sx, y: sy + kickH + rowGap, w: sw, h: heroH, style: 'kinetic_gold_hero', role: 'hero', wordIdx: 1 };
      actualH = kickH + rowGap + heroH;
    }
  } else if (n === 3) {
    const heroIdx = Math.max(0, words.findIndex((w) => w.role === 'hero'));
    if (heroIdx === 2) {
      const eyeH = 68 * sf;
      const insetX = Math.min(sw * 0.12, 96 * sf);
      const wordW = Math.min((sw - insetX * 2) * 0.44, 272 * sf);
      tiles[0] = { x: sx + insetX, y: sy, w: wordW, h: eyeH, style: 'kinetic_eyebrow', role: 'hero', align: 'left', wordIdx: 0 };
      tiles[1] = { x: sx + sw - insetX - wordW, y: sy, w: wordW, h: eyeH, style: 'kinetic_eyebrow', role: 'hero', align: 'right', wordIdx: 1 };
      hairlines.push({ eyebrowPair: [0, 1, 28 * sf], y: sy + eyeH * 0.5, align: 'center', triggerTime: segStart + 0.04, bright: true });
      const heroH = 244 * sf;
      tiles[2] = { x: sx, y: sy + eyeH + rowGap, w: sw, h: heroH, style: 'kinetic_gold_hero', role: 'hero', wordIdx: 2 };
      actualH = eyeH + rowGap + heroH;
    } else if (heroIdx === 0) {
      const heroH = 236 * sf;
      const botY = sy + heroH + rowGap;
      const botH = 148 * sf;
      const pillW = Math.min(sw * 0.42, 372 * sf);
      const editW = sw - pillW - colGap;
      tiles[0] = { x: sx, y: sy, w: sw, h: heroH, style: 'kinetic_gold_hero', role: 'hero', wordIdx: 0 };
      hairlines.push({ x: sx, y: sy + heroH + rowGap * 0.45, w: sw, align: 'center', triggerTime: segStart + 0.04, bright: true });
      tiles[1] = { x: sx, y: botY, w: editW, h: botH, style: 'kinetic_serif', role: 'editorial', align: 'right', wordIdx: 1 };
      tiles[2] = { x: sx + editW + colGap, y: botY + 14 * sf, w: pillW, h: 120 * sf, style: 'kinetic_pill', role: 'bold', wordIdx: 2 };
      actualH = heroH + rowGap + botH;
    } else {
      const kickH = 64 * sf;
      const heroH = 216 * sf;
      const pillH = 112 * sf;
      tiles[0] = { x: sx, y: sy, w: sw, h: kickH, style: 'kinetic_kicker', role: 'mono', align: 'center', wordIdx: 0 };
      tiles[1] = { x: sx, y: sy + kickH + rowGap, w: sw, h: heroH, style: 'kinetic_gold_hero', role: 'hero', wordIdx: 1 };
      tiles[2] = { x: sx + sw * 0.22, y: sy + kickH + heroH + rowGap * 2, w: sw * 0.56, h: pillH, style: 'kinetic_pill', role: 'bold', wordIdx: 2 };
      actualH = kickH + heroH + pillH + rowGap * 2;
    }
  } else if (n === 4) {
    const heroIdx = Math.max(0, words.findIndex((w) => w.role === 'hero'));
    if (heroIdx >= 2) {
      const eyeH = 66 * sf;
      const insetX = Math.min(sw * 0.12, 96 * sf);
      const wordW = Math.min((sw - insetX * 2) * 0.44, 272 * sf);
      tiles[0] = { x: sx + insetX, y: sy, w: wordW, h: eyeH, style: 'kinetic_eyebrow', role: 'hero', align: 'left', wordIdx: 0 };
      tiles[1] = { x: sx + sw - insetX - wordW, y: sy, w: wordW, h: eyeH, style: 'kinetic_eyebrow', role: 'hero', align: 'right', wordIdx: 1 };
      hairlines.push({ eyebrowPair: [0, 1, 28 * sf], y: sy + eyeH * 0.5, align: 'center', triggerTime: segStart + 0.04, bright: true });
      const heroY = sy + eyeH + rowGap;
      const heroH = 224 * sf;
      const pillW = Math.min(sw * 0.42, 360 * sf);
      if (heroIdx === 2) {
        tiles[2] = { x: sx, y: heroY, w: sw, h: heroH, style: 'kinetic_gold_hero', role: 'hero', wordIdx: 2 };
        const botY = heroY + heroH + rowGap;
        tiles[3] = { x: sx + (sw - pillW) * 0.5, y: botY, w: pillW, h: 112 * sf, style: 'kinetic_pill', role: 'bold', wordIdx: 3 };
        actualH = botY + 112 * sf - sy;
      } else {
        const editW = sw - pillW - colGap;
        tiles[2] = { x: sx, y: heroY, w: editW, h: 140 * sf, style: 'kinetic_serif', role: 'editorial', align: 'right', wordIdx: 2 };
        tiles[3] = { x: sx + editW + colGap, y: heroY + 10 * sf, w: pillW, h: 120 * sf, style: 'kinetic_pill', role: 'bold', wordIdx: 3 };
        actualH = heroY + 140 * sf - sy;
      }
    } else {
      const kickH = 64 * sf;
      const heroY = sy + kickH + rowGap;
      const heroH = 216 * sf;
      tiles[0] = { x: sx, y: sy, w: sw, h: kickH, style: 'kinetic_kicker', role: 'mono', align: 'center', wordIdx: 0 };
      tiles[1] = { x: sx, y: heroY, w: sw, h: heroH, style: 'kinetic_gold_hero', role: 'hero', wordIdx: 1 };
      const botY = heroY + heroH + rowGap;
      const botH = 148 * sf;
      const pillW = Math.min(sw * 0.42, 372 * sf);
      const editW = sw - pillW - colGap;
      tiles[2] = { x: sx, y: botY, w: editW, h: botH, style: 'kinetic_serif', role: 'editorial', align: 'right', wordIdx: 2 };
      tiles[3] = { x: sx + editW + colGap, y: botY + 14 * sf, w: pillW, h: 120 * sf, style: 'kinetic_pill', role: 'bold', wordIdx: 3 };
      actualH = botY + botH - sy;
    }
  } else {
    // 6..8 words: Zero-orphan multi-tier poster stack (eyebrow pair -> hero -> optional kicker -> 2-3 item bottom row)
    let curY = sy;
    let idx = 0;
    const heroIdx = Math.max(0, words.findIndex((w) => w.role === 'hero'));

    // Tier 1: top eyebrow pair (2 words) if at least 2 words before hero or n >= 6
    if (heroIdx >= 2) {
      const eyeH = 64 * sf;
      const insetX = Math.min(sw * 0.10, 84 * sf);
      const wordW = Math.min((sw - insetX * 2) * 0.44, 268 * sf);
      tiles[0] = { x: sx + insetX, y: curY, w: wordW, h: eyeH, style: 'kinetic_eyebrow', role: 'hero', align: 'left', wordIdx: 0 };
      tiles[1] = { x: sx + sw - insetX - wordW, y: curY, w: wordW, h: eyeH, style: 'kinetic_eyebrow', role: 'hero', align: 'right', wordIdx: 1 };
      hairlines.push({ eyebrowPair: [0, 1, 28 * sf], y: curY + eyeH * 0.5, align: 'center', triggerTime: segStart + 0.04, bright: true });
      curY += eyeH + rowGap;
      idx = 2;
    } else if (heroIdx === 1) {
      const kickH = 60 * sf;
      tiles[0] = { x: sx, y: curY, w: sw, h: kickH, style: 'kinetic_kicker', role: 'mono', align: 'center', wordIdx: 0 };
      curY += kickH + rowGap;
      idx = 1;
    }

    // Extra pre-hero rows if heroIdx is deep in the segment
    while (heroIdx - idx >= 2) {
      const preRow = splitRow(sx, curY, sw, 68 * sf, [0.48, 0.52], colGap);
      tiles[idx] = { ...preRow[0], style: 'kinetic_micro', role: 'hero', align: 'right', wordIdx: idx };
      tiles[idx + 1] = { ...preRow[1], style: 'kinetic_micro', role: 'hero', align: 'left', wordIdx: idx + 1 };
      curY += 68 * sf + rowGap;
      idx += 2;
    }
    if (heroIdx - idx === 1) {
      const kickH = 58 * sf;
      tiles[idx] = { x: sx, y: curY, w: sw, h: kickH, style: 'kinetic_kicker', role: 'mono', align: 'center', wordIdx: idx };
      curY += kickH + rowGap;
      idx += 1;
    }

    // Hero Tier
    const heroH = 212 * sf;
    tiles[idx] = { x: sx, y: curY, w: sw, h: heroH, style: 'kinetic_gold_hero', role: 'hero', wordIdx: idx };
    hairlines.push({ x: sx, y: curY + heroH + rowGap * 0.45, w: sw, align: 'center', triggerTime: (words[idx]?.start ?? segStart) + 0.02, bright: true });
    curY += heroH + rowGap;
    idx += 1;

    // Remaining words after hero: pack into balanced rows of 2 or 3 (zero orphan rows)
    while (idx < n) {
      const rem = n - idx;
      if (rem === 1) {
        const pillW = Math.min(sw * 0.52, 420 * sf);
        tiles[idx] = { x: sx + (sw - pillW) * 0.5, y: curY, w: pillW, h: 112 * sf, style: 'kinetic_pill', role: 'bold', wordIdx: idx };
        curY += 112 * sf;
        idx += 1;
      } else if (rem === 2) {
        const botH = 144 * sf;
        const pillW = Math.min(sw * 0.42, 372 * sf);
        const editW = sw - pillW - colGap;
        tiles[idx] = { x: sx, y: curY, w: editW, h: botH, style: 'kinetic_serif', role: 'editorial', align: 'right', wordIdx: idx };
        tiles[idx + 1] = { x: sx + editW + colGap, y: curY + 12 * sf, w: pillW, h: 120 * sf, style: 'kinetic_pill', role: 'bold', wordIdx: idx + 1 };
        curY += botH;
        idx += 2;
      } else if (rem === 3) {
        const rowH = 128 * sf;
        const rBoxes = splitRow(sx, curY, sw, rowH, [0.28, 0.36, 0.36], colGap);
        tiles[idx] = { ...rBoxes[0], style: 'kinetic_micro', role: 'hero', align: 'center', wordIdx: idx };
        tiles[idx + 1] = { ...rBoxes[1], style: 'kinetic_serif', role: 'editorial', align: 'center', wordIdx: idx + 1 };
        tiles[idx + 2] = { ...rBoxes[2], y: curY + 6 * sf, h: 116 * sf, style: 'kinetic_pill', role: 'bold', wordIdx: idx + 2 };
        curY += rowH;
        idx += 3;
      } else {
        // Take 2 words (or 3 if rem === 5 -> 2 + 3; if rem === 6 -> 3 + 3; if rem === 7 -> 2 + 2 + 3)
        const take = rem === 6 ? 3 : 2;
        const rowH = 82 * sf;
        const ratios = take === 3 ? [0.33, 0.34, 0.33] : [0.48, 0.52];
        const rTop = splitRow(sx, curY, sw, rowH, ratios, colGap);
        for (let k = 0; k < take; k++) {
          tiles[idx + k] = { ...rTop[k], style: 'kinetic_micro', role: 'hero', align: k === 0 ? 'right' : 'left', wordIdx: idx + k };
        }
        curY += rowH + rowGap;
        idx += take;
      }
    }
    actualH = curY - sy;
  }

  // Re-center kinetic_collage vertically around style.positionY and clamp inside canvas
  const height = Math.max(1, Number(canvasSize?.height) || REFERENCE_HEIGHT);
  const marginY = Math.max(24 * sf, height * 0.05);
  const posY = clamp(Number(style?.positionY ?? 58), 10, 90) / 100;
  const targetSy = clamp(height * posY - actualH * 0.5, marginY, Math.max(marginY, height - actualH - marginY));
  const deltaY = targetSy - sy;
  if (Math.abs(deltaY) > 0.5) {
    for (const t of tiles) {
      if (t) t.y += deltaY;
    }
    for (const hl of hairlines) {
      hl.y += deltaY;
    }
  }

  return {
    idx: kVariant,
    stage: { ...stage, y: targetSy, gridY: targetSy, h: actualH },
    words,
    tiles,
    hairlines,
    template: tpl,
    seed
  };
}
