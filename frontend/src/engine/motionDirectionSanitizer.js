/**
 * Strict Sanitizer & Demo Blueprints for AutoCaption v4 AI Motion Director.
 * Zero eval()/Function() execution; strictly validates beat modes, monotonic
 * timestamps, SFX cues, Tier-1 human-craft fields, and Tier-2 declarative layers.
 */

export const MOTION_DIRECTION_SCHEMA_VERSION = 'autocaption.motion_director.v4';

export const ALLOWED_BEAT_MODES = [
  'editorial_cluster',
  'minimal_story',
  'dynamic_grid',
  'striped_hero',
  'project_counter',
  'chart_callout',
  'accent_punch',
  'quiet_luxury',
  'bracket_reel',
  'editorial_outro',
  'custom_scene'
];

export const ALLOWED_TIER2_LAYERS = [
  'concentric_ring',
  'corner_viewfinders',
  'kinetic_rule',
  'polygon_burst',
  'grid_overlay'
];

export const ALLOWED_SFX_CUES = ['whoosh', 'pop', 'tick'];

const ALLOWED_PROVIDERS = new Set(['mcp', 'openai', 'anthropic', 'gemini', 'openai_compatible', 'demo']);
const ALLOWED_CHROME_TYPES = new Set(['none', 'slide_dots']);
const ALLOWED_BG_TYPES = new Set(['video_passthrough', 'portrait_ken_burns']);
const ALLOWED_TRANSITION_STYLES = new Set([
  'luxury_editorial',
  'char_slit_ae',
  'silk_camera',
  'chromatic_snap',
  'cut',
  'fade'
]);
const TRANSPARENT_MODES = new Set(['editorial_cluster', 'minimal_story', 'dynamic_grid']);
const ALLOWED_ASPECTS = new Set(['9:16', '16:9', '1:1', '4:5']);

const FORBIDDEN_KEYS = new Set([
  'code',
  'script',
  'eval',
  'fn',
  'func',
  'function',
  'handler',
  'render',
  'renderjs',
  'renderfn',
  'customcode',
  'customjs',
  'js',
  'html',
  '__proto__',
  'constructor',
  'prototype'
]);

const UNSAFE_STRING_RE = /<\s*script|javascript:|eval\s*\(|new\s+Function\s*\(|Function\s*\(/i;
const SAFE_COLOR_RE = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.\s,%]+\)|[a-zA-Z]{3,24})$/;

const FONT_ALIAS_MAP = {
  unifrakturmaguntiaembed: 'UnifrakturMaguntia',
  playfairregularembed: 'Playfair Display',
  playfairitalicembed: 'Playfair Display',
  playfairboldembed: 'Playfair Display',
  playfairbolditalicembed: 'Playfair Display',
  montserratblackembed: 'Montserrat',
  intersemiembed: 'Inter',
  bebasneueembed: 'Bebas Neue',
  outfitextraboldembed: 'Outfit'
};

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function roundMs(val) {
  return Math.round(val * 1000) / 1000;
}

function toFinite(val, fallback) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeText(val, maxLen = 240, fallback = '') {
  if (val === null || val === undefined) return fallback;
  let cleaned = '';
  for (const ch of String(val)) {
    const code = ch.charCodeAt(0);
    if (code === 0x7f || (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d)) continue;
    cleaned += ch;
  }
  const raw = cleaned.trim();
  if (!raw || UNSAFE_STRING_RE.test(raw)) return fallback;
  return raw.slice(0, maxLen);
}

function sanitizeColor(val, fallback = '#FFFFFF') {
  if (val === null || val === undefined) return fallback;
  const s = String(val).trim();
  if (!s || UNSAFE_STRING_RE.test(s) || /[;{}<>]/.test(s)) return fallback;
  return SAFE_COLOR_RE.test(s) ? s : fallback;
}

function normalizeFontName(val, fallback = 'Inter') {
  const clean = sanitizeText(val, 80, '');
  if (!clean) return fallback;
  return FONT_ALIAS_MAP[clean.toLowerCase()] || clean;
}

const ROLE_TO_FONT_DEFAULTS = {
  blackletter: ['UnifrakturMaguntia', false, true],
  gothic: ['UnifrakturMaguntia', false, true],
  serif: ['Playfair Display', false, false],
  editorial: ['Playfair Display', false, false],
  editorial_serif: ['Playfair Display', false, false],
  italic: ['Playfair Display', true, false],
  editorial_italic: ['Playfair Display', true, false],
  mono: ['JetBrains Mono', false, false],
  tag: ['JetBrains Mono', false, false],
  meta: ['JetBrains Mono', false, false],
  display: ['Bebas Neue', false, false],
  hero: ['Bebas Neue', false, false],
  condensed: ['Bebas Neue', false, false],
  bold: ['Montserrat', false, false],
  impact: ['Montserrat', false, false],
  quiet: ['Inter', false, false],
  sans: ['Inter', false, false],
  body: ['Inter', false, false]
};

function resolveRoleLineDefaults(rawItem) {
  const role = sanitizeText(rawItem?.role, 32, '').toLowerCase();
  const roleTuple = ROLE_TO_FONT_DEFAULTS[role] || null;
  const hasExplicitFont = rawItem?.font !== undefined && rawItem?.font !== null && String(rawItem.font).trim() !== '';
  const font = hasExplicitFont
    ? normalizeFontName(rawItem.font, roleTuple ? roleTuple[0] : 'Inter')
    : (roleTuple ? roleTuple[0] : 'Inter');
  const italic = rawItem?.italic !== undefined ? Boolean(rawItem.italic) : (roleTuple ? roleTuple[1] : false);
  const glow = rawItem?.glow !== undefined ? Boolean(rawItem.glow) : (roleTuple ? roleTuple[2] : false);
  return { role, font, italic, glow };
}

function hasForbiddenPayload(obj, seen = new Set()) {
  if (!obj || typeof obj !== 'object') return false;
  if (seen.has(obj)) return false;
  seen.add(obj);
  if (Array.isArray(obj)) {
    return obj.some((item) =>
      typeof item === 'string' ? UNSAFE_STRING_RE.test(item) : hasForbiddenPayload(item, seen)
    );
  }
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_KEYS.has(String(k).toLowerCase())) return true;
    if (typeof v === 'string' && UNSAFE_STRING_RE.test(v)) return true;
    if (v && typeof v === 'object' && hasForbiddenPayload(v, seen)) return true;
  }
  return false;
}

function sanitizeSfxList(rawSfx) {
  if (!rawSfx) return [];
  const items = Array.isArray(rawSfx) ? rawSfx : [rawSfx];
  const out = [];
  for (const item of items) {
    const cue = String(item || '').trim().toLowerCase();
    if (ALLOWED_SFX_CUES.includes(cue)) {
      out.push(cue);
      if (out.length >= 4) break;
    }
  }
  return out;
}

function sanitizeTier2(rawTier2, strict = false) {
  if (!rawTier2 || typeof rawTier2 !== 'object' || Array.isArray(rawTier2)) {
    if (strict && rawTier2 !== null && rawTier2 !== undefined) {
      throw new Error('Invalid tier2 custom scene object.');
    }
    return null;
  }
  if (hasForbiddenPayload(rawTier2)) {
    if (strict) {
      throw new Error('Unsafe script/code payload rejected in tier2 custom scene.');
    }
    return null;
  }
  const layerType = String(rawTier2.layerType || '').trim().toLowerCase();
  if (!ALLOWED_TIER2_LAYERS.includes(layerType)) {
    if (strict) {
      throw new Error(`Unsupported tier2 layerType: ${layerType || '(empty)'}`);
    }
    return null;
  }

  const rp = (rawTier2.params && typeof rawTier2.params === 'object' && !Array.isArray(rawTier2.params))
    ? rawTier2.params
    : {};

  const params = {};
  if (rp.ringText !== undefined) {
    params.ringText = sanitizeText(rp.ringText, 120, 'AUTOCAPTION · HUMAN CRAFT · ');
  }
  if (rp.label !== undefined) {
    params.label = sanitizeText(rp.label, 80, '');
  }
  if (rp.radiusRef !== undefined) {
    params.radiusRef = roundMs(clamp(toFinite(rp.radiusRef, 384), 24, 900));
  }
  if (rp.radius !== undefined) {
    params.radius = roundMs(clamp(toFinite(rp.radius, 180), 24, 900));
  }
  if (rp.speed !== undefined) {
    params.speed = roundMs(clamp(toFinite(rp.speed, 0.42), -4, 4));
  }
  if (rp.strokeWidth !== undefined) {
    params.strokeWidth = roundMs(clamp(toFinite(rp.strokeWidth, 2), 0.5, 24));
  }
  if (rp.opacity !== undefined) {
    params.opacity = roundMs(clamp(toFinite(rp.opacity, 0.22), 0, 1));
  }
  if (rp.accentColor !== undefined) {
    params.accentColor = sanitizeColor(rp.accentColor, '#FF4422');
  }
  if (rp.color !== undefined) {
    params.color = sanitizeColor(rp.color, '#FFFFFF');
  }
  if (rp.inset !== undefined) {
    params.inset = roundMs(clamp(toFinite(rp.inset, 28), 0, 240));
  }
  if (rp.arm !== undefined) {
    params.arm = roundMs(clamp(toFinite(rp.arm, 22), 4, 160));
  }
  if (rp.sides !== undefined) {
    params.sides = Math.round(clamp(toFinite(rp.sides, 6), 3, 24));
  }
  if (rp.count !== undefined) {
    params.count = Math.round(clamp(toFinite(rp.count, 12), 1, 64));
  }
  if (rp.spacing !== undefined) {
    params.spacing = roundMs(clamp(toFinite(rp.spacing, 48), 8, 320));
  }
  if (rp.fontFamily !== undefined) {
    params.fontFamily = normalizeFontName(rp.fontFamily, 'JetBrains Mono');
  }
  for (const coordKey of ['x', 'y', 'width', 'height']) {
    if (rp[coordKey] !== undefined) {
      params[coordKey] = roundMs(clamp(toFinite(rp[coordKey], 0), -1920, 3840));
    }
  }

  return { layerType, params };
}

function sanitizeInlineRuns(rawInline) {
  if (!Array.isArray(rawInline)) return [];
  const out = [];
  for (const run of rawInline.slice(0, 12)) {
    if (!run || typeof run !== 'object') continue;
    const text = sanitizeText(run.text, 120, '');
    if (!text) continue;
    const { role, font, italic, glow } = resolveRoleLineDefaults(run);
    const nextRun = {
      text,
      font,
      size: Math.round(clamp(toFinite(run.size, 28), 10, 240)),
      color: sanitizeColor(run.color, '#FFFFFF'),
      glow
    };
    if (role) nextRun.role = role;
    if (run.colorTo) nextRun.colorTo = sanitizeColor(run.colorTo, nextRun.color);
    if (run.glowColor) nextRun.glowColor = sanitizeColor(run.glowColor, 'rgba(244, 202, 100, 0.48)');
    if (run.yAdjust !== undefined) nextRun.yAdjust = roundMs(clamp(toFinite(run.yAdjust, 0), -200, 200));
    if (italic || run.italic !== undefined) nextRun.italic = italic;
    out.push(nextRun);
  }
  return out;
}

function sanitizeLines(rawLines) {
  if (!Array.isArray(rawLines)) return [];
  const out = [];
  let cursorY = 0;
  for (const ln of rawLines.slice(0, 12)) {
    if (!ln || typeof ln !== 'object') continue;
    if (Array.isArray(ln.inline)) {
      const inline = sanitizeInlineRuns(ln.inline);
      if (!inline.length) continue;
      const maxSpanSize = inline.reduce((mx, r) => Math.max(mx, r.size || 28), 28);
      const hasExplicitY = ln.yOffset !== undefined && ln.yOffset !== null;
      const yOffset = hasExplicitY
        ? roundMs(clamp(toFinite(ln.yOffset, cursorY), -600, 600))
        : Math.round(cursorY * 100) / 100;
      cursorY = yOffset + Math.round(maxSpanSize * 1.18 * 100) / 100;
      out.push({
        inline,
        xOffset: roundMs(clamp(toFinite(ln.xOffset, 0), -600, 600)),
        yOffset
      });
    } else {
      const text = sanitizeText(ln.text, 160, '');
      if (!text) continue;
      const { role, font, italic, glow } = resolveRoleLineDefaults(ln);
      const size = Math.round(clamp(toFinite(ln.size, 28), 10, 240));
      const hasExplicitY = ln.yOffset !== undefined && ln.yOffset !== null;
      const yOffset = hasExplicitY
        ? roundMs(clamp(toFinite(ln.yOffset, cursorY), -600, 600))
        : Math.round(cursorY * 100) / 100;
      cursorY = yOffset + Math.round(size * 1.18 * 100) / 100;
      const nextLn = {
        text,
        font,
        size,
        color: sanitizeColor(ln.color, '#FFFFFF'),
        xOffset: roundMs(clamp(toFinite(ln.xOffset, 0), -600, 600)),
        yOffset,
        glow
      };
      if (role) nextLn.role = role;
      if (ln.colorTo) nextLn.colorTo = sanitizeColor(ln.colorTo, nextLn.color);
      if (ln.glowColor) nextLn.glowColor = sanitizeColor(ln.glowColor, 'rgba(244, 202, 100, 0.48)');
      if (italic || ln.italic !== undefined) nextLn.italic = italic;
      out.push(nextLn);
    }
  }
  return out;
}

function sanitizeBeat(rawBeat, idx, strict = false) {
  if (!rawBeat || typeof rawBeat !== 'object') return null;
  if (strict && hasForbiddenPayload(rawBeat)) {
    throw new Error(`Unsafe payload rejected in beat ${idx + 1}.`);
  }

  let mode = String(rawBeat.mode || 'editorial_cluster').trim().toLowerCase();
  if (!ALLOWED_BEAT_MODES.includes(mode)) {
    mode = 'editorial_cluster';
  }

  const tier2 = rawBeat.tier2 ? sanitizeTier2(rawBeat.tier2, strict) : null;
  if (mode === 'custom_scene' && !tier2) {
    mode = 'editorial_cluster';
  }

  const rawTr = (rawBeat.transition && typeof rawBeat.transition === 'object') ? rawBeat.transition : {};
  const trStyle = String(rawTr.style || 'luxury_editorial').trim().toLowerCase();

  const defaultBgOpacity = TRANSPARENT_MODES.has(mode) ? 0 : 1;
  const beat = {
    id: sanitizeText(rawBeat.id, 48, `b${idx + 1}`) || `b${idx + 1}`,
    label: sanitizeText(rawBeat.label, 80, `Beat ${idx + 1}`) || `Beat ${idx + 1}`,
    start: roundMs(Math.max(0, toFinite(rawBeat.start, 0))),
    end: roundMs(Math.max(0.08, toFinite(rawBeat.end, toFinite(rawBeat.start, 0) + 1.5))),
    segmentId: rawBeat.segmentId ? sanitizeText(rawBeat.segmentId, 64, '') || null : null,
    mode,
    sfx: sanitizeSfxList(rawBeat.sfx),
    bgOpacity: roundMs(clamp(toFinite(rawBeat.bgOpacity, defaultBgOpacity), 0, 1)),
    transition: {
      style: ALLOWED_TRANSITION_STYLES.has(trStyle) ? trStyle : 'luxury_editorial',
      duration: roundMs(clamp(toFinite(rawTr.duration, 0.34), 0.05, 1.5)),
      blurPx: roundMs(clamp(toFinite(rawTr.blurPx, 6.5), 0, 24))
    }
  };

  if (tier2) beat.tier2 = tier2;
  const bgVal = rawBeat.bg || rawBeat.bgColor;
  if (bgVal) beat.bg = sanitizeColor(bgVal, '#0F1020');
  const inkVal = rawBeat.inkColor || rawBeat.textColor;
  if (inkVal) beat.inkColor = sanitizeColor(inkVal, '#0F1020');
  if (rawBeat.scrimOpacity !== undefined && rawBeat.scrimOpacity !== null) {
    beat.scrimOpacity = roundMs(clamp(toFinite(rawBeat.scrimOpacity, 0), 0, 1));
  }
  if (rawBeat.accentColor) beat.accentColor = sanitizeColor(rawBeat.accentColor, '#FFD93D');
  if (rawBeat.stripeColor) beat.stripeColor = sanitizeColor(rawBeat.stripeColor, '#1A2350');
  if (rawBeat.anchorX !== undefined && rawBeat.anchorX !== null) {
    beat.anchorX = roundMs(clamp(toFinite(rawBeat.anchorX, 96), 0, 1920));
  }
  if (rawBeat.anchorY !== undefined && rawBeat.anchorY !== null) {
    beat.anchorY = roundMs(clamp(toFinite(rawBeat.anchorY, 520), 0, 1920));
  }
  if (rawBeat.anchorXPercent !== undefined && rawBeat.anchorXPercent !== null) {
    beat.anchorXPercent = roundMs(clamp(toFinite(rawBeat.anchorXPercent, 50), 5, 95));
  }
  if (rawBeat.anchorYPercent !== undefined && rawBeat.anchorYPercent !== null) {
    beat.anchorYPercent = roundMs(clamp(toFinite(rawBeat.anchorYPercent, 60), 10, 90));
  }
  const alignVal = String(rawBeat.align || '').trim().toLowerCase();
  if (alignVal === 'left' || alignVal === 'center' || alignVal === 'right') {
    beat.align = alignVal;
  }

  // Mode-specific declarative Tier-1 fields
  if (Array.isArray(rawBeat.lines)) {
    beat.lines = sanitizeLines(rawBeat.lines);
  }
  if (Array.isArray(rawBeat.phrases)) {
    beat.phrases = rawBeat.phrases
      .slice(0, 16)
      .filter((p) => p && typeof p === 'object')
      .map((p) => {
        const ps = roundMs(Math.max(0, toFinite(p.start, beat.start)));
        const pe = roundMs(Math.max(ps + 0.05, toFinite(p.end, beat.end)));
        return { text: sanitizeText(p.text, 160, ''), start: ps, end: pe };
      })
      .filter((p) => p.text);
  }
  if (Array.isArray(rawBeat.segments)) {
    beat.segments = rawBeat.segments
      .slice(0, 12)
      .filter((sg) => sg && typeof sg === 'object')
      .map((sg) => ({
        text: sanitizeText(sg.text, 160, ''),
        italic: Boolean(sg.italic)
      }))
      .filter((sg) => sg.text);
  }
  if (Array.isArray(rawBeat.bars)) {
    beat.bars = rawBeat.bars
      .slice(0, 16)
      .filter((b) => b && typeof b === 'object')
      .map((b) => ({
        label: sanitizeText(b.label, 24, ''),
        value: roundMs(clamp(toFinite(b.value, 0.5), 0.02, 1.0)),
        peak: Boolean(b.peak),
        ...(b.tag ? { tag: sanitizeText(b.tag, 32, '') } : {})
      }));
  }
  if (Array.isArray(rawBeat.confettiColors)) {
    beat.confettiColors = rawBeat.confettiColors
      .slice(0, 8)
      .map((c) => sanitizeColor(c, '#FFD93D'));
  }

  const textProps = [
    ['eyebrow', 80],
    ['headlineLeft', 80],
    ['headlineRight', 80],
    ['subCjk', 120],
    ['topLabel', 64],
    ['bigNum', 24],
    ['totalNum', 24],
    ['projectTitle', 100],
    ['pillLabel', 48],
    ['desc', 160],
    ['calloutTop', 100],
    ['calloutSub', 120],
    ['mainText', 48],
    ['subLabel', 80],
    ['topLeft', 64],
    ['topRight', 64],
    ['prefix', 48],
    ['bracketWord', 48],
    ['suffix', 48],
    ['brandWord', 64],
    ['subtitle', 80],
    ['ringText', 120],
    ['gridTemplate', 32]
  ];
  for (const [key, maxLen] of textProps) {
    if (rawBeat[key] !== undefined && rawBeat[key] !== null) {
      const cleaned = sanitizeText(rawBeat[key], maxLen, '');
      if (cleaned) beat[key] = cleaned;
    }
  }
  if (!beat.mainText && rawBeat.headline) {
    const cleanedHeadline = sanitizeText(rawBeat.headline, 48, '');
    if (cleanedHeadline) beat.mainText = cleanedHeadline;
  }
  if (rawBeat.periodColor) beat.periodColor = sanitizeColor(rawBeat.periodColor, '#FF4422');
  if (rawBeat.totalSegments !== undefined) {
    beat.totalSegments = Math.round(clamp(toFinite(rawBeat.totalSegments, 8), 1, 24));
  }
  if (rawBeat.filledSegments !== undefined) {
    beat.filledSegments = Math.round(clamp(toFinite(rawBeat.filledSegments, 6), 0, 24));
  }
  if (rawBeat.dimAfter !== undefined) {
    beat.dimAfter = roundMs(clamp(toFinite(rawBeat.dimAfter, 0.55), 0, 10));
  }
  if (rawBeat.dimOpacity !== undefined) {
    beat.dimOpacity = roundMs(clamp(toFinite(rawBeat.dimOpacity, 0.26), 0, 1));
  }
  if (rawBeat.gridSeed !== undefined) {
    beat.gridSeed = Math.round(clamp(toFinite(rawBeat.gridSeed, 42), 1, 99999));
  }
  if (rawBeat.gridHeroWordIndex !== undefined && rawBeat.gridHeroWordIndex !== null) {
    beat.gridHeroWordIndex = Math.max(0, Math.trunc(toFinite(rawBeat.gridHeroWordIndex, 0)));
  }

  return beat;
}

/**
 * Strictly validates and normalizes an AI Motion Direction JSON payload.
 */
export function sanitizeMotionDirection(raw, options = {}) {
  const { duration: maxDurationOption = null, strict = false, allowNull = false } = options || {};

  let input = raw;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      if (allowNull) return null;
      input = {};
    } else {
      if (UNSAFE_STRING_RE.test(trimmed)) {
        if (strict) throw new Error('Unsafe executable script rejected in motionDirection JSON.');
        input = {};
      } else {
        input = JSON.parse(trimmed);
      }
    }
  }

  if (input === null || input === undefined) {
    if (allowNull) return null;
    input = {};
  }

  if (typeof input !== 'object' || Array.isArray(input)) {
    if (strict) throw new Error('motionDirection must be a JSON object.');
    input = {};
  }

  if (strict && hasForbiddenPayload(input)) {
    throw new Error('Unsafe script/code keys rejected in motionDirection.');
  }

  // Unwrap Round-3 preview wrapper format ({ activeReel, reels: { ... }, audio, tier2CustomScene })
  let source = input;
  let inheritedAudio = input.audio;
  let inheritedTier2 = input.tier2Enabled ?? input.tier2CustomScene;
  if (!Array.isArray(input.beats) && input.reels && typeof input.reels === 'object') {
    const reelKey = (input.activeReel && input.reels[input.activeReel])
      ? input.activeReel
      : Object.keys(input.reels)[0];
    if (reelKey && input.reels[reelKey] && typeof input.reels[reelKey] === 'object') {
      source = input.reels[reelKey];
    }
  }

  const rawAudio = (source.audio && typeof source.audio === 'object')
    ? source.audio
    : (inheritedAudio && typeof inheritedAudio === 'object' ? inheritedAudio : {});
  const rawChrome = (source.chrome && typeof source.chrome === 'object') ? source.chrome : {};
  const rawBg = (source.background && typeof source.background === 'object') ? source.background : {};

  const provider = String(source.provider || input.provider || 'mcp').trim().toLowerCase();
  const aspect = String(source.aspect || input.aspect || '9:16').trim();
  const bgType = String(rawBg.type || 'video_passthrough').trim().toLowerCase();

  let chromeType = String(rawChrome.type || '').trim().toLowerCase();
  if (!ALLOWED_CHROME_TYPES.has(chromeType)) {
    chromeType = toFinite(rawChrome.dots, 0) > 0 ? 'slide_dots' : 'none';
  }

  const rawBeats = Array.isArray(source.beats) ? source.beats : [];
  const sanitizedIndexed = rawBeats
    .slice(0, 64)
    .map((b, i) => ({ beat: sanitizeBeat(b, i, strict), idx: i }))
    .filter((entry) => entry.beat !== null);

  sanitizedIndexed.sort((a, b) => (a.beat.start - b.beat.start) || (a.idx - b.idx));

  const maxDur = (typeof maxDurationOption === 'number' && Number.isFinite(maxDurationOption) && maxDurationOption > 0)
    ? maxDurationOption
    : null;

  const normalizedBeats = [];
  let cursor = 0;
  for (const { beat } of sanitizedIndexed) {
    let start = Math.max(cursor, beat.start);
    let end = Math.max(start + 0.08, beat.end);
    if (maxDur !== null) {
      if (start >= maxDur - 0.04) continue;
      end = Math.min(maxDur, end);
      if (end <= start + 0.04) continue;
    }
    const nextBeat = {
      ...beat,
      start: roundMs(start),
      end: roundMs(end)
    };
    if (Array.isArray(nextBeat.phrases) && nextBeat.phrases.length > 0) {
      let pCursor = nextBeat.start;
      nextBeat.phrases = nextBeat.phrases
        .map((ph) => {
          const ps = Math.max(pCursor, Math.min(nextBeat.end - 0.04, ph.start));
          const pe = Math.max(ps + 0.04, Math.min(nextBeat.end, ph.end));
          pCursor = pe;
          return { text: ph.text, start: roundMs(ps), end: roundMs(pe) };
        })
        .filter((ph) => ph.end > ph.start);
    }
    normalizedBeats.push(nextBeat);
    cursor = nextBeat.end;
  }

  const lastBeatEnd = normalizedBeats.length > 0 ? normalizedBeats[normalizedBeats.length - 1].end : 0;
  const resolvedDuration = maxDur !== null
    ? roundMs(maxDur)
    : roundMs(Math.max(lastBeatEnd, toFinite(source.duration ?? input.duration, lastBeatEnd)));

  const out = {
    schemaVersion: MOTION_DIRECTION_SCHEMA_VERSION,
    prompt: sanitizeText(source.prompt ?? input.prompt, 1200, ''),
    provider: ALLOWED_PROVIDERS.has(provider) ? provider : 'mcp',
    audio: {
      cutSfxEnabled: Boolean(rawAudio.cutSfxEnabled),
      masterGain: roundMs(clamp(toFinite(rawAudio.masterGain, 0.42), 0, 1))
    },
    tier2Enabled: Boolean(source.tier2Enabled ?? inheritedTier2 ?? false),
    chrome: {
      type: chromeType,
      dots: chromeType === 'slide_dots' ? Math.round(clamp(toFinite(rawChrome.dots, 4), 1, 12)) : 0,
      activeColor: sanitizeColor(rawChrome.activeColor, '#FFD93D'),
      progressLine: rawChrome.progressLine !== undefined ? Boolean(rawChrome.progressLine) : true
    },
    background: {
      type: ALLOWED_BG_TYPES.has(bgType) ? bgType : 'video_passthrough',
      zoomFrom: roundMs(clamp(toFinite(rawBg.zoomFrom, 1.0), 0.9, 1.3)),
      zoomTo: roundMs(clamp(toFinite(rawBg.zoomTo, 1.052), 0.9, 1.3)),
      panY: roundMs(clamp(toFinite(rawBg.panY, -8), -120, 120))
    },
    beats: normalizedBeats
  };

  if (source.id) out.id = sanitizeText(source.id, 64, 'custom');
  if (source.title) out.title = sanitizeText(source.title, 80, '');
  if (source.subtitle) out.subtitle = sanitizeText(source.subtitle, 80, '');
  if (ALLOWED_ASPECTS.has(aspect)) out.aspect = aspect;
  if (resolvedDuration > 0) out.duration = resolvedDuration;

  return out;
}

const DEMO_REELS = {
  editorial_hook: {
    id: 'editorial_hook',
    title: 'Editorial Talking-Head',
    subtitle: 'Ref 1 · Zero Boxes',
    aspect: '9:16',
    duration: 7.5,
    prompt:
      'Human-craft editorial talking-head over real portrait: asymmetric Blackletter & serif chest clusters with zero boxes, then pull back to quiet minimal serif.',
    provider: 'demo',
    audio: { cutSfxEnabled: true, masterGain: 0.42 },
    tier2Enabled: false,
    chrome: { type: 'none', dots: 0, activeColor: '#FFD93D', progressLine: false },
    background: { type: 'portrait_ken_burns', zoomFrom: 1.0, zoomTo: 1.052, panY: -8 },
    beats: [
      {
        id: 'b1',
        label: 'If the Angels',
        start: 0.0,
        end: 1.7,
        mode: 'editorial_cluster',
        sfx: [],
        anchorX: 98,
        anchorY: 528,
        lines: [
          { text: 'If the', font: 'Inter', size: 30, color: '#FFFFFF', xOffset: 10, yOffset: 0, glow: false },
          {
            text: 'Angels',
            font: 'UnifrakturMaguntia',
            size: 106,
            color: '#FFF9E8',
            colorTo: '#F4CA64',
            xOffset: 0,
            yOffset: 38,
            glow: true,
            glowColor: 'rgba(244, 202, 100, 0.48)'
          }
        ]
      },
      {
        id: 'b2',
        label: 'Possibility of Suffering',
        start: 1.7,
        end: 3.65,
        mode: 'editorial_cluster',
        sfx: ['whoosh'],
        anchorX: 74,
        anchorY: 490,
        lines: [
          { text: 'The other is the', font: 'Inter', size: 25, color: '#F8FAFC', xOffset: 2, yOffset: 0, glow: false },
          { text: 'Possibility', font: 'Playfair Display', size: 62, color: '#FFFFFF', xOffset: 0, yOffset: 34, glow: false },
          { text: 'of', font: 'Inter', size: 23, color: 'rgba(255,255,255,0.92)', xOffset: 4, yOffset: 110, glow: false },
          {
            text: 'Suffering.',
            font: 'Playfair Display',
            size: 68,
            color: '#F0C35A',
            xOffset: 0,
            yOffset: 144,
            glow: true,
            glowColor: 'rgba(240, 195, 90, 0.56)'
          }
        ]
      },
      {
        id: 'b3',
        label: 'For the Joy',
        start: 3.65,
        end: 5.3,
        mode: 'editorial_cluster',
        sfx: ['whoosh'],
        anchorX: 84,
        anchorY: 514,
        lines: [
          {
            inline: [
              { text: 'For the ', font: 'Inter', size: 28, color: '#FFFFFF', yAdjust: -10 },
              {
                text: 'Joy',
                font: 'UnifrakturMaguntia',
                size: 112,
                color: '#FFF9E8',
                colorTo: '#F4CA64',
                glow: true,
                glowColor: 'rgba(244, 202, 100, 0.50)'
              }
            ],
            xOffset: 0,
            yOffset: 0
          },
          { text: 'that was set before Him', font: 'Inter', size: 26, color: '#FFFFFF', xOffset: 8, yOffset: 112, glow: false }
        ]
      },
      {
        id: 'b4',
        label: 'Human Pullback',
        start: 5.3,
        end: 7.5,
        mode: 'minimal_story',
        sfx: [],
        anchorX: 270,
        anchorY: 632,
        phrases: [
          { text: 'was set', start: 5.3, end: 6.0 },
          { text: 'before Him,', start: 6.0, end: 6.75 },
          { text: 'in the present.', start: 6.75, end: 7.5 }
        ]
      }
    ]
  },
  kinetic_slides: {
    id: 'kinetic_slides',
    title: 'Kinetic Slide Deck',
    subtitle: 'Ref 3 · Claude Slides',
    aspect: '16:9',
    duration: 8.0,
    prompt:
      'High-impact 16:9 kinetic slide deck: navy drifting stripes intro, cobalt 06/08 project counter, dimmed green-peak growth chart with yellow callout, and full-yellow confetti punch.',
    provider: 'demo',
    audio: { cutSfxEnabled: true, masterGain: 0.42 },
    tier2Enabled: false,
    chrome: { type: 'slide_dots', dots: 4, activeColor: '#FFD93D', progressLine: true },
    background: { type: 'video_passthrough', zoomFrom: 1.0, zoomTo: 1.0, panY: 0 },
    beats: [
      {
        id: 's1',
        label: '01 Hero Stripes',
        start: 0.0,
        end: 1.85,
        mode: 'striped_hero',
        sfx: [],
        bg: '#0F1020',
        stripeColor: '#1A2350',
        eyebrow: '8 MONTHS OF SIDE PROJECTS',
        headlineLeft: '8 MONTHS',
        headlineRight: ' OF SHIPPING',
        accentColor: '#FFD93D',
        subCjk: '2026年4月から・作ったものまとめ'
      },
      {
        id: 's2',
        label: '02 Counter 06/08',
        start: 1.85,
        end: 3.85,
        mode: 'project_counter',
        sfx: ['whoosh', 'pop'],
        bg: '#3B5BF5',
        stripeColor: '#4868FA',
        topLabel: '作ったもの',
        totalSegments: 8,
        filledSegments: 6,
        bigNum: '06',
        totalNum: '/ 08',
        projectTitle: 'Stream Audio Tuner',
        pillLabel: 'Chrome Extension',
        desc: 'Real-time tab EQ, loudness limiter & studio warmth'
      },
      {
        id: 's3',
        label: '03 Growth Chart',
        start: 3.85,
        end: 6.0,
        mode: 'chart_callout',
        sfx: ['whoosh'],
        bg: '#0F1020',
        dimAfter: 0.55,
        dimOpacity: 0.26,
        calloutTop: '10x ORGANIC GROWTH',
        calloutSub: '利用者の山を作るのは',
        bars: [
          { label: '4月', value: 0.24, peak: false },
          { label: '5月', value: 0.36, peak: false },
          { label: '6月', value: 0.88, peak: true, tag: 'Launch Peak' },
          { label: '7月', value: 0.44, peak: false },
          { label: '8月', value: 0.51, peak: false },
          { label: '9月', value: 0.58, peak: false },
          { label: '10月', value: 0.96, peak: true, tag: '古戦場明け' },
          { label: '11月', value: 0.64, peak: false }
        ]
      },
      {
        id: 's4',
        label: '04 Accent Punch',
        start: 6.0,
        end: 8.0,
        mode: 'accent_punch',
        sfx: ['pop'],
        bg: '#FFD93D',
        inkColor: '#0F1020',
        mainText: '体力',
        subLabel: 'STAMINA & CRAFT',
        confettiColors: ['#3B5BF5', '#EF4444', '#0F1020', '#FFFFFF']
      }
    ]
  },
  quiet_luxury_reel: {
    id: 'quiet_luxury_reel',
    title: 'Quiet Luxury + Motion Reel',
    subtitle: 'Refs 2 & 4',
    aspect: '16:9',
    duration: 8.0,
    prompt:
      'Obsidian quiet luxury Playfair serif with selective italic emphasis, hard-cutting into vermilion viewfinder brackets + elastic FRAME lockup and cream AutoCaption outro.',
    provider: 'demo',
    audio: { cutSfxEnabled: true, masterGain: 0.42 },
    tier2Enabled: true,
    chrome: { type: 'none', dots: 0, activeColor: '#FF4422', progressLine: false },
    background: { type: 'video_passthrough', zoomFrom: 1.0, zoomTo: 1.0, panY: 0 },
    beats: [
      {
        id: 'q1',
        label: '01 Quiet Luxury',
        start: 0.0,
        end: 2.1,
        mode: 'quiet_luxury',
        sfx: [],
        bg: '#040406',
        segments: [{ text: 'Take everything humans have ever invented.', italic: false }]
      },
      {
        id: 'q2',
        label: '02 Selective Italic',
        start: 2.1,
        end: 4.2,
        mode: 'quiet_luxury',
        sfx: [],
        bg: '#040406',
        segments: [
          { text: 'Now fit it into ', italic: false },
          { text: 'one day.', italic: true }
        ]
      },
      {
        id: 'q3',
        label: '03 Bracket Reel',
        start: 4.2,
        end: 6.25,
        mode: 'bracket_reel',
        sfx: ['tick', 'whoosh'],
        bg: '#FF4422',
        inkColor: '#0D0E12',
        topLeft: 'CLAUDE MOTION REEL 2026',
        topRight: 'BAR 2/8  128 BPM',
        prefix: 'EVERY',
        bracketWord: 'FRAME',
        suffix: 'ON PURPOSE',
        tier2: {
          layerType: 'corner_viewfinders',
          params: { inset: 28, arm: 22, strokeWidth: 2, accentColor: '#0D0E12', opacity: 1 }
        }
      },
      {
        id: 'q4',
        label: '04 Editorial Outro',
        start: 6.25,
        end: 8.0,
        mode: 'editorial_outro',
        sfx: ['pop'],
        bg: '#F4F0E8',
        inkColor: '#111113',
        periodColor: '#FF4422',
        brandWord: 'AutoCaption',
        subtitle: 'AI MOTION DIRECTOR',
        ringText: 'AUTOCAPTION · HUMAN CRAFT · MOTION DIRECTOR · ',
        tier2: {
          layerType: 'concentric_ring',
          params: {
            ringText: 'AUTOCAPTION · HUMAN CRAFT · MOTION DIRECTOR · ',
            radiusRef: 384,
            speed: 0.42,
            accentColor: '#FF4422',
            opacity: 0.16
          }
        }
      }
    ]
  }
};

/**
 * Generates a sanitized Round-3 demo Motion Direction blueprint scaled to optional duration & segments.
 */
export function createDemoMotionDirection(reelId = 'editorial_hook', segments = [], duration = null) {
  const key = DEMO_REELS[reelId] ? reelId : 'editorial_hook';
  const base = JSON.parse(JSON.stringify(DEMO_REELS[key]));

  const segEnd = Array.isArray(segments) && segments.length > 0
    ? Math.max(...segments.map((s) => toFinite(s?.end, 0)))
    : 0;
  const targetDur = (typeof duration === 'number' && Number.isFinite(duration) && duration > 0.2)
    ? duration
    : (segEnd > 0.2 ? segEnd : base.duration);

  const scale = base.duration > 0 ? targetDur / base.duration : 1;
  if (Math.abs(scale - 1) > 0.001) {
    base.duration = roundMs(targetDur);
    base.beats = base.beats.map((b) => {
      const next = {
        ...b,
        start: roundMs(b.start * scale),
        end: roundMs(b.end * scale)
      };
      if (Array.isArray(b.phrases)) {
        next.phrases = b.phrases.map((ph) => ({
          ...ph,
          start: roundMs(ph.start * scale),
          end: roundMs(ph.end * scale)
        }));
      }
      return next;
    });
  }

  if (Array.isArray(segments) && segments.length > 0) {
    base.beats = base.beats.map((b, i) => ({
      ...b,
      segmentId: segments[i]?.id || segments[Math.min(i, segments.length - 1)]?.id || null
    }));
  }

  return sanitizeMotionDirection(base, { duration: targetDur });
}
