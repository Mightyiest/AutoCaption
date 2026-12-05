/**
 * Dynamic Motion-Graphics Grid Canvas 2D Renderer (HyperFrames + motion-skills)
 *
 * Ports all graded Round-2 preview physics & visual polish scaled cleanly
 * via `sf = scene.canvas.scaleFactor` (`height / 1920`).
 *
 * Features:
 * - Exact cubic-bezier(0.16, 1, 0.3, 1) ("power4.out") binary-search solver
 * - Strict baseline slit-mask ctx.clip() aperture
 * - 26-28ms per-character stagger with steep (1 - ce)^2.2 focus-wave blur
 * - +0.16em -> 0 tracking squeeze
 * - Reusable offscreen glintCanvas (`source-atop`) diagonal metallic light sweep
 * - Hero-synced expanding champagne hairlines + eyebrowPair glyph measurement
 * - Continuous micro-camera Z-push across segment (0.988 -> 1.020 / 0.985 -> 1.022)
 * - 160ms staggered blur-out exit with full pill container blur parity
 * - Locked 1.000x zero-bleed brutalist_hud wireframe + telemetry header
 */

import {
  clamp,
  computeGridBlueprint,
  fitTextSize,
  formatGridWordText,
  getGridFontSpec,
  measureWithTracking,
  resolveFontPack
} from './dynamicGridLayout.js';

const EXIT_DURATION = 0.16;
const REVEAL_DURATION = 0.32;
const SPOTLIGHT_STAGGER = 0.025;

const blueprintCache = new WeakMap();

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOutQuad = (t) => {
  const x = clamp01(t);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) * 0.5;
};

/**
 * Exact cubic-bezier solver (12-iteration binary search).
 */
export function solveCubicBezier(p1x, p1y, p2x, p2y, x) {
  const u = clamp01(x);
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const bx = (t) => 3 * (1 - t) * (1 - t) * t * p1x + 3 * (1 - t) * t * t * p2x + t * t * t;
  const by = (t) => 3 * (1 - t) * (1 - t) * t * p1y + 3 * (1 - t) * t * t * p2y + t * t * t;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) * 0.5;
    if (bx(mid) < u) lo = mid;
    else hi = mid;
  }
  return by((lo + hi) * 0.5);
}

export const easePower4Out = (p) => solveCubicBezier(0.16, 1, 0.3, 1, p);

export function bezierVelocity(p) {
  const dt = 0.02;
  const p0 = easePower4Out(Math.max(0, p - dt));
  const p1 = easePower4Out(Math.min(1, p + dt));
  return clamp01((p1 - p0) / (dt * 2) / 3.2);
}

export function easeOutExpo(p) {
  const t = clamp01(p);
  return t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

export function easeValue(p, mode = 'editorial') {
  const t = clamp01(p);
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  switch (mode) {
    case 'spring': {
      const decay = Math.exp(-7.8 * t);
      return 1 - decay * Math.cos(10.8 * t);
    }
    case 'expo':
      return 1 - Math.pow(2, -10 * t);
    case 'back': {
      const c1 = 1.65;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    }
    case 'editorial':
    default:
      return easePower4Out(t);
  }
}

// Lazy reusable scratch buffer for text-clipped metallic diagonal light glint
let sharedGlintCanvas = null;
let sharedGlintCtx = null;

function getGlintScratch(reqW, reqH) {
  const w = Math.min(2160, Math.max(64, Math.ceil(reqW)));
  const h = Math.min(840, Math.max(64, Math.ceil(reqH)));
  if (!sharedGlintCanvas) {
    if (typeof document !== 'undefined') {
      sharedGlintCanvas = document.createElement('canvas');
    } else if (typeof OffscreenCanvas !== 'undefined') {
      sharedGlintCanvas = new OffscreenCanvas(w, h);
    } else {
      return null;
    }
    sharedGlintCanvas.width = w;
    sharedGlintCanvas.height = h;
    sharedGlintCtx = sharedGlintCanvas.getContext('2d');
  } else if (sharedGlintCanvas.width < w || sharedGlintCanvas.height < h) {
    sharedGlintCanvas.width = Math.max(sharedGlintCanvas.width, w);
    sharedGlintCanvas.height = Math.max(sharedGlintCanvas.height, h);
    sharedGlintCtx = sharedGlintCanvas.getContext('2d');
  }
  return sharedGlintCtx ? { canvas: sharedGlintCanvas, ctx: sharedGlintCtx, w, h } : null;
}

function drawRoundedGlassCard(ctx, x, y, w, h, radius, opts, sf) {
  ctx.save();
  const r = clamp(radius, 0, Math.min(w, h) * 0.5);
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(x, y, w, h, r);
  } else {
    ctx.rect(x, y, w, h);
  }

  ctx.shadowColor = opts.shadowColor || 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = opts.shadowBlur !== undefined ? opts.shadowBlur : 44 * sf;
  ctx.shadowOffsetY = opts.shadowY !== undefined ? opts.shadowY : 16 * sf;

  if (opts.gradientFill && opts.gradientFill.length >= 2) {
    const g = ctx.createLinearGradient(x, y, x + w * 0.85, y + h);
    g.addColorStop(0, opts.gradientFill[0]);
    if (opts.gradientFill.length === 3) {
      g.addColorStop(0.5, opts.gradientFill[1]);
      g.addColorStop(1, opts.gradientFill[2]);
    } else {
      g.addColorStop(1, opts.gradientFill[1]);
    }
    ctx.fillStyle = g;
  } else {
    ctx.fillStyle = opts.fill || 'rgba(15, 19, 28, 0.80)';
  }
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // Inner glass sheen
  ctx.save();
  ctx.clip();
  if (opts.diagSheen) {
    const dSheen = ctx.createLinearGradient(x, y, x + w * 0.75, y + h);
    dSheen.addColorStop(0, opts.diagSheen);
    dSheen.addColorStop(0.5, 'rgba(255, 255, 255, 0.01)');
    dSheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = dSheen;
    ctx.fillRect(x, y, w, h);
  }
  if (opts.topEdgeHighlight) {
    const inset = Math.min(16 * sf, w * 0.15);
    ctx.fillStyle = opts.topEdgeHighlight;
    ctx.fillRect(x + inset, y + Math.max(0.5, sf), Math.max(2, w - inset * 2), Math.max(1, 2 * sf));
  }
  ctx.restore();

  if (opts.borderColor) {
    ctx.strokeStyle = opts.borderColor;
    ctx.lineWidth = opts.borderWidth || Math.max(1, 2 * sf);
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(x, y, w, h, r);
    } else {
      ctx.rect(x, y, w, h);
    }
    ctx.stroke();
  }

  // Clipped diagonal metallic light-sweep glint on cards/pills
  if (opts.glintP > 0 && opts.glintP < 1) {
    ctx.save();
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(x, y, w, h, r);
    } else {
      ctx.rect(x, y, w, h);
    }
    ctx.clip();
    const sweepX = lerp(x - w * 0.45, x + w * 1.25, opts.glintP);
    const glintW = Math.max(96 * sf, w * 0.32);
    const gg = ctx.createLinearGradient(sweepX, y, sweepX + glintW, y + h * 0.7);
    gg.addColorStop(0, 'rgba(255, 255, 255, 0)');
    gg.addColorStop(0.5, opts.glintColor || 'rgba(255, 255, 255, 0.38)');
    gg.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = gg;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }
  ctx.restore();
}

function drawKineticText(ctx, text, cx, cy, boxRect, opt, sf) {
  const {
    role,
    fontPack,
    style = null,
    fontSize,
    baseTrackingRatio = 0.02,
    align = 'center',
    fillStyle = '#FFFFFF',
    strokeOnly = false,
    strokeStyle = '#FFFFFF',
    lineWidth = 4 * sf,
    shadowColor = 'transparent',
    shadowBlur = 0,
    shadowOffsetY = 0,
    gradientStops = null,
    motion = {}
  } = opt;

  ctx.font = getGridFontSpec(role, fontSize, fontPack, style);
  const trackingExtra = motion.trackingExtra || 0;
  const trackingPx = fontSize * (baseTrackingRatio + trackingExtra);
  const m = measureWithTracking(ctx, text, trackingPx, fontSize);
  const drawY = cy + (m.ascent - m.descent) * 0.5;

  const padEdge = 4 * sf;
  let startX;
  if (align === 'left') {
    startX = boxRect.x + padEdge;
  } else if (align === 'right') {
    startX = boxRect.x + boxRect.w - padEdge - m.width;
  } else {
    startX = cx - m.width * 0.5;
  }
  const wordCenterX = startX + m.width * 0.5;

  const charStagger = motion.charStagger || 0;
  const charDur = motion.charDur || 0.25;
  const maxBlur = motion.maxBlur || 0;
  const exitBlur = motion.exitBlur || 0;
  const slitFactor = motion.slitFactor !== undefined ? motion.slitFactor : 1;
  const chromaticPx = motion.chromaticPx || 0;
  const baseAlpha = ctx.globalAlpha;

  const applySlitClip = motion.useSlitClip && (slitFactor < 0.995 || charStagger > 0);
  ctx.save();
  if (applySlitClip) {
    const clipTop = Math.min(boxRect.y - 56 * sf, cy - m.height * 0.90);
    const descAllow = m.descent > 1 * sf ? Math.min(m.descent + 4 * sf, fontSize * 0.20) : 4 * sf;
    const clipBot = Math.min(boxRect.y + boxRect.h + 4 * sf, drawY + descAllow);
    ctx.beginPath();
    ctx.rect(boxRect.x - 80 * sf, clipTop, boxRect.w + 160 * sf, Math.max(16 * sf, clipBot - clipTop));
    ctx.clip();
  }

  let resolvedFill = fillStyle;
  if (gradientStops && !strokeOnly) {
    const g = ctx.createLinearGradient(0, cy - m.height * 0.5, 0, cy + m.height * 0.5);
    for (const [stop, col] of gradientStops) g.addColorStop(stop, col);
    resolvedFill = g;
  }

  const drawGlyphAt = (ch, gx, gy, alphaMul, blurPx, trailVel) => {
    if (alphaMul <= 0.01) return;
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    if (chromaticPx > 0.25 * sf) {
      ctx.globalAlpha = baseAlpha * alphaMul * 0.55;
      ctx.fillStyle = '#FF3B00';
      ctx.fillText(ch, gx - chromaticPx, gy);
      ctx.fillStyle = '#00F0FF';
      ctx.fillText(ch, gx + chromaticPx, gy);
    }

    if (trailVel > 0.18) {
      ctx.globalAlpha = baseAlpha * alphaMul * 0.19 * trailVel;
      ctx.fillStyle = resolvedFill;
      ctx.fillText(ch, gx, gy + 12 * sf * trailVel);
      ctx.globalAlpha = baseAlpha * alphaMul * 0.09 * trailVel;
      ctx.fillText(ch, gx, gy + 26 * sf * trailVel);
    }

    ctx.globalAlpha = baseAlpha * alphaMul;
    if (blurPx > 0.5) {
      ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
    }
    ctx.shadowColor = shadowColor;
    ctx.shadowBlur = shadowBlur;
    ctx.shadowOffsetY = shadowOffsetY;

    if (strokeOnly) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.lineJoin = 'round';
      ctx.strokeText(ch, gx, gy);
    } else {
      ctx.fillStyle = resolvedFill;
      ctx.fillText(ch, gx, gy);
    }
    ctx.filter = 'none';
    ctx.restore();
  };

  if (charStagger > 0 && !motion.isExiting) {
    let cursorX = startX;
    const slitTravel = Math.max(52 * sf, m.height * 1.06);
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const cp = clamp01((motion.elapsed - i * charStagger) / charDur);
      const ce = easePower4Out(cp);
      const riseY = (1 - ce) * slitTravel;
      const cBlur = Math.max(exitBlur, Math.pow(1 - ce, 2.2) * (maxBlur * 0.85));
      const cAlpha = clamp01(cp / 0.20);
      const cVel = cp > 0.02 && cp < 0.72 ? bezierVelocity(cp) : 0;
      drawGlyphAt(ch, cursorX, drawY + riseY, cAlpha, cBlur, cVel);
      cursorX += ctx.measureText(ch).width + trackingPx;
    }
  } else {
    const slitTravel = motion.useSlitClip ? Math.max(48 * sf, m.height * 1.04) : 0;
    const riseY = (1 - slitFactor) * slitTravel;
    const wBlur = Math.max(exitBlur, motion.blurPx || 0);
    const wVel = motion.vel || 0;
    if (trackingPx <= 0.5 * sf || text.length <= 1) {
      const singleW = ctx.measureText(text).width;
      const gx = align === 'left'
        ? boxRect.x + padEdge
        : align === 'right'
          ? boxRect.x + boxRect.w - padEdge - singleW
          : wordCenterX - singleW * 0.5;
      drawGlyphAt(text, gx, drawY + riseY, 1, wBlur, wVel);
    } else {
      let cursorX = startX;
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        drawGlyphAt(ch, cursorX, drawY + riseY, 1, wBlur, wVel);
        cursorX += ctx.measureText(ch).width + trackingPx;
      }
    }
  }

  ctx.restore();

  // Diagonal metallic light-sweep glint over Hero words (340ms specular sweep)
  if (!strokeOnly && motion.glintP > 0 && motion.glintP < 1 && m.width > 40 * sf && m.height > 40 * sf) {
    const pad = 56 * sf;
    const scratch = getGlintScratch(m.width + pad * 2, m.height + pad * 2);
    if (scratch) {
      const { canvas: gCanvas, ctx: gCtx, w: gw, h: gh } = scratch;
      gCtx.save();
      gCtx.setTransform(1, 0, 0, 1, 0, 0);
      gCtx.clearRect(0, 0, gw, gh);
      gCtx.font = getGridFontSpec(role, fontSize, fontPack, style);
      gCtx.textAlign = 'left';
      gCtx.textBaseline = 'alphabetic';
      gCtx.fillStyle = '#FFFFFF';
      const localY = gh * 0.5 + (m.ascent - m.descent) * 0.5;
      let lx = pad;
      for (let i = 0; i < text.length; i++) {
        gCtx.fillText(text[i], lx, localY);
        lx += gCtx.measureText(text[i]).width + trackingPx;
      }
      gCtx.globalCompositeOperation = 'source-atop';
      const sweepX = lerp(-gw * 0.35, gw * 1.15, motion.glintP);
      const band = gCtx.createLinearGradient(sweepX, 0, sweepX + 148 * sf, gh * 0.85);
      band.addColorStop(0, 'rgba(255,255,255,0)');
      band.addColorStop(0.5, 'rgba(255,255,255,0.52)');
      band.addColorStop(1, 'rgba(255,255,255,0)');
      gCtx.fillStyle = band;
      gCtx.fillRect(0, 0, gw, gh);
      gCtx.globalCompositeOperation = 'source-over';
      gCtx.restore();

      ctx.save();
      ctx.drawImage(gCanvas, 0, 0, gw, gh, startX - pad, cy - gh * 0.5, gw, gh);
      ctx.restore();
    }
  }

  return m;
}

export function computeTileMotion(
  word,
  idx,
  seg,
  t,
  template,
  choreography = 'progressive',
  easing = 'editorial',
  transition = 'luxury_editorial',
  sf = 1,
  motionBlurEnabled = true
) {
  const segStart = Number(seg?.start ?? 0);
  const segEnd = Number(seg?.end ?? (segStart + 2));
  const wStart = Number(word?.start ?? segStart);
  const wEnd = Number(word?.end ?? segEnd);

  const exitWindowStart = segEnd - EXIT_DURATION;
  const wordExitStart = exitWindowStart + idx * 0.018;
  const wordExitDur = Math.max(0.08, Math.min(0.14, segEnd - wordExitStart));

  let isExiting = false;
  let exitFactor = 1;
  let exitLiftY = 0;
  let exitBlur = 0;
  let exitScale = 1;

  if (t > wordExitStart && segEnd - segStart > 0.28) {
    isExiting = true;
    const ep = clamp01((t - wordExitStart) / wordExitDur);
    const ee = easePower4Out(ep);
    exitFactor = 1 - ee;
    exitLiftY = -30 * sf * ee;
    exitBlur = motionBlurEnabled ? (transition === 'chromatic_snap' ? 5.0 : 11.0) * sf * ee : 0;
    exitScale = 1 - 0.025 * ee;
  }

  const isActive = t >= wStart && t <= wEnd && !isExiting;
  let activePulse = 0;
  if (isActive) {
    const wp = clamp01((t - wStart) / Math.max(0.05, wEnd - wStart));
    activePulse = wp < 0.24 ? easeOutExpo(wp / 0.24) : 1 - 0.16 * (wp - 0.24);
  }

  const startT = choreography === 'progressive' ? wStart : segStart + idx * SPOTLIGHT_STAGGER;
  if (t < startT) {
    return { visible: false, opacity: 0 };
  }

  const elapsed = t - startT;
  const revealDur = transition === 'chromatic_snap'
    ? 0.18
    : transition === 'silk_camera'
      ? 0.38
      : REVEAL_DURATION;
  const rawP = clamp01(elapsed / revealDur);
  const p4 = easePower4Out(rawP);
  const eased = transition === 'luxury_editorial' || transition === 'silk_camera'
    ? p4
    : easeValue(rawP, easing);
  const vel = rawP < 0.82 ? bezierVelocity(rawP) : 0;

  const isHeroOrEdit = word.role === 'hero' || word.role === 'editorial';
  const isTrackSqueezeRole = word.role === 'editorial' || word.role === 'accent' || word.role === 'standard';

  let charStagger = 0;
  let charDur = 0.25;
  if (transition === 'luxury_editorial' && isHeroOrEdit && choreography === 'progressive') {
    charStagger = 0.026;
    charDur = 0.26;
  } else if (transition === 'char_slit_ae') {
    charStagger = 0.028;
    charDur = 0.24;
  }

  const maxBlur = !motionBlurEnabled
    ? 0
    : transition === 'silk_camera'
      ? 17.0 * sf
      : transition === 'luxury_editorial'
        ? 11.0 * sf
        : transition === 'char_slit_ae'
          ? 8.4 * sf
          : 0;
  const blurPx = rawP < 0.78 && maxBlur > 0 ? Math.pow(1 - p4, 2.2) * maxBlur : 0;

  const trackP = clamp01(elapsed / 0.34);
  const trackingExtra = isTrackSqueezeRole && transition !== 'chromatic_snap'
    ? (1 - easePower4Out(trackP)) * 0.16
    : 0;

  const glintElapsed = elapsed - 0.16;
  let glintP = 0;
  if (glintElapsed > 0 && glintElapsed < 0.34) {
    glintP = clamp01(glintElapsed / 0.34);
  }

  let chromaticPx = 0;
  if (transition === 'chromatic_snap' && elapsed < 0.16) {
    chromaticPx = (1 - easeOutExpo(elapsed / 0.16)) * (word.role === 'hero' ? 9.0 : 5.0) * sf;
  }

  const useSlitClip = transition !== 'chromatic_snap';
  const slitFactor = p4;
  const dimOpacity = choreography === 'spotlight' && !isActive ? 0.76 : 1.0;
  const opacity = clamp01(rawP / 0.28) * dimOpacity * exitFactor;

  let offsetX = 0;
  let offsetY = exitLiftY;
  let scale = exitScale;
  let wipeProgress = 1;
  let wipeClip = false;

  if (template === 'bento_editorial') {
    scale = lerp(0.92, 1.0, eased) * exitScale;
    offsetY = lerp(28 * sf, 0, eased) + exitLiftY;
  } else if (template === 'kinetic_collage') {
    offsetY = (word.role === 'accent' ? lerp(32 * sf, 0, eased) : 0) + exitLiftY;
    scale = lerp(0.97, 1.0, eased) * exitScale;
  } else if (template === 'brutalist_hud') {
    wipeProgress = clamp01(eased);
    wipeClip = true;
    offsetY = exitLiftY;
  } else {
    if (transition === 'silk_camera') {
      wipeProgress = clamp01(eased);
      wipeClip = true;
      scale = lerp(1.03, 1.0, eased) * exitScale;
    } else {
      const dir = idx % 2 === 0 ? -24 * sf : 24 * sf;
      offsetX = lerp(dir, 0, eased);
      scale = lerp(1.05, 1.0, eased) * exitScale;
    }
    offsetY = exitLiftY;
  }

  return {
    visible: true,
    isActive,
    isExiting,
    activePulse,
    reveal: eased,
    elapsed,
    rawP,
    vel,
    opacity,
    offsetX,
    offsetY,
    scale,
    wipeProgress,
    wipeClip,
    useSlitClip,
    slitFactor,
    charStagger,
    charDur,
    maxBlur,
    blurPx,
    exitBlur,
    trackingExtra,
    glintP,
    chromaticPx
  };
}

function renderGridTile(ctx, tile, word, motion, style, template, fontPack, sf) {
  const { x, y, w, h } = tile;
  const cx = x + w * 0.5;
  const cy = y + h * 0.5;
  const { isActive, activePulse, opacity } = motion;
  if (opacity <= 0.005) return;

  ctx.save();
  ctx.globalAlpha = opacity;

  // Brutalist HUD strictly locked at 1.000x (zero border bleed)
  const scaleAmt = template === 'brutalist_hud'
    ? 0
    : template === 'kinetic_collage'
      ? 0.036
      : template === 'fullframe_takeover'
        ? 0.018
        : 0.022;
  const activeScale = isActive ? 1 + scaleAmt * activePulse : 1.0;
  const tx = motion.offsetX || 0;
  const ty = motion.offsetY || 0;
  const sx = motion.scale * activeScale;
  const sy = motion.scale * activeScale;

  ctx.translate(cx + tx, cy + ty);
  ctx.scale(sx, sy);
  ctx.translate(-cx, -cy);

  if ((template === 'brutalist_hud' || motion.wipeClip) && motion.wipeProgress < 0.999) {
    ctx.beginPath();
    ctx.rect(x - 4 * sf, y - 4 * sf, (w + 8 * sf) * clamp01(motion.wipeProgress), h + 8 * sf);
    ctx.clip();
  }

  const displayText = formatGridWordText(
    word.rawText || word.text,
    word.role,
    style?.textTransform || 'none',
    Boolean(tile.forceUpper)
  );
  const padX = Math.max(24 * sf, w * 0.10);
  const padY = Math.max(18 * sf, h * 0.15);
  const maxTW = Math.max(8, w - padX * 2);
  const maxTH = Math.max(8, h - padY * 2);
  const boxRect = { x: x + padX, y: y + padY, w: maxTW, h: maxTH };

  const rawSurfOp = style?.gridSurfaceOpacity;
  const cardOpacity = rawSurfOp !== undefined
    ? clamp(Number(rawSurfOp) / 100, 0.05, 1.0)
    : clamp(Number(style?.gridCardOpacity ?? 0.82), 0.05, 1.0);
  const rawRadius = style?.gridTileRadius ?? style?.gridCornerRadius;
  const userRadius = rawRadius !== undefined ? Number(rawRadius) * sf : 32 * sf;

  // -------------------------------------------------------------------------
  // A. bento_editorial
  // -------------------------------------------------------------------------
  if (template === 'bento_editorial') {
    const radius = clamp(userRadius, 0, 48 * sf);
    const customAccent = style?.gridAccentColor && style.gridAccentColor !== '#FF3B00' && style.gridAccentColor !== '#1E3BFF'
      ? style.gridAccentColor
      : null;
    const heroInk = style?.gridAccentTextColor || '#090A0D';

    if (tile.style === 'acid_hero') {
      const heroGrad = customAccent
        ? [customAccent, customAccent, customAccent]
        : (isActive ? ['#F0FF4D', '#E5FF00', '#CEE800'] : ['#EBFF29', '#E5FF00', '#D8F000']);
      drawRoundedGlassCard(ctx, x, y, w, h, radius, {
        gradientFill: heroGrad,
        shadowColor: isActive ? 'rgba(229, 255, 0, 0.56)' : 'rgba(229, 255, 0, 0.16)',
        shadowBlur: (isActive ? 76 : 36) * sf,
        shadowY: (isActive ? 20 : 12) * sf,
        topEdgeHighlight: 'rgba(255, 255, 255, 0.72)',
        borderColor: isActive ? '#FFFFFF' : 'rgba(255, 255, 255, 0.42)',
        borderWidth: (isActive ? 4 : 2) * sf,
        glintP: motion.glintP,
        glintColor: 'rgba(255, 255, 255, 0.48)'
      }, sf);
      const fSize = fitTextSize(ctx, displayText, 'hero', fontPack, maxTW, maxTH, 240 * sf, 32 * sf, 0.03, style);
      drawKineticText(ctx, displayText, cx, cy, boxRect, {
        role: 'hero', fontPack, style, fontSize: fSize, baseTrackingRatio: 0.03,
        fillStyle: heroInk, motion: { ...motion, glintP: 0 }
      }, sf);
    } else if (tile.style === 'charcoal_editorial') {
      drawRoundedGlassCard(ctx, x, y, w, h, radius, {
        fill: isActive ? `rgba(30, 34, 46, ${Math.min(1, cardOpacity + 0.16)})` : `rgba(18, 20, 28, ${Math.min(1, cardOpacity + 0.10)})`,
        shadowColor: isActive ? 'rgba(255, 255, 255, 0.22)' : 'rgba(0, 0, 0, 0.50)',
        shadowBlur: (isActive ? 56 : 40) * sf,
        diagSheen: 'rgba(255, 255, 255, 0.045)',
        topEdgeHighlight: 'rgba(255, 255, 255, 0.28)',
        borderColor: isActive ? 'rgba(255, 255, 255, 0.78)' : 'rgba(255, 255, 255, 0.22)',
        borderWidth: (isActive ? 3.5 : 2) * sf
      }, sf);
      const fSize = fitTextSize(ctx, displayText, 'editorial', fontPack, maxTW, maxTH, 136 * sf, 28 * sf, 0.01, style);
      drawKineticText(ctx, displayText, cx, cy, boxRect, {
        role: 'editorial', fontPack, style, fontSize: fSize, baseTrackingRatio: 0.01,
        fillStyle: '#F7F4EB', motion
      }, sf);
    } else if (tile.style === 'cyan_rim') {
      drawRoundedGlassCard(ctx, x, y, w, h, radius, {
        fill: isActive ? 'rgba(10, 34, 46, 0.92)' : `rgba(11, 19, 29, ${Math.min(1, cardOpacity + 0.04)})`,
        shadowColor: isActive ? 'rgba(0, 240, 255, 0.58)' : 'rgba(0, 240, 255, 0.20)',
        shadowBlur: (isActive ? 68 : 32) * sf,
        shadowY: 8 * sf,
        diagSheen: 'rgba(0, 240, 255, 0.065)',
        topEdgeHighlight: 'rgba(140, 250, 255, 0.76)',
        borderColor: isActive ? '#5CF8FF' : 'rgba(0, 240, 255, 0.75)',
        borderWidth: (isActive ? 4.4 : 2.8) * sf,
        glintP: motion.glintP,
        glintColor: 'rgba(120, 250, 255, 0.35)'
      }, sf);
      const fSize = fitTextSize(ctx, displayText, 'mono', fontPack, maxTW, maxTH, 108 * sf, 26 * sf, 0.07, style);
      drawKineticText(ctx, displayText, cx, cy, boxRect, {
        role: 'mono', fontPack, style, fontSize: fSize, baseTrackingRatio: 0.07,
        fillStyle: isActive ? '#E8FEFF' : '#FFFFFF', motion
      }, sf);
    } else {
      drawRoundedGlassCard(ctx, x, y, w, h, radius, {
        fill: isActive ? `rgba(30, 38, 56, ${Math.min(1, cardOpacity + 0.08)})` : `rgba(15, 19, 28, ${cardOpacity})`,
        shadowColor: isActive ? 'rgba(255, 255, 255, 0.20)' : 'rgba(0, 0, 0, 0.44)',
        shadowBlur: (isActive ? 52 : 36) * sf,
        diagSheen: 'rgba(255, 255, 255, 0.065)',
        topEdgeHighlight: 'rgba(255, 255, 255, 0.30)',
        borderColor: isActive ? 'rgba(255, 255, 255, 0.75)' : 'rgba(255, 255, 255, 0.28)',
        borderWidth: (isActive ? 3.5 : 2) * sf
      }, sf);
      const fSize = fitTextSize(ctx, displayText, 'bold', fontPack, maxTW, maxTH, 116 * sf, 28 * sf, 0.04, style);
      drawKineticText(ctx, displayText, cx, cy, boxRect, {
        role: 'bold', fontPack, style, fontSize: fSize, baseTrackingRatio: 0.04,
        fillStyle: '#FFFFFF', motion
      }, sf);
    }
  }

  // -------------------------------------------------------------------------
  // B. kinetic_collage
  // -------------------------------------------------------------------------
  else if (template === 'kinetic_collage') {
    const kRect = { x, y, w, h };
    if (tile.style === 'kinetic_gold_hero') {
      const fSize = fitTextSize(ctx, displayText, 'hero', fontPack, w * 0.98, h * 0.96, 348 * sf, 64 * sf, 0.02, style);
      drawKineticText(ctx, displayText, cx, cy, kRect, {
        role: 'hero',
        fontPack,
        style,
        fontSize: fSize,
        baseTrackingRatio: 0.02,
        align: 'center',
        gradientStops: motion.isExiting
          ? [[0, '#FFFDF5'], [0.55, '#FFEBA3'], [1, '#FFD45C']]
          : [[0, '#FFF9E4'], [0.52, '#FFE07D'], [1, '#F2B229']],
        shadowColor: isActive ? 'rgba(255, 212, 82, 0.85)' : 'rgba(255, 212, 82, 0.36)',
        shadowBlur: (motion.isExiting ? 16 : isActive ? 72 : 36) * sf,
        shadowOffsetY: motion.isExiting ? 0 : 6 * sf,
        motion
      }, sf);
    } else if (tile.style === 'kinetic_pill') {
      const pillR = h * 0.5;
      const pillBlur = motion.isExiting ? motion.exitBlur : (motion.blurPx || 0) * 0.6;
      ctx.save();
      if (pillBlur > 0.5) {
        ctx.filter = `blur(${pillBlur.toFixed(1)}px)`;
      }
      drawRoundedGlassCard(ctx, x, y, w, h, pillR, {
        fill: '#FFFFFF',
        shadowColor: 'rgba(0, 0, 0, 0.55)',
        shadowBlur: 32 * sf,
        shadowY: 10 * sf,
        borderColor: isActive ? '#FFE07D' : 'rgba(255, 255, 255, 0.95)',
        borderWidth: (isActive ? 4.8 : 2) * sf,
        glintP: motion.glintP,
        glintColor: 'rgba(255, 224, 125, 0.45)'
      }, sf);
      const fSize = fitTextSize(ctx, displayText, 'bold', fontPack, w * 0.72, h * 0.56, 76 * sf, 24 * sf, 0.05, style);
      drawKineticText(ctx, displayText, cx, cy, kRect, {
        role: 'bold',
        fontPack,
        style,
        fontSize: fSize,
        baseTrackingRatio: 0.05,
        fillStyle: '#090A0E',
        motion: { ...motion, glintP: 0, exitBlur: 0, blurPx: 0 }
      }, sf);
      ctx.filter = 'none';
      ctx.restore();
    } else if (tile.style === 'kinetic_serif') {
      const fSize = fitTextSize(ctx, displayText, 'editorial', fontPack, w * 0.96, h * 0.90, 184 * sf, 36 * sf, 0.01, style);
      drawKineticText(ctx, displayText, cx, cy + 7 * sf, kRect, {
        role: 'editorial',
        fontPack,
        style,
        fontSize: fSize,
        baseTrackingRatio: 0.01,
        align: tile.align || 'right',
        fillStyle: isActive ? '#FFF7DC' : '#FFFFFF',
        shadowColor: isActive ? 'rgba(255, 224, 125, 0.55)' : 'rgba(0, 0, 0, 0.72)',
        shadowBlur: (isActive ? 48 : 24) * sf,
        shadowOffsetY: 6 * sf,
        motion
      }, sf);
    } else if (tile.style === 'kinetic_kicker') {
      const fSize = fitTextSize(ctx, displayText, 'mono', fontPack, w * 0.55, h * 0.78, 44 * sf, 22 * sf, 0.14, style);
      const mK = drawKineticText(ctx, displayText, cx, cy, kRect, {
        role: 'mono',
        fontPack,
        style,
        fontSize: fSize,
        baseTrackingRatio: 0.14,
        align: 'center',
        fillStyle: isActive ? '#FFE07D' : 'rgba(255, 244, 214, 0.92)',
        shadowColor: 'rgba(0, 0, 0, 0.75)',
        shadowBlur: 20 * sf,
        motion
      }, sf);
      const ruleGap = 28 * sf;
      const halfW = Math.max(0, (w - (mK ? mK.width : 120 * sf)) * 0.5 - ruleGap);
      const lineScale = clamp01(motion.slitFactor);
      if (halfW > 24 * sf && lineScale > 0.05) {
        ctx.save();
        ctx.fillStyle = isActive ? 'rgba(255, 224, 125, 0.75)' : 'rgba(255, 224, 125, 0.42)';
        const lw = halfW * lineScale;
        const lh = Math.max(1.2, 2 * sf);
        ctx.fillRect(cx - (mK.width * 0.5 + ruleGap + lw), cy - lh * 0.5, lw, lh);
        ctx.fillRect(cx + (mK.width * 0.5 + ruleGap), cy - lh * 0.5, lw, lh);
        ctx.restore();
      }
    } else if (tile.style === 'kinetic_eyebrow') {
      const fSize = fitTextSize(ctx, displayText, 'hero', fontPack, w * 0.96, h * 0.90, 68 * sf, 24 * sf, 0.08, style);
      drawKineticText(ctx, displayText, cx, cy, kRect, {
        role: 'hero',
        fontPack,
        style,
        fontSize: fSize,
        baseTrackingRatio: 0.08,
        align: tile.align || 'left',
        fillStyle: isActive ? '#FFE07D' : 'rgba(255, 255, 255, 0.94)',
        shadowColor: 'rgba(0, 0, 0, 0.8)',
        shadowBlur: 24 * sf,
        motion
      }, sf);
    } else {
      const fSize = fitTextSize(ctx, displayText, 'hero', fontPack, w * 0.96, h * 0.92, 124 * sf, 32 * sf, 0.03, style);
      drawKineticText(ctx, displayText, cx, cy, kRect, {
        role: 'hero',
        fontPack,
        style,
        fontSize: fSize,
        baseTrackingRatio: 0.03,
        align: tile.align || 'right',
        fillStyle: isActive ? '#FFE07D' : 'rgba(255, 255, 255, 0.95)',
        shadowColor: isActive ? 'rgba(255, 224, 125, 0.55)' : 'rgba(0, 0, 0, 0.8)',
        shadowBlur: (isActive ? 40 : 24) * sf,
        shadowOffsetY: 6 * sf,
        motion
      }, sf);
    }
  }

  // -------------------------------------------------------------------------
  // C. brutalist_hud (locked 1.000x zero-bleed wireframe)
  // -------------------------------------------------------------------------
  else if (template === 'brutalist_hud') {
    const isHeroCell = tile.style === 'hud_hero';
    const isVermilion = isHeroCell;
    const hudAccent = style?.gridAccentColor && style.gridAccentColor !== '#E5FF00' && style.gridAccentColor !== '#1E3BFF'
      ? style.gridAccentColor
      : '#FF3B00';
    const bgFill = isVermilion
      ? (isActive ? '#FF4D1A' : hudAccent)
      : isActive
        ? '#FFFFFF'
        : `rgba(10, 12, 16, ${Math.min(0.95, cardOpacity + 0.04)})`;
    ctx.fillStyle = bgFill;
    ctx.fillRect(x, y, w, h);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.lineWidth = Math.max(1, 2 * sf);
    ctx.strokeRect(x, y, w, h);

    if (isActive) {
      const bw = Math.max(2, 4 * sf);
      ctx.strokeStyle = isVermilion ? '#FFFFFF' : hudAccent;
      ctx.lineWidth = bw;
      ctx.strokeRect(x + bw, y + bw, w - bw * 2, h - bw * 2);
      ctx.fillStyle = isVermilion ? '#FFFFFF' : hudAccent;
      ctx.fillRect(x + bw, y + bw, Math.max(4, 8 * sf), h - bw * 2);
    }

    const showIndices = style?.gridShowIndices !== false;
    const hudZoneH = showIndices ? Math.max(36 * sf, Math.min(56 * sf, h * 0.24)) : 0;
    const darkInk = isVermilion || isActive;

    if (showIndices) {
      ctx.font = `700 ${Math.round(20 * sf)}px ${fontPack.mono}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = darkInk ? 'rgba(10, 10, 12, 0.86)' : 'rgba(255, 255, 255, 0.68)';
      const roleTag = tile.role === 'hero' ? 'HERO' : tile.role === 'editorial' ? 'EDIT' : tile.role === 'mono' ? 'MONO' : 'UNIT';
      ctx.fillText(`${tile.code || '01'} // ${roleTag}`, x + (isActive ? 24 : 20) * sf, y + hudZoneH * 0.5);

      ctx.fillStyle = darkInk ? 'rgba(10, 10, 12, 0.14)' : 'rgba(255, 255, 255, 0.14)';
      ctx.fillRect(x + 2 * sf, y + hudZoneH, w - 4 * sf, Math.max(1, 2 * sf));

      ctx.fillStyle = isVermilion ? '#0A0A0C' : isActive ? hudAccent : 'rgba(255, 255, 255, 0.50)';
      ctx.fillRect(x + w - 26 * sf, y + h - 10 * sf, 16 * sf, 3 * sf);
      ctx.fillRect(x + w - 13 * sf, y + h - 23 * sf, 3 * sf, 16 * sf);
    }

    const textRole = tile.role || 'bold';
    const textColor = darkInk ? '#09090B' : '#FFFFFF';
    const safeTop = y + hudZoneH + 8 * sf;
    const safeBot = y + h - 16 * sf;
    const safeH = Math.max(36 * sf, safeBot - safeTop);
    const safeCY = (safeTop + safeBot) * 0.5;
    const hudPadX = Math.max(24 * sf, w * 0.10);
    const trackRatio = textRole === 'mono' ? 0.06 : 0.03;
    const fSize = fitTextSize(
      ctx,
      displayText,
      textRole,
      fontPack,
      Math.max(10, w - hudPadX * 2),
      safeH * 0.86,
      (textRole === 'hero' ? 236 : 136) * sf,
      24 * sf,
      trackRatio,
      style
    );
    drawKineticText(
      ctx,
      displayText,
      cx,
      safeCY,
      { x: x + hudPadX, y: safeTop, w: Math.max(10, w - hudPadX * 2), h: safeH },
      {
        role: textRole,
        fontPack,
        style,
        fontSize: fSize,
        baseTrackingRatio: trackRatio,
        fillStyle: textColor,
        motion: { ...motion, glintP: 0 }
      },
      sf
    );
  }

  // -------------------------------------------------------------------------
  // D. fullframe_takeover
  // -------------------------------------------------------------------------
  else {
    const r = clamp(
      (style?.gridTileRadius ?? style?.gridCornerRadius) !== undefined
        ? Number(style.gridTileRadius ?? style.gridCornerRadius) * sf
        : 12 * sf,
      0,
      32 * sf
    );
    if (tile.style === 'ff_cobalt_hero') {
      drawRoundedGlassCard(ctx, x, y, w, h, r, {
        gradientFill: isActive ? ['#4060FF', '#2241FF', '#1227BD'] : ['#3250FF', '#1E3BFF', '#1022A8'],
        shadowColor: isActive ? 'rgba(30, 59, 255, 0.72)' : 'rgba(30, 59, 255, 0.35)',
        shadowBlur: (isActive ? 80 : 44) * sf,
        diagSheen: 'rgba(255, 255, 255, 0.08)',
        topEdgeHighlight: 'rgba(180, 200, 255, 0.78)',
        borderColor: isActive ? '#FFFFFF' : 'rgba(255, 255, 255, 0.48)',
        borderWidth: (isActive ? 4 : 2.4) * sf,
        glintP: motion.glintP,
        glintColor: 'rgba(255, 255, 255, 0.32)'
      }, sf);
      const fSize = fitTextSize(ctx, displayText, 'editorial', fontPack, maxTW, maxTH, 256 * sf, 36 * sf, 0.01, style);
      drawKineticText(ctx, displayText, cx, cy, boxRect, {
        role: 'editorial', fontPack, style, fontSize: fSize, baseTrackingRatio: 0.01,
        fillStyle: '#FFFFFF', motion: { ...motion, glintP: 0 }
      }, sf);
    } else if (tile.style === 'ff_inverted') {
      drawRoundedGlassCard(ctx, x, y, w, h, r, {
        fill: '#FFFFFF',
        shadowColor: isActive ? 'rgba(255, 255, 255, 0.36)' : 'rgba(0, 0, 0, 0.55)',
        shadowBlur: (isActive ? 52 : 40) * sf,
        borderColor: isActive ? '#1E3BFF' : '#FFFFFF',
        borderWidth: (isActive ? 4.4 : 2.4) * sf
      }, sf);
      const invPadX = Math.max(24 * sf, w * 0.06);
      const invPadY = Math.max(20 * sf, h * 0.11);
      const invRect = { x: x + invPadX, y: y + invPadY, w: Math.max(8, w - invPadX * 2), h: Math.max(8, h - invPadY * 2) };
      const fSize = fitTextSize(ctx, displayText, 'bold', fontPack, invRect.w, invRect.h, 228 * sf, 32 * sf, 0.04, style);
      drawKineticText(ctx, displayText, cx, cy, invRect, {
        role: 'bold', fontPack, style, fontSize: fSize, baseTrackingRatio: 0.04,
        fillStyle: '#090B10', motion
      }, sf);
    } else if (tile.style === 'ff_hollow') {
      drawRoundedGlassCard(ctx, x, y, w, h, r, {
        fill: isActive ? 'rgba(255, 255, 255, 0.12)' : 'rgba(10, 12, 18, 0.58)',
        shadowColor: 'rgba(0, 0, 0, 0.4)',
        shadowBlur: 36 * sf,
        borderColor: isActive ? '#FFFFFF' : 'rgba(255, 255, 255, 0.28)',
        borderWidth: (isActive ? 4 : 2.4) * sf
      }, sf);
      const useHollow = (style?.gridHollowOutline ?? style?.gridHollowMode) !== false;
      const fSize = fitTextSize(ctx, displayText, 'hero', fontPack, maxTW * 0.88, maxTH * 0.86, 236 * sf, 34 * sf, 0.04, style);
      drawKineticText(ctx, displayText, cx, cy, boxRect, {
        role: 'hero', fontPack, style, fontSize: fSize, baseTrackingRatio: 0.04,
        strokeOnly: useHollow,
        fillStyle: '#FFFFFF',
        strokeStyle: isActive ? '#FFFFFF' : 'rgba(255, 255, 255, 0.92)',
        lineWidth: Math.max(3.7 * sf, fSize * 0.028),
        motion
      }, sf);
    } else if (tile.style === 'ff_mono_outline') {
      drawRoundedGlassCard(ctx, x, y, w, h, r, {
        fill: isActive ? 'rgba(30, 59, 255, 0.24)' : 'rgba(8, 10, 15, 0.76)',
        shadowColor: isActive ? 'rgba(120, 150, 255, 0.42)' : 'rgba(0, 0, 0, 0.45)',
        shadowBlur: (isActive ? 52 : 36) * sf,
        borderColor: isActive ? '#FFFFFF' : 'rgba(255, 255, 255, 0.82)',
        borderWidth: (isActive ? 4.4 : 3.0) * sf
      }, sf);
      const fSize = fitTextSize(ctx, displayText, 'mono', fontPack, maxTW, maxTH, 132 * sf, 26 * sf, 0.06, style);
      drawKineticText(ctx, displayText, cx, cy, boxRect, {
        role: 'mono', fontPack, style, fontSize: fSize, baseTrackingRatio: 0.06,
        fillStyle: '#FFFFFF', motion
      }, sf);
    } else {
      drawRoundedGlassCard(ctx, x, y, w, h, r, {
        fill: isActive ? 'rgba(32, 38, 56, 0.88)' : `rgba(15, 18, 28, ${cardOpacity})`,
        shadowColor: 'rgba(0, 0, 0, 0.5)',
        shadowBlur: 40 * sf,
        diagSheen: 'rgba(255, 255, 255, 0.055)',
        topEdgeHighlight: 'rgba(255, 255, 255, 0.30)',
        borderColor: isActive ? 'rgba(255, 255, 255, 0.72)' : 'rgba(255, 255, 255, 0.26)',
        borderWidth: (isActive ? 3.6 : 2.4) * sf
      }, sf);
      const fSize = fitTextSize(ctx, displayText, 'bold', fontPack, maxTW, maxTH, 176 * sf, 30 * sf, 0.04, style);
      drawKineticText(ctx, displayText, cx, cy, boxRect, {
        role: 'bold', fontPack, style, fontSize: fSize, baseTrackingRatio: 0.04,
        fillStyle: '#FFFFFF', motion
      }, sf);
    }
  }

  ctx.restore();
}

/**
 * Renders a Dynamic Motion-Graphics Grid segment onto `ctx` (transparent overlay!).
 */
export function drawDynamicGridFrame({
  ctx,
  scene,
  segment,
  currentTime,
  templateOverride = null,
  seedOverride = null
}) {
  if (!ctx || !scene || !segment) return;

  const style = scene.style || {};
  const canvasSize = scene.canvas || { width: 1080, height: 1920 };
  const sf = canvasSize.scaleFactor || (canvasSize.height / 1920);
  const template = templateOverride || segment.gridTemplate || style.gridTemplate || 'bento_editorial';
  const seed = Number(seedOverride ?? segment.gridSeed ?? style.gridSeed ?? 42) || 42;
  const choreography = style.gridChoreography || 'progressive';
  const easing = style.gridEasing || 'editorial';
  const transition = style.gridTransitionStyle || 'luxury_editorial';
  const fontPackId = style.gridFontPack || 'swiss_editorial';
  const fontPack = resolveFontPack(fontPackId, style);
  const motionBlurEnabled = style.gridMotionBlurEnabled !== false;
  const cameraDriftEnabled = style.gridCameraDrift !== false;

  // Transparent overlay unless backdrop dim explicitly configured (or fullframe_takeover default 70%)
  const segStart = Number(segment.start ?? 0);
  const segEnd = Number(segment.end ?? (segStart + 2));
  const rawDimVal = Number(style.gridBackdropDim ?? (template === 'fullframe_takeover' ? 70 : 0));
  const normDim = rawDimVal > 1 ? rawDimVal / 100 : rawDimVal;
  const targetDim = template === 'fullframe_takeover' ? Math.max(0.45, normDim || 0.70) : clamp(normDim, 0, 0.90);
  if (targetDim > 0.001) {
    const segIn = clamp01((currentTime - segStart) / 0.16);
    const segOut = currentTime > segEnd - EXIT_DURATION
      ? 1 - clamp01((currentTime - (segEnd - EXIT_DURATION)) / EXIT_DURATION)
      : 1;
    const dimAlpha = targetDim * segIn * segOut;
    if (dimAlpha > 0.002) {
      ctx.save();
      ctx.fillStyle = `rgba(5, 7, 12, ${dimAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, canvasSize.width, canvasSize.height);
      ctx.restore();
    }
  }

  // Memoize deterministic blueprint by key
  const wordsSig = Array.isArray(segment.words)
    ? segment.words.map((w) => `${w.text || w.word || ''}:${w.role || ''}`).join('|')
    : String(segment.text || '');
  const bpKey = [
    template,
    seed,
    canvasSize.width,
    canvasSize.height,
    style.positionX,
    style.positionY,
    style.gridTileGap ?? style.gridGap,
    style.gridFontPack,
    style.gridPrimaryFont,
    style.gridHeroFont,
    style.gridEditorialFont,
    style.gridMonoFont,
    segment.gridHeroWordIndex ?? '',
    wordsSig
  ].join('#');

  let bp = blueprintCache.get(segment)?.[bpKey];
  if (!bp) {
    bp = computeGridBlueprint({
      template,
      segment,
      seed,
      style,
      canvasSize,
      customEmphasisKeywords: scene.customEmphasisKeywords
    });
    const existing = blueprintCache.get(segment) || {};
    blueprintCache.set(segment, { ...existing, [bpKey]: bp });
  }

  if (!bp.tiles || bp.tiles.length === 0) return;

  const motions = bp.words.map((w, idx) =>
    computeTileMotion(
      w,
      idx,
      segment,
      currentTime,
      template,
      choreography,
      easing,
      transition,
      sf,
      motionBlurEnabled
    )
  );

  ctx.save();

  // Continuous Micro-Camera Z-Push centered on stage
  if (cameraDriftEnabled) {
    const segDur = Math.max(0.2, segEnd - segStart);
    const segProg = clamp01((currentTime - segStart) / segDur);
    const zStart = transition === 'silk_camera' ? 0.985 : 0.988;
    const zEnd = transition === 'silk_camera' ? 1.022 : 1.020;
    const zScale = lerp(zStart, zEnd, easeInOutQuad(segProg));
    const stageCX = bp.stage.x + bp.stage.w * 0.5;
    const stageCY = bp.stage.y + bp.stage.h * 0.5;
    ctx.translate(stageCX, stageCY);
    ctx.scale(zScale, zScale);
    ctx.translate(-stageCX, -stageCY);
  }

  // Expanding 1px champagne hairline rules in kinetic_collage
  if (template === 'kinetic_collage' && bp.hairlines && bp.hairlines.length) {
    const exitFade = currentTime > segEnd - EXIT_DURATION
      ? 1 - easePower4Out(clamp01((currentTime - (segEnd - EXIT_DURATION)) / EXIT_DURATION))
      : 1;
    for (const rule of bp.hairlines) {
      const t0 = rule.triggerTime !== undefined ? rule.triggerTime : segStart + (rule.delay || 0.1);
      const rp = clamp01((currentTime - t0) / 0.36);
      const re = easePower4Out(rp);
      if (re <= 0.01 || exitFade <= 0.01) continue;

      let baseX = rule.x || 0;
      let baseW = rule.w || 0;
      if (rule.eyebrowPair) {
        const [iA, iB, gapPx] = rule.eyebrowPair;
        const tA = bp.tiles[iA];
        const tB = bp.tiles[iB];
        const wA = formatGridWordText(bp.words[iA]?.text || '', 'hero', style.textTransform);
        const wB = formatGridWordText(bp.words[iB]?.text || '', 'hero', style.textTransform);
        if (tA && tB) {
          const sA = fitTextSize(ctx, wA, 'hero', fontPack, tA.w * 0.96, tA.h * 0.90, 68 * sf, 24 * sf, 0.08, style);
          ctx.font = getGridFontSpec('hero', sA, fontPack, style);
          const mA = measureWithTracking(ctx, wA, sA * 0.08, sA);
          const sB = fitTextSize(ctx, wB, 'hero', fontPack, tB.w * 0.96, tB.h * 0.90, 68 * sf, 24 * sf, 0.08, style);
          ctx.font = getGridFontSpec('hero', sB, fontPack, style);
          const mB = measureWithTracking(ctx, wB, sB * 0.08, sB);
          baseX = tA.x + 4 * sf + mA.width + gapPx;
          const rightX = tB.x + tB.w - 4 * sf - mB.width - gapPx;
          baseW = Math.max(32 * sf, rightX - baseX);
        }
      }

      ctx.save();
      ctx.globalAlpha = (rule.bright ? 0.72 : 0.56) * re * exitFade;
      ctx.fillStyle = '#F3D06B';
      const rw = baseW * re;
      const rx = rule.align === 'left' ? baseX : baseX + (baseW - rw) * 0.5;
      ctx.fillRect(rx, rule.y, rw, Math.max(1.2, 2.4 * sf));
      ctx.restore();
    }
  }

  // Brutalist HUD telemetry header bar
  if (template === 'brutalist_hud') {
    const segIn = clamp01((currentTime - segStart) / 0.14);
    const segOut = currentTime > segEnd - EXIT_DURATION
      ? 1 - clamp01((currentTime - (segEnd - EXIT_DURATION)) / EXIT_DURATION)
      : 1;
    const hudAlpha = segIn * segOut;
    if (hudAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = hudAlpha;
      const { x, y, w, headerH } = bp.stage;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.fillRect(x, y, w, headerH);
      ctx.fillStyle = '#09090B';
      ctx.font = `700 ${Math.round(21 * sf)}px ${fontPack.mono}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const labelPrefix = String(style.gridHudLabel || 'REC ● UNIT').slice(0, 24);
      ctx.fillText(`${labelPrefix} // SEED-${seed}`, x + 20 * sf, y + headerH * 0.5);
      ctx.textAlign = 'right';
      ctx.fillText(`${currentTime.toFixed(2)}S`, x + w - 20 * sf, y + headerH * 0.5);
      ctx.restore();
    }
  }

  // Render non-active tiles first, active tile on top
  const order = bp.words.map((_, idx) => idx).sort((a, b) => {
    const actA = motions[a].isActive ? 1 : 0;
    const actB = motions[b].isActive ? 1 : 0;
    return actA - actB;
  });

  for (const idx of order) {
    const m = motions[idx];
    if (!m.visible) continue;
    renderGridTile(ctx, bp.tiles[idx], bp.words[idx], m, style, template, fontPack, sf);
  }

  ctx.restore();
}
