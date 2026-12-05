/**
 * AI Motion Director Canvas 2D Renderer (v4)
 *
 * Ports all Round-3 Graded Human-Craft Tier-1 Primitives + Tier-2 Safe
 * Declarative Custom Scene Layers + Slide Deck Chrome, scaled cleanly via
 * `scene.canvas.scaleFactor = height / 1920`.
 *
 * Transparent Overlay Rule:
 * - `editorial_cluster`, `minimal_story`, `dynamic_grid`: NEVER paint an opaque
 *   full-canvas rectangle; render transparent overlay + feathered lower-chest scrim
 *   and optical drop-shadows over the underlying video.
 * - Full-takeover slide/reel beats (`striped_hero`, `project_counter`, `chart_callout`,
 *   `accent_punch`, `quiet_luxury`, `bracket_reel`, `editorial_outro`): support
 *   configurable `bgOpacity` in [0, 1] (default 1.0).
 */

import { clamp, mulberry32 } from './dynamicGridLayout.js';
import { drawDynamicGridFrame, easePower4Out, easeOutExpo } from './dynamicGridRenderer.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
const easeOutBack = (t) => {
  const x = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

const CJK_FONT_STACK = '"Montserrat", "Noto Sans JP", "Hiragino Sans", "Yu Gothic", "Meiryo", sans-serif';
const MONO_STACK = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace';

const CONFETTI_PARTICLES = (() => {
  const rng = mulberry32(202604);
  const list = [];
  for (let i = 0; i < 38; i++) {
    const angle = (i / 38) * Math.PI * 2 + (rng() - 0.5) * 0.24;
    const dist = 126 + rng() * 138;
    const size = 9 + rng() * 13;
    const shape = i % 3;
    const rot = rng() * Math.PI * 2;
    const spin = (rng() - 0.5) * 5.2;
    const colorIdx = i % 4;
    list.push({ angle, dist, size, shape, rot, spin, colorIdx });
  }
  return list;
})();

/**
 * Resolves embedded preview font aliases or real font family names into
 * bundled Canvas 2D font declarations.
 */
export function resolveDirectorFont(fontName = 'Inter', sizePx = 32, weightHint = '600', italicHint = false) {
  const raw = String(fontName || 'Inter').trim();
  const sz = Math.max(8, Number(sizePx) || 32);

  if (raw === 'UnifrakturMaguntiaEmbed' || raw.toLowerCase() === 'unifrakturmaguntia') {
    return `400 ${sz}px "UnifrakturMaguntia", Georgia, serif`;
  }
  if (raw === 'PlayfairRegularEmbed') {
    return `400 ${sz}px "Playfair Display", Georgia, serif`;
  }
  if (raw === 'PlayfairItalicEmbed') {
    return `italic 400 ${sz}px "Playfair Display", Georgia, serif`;
  }
  if (raw === 'PlayfairBoldEmbed') {
    return `${italicHint ? 'italic ' : ''}700 ${sz}px "Playfair Display", Georgia, serif`;
  }
  if (raw.toLowerCase().includes('playfair')) {
    return `${italicHint ? 'italic ' : ''}${weightHint || '700'} ${sz}px "Playfair Display", Georgia, serif`;
  }
  if (raw === 'MontserratBlackEmbed' || raw.toLowerCase() === 'montserrat') {
    return `900 ${sz}px "Montserrat", Impact, sans-serif`;
  }
  if (raw === 'InterSemiEmbed' || raw.toLowerCase() === 'inter') {
    return `${weightHint || '600'} ${sz}px "Inter", system-ui, sans-serif`;
  }
  if (raw.toLowerCase().includes('jetbrains')) {
    return `700 ${sz}px ${MONO_STACK}`;
  }
  if (raw.toLowerCase().includes('bebas')) {
    return `400 ${sz}px "Bebas Neue", Impact, sans-serif`;
  }
  return `${italicHint ? 'italic ' : ''}${weightHint || '700'} ${sz}px "${raw.replace(/["']/g, '')}", sans-serif`;
}

function fillRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(x, y, w, h, rad);
  } else {
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }
}

function drawSlideBackground(ctx, W, H, bgColor, bgOpacity = 1) {
  const op = clamp(Number(bgOpacity ?? 1), 0, 1);
  if (op <= 0.001) return;
  ctx.save();
  ctx.globalAlpha = op;
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

function drawDiagonalStripes(ctx, W, H, t, stripeColor, speed = 44, u = 1, alpha = 1) {
  if (alpha <= 0.001) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = stripeColor;
  const pitch = 148 * u;
  const stripeW = 66 * u;
  const offset = (t * speed * u) % pitch;
  ctx.translate(W * 0.5, H * 0.5);
  ctx.rotate(-Math.PI / 5);
  const spanW = Math.max(W, H) * 1.6;
  const spanH = Math.max(W, H) * 2.4;
  for (let x = -spanW + offset; x < spanW; x += pitch) {
    ctx.fillRect(x, -spanH * 0.5, stripeW, spanH);
  }
  ctx.restore();
}

function drawCornerViewfinders(ctx, W, H, color, inset = 28, arm = 22, lineWidth = 2) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'square';
  const corners = [
    [inset, inset, 1, 1],
    [W - inset, inset, -1, 1],
    [inset, H - inset, 1, -1],
    [W - inset, H - inset, -1, -1]
  ];
  for (const [cx, cy, sx, sy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + arm * sx, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + arm * sy);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draws shared Slide Deck Chrome (top-right pill with beat dots + inset bottom progress bar).
 * Enforces dark #0F1020 progress track on yellow `accent_punch` slides so contrast never vanishes.
 */
export function drawSlideChrome(ctx, W, H, t, motionDirection, beatIdx, u = 1) {
  const chrome = motionDirection?.chrome;
  if (!chrome || chrome.type === 'none') return;

  const beats = Array.isArray(motionDirection.beats) ? motionDirection.beats : [];
  const currentBeat = beats[beatIdx];
  const isYellowSlide = currentBeat?.mode === 'accent_punch';
  const totalDuration = Math.max(
    0.2,
    Number(motionDirection.duration) || (beats.length ? beats[beats.length - 1].end : 8)
  );

  const dotCount = clamp(Number(chrome.dots ?? beats.length) || 4, 1, 12);
  const pillW = (20 + dotCount * 18) * u;
  const pillH = 26 * u;
  const px = W - pillW - 24 * u;
  const py = 20 * u;

  ctx.save();
  fillRoundedRect(ctx, px, py, pillW, pillH, 13 * u);
  ctx.fillStyle = isYellowSlide ? 'rgba(15, 16, 32, 0.88)' : 'rgba(11, 13, 22, 0.72)';
  ctx.fill();
  ctx.strokeStyle = isYellowSlide ? 'rgba(15, 16, 32, 0.25)' : 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = Math.max(1, u);
  ctx.stroke();

  for (let i = 0; i < dotCount; i++) {
    const dx = px + 18 * u + i * 18 * u;
    const dy = py + pillH * 0.5;
    ctx.beginPath();
    ctx.arc(dx, dy, (i === beatIdx ? 4.4 : 3.2) * u, 0, Math.PI * 2);
    ctx.fillStyle = i === beatIdx ? (chrome.activeColor || '#FFD93D') : 'rgba(255, 255, 255, 0.30)';
    ctx.fill();
  }
  ctx.restore();

  if (chrome.progressLine !== false) {
    const prog = clamp01(t / totalDuration);
    const barX = 24 * u;
    const barW = Math.max(40 * u, W - 48 * u);
    const barY = H - 14 * u;
    const barH = 5 * u;
    ctx.save();
    fillRoundedRect(ctx, barX, barY, barW, barH, 2.5 * u);
    ctx.fillStyle = isYellowSlide ? 'rgba(15, 16, 32, 0.20)' : 'rgba(255, 255, 255, 0.14)';
    ctx.fill();
    fillRoundedRect(ctx, barX, barY, Math.max(barH, barW * prog), barH, 2.5 * u);
    ctx.fillStyle = isYellowSlide ? '#0F1020' : (chrome.activeColor || '#FFD93D');
    ctx.fill();
    ctx.restore();
  }
}

/**
 * Tier-2 Safe Declarative Custom Scene Layer Renderer.
 * Zero eval() / Function(): executes only strictly allowlisted declarative primitives.
 */
export function renderTier2Layer(ctx, canvasSize, t, beat, motionDirection) {
  if (!beat || !ctx) return;
  const tier2Enabled = motionDirection?.tier2Enabled !== false;
  if (!tier2Enabled) return;

  const spec = beat.tier2;
  const hasLegacyRing = beat.mode === 'editorial_outro' && motionDirection?.tier2Enabled === true && !spec;
  if (!spec && !hasLegacyRing) return;

  const W = canvasSize.width;
  const H = canvasSize.height;
  const sf = canvasSize.scaleFactor || (H / 1920);
  const u = Math.min(W / 540, H / 540);
  const elapsed = Math.max(0, t - (Number(beat.start) || 0));

  const layerType = spec?.layerType || 'concentric_ring';
  const params = spec?.params || {};
  const accentColor = params.accentColor || beat.periodColor || '#FF4422';
  const inkColor = params.inkColor || beat.inkColor || (beat.mode === 'editorial_outro' ? '#111113' : '#FFFFFF');
  const speed = clamp(Number(params.speed ?? 0.42), -4, 4);
  const baseOpacity = clamp(Number(params.opacity ?? 0.16), 0.02, 0.85);

  if (layerType === 'concentric_ring') {
    const ringProg = easeOutCubic(elapsed / 0.40);
    const text = String(params.ringText || beat.ringText || 'AUTOCAPTION · HUMAN CRAFT · MOTION DIRECTOR · ').slice(0, 120);
    const radiusRef = clamp(Number(params.radiusRef ?? 384), 80, 900);
    const radius = radiusRef * Math.min(sf, W / 1080);

    ctx.save();
    ctx.translate(W * 0.5, H * 0.5);
    ctx.rotate(t * speed);
    ctx.globalAlpha = baseOpacity * ringProg;
    ctx.font = `700 ${Math.round(13 * Math.max(1, u * 0.85))}px ${MONO_STACK}`;
    ctx.fillStyle = inkColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const len = Math.max(1, text.length);
    for (let i = 0; i < len; i++) {
      const theta = (i / len) * Math.PI * 2;
      ctx.save();
      ctx.rotate(theta);
      ctx.fillText(text[i], 0, -radius);
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(20, radius - 22 * u), 0, Math.PI * 2);
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = Math.max(1, 1.5 * u);
    ctx.stroke();
    ctx.restore();

    if (params.showBadge !== false) {
      ctx.save();
      ctx.font = `700 ${Math.round(10.5 * Math.max(1, u * 0.85))}px ${MONO_STACK}`;
      ctx.fillStyle = accentColor;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('TIER-2 CUSTOM SCENE // CONCENTRIC RING', 46 * Math.max(1, u * 0.85), 36 * Math.max(1, u * 0.85));
      ctx.restore();
    }
  } else if (layerType === 'corner_viewfinders') {
    const inset = clamp(Number(params.inset ?? 28), 10, 120) * u;
    const arm = clamp(Number(params.arm ?? 22), 8, 80) * u;
    const strokeW = clamp(Number(params.strokeWidth ?? 2), 1, 8) * u;
    ctx.save();
    ctx.globalAlpha = clamp(Number(params.opacity ?? 0.72), 0.05, 1);
    drawCornerViewfinders(ctx, W, H, accentColor, inset, arm, strokeW);
    ctx.restore();
  } else if (layerType === 'kinetic_rule') {
    const rp = easePower4Out(elapsed / 0.42);
    const ruleY = clamp(Number(params.yPercent ?? 50), 10, 90) / 100 * H;
    const ruleW = W * clamp(Number(params.widthPercent ?? 78), 20, 95) / 100 * rp;
    ctx.save();
    ctx.globalAlpha = clamp(Number(params.opacity ?? 0.65), 0.05, 1);
    ctx.fillStyle = accentColor;
    ctx.fillRect((W - ruleW) * 0.5, ruleY, ruleW, clamp(Number(params.strokeWidth ?? 2), 1, 8) * sf);
    ctx.restore();
  } else if (layerType === 'polygon_burst') {
    const sides = Math.round(clamp(Number(params.sides ?? 6), 3, 12));
    const count = Math.round(clamp(Number(params.count ?? 4), 1, 8));
    const burst = 1 - Math.exp(-3.2 * elapsed);
    const maxR = clamp(Number(params.radiusRef ?? 320), 60, 800) * sf;
    ctx.save();
    ctx.translate(W * 0.5, H * 0.5);
    ctx.rotate(t * speed * 0.5);
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = Math.max(1, 2 * sf);
    for (let k = 0; k < count; k++) {
      const r = maxR * ((k + 1) / count) * burst;
      ctx.globalAlpha = clamp(Number(params.opacity ?? 0.25), 0.05, 0.9) * (1 - k / (count + 1));
      ctx.beginPath();
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();
  } else if (layerType === 'grid_overlay') {
    const cols = Math.round(clamp(Number(params.cols ?? 4), 2, 12));
    const rows = Math.round(clamp(Number(params.rows ?? 6), 2, 16));
    ctx.save();
    ctx.globalAlpha = clamp(Number(params.opacity ?? 0.14), 0.02, 0.6);
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = Math.max(1, 1.2 * sf);
    for (let c = 1; c < cols; c++) {
      const gx = (W / cols) * c;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, H);
      ctx.stroke();
    }
    for (let r = 1; r < rows; r++) {
      const gy = (H / rows) * r;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(W, gy);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * Synthesizes human-craft editorial_cluster lines when a beat has no explicit `lines`
 * array (e.g. direct segment fallback).
 */
function synthesizeEditorialLines(segment, beat) {
  if (Array.isArray(beat?.lines) && beat.lines.length > 0) {
    return beat.lines;
  }
  const rawWords = Array.isArray(segment?.words) && segment.words.length > 0
    ? segment.words.map((w) => String(w.word ?? w.text ?? '').trim()).filter(Boolean)
    : String(beat?.label || segment?.text || '').trim().split(/\s+/).filter(Boolean);
  if (rawWords.length === 0) return [];
  if (rawWords.length === 1) {
    return [{
      text: rawWords[0],
      font: 'UnifrakturMaguntia',
      size: 106,
      color: '#FFF9E8',
      colorTo: '#F4CA64',
      xOffset: 0,
      yOffset: 0,
      glow: true,
      glowColor: 'rgba(244, 202, 100, 0.48)'
    }];
  }
  if (rawWords.length <= 3) {
    const heroWord = rawWords[rawWords.length - 1];
    const lead = rawWords.slice(0, -1).join(' ');
    return [
      { text: lead, font: 'Inter', size: 30, color: '#FFFFFF', xOffset: 10, yOffset: 0, glow: false },
      { text: heroWord, font: 'UnifrakturMaguntia', size: 106, color: '#FFF9E8', colorTo: '#F4CA64', xOffset: 0, yOffset: 38, glow: true, glowColor: 'rgba(244, 202, 100, 0.48)' }
    ];
  }
  const mid = Math.ceil(rawWords.length / 2);
  return [
    { text: rawWords.slice(0, mid - 1).join(' '), font: 'Inter', size: 26, color: '#F8FAFC', xOffset: 2, yOffset: 0, glow: false },
    { text: rawWords[mid - 1], font: 'Playfair Display', size: 62, color: '#FFFFFF', xOffset: 0, yOffset: 34, glow: false },
    { text: rawWords.slice(mid, -1).join(' '), font: 'Inter', size: 24, color: 'rgba(255,255,255,0.92)', xOffset: 4, yOffset: 110, glow: false },
    { text: rawWords[rawWords.length - 1], font: 'Playfair Display', size: 68, color: '#F0C35A', xOffset: 0, yOffset: 144, glow: true, glowColor: 'rgba(240, 195, 90, 0.56)' }
  ];
}

function resolveEditorialAnchor(beat, W, H, pScale) {
  // Support percentage coords (anchorXPercent/anchorYPercent), 0..1 normalized fractions, or 540x960 reference pixels
  let isNormalizedX = false;
  let ax;
  if (beat.anchorXPercent !== undefined && beat.anchorXPercent !== null) {
    ax = (clamp(Number(beat.anchorXPercent), 5, 95) / 100) * W;
    isNormalizedX = true;
  } else if (beat.anchorX !== undefined && beat.anchorX !== null) {
    const rawX = Number(beat.anchorX);
    if (Number.isFinite(rawX) && rawX >= 0 && rawX <= 1.0) {
      ax = rawX * W;
      isNormalizedX = true;
    } else {
      ax = (Number.isFinite(rawX) ? rawX : 88) * (W / 540);
    }
  } else {
    ax = beat.mode === 'minimal_story' ? W * 0.5 : 88 * (W / 540);
  }

  let ay;
  if (beat.anchorYPercent !== undefined && beat.anchorYPercent !== null) {
    ay = (clamp(Number(beat.anchorYPercent), 10, 90) / 100) * H;
  } else if (beat.anchorY !== undefined && beat.anchorY !== null) {
    const rawY = Number(beat.anchorY);
    if (Number.isFinite(rawY) && rawY >= 0 && rawY <= 1.0) {
      ay = rawY * H;
    } else {
      ay = (Number.isFinite(rawY) ? rawY : 518) * (H / 960);
    }
  } else {
    ay = beat.mode === 'minimal_story' ? H * 0.658 : 518 * pScale;
  }

  return { ax, ay, isNormalizedX };
}

function findActiveBeat(motionDirection, currentTime) {
  const beats = Array.isArray(motionDirection?.beats) ? motionDirection.beats : [];
  if (beats.length === 0) return { beat: null, index: -1 };
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    if (currentTime >= b.start && (currentTime < b.end || (i === beats.length - 1 && currentTime <= b.end))) {
      return { beat: b, index: i };
    }
  }
  return { beat: null, index: -1 };
}

/**
 * Main AI Motion Director frame renderer.
 */
export function drawAiDirectorFrame({ ctx, scene, segment = null, currentTime = 0 }) {
  if (!ctx || !scene) return;
  const motionDirection = scene.motionDirection;
  if (!motionDirection) return;

  const W = scene.canvas.width;
  const H = scene.canvas.height;
  const sf = scene.canvas.scaleFactor || (H / 1920);
  const pScale = 2 * sf; // 540x960 -> target height
  const sScale = Math.min(W / 960, H / 540); // 960x540 -> target canvas fit

  const { beat, index: beatIdx } = findActiveBeat(motionDirection, currentTime);
  if (!beat) return;

  const mode = beat.mode || 'editorial_cluster';

  // Delegate dynamic_grid beats straight to v3 Dynamic Grid Renderer
  if (mode === 'dynamic_grid') {
    const targetSeg = segment || {
      id: beat.segmentId || beat.id || 'beat-grid',
      start: beat.start,
      end: beat.end,
      text: beat.label || '',
      gridTemplate: beat.template,
      gridSeed: beat.seed
    };
    drawDynamicGridFrame({
      ctx,
      scene,
      segment: targetSeg,
      currentTime,
      templateOverride: beat.template,
      seedOverride: beat.seed
    });
    renderTier2Layer(ctx, scene.canvas, currentTime, beat, motionDirection);
    return;
  }

  const elapsed = Math.max(0, currentTime - (Number(beat.start) || 0));
  const remaining = Math.max(0, (Number(beat.end) || 0) - currentTime);
  const outFade = remaining < 0.14 ? clamp01(remaining / 0.14) : 1;

  // -------------------------------------------------------------------------
  // Tier-1 Mode: editorial_cluster (TRANSPARENT overlay + feathered lower scrim)
  // -------------------------------------------------------------------------
  if (mode === 'editorial_cluster') {
    const scrimMult = clamp(Number(beat.scrimOpacity ?? 1), 0, 1);
    if (scrimMult > 0.005) {
      const chestGrad = ctx.createLinearGradient(0, H * 0.45, 0, H);
      chestGrad.addColorStop(0, 'rgba(6, 10, 18, 0.00)');
      chestGrad.addColorStop(0.28, `rgba(6, 10, 18, ${(0.28 * scrimMult).toFixed(3)})`);
      chestGrad.addColorStop(0.75, `rgba(6, 10, 18, ${(0.46 * scrimMult).toFixed(3)})`);
      chestGrad.addColorStop(1, `rgba(6, 10, 18, ${(0.58 * scrimMult).toFixed(3)})`);
      ctx.fillStyle = chestGrad;
      ctx.fillRect(0, H * 0.45, W, H * 0.55);
    }

    const { ax, ay, isNormalizedX } = resolveEditorialAnchor(beat, W, H, pScale);
    const lines = synthesizeEditorialLines(segment, beat);

    // Pre-measure widest line when using normalized/centered anchor so cluster centers cleanly inside safe margins
    let clusterX = ax;
    if ((isNormalizedX || beat.align === 'center') && lines.length > 0) {
      let maxLineW = 0;
      ctx.save();
      for (const ln of lines) {
        if (Array.isArray(ln.inline)) {
          let rowW = 0;
          for (const seg of ln.inline) {
            const sz = (seg.size || 28) * pScale;
            const isBl = String(seg.font || '').toLowerCase().includes('unifraktur');
            ctx.font = resolveDirectorFont(seg.font || 'Inter', sz, isBl ? '400' : '600', Boolean(seg.italic));
            rowW += ctx.measureText(seg.text || '').width;
          }
          maxLineW = Math.max(maxLineW, (ln.xOffset || 0) * pScale + rowW);
        } else {
          const sz = (ln.size || 36) * pScale;
          const fName = String(ln.font || 'Inter');
          const wt = fName.includes('Bold') ? '700' : fName.includes('Semi') ? '600' : '400';
          ctx.font = resolveDirectorFont(fName, sz, wt, Boolean(ln.italic));
          maxLineW = Math.max(maxLineW, (ln.xOffset || 0) * pScale + ctx.measureText(ln.text || '').width);
        }
      }
      ctx.restore();
      const pad = 36 * pScale;
      clusterX = clamp(ax - maxLineW * 0.5, pad, Math.max(pad, W - maxLineW - pad));
    }

    lines.forEach((ln, idx) => {
      const stagger = idx * 0.09;
      const p = clamp01((elapsed - stagger) / 0.34);
      const e = easeOutCubic(p);
      if (e <= 0.01 || outFade <= 0.01) return;

      const alpha = e * outFade;
      const blurPx = (1 - e) * 6.5 * pScale;
      const floatY = (1 - e) * 7.5 * pScale;

      ctx.save();
      ctx.globalAlpha = alpha;
      if (blurPx > 0.5) {
        ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
      }

      const baseX = clusterX + (ln.xOffset || 0) * pScale;
      const baseY = ay + (ln.yOffset || 0) * pScale + floatY;

      if (Array.isArray(ln.inline)) {
        let cursorX = baseX;
        for (const seg of ln.inline) {
          const sz = (seg.size || 28) * pScale;
          const isBlackletter = String(seg.font || '').toLowerCase().includes('unifraktur');
          ctx.font = resolveDirectorFont(seg.font || 'Inter', sz, isBlackletter ? '400' : '600', Boolean(seg.italic));
          ctx.textBaseline = 'top';
          ctx.textAlign = 'left';
          const drawY = baseY + (seg.yAdjust || 0) * pScale;

          ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
          ctx.shadowBlur = 14 * pScale;
          ctx.shadowOffsetY = 3 * pScale;

          if (seg.glow) {
            ctx.save();
            ctx.shadowColor = seg.glowColor || 'rgba(244, 202, 100, 0.50)';
            ctx.shadowBlur = 18 * pScale;
            ctx.shadowOffsetY = 0;
            ctx.fillStyle = seg.color || '#FFF9E8';
            ctx.fillText(seg.text || '', cursorX, drawY);
            ctx.restore();
          }

          if (seg.colorTo) {
            const g = ctx.createLinearGradient(cursorX, drawY + sz * 0.14, cursorX, drawY + sz * 0.86);
            g.addColorStop(0, seg.color || '#FFF9E8');
            g.addColorStop(1, seg.colorTo);
            ctx.fillStyle = g;
          } else {
            ctx.fillStyle = seg.color || '#FFFFFF';
          }
          ctx.fillText(seg.text || '', cursorX, drawY);
          cursorX += ctx.measureText(seg.text || '').width;
        }
      } else {
        const sz = (ln.size || 36) * pScale;
        const fName = String(ln.font || 'Inter');
        const weight = fName.includes('Bold') ? '700' : fName.includes('Semi') ? '600' : '400';
        ctx.font = resolveDirectorFont(fName, sz, weight, Boolean(ln.italic));
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';

        if (ln.glow) {
          ctx.save();
          ctx.shadowColor = ln.glowColor || 'rgba(244, 202, 100, 0.48)';
          ctx.shadowBlur = 18 * pScale;
          ctx.shadowOffsetY = 0;
          ctx.fillStyle = ln.color || '#FFF9E8';
          ctx.fillText(ln.text || '', baseX, baseY);
          ctx.restore();
        }

        ctx.shadowColor = 'rgba(4, 8, 18, 0.86)';
        ctx.shadowBlur = 12 * pScale;
        ctx.shadowOffsetY = 2 * pScale;

        const isBlackletter = fName.toLowerCase().includes('unifraktur') || String(ln.role || '').toLowerCase() === 'blackletter';
        const effColorTo = ln.colorTo || (isBlackletter && ln.glow ? '#F4CA64' : null);
        if (effColorTo) {
          const g = ctx.createLinearGradient(baseX, baseY + sz * 0.14, baseX, baseY + sz * 0.86);
          g.addColorStop(0, ln.color || '#FFF9E8');
          g.addColorStop(1, effColorTo);
          ctx.fillStyle = g;
        } else {
          ctx.save();
          ctx.fillStyle = 'rgba(4, 8, 18, 0.35)';
          ctx.fillText(ln.text || '', baseX, baseY);
          ctx.restore();
          ctx.fillStyle = ln.color || '#FFFFFF';
        }
        ctx.fillText(ln.text || '', baseX, baseY);
      }

      ctx.filter = 'none';
      ctx.restore();
    });

    renderTier2Layer(ctx, scene.canvas, currentTime, beat, motionDirection);
    return;
  }

  // -------------------------------------------------------------------------
  // Tier-1 Mode: minimal_story (TRANSPARENT overlay, centered Playfair serif)
  // -------------------------------------------------------------------------
  if (mode === 'minimal_story') {
    const phrases = Array.isArray(beat.phrases) && beat.phrases.length > 0
      ? beat.phrases
      : [{ text: beat.label || segment?.text || '', start: beat.start, end: beat.end }];
    const activePhrase = phrases.find((ph) => currentTime >= ph.start && currentTime < ph.end) || phrases[phrases.length - 1];
    if (activePhrase) {
      const pIn = clamp01((currentTime - activePhrase.start) / 0.22);
      const pOut = clamp01((activePhrase.end - currentTime) / 0.16);
      const alpha = easeOutCubic(pIn) * clamp01(pOut);
      const { ax, ay } = resolveEditorialAnchor(beat, W, H, pScale);
      const fontSize = 28 * pScale;
      const lineHeight = fontSize * 1.32;
      const maxLineW = W * 0.86;
      const inkColor = beat.inkColor || '#FFFFFF';

      const hexMatch = /^#([0-9a-f]{6})$/i.exec(inkColor.trim());
      let isDarkInk = false;
      if (hexMatch) {
        const rgb = parseInt(hexMatch[1], 16);
        const r = ((rgb >> 16) & 255) / 255;
        const g = ((rgb >> 8) & 255) / 255;
        const b = (rgb & 255) / 255;
        isDarkInk = (0.299 * r + 0.587 * g + 0.114 * b) < 0.48;
      }

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = resolveDirectorFont('Playfair Display', fontSize, '400', false);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const rawWords = String(activePhrase.text || '').trim().split(/\s+/).filter(Boolean);
      const wrappedLines = [];
      let curLine = '';
      for (const word of rawWords) {
        const candidate = curLine ? `${curLine} ${word}` : word;
        if (curLine && ctx.measureText(candidate).width > maxLineW) {
          wrappedLines.push(curLine);
          curLine = word;
        } else {
          curLine = candidate;
        }
      }
      if (curLine) wrappedLines.push(curLine);
      if (wrappedLines.length === 0) wrappedLines.push('');

      const scrimOpacity = Number(beat.scrimOpacity) || 0;
      if (scrimOpacity > 0) {
        const bandR = Math.max(fontSize * 3.0, wrappedLines.length * lineHeight * 1.4);
        const scrimGrad = ctx.createRadialGradient(ax, ay, bandR * 0.12, ax, ay, bandR * 1.6);
        const rgbBase = isDarkInk ? '255, 255, 255' : '6, 8, 16';
        scrimGrad.addColorStop(0, `rgba(${rgbBase}, ${clamp01(scrimOpacity * 0.85)})`);
        scrimGrad.addColorStop(0.55, `rgba(${rgbBase}, ${clamp01(scrimOpacity * 0.42)})`);
        scrimGrad.addColorStop(1, `rgba(${rgbBase}, 0)`);
        ctx.fillStyle = scrimGrad;
        ctx.fillRect(0, Math.max(0, ay - bandR * 1.6), W, Math.min(H, bandR * 3.2));
      }

      const startY = ay - ((wrappedLines.length - 1) * lineHeight) * 0.5;
      wrappedLines.forEach((lineText, idx) => {
        const ly = startY + idx * lineHeight;
        if (isDarkInk) {
          ctx.shadowColor = 'rgba(255, 255, 255, 0.9)';
          ctx.shadowBlur = 14 * pScale;
          ctx.shadowOffsetY = 0;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
          ctx.fillText(lineText, ax, ly);
          ctx.shadowBlur = 8 * pScale;
          ctx.shadowOffsetY = 1 * pScale;
        } else {
          ctx.shadowColor = 'rgba(4, 8, 18, 0.85)';
          ctx.shadowBlur = 16 * pScale;
          ctx.shadowOffsetY = 1 * pScale;
          ctx.fillStyle = 'rgba(4, 8, 18, 0.45)';
          ctx.fillText(lineText, ax, ly);
          ctx.shadowBlur = 14 * pScale;
          ctx.shadowOffsetY = 2 * pScale;
        }
        ctx.fillStyle = inkColor;
        ctx.fillText(lineText, ax, ly);
      });
      ctx.restore();
    }

    renderTier2Layer(ctx, scene.canvas, currentTime, beat, motionDirection);
    return;
  }

  // -------------------------------------------------------------------------
  // Full-Takeover Slide / Reel Modes (with configurable bgOpacity)
  // -------------------------------------------------------------------------
  const bgOpacity = clamp(Number(beat.bgOpacity ?? (mode === 'custom_scene' ? 0 : 1)), 0, 1);
  const ox = (W - 960 * sScale) * 0.5;
  const oy = (H - 540 * sScale) * 0.5;
  const eExpo = easeOutExpo(elapsed / 0.34);

  if (mode === 'striped_hero') {
    drawSlideBackground(ctx, W, H, beat.bg || '#0F1020', bgOpacity);
    drawDiagonalStripes(ctx, W, H, currentTime, beat.stripeColor || '#1A2350', 48, sScale, bgOpacity);

    if (bgOpacity > 0.05) {
      ctx.save();
      ctx.globalAlpha = bgOpacity;
      const vig = ctx.createRadialGradient(W * 0.5, H * 0.5, 120 * sScale, W * 0.5, H * 0.5, W * 0.65);
      vig.addColorStop(0, 'rgba(15, 16, 32, 0.0)');
      vig.addColorStop(1, 'rgba(6, 7, 16, 0.45)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    const slideX = (1 - eExpo) * -28 * sScale;
    ctx.save();
    ctx.globalAlpha = eExpo;
    ctx.translate(ox + slideX, oy);

    ctx.font = resolveDirectorFont('Montserrat', 15 * sScale, '900');
    ctx.fillStyle = beat.accentColor || '#FFD93D';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(beat.eyebrow || '8 MONTHS OF SIDE PROJECTS', 68 * sScale, 174 * sScale);

    const hY = 212 * sScale;
    ctx.font = resolveDirectorFont('Montserrat', 66 * sScale, '900');
    const leftTxt = beat.headlineLeft || '8 MONTHS';
    const rightTxt = beat.headlineRight || ' OF SHIPPING';
    ctx.fillStyle = beat.accentColor || '#FFD93D';
    ctx.fillText(leftTxt, 66 * sScale, hY);
    const leftW = ctx.measureText(leftTxt).width;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(rightTxt, 66 * sScale + leftW, hY);

    const subE = easeOutExpo((elapsed - 0.10) / 0.32);
    ctx.globalAlpha = eExpo * subE;
    ctx.font = `700 ${Math.round(24 * sScale)}px ${CJK_FONT_STACK}`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.90)';
    ctx.fillText(beat.subCjk || '', 68 * sScale, 304 * sScale);
    ctx.restore();
  } else if (mode === 'project_counter') {
    drawSlideBackground(ctx, W, H, beat.bg || '#3B5BF5', bgOpacity);
    drawDiagonalStripes(ctx, W, H, currentTime, beat.stripeColor || '#4868FA', 54, sScale, bgOpacity);

    ctx.save();
    ctx.translate(ox, oy);
    ctx.font = resolveDirectorFont('Montserrat', 340 * sScale, '900');
    ctx.fillStyle = 'rgba(255, 255, 255, 0.065)';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(beat.bigNum || '06', (960 - 44) * sScale, (540 - 42) * sScale);
    ctx.restore();

    ctx.save();
    ctx.translate(ox, oy);
    ctx.font = `700 ${Math.round(16 * sScale)}px ${CJK_FONT_STACK}`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(beat.topLabel || 'PROJECTS', 64 * sScale, 42 * sScale);

    const totalSegs = clamp(Number(beat.totalSegments ?? 8), 1, 16);
    const filledSegs = clamp(Number(beat.filledSegments ?? 6), 0, totalSegs);
    const barX = 162 * sScale;
    const barY = 36 * sScale;
    const segW = 24 * sScale;
    const segGap = 5 * sScale;
    for (let i = 0; i < totalSegs; i++) {
      const activeFill = i < filledSegs;
      fillRoundedRect(ctx, barX + i * (segW + segGap), barY, segW, 11 * sScale, 3 * sScale);
      ctx.fillStyle = activeFill ? '#FFD93D' : 'rgba(255, 255, 255, 0.25)';
      ctx.fill();
    }
    ctx.restore();

    const popScale = lerp(0.92, 1.0, easeOutBack(elapsed / 0.30));
    ctx.save();
    ctx.translate(ox, oy);
    ctx.globalAlpha = eExpo;
    ctx.translate(64 * sScale, 240 * sScale);
    ctx.scale(popScale, popScale);
    ctx.translate(-64 * sScale, -240 * sScale);

    ctx.font = resolveDirectorFont('Montserrat', 144 * sScale, '900');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.shadowColor = 'rgba(10, 18, 60, 0.36)';
    ctx.shadowBlur = 18 * sScale;
    ctx.shadowOffsetY = 6 * sScale;
    ctx.fillStyle = '#FFD93D';
    const bigNum = beat.bigNum || '06';
    ctx.fillText(bigNum, 64 * sScale, 248 * sScale);
    const bigW = ctx.measureText(bigNum).width;

    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.font = resolveDirectorFont('Montserrat', 44 * sScale, '900');
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.fillText(` ${beat.totalNum || '/ 08'}`, 64 * sScale + bigW + 4 * sScale, 244 * sScale);

    const tE = easeOutExpo((elapsed - 0.08) / 0.32);
    ctx.globalAlpha = tE;
    ctx.font = resolveDirectorFont('Montserrat', 48 * sScale, '900');
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'top';
    ctx.fillText(beat.projectTitle || 'Stream Audio Tuner', 64 * sScale, 286 * sScale);

    const pE = easeOutExpo((elapsed - 0.14) / 0.30);
    ctx.globalAlpha = pE;
    const pillText = beat.pillLabel || 'Chrome Extension';
    ctx.font = resolveDirectorFont('Montserrat', 15 * sScale, '900');
    const pillTxtW = ctx.measureText(pillText).width;
    const pW = pillTxtW + 32 * sScale;
    const pH = 34 * sScale;
    const pX = 64 * sScale;
    const pY = 358 * sScale;
    fillRoundedRect(ctx, pX, pY, pW, pH, 17 * sScale);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.fillStyle = '#0F1020';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillText, pX + 16 * sScale, pY + pH * 0.5 + 0.5 * sScale);

    ctx.font = resolveDirectorFont('Inter', 18 * sScale, '600');
    ctx.fillStyle = 'rgba(255, 255, 255, 0.90)';
    ctx.fillText(beat.desc || '', pX + pW + 18 * sScale, pY + pH * 0.5);
    ctx.restore();
  } else if (mode === 'chart_callout') {
    drawSlideBackground(ctx, W, H, beat.bg || '#0F1020', bgOpacity);

    const dimAfter = beat.dimAfter ?? 0.55;
    const dimProgress = clamp01((elapsed - dimAfter) / 0.32);
    const barAlpha = lerp(1.0, 0.34, easeOutCubic(dimProgress));
    const tagAlpha = lerp(1.0, 0.66, easeOutCubic(dimProgress));

    ctx.save();
    ctx.translate(ox, oy);
    const chartX = 76 * sScale;
    const chartY = 208 * sScale;
    const chartW = (960 - 152) * sScale;
    const chartH = 242 * sScale;
    const baseY = chartY + chartH;

    ctx.globalAlpha = barAlpha;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = Math.max(1, sScale);
    for (let g = 0; g <= 4; g++) {
      const gy = chartY + (chartH / 4) * g;
      ctx.beginPath();
      ctx.moveTo(chartX, gy);
      ctx.lineTo(chartX + chartW, gy);
      ctx.stroke();
    }

    const bars = Array.isArray(beat.bars) ? beat.bars : [];
    const colSlot = chartW / Math.max(1, bars.length);
    const barW = Math.min(64 * sScale, colSlot * 0.58);

    bars.forEach((b, i) => {
      const staggerRise = easeOutCubic((elapsed - i * 0.03) / 0.42);
      const hVal = clamp(Number(b.value ?? 0.5), 0.05, 1) * chartH * staggerRise;
      const bx = chartX + i * colSlot + (colSlot - barW) * 0.5;
      const by = baseY - hVal;

      ctx.globalAlpha = barAlpha;
      fillRoundedRect(ctx, bx, by, barW, Math.max(4 * sScale, hVal), 7 * sScale);
      ctx.fillStyle = b.peak ? '#22C55E' : '#3B4A6B';
      ctx.fill();

      ctx.font = `700 ${Math.round(15 * sScale)}px ${CJK_FONT_STACK}`;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(b.label || '', bx + barW * 0.5, baseY + 12 * sScale);

      if (b.peak && b.tag && staggerRise > 0.45) {
        ctx.globalAlpha = tagAlpha;
        ctx.font = `900 ${Math.round(13 * sScale)}px ${CJK_FONT_STACK}`;
        const tw = ctx.measureText(b.tag).width + 20 * sScale;
        const th = 26 * sScale;
        const tx = bx + barW * 0.5 - tw * 0.5;
        const ty = by - th - 10 * sScale;
        fillRoundedRect(ctx, tx, ty, tw, th, 13 * sScale);
        ctx.fillStyle = '#FFD93D';
        ctx.fill();
        ctx.fillStyle = '#0F1020';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.tag, bx + barW * 0.5, ty + th * 0.5 + 0.5 * sScale);
      }
    });
    ctx.restore();

    if (elapsed > dimAfter) {
      const cProg = clamp01((elapsed - dimAfter) / 0.28);
      const cE = easeOutExpo(cProg);
      const scale = lerp(1.12, 1.00, cE);

      ctx.save();
      ctx.translate(ox, oy);
      ctx.globalAlpha = cE;
      const scrim = ctx.createRadialGradient(480 * sScale, 312 * sScale, 40 * sScale, 480 * sScale, 312 * sScale, 340 * sScale);
      scrim.addColorStop(0, 'rgba(15, 16, 32, 0.78)');
      scrim.addColorStop(0.65, 'rgba(15, 16, 32, 0.46)');
      scrim.addColorStop(1, 'rgba(15, 16, 32, 0.0)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, 180 * sScale, 960 * sScale, 280 * sScale);

      ctx.translate(480 * sScale, 310 * sScale);
      ctx.scale(scale, scale);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(5, 7, 16, 0.96)';
      ctx.shadowBlur = 24 * sScale;
      ctx.shadowOffsetY = 2 * sScale;
      ctx.font = resolveDirectorFont('Montserrat', 58 * sScale, '900');
      ctx.fillStyle = '#FFD93D';
      ctx.fillText(beat.calloutTop || '10x ORGANIC GROWTH', 0, -24 * sScale);

      ctx.shadowColor = 'rgba(5, 7, 16, 0.96)';
      ctx.shadowBlur = 18 * sScale;
      ctx.shadowOffsetY = 3 * sScale;
      ctx.font = `700 ${Math.round(30 * sScale)}px ${CJK_FONT_STACK}`;
      ctx.fillStyle = 'rgba(5, 7, 16, 0.65)';
      ctx.fillText(beat.calloutSub || '', 0, 34 * sScale);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(beat.calloutSub || '', 0, 34 * sScale);
      ctx.restore();
    }
  } else if (mode === 'accent_punch') {
    drawSlideBackground(ctx, W, H, beat.bg || '#FFD93D', bgOpacity);

    const colors = Array.isArray(beat.confettiColors) && beat.confettiColors.length
      ? beat.confettiColors
      : ['#3B5BF5', '#EF4444', '#0F1020', '#FFFFFF'];
    const burstEase = 1 - Math.exp(-3.4 * elapsed);
    const beatDur = Math.max(0.4, (beat.end || 2) - (beat.start || 0));
    const fadeOut = elapsed > beatDur - 0.35 ? clamp01(remaining / 0.35) : 1;

    ctx.save();
    ctx.globalAlpha = clamp01(elapsed / 0.08) * fadeOut;
    for (const p of CONFETTI_PARTICLES) {
      const r = (p.dist * burstEase + 46) * sScale;
      const px = W * 0.5 + Math.cos(p.angle) * r * 1.24;
      const py = H * 0.48 + Math.sin(p.angle) * r * 0.76;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(p.rot + p.spin * elapsed);
      ctx.fillStyle = colors[p.colorIdx % colors.length];
      const s = p.size * sScale;
      if (p.shape === 0) {
        ctx.fillRect(-s * 0.65, -s * 0.32, s * 1.3, s * 0.64);
      } else if (p.shape === 1) {
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.65);
        ctx.lineTo(s * 0.6, s * 0.55);
        ctx.lineTo(-s * 0.6, s * 0.55);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.42, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();

    const punchScale = lerp(0.76, 1.0, easeOutBack(elapsed / 0.26));
    ctx.save();
    ctx.translate(W * 0.5, H * 0.47);
    ctx.scale(punchScale, punchScale);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = beat.inkColor || '#0F1020';
    ctx.font = `900 ${Math.round(176 * sScale)}px ${CJK_FONT_STACK}`;
    ctx.fillText(beat.mainText || 'CRAFT', 0, -14 * sScale);

    ctx.font = resolveDirectorFont('Montserrat', 19 * sScale, '900');
    ctx.fillText(beat.subLabel || 'STAMINA & CRAFT', 0, 102 * sScale);
    ctx.restore();
  } else if (mode === 'quiet_luxury') {
    drawSlideBackground(ctx, W, H, beat.bg || '#040406', bgOpacity);

    const fadeIn = easeOutCubic(elapsed / 0.46);
    const fadeOut = remaining < 0.34 ? easeOutCubic(remaining / 0.34) : 1;
    const alpha = fadeIn * fadeOut;

    const segs = Array.isArray(beat.segments) && beat.segments.length > 0
      ? beat.segments
      : [{ text: beat.label || segment?.text || '', italic: false }];
    const fitScale = Math.min(sScale, W / 840);
    const fontSize = (segs.length > 1 ? 36 : 32) * fitScale;
    const maxLineW = W * 0.84;
    const lineHeight = fontSize * 1.38;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    // Tokenize segments into words with automatic inter-word spaces so trimmed segments never glue.
    const tokens = [];
    for (const sg of segs) {
      const words = String(sg.text || '').trim().split(/\s+/).filter(Boolean);
      const italic = Boolean(sg.italic);
      const fontSpec = resolveDirectorFont('Playfair Display', fontSize, '400', italic);
      ctx.font = fontSpec;
      const spaceW = ctx.measureText(' ').width;
      for (const word of words) {
        if (tokens.length > 0) {
          tokens.push({ text: ' ', width: spaceW, fontSpec, italic, isSpace: true });
        }
        tokens.push({ text: word, width: ctx.measureText(word).width, fontSpec, italic, isSpace: false });
      }
    }

    const lines = [];
    let currentLine = [];
    let currentW = 0;
    for (const tok of tokens) {
      if (tok.isSpace && currentLine.length === 0) continue;
      if (!tok.isSpace && currentLine.length > 0 && currentW + tok.width > maxLineW) {
        while (currentLine.length > 0 && currentLine[currentLine.length - 1].isSpace) {
          currentW -= currentLine.pop().width;
        }
        if (currentLine.length > 0) lines.push({ items: currentLine, width: currentW });
        currentLine = [tok];
        currentW = tok.width;
      } else {
        currentLine.push(tok);
        currentW += tok.width;
      }
    }
    while (currentLine.length > 0 && currentLine[currentLine.length - 1].isSpace) {
      currentW -= currentLine.pop().width;
    }
    if (currentLine.length > 0) lines.push({ items: currentLine, width: currentW });

    const totalH = lines.length * lineHeight;
    const startY = H * 0.5 - totalH * 0.5 + lineHeight * 0.5;
    lines.forEach((line, lIdx) => {
      let cursorX = W * 0.5 - line.width * 0.5;
      const cy = startY + lIdx * lineHeight;
      for (const item of line.items) {
        if (!item.isSpace) {
          ctx.font = item.fontSpec;
          ctx.fillStyle = item.italic ? '#FFFFFF' : '#ECEAE4';
          ctx.fillText(item.text, cursorX, cy);
        }
        cursorX += item.width;
      }
    });
    ctx.restore();
  } else if (mode === 'bracket_reel') {
    drawSlideBackground(ctx, W, H, beat.bg || '#FF4422', bgOpacity);

    if (bgOpacity > 0.05) {
      ctx.save();
      ctx.globalAlpha = bgOpacity;
      const grad = ctx.createRadialGradient(W * 0.5, H * 0.5, 40 * sScale, W * 0.5, H * 0.5, W * 0.65);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0.14)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    const ink = beat.inkColor || '#0D0E12';
    drawCornerViewfinders(ctx, W, H, ink, 28 * sScale, 22 * sScale, Math.max(1.5, 2 * sScale));

    ctx.save();
    ctx.fillStyle = ink;
    ctx.font = `700 ${Math.round(11.5 * sScale)}px ${MONO_STACK}`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText(beat.topLeft || 'AUTOCAPTION MOTION REEL', 46 * sScale, 36 * sScale);
    ctx.textAlign = 'right';
    ctx.fillText(beat.topRight || 'BAR 2/8  128 BPM', W - 46 * sScale, 36 * sScale);

    const fps = scene.canvas.fps || 30;
    const totalFrames = Math.round(currentTime * fps);
    const fStr = String(totalFrames).padStart(4, '0');
    const secs = Math.floor(currentTime);
    const remF = Math.floor((currentTime - secs) * fps);
    const smpte = `F${fStr} 00:00:${String(secs).padStart(2, '0')}:${String(remF).padStart(2, '0')}`;
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'right';
    ctx.fillText(smpte, W - 46 * sScale, H - 36 * sScale);
    ctx.restore();

    const snapE = easeOutBack(elapsed / 0.30);
    const prefix = beat.prefix || 'EVERY';
    const bWord = beat.bracketWord || 'FRAME';
    const suffix = beat.suffix || 'ON PURPOSE';

    ctx.save();
    ctx.font = resolveDirectorFont('Montserrat', 50 * sScale, '900');
    ctx.fillStyle = ink;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    const wPre = ctx.measureText(prefix).width;
    const wMid = ctx.measureText(bWord).width;
    const wSuf = ctx.measureText(suffix).width;
    const padBracket = 16 * sScale;
    const gapOuter = 20 * sScale;
    const bracketW = wMid + padBracket * 2;
    const totalLockupW = wPre + gapOuter + bracketW + gapOuter + wSuf;
    const fitScale = totalLockupW > W * 0.88 ? (W * 0.88) / totalLockupW : 1;

    ctx.translate(W * 0.5, H * 0.5);
    ctx.scale(fitScale, fitScale);
    const startX = -totalLockupW * 0.5;
    const cy = 0;

    const textFade = easeOutCubic(elapsed / 0.22);
    ctx.globalAlpha = textFade;
    ctx.fillText(prefix, startX, cy);

    const boxX = startX + wPre + gapOuter;
    ctx.fillText(bWord, boxX + padBracket, cy);
    ctx.fillText(suffix, boxX + bracketW + gapOuter, cy);

    const spread = lerp(42 * sScale, 0, snapE);
    const bTop = cy - 36 * sScale;
    const bBot = cy + 36 * sScale;
    const tick = 13 * sScale;
    ctx.strokeStyle = ink;
    ctx.lineWidth = Math.max(2, 3.5 * sScale);
    ctx.lineCap = 'square';

    const lx = boxX - spread;
    ctx.beginPath();
    ctx.moveTo(lx + tick, bTop);
    ctx.lineTo(lx, bTop);
    ctx.lineTo(lx, bBot);
    ctx.lineTo(lx + tick, bBot);
    ctx.stroke();

    const rx = boxX + bracketW + spread;
    ctx.beginPath();
    ctx.moveTo(rx - tick, bTop);
    ctx.lineTo(rx, bTop);
    ctx.lineTo(rx, bBot);
    ctx.lineTo(rx - tick, bBot);
    ctx.stroke();
    ctx.restore();
  } else if (mode === 'editorial_outro') {
    drawSlideBackground(ctx, W, H, beat.bg || '#F4F0E8', bgOpacity);
    const ink = beat.inkColor || '#111113';
    drawCornerViewfinders(ctx, W, H, 'rgba(17, 17, 19, 0.65)', 28 * sScale, 22 * sScale, Math.max(1.5, 2 * sScale));

    // Render Tier-2 layer behind centerpiece if active
    renderTier2Layer(ctx, scene.canvas, currentTime, beat, motionDirection);

    const wipeE = easePower4Out(elapsed / 0.44);
    const word = beat.brandWord || 'AutoCaption';
    ctx.save();
    ctx.font = resolveDirectorFont('Playfair Display', 72 * sScale, '700', false);
    const wWord = ctx.measureText(word).width;
    const wDot = ctx.measureText('.').width;
    const totalW = wWord + wDot;
    const sx = W * 0.5 - totalW * 0.5;
    const cy = H * 0.46;

    ctx.beginPath();
    ctx.rect(sx - 10 * sScale, cy - 64 * sScale, (totalW + 20 * sScale) * wipeE, 128 * sScale);
    ctx.clip();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = ink;
    ctx.fillText(word, sx, cy + lerp(16 * sScale, 0, wipeE));
    ctx.fillStyle = beat.periodColor || '#FF4422';
    ctx.fillText('.', sx + wWord, cy + lerp(16 * sScale, 0, wipeE));
    ctx.restore();

    const subE = easePower4Out((elapsed - 0.14) / 0.42);
    if (subE > 0.01) {
      const sub = beat.subtitle || 'AI MOTION DIRECTOR';
      const tracking = lerp(16 * sScale, 6 * sScale, subE);
      ctx.save();
      ctx.globalAlpha = subE;
      ctx.font = `700 ${Math.round(13 * sScale)}px ${MONO_STACK}`;
      ctx.fillStyle = '#4B5563';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      let tw = 0;
      for (let i = 0; i < sub.length; i++) {
        tw += ctx.measureText(sub[i]).width + (i < sub.length - 1 ? tracking : 0);
      }
      let cx = W * 0.5 - tw * 0.5;
      for (let i = 0; i < sub.length; i++) {
        ctx.fillText(sub[i], cx, H * 0.57);
        cx += ctx.measureText(sub[i]).width + tracking;
      }
      ctx.restore();
    }
    drawSlideChrome(ctx, W, H, currentTime, motionDirection, beatIdx, sScale);
    return;
  } else if (mode === 'custom_scene') {
    if (beat.bg && bgOpacity > 0.001) {
      drawSlideBackground(ctx, W, H, beat.bg, bgOpacity);
    }
    renderTier2Layer(ctx, scene.canvas, currentTime, beat, motionDirection);
    return;
  }

  // Render Tier-2 overlay & slide deck chrome on slide/reel modes
  renderTier2Layer(ctx, scene.canvas, currentTime, beat, motionDirection);
  drawSlideChrome(ctx, W, H, currentTime, motionDirection, beatIdx, sScale);
}
