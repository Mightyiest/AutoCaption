import {
  buildCanvasFontString,
  ensureFontLoaded,
  ensureFontPackLoaded,
  ensureMotionDirectionFontsLoaded,
  isFontFamilyReady
} from './fontLoader';
import { createCaptionScene } from './captionScene';
import { detectEmojiForWord } from './emojiEngine';
import { isPowerKeyword } from './emphasisEngine';
import { loadAppleEmojiImage } from './appleEmojiHelper';
import { isSortedSegments } from './animator';
import { drawDynamicGridFrame } from './dynamicGridRenderer';
import { drawAiDirectorFrame } from './aiDirectorRenderer';

export function shouldUseDynamicGrid(style, segment) {
  const segMode = String(segment?.gridMode || 'auto').toLowerCase();
  if (segMode === 'off' || segMode === 'standard') return false;
  if (segMode === 'grid' || segMode === 'custom') return true;
  return style?.layoutMode === 'dynamic_grid';
}

function hasActiveDirectorBeats(scene) {
  return (
    scene?.style?.layoutMode === 'ai_director' &&
    Array.isArray(scene?.motionDirection?.beats) &&
    scene.motionDirection.beats.length > 0
  );
}

// Memoized per-segment layout cache keyed by style/canvas dimensions
const layoutCache = new WeakMap();

/**
 * Applies text transformation to a string.
 */
function transformText(text = '', transform = 'uppercase') {
  const str = String(text || '');
  if (transform === 'uppercase') return str.toUpperCase();
  if (transform === 'lowercase') return str.toLowerCase();
  if (transform === 'capitalize') {
    return str.replace(/\b\w/g, c => c.toUpperCase());
  }
  return str;
}

/**
 * Clamp helper.
 */
function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

const parsedColorCache = new Map();

function parseCssColorToRgba(color) {
  const key = String(color || '#FFFFFF').trim();
  if (parsedColorCache.has(key)) return parsedColorCache.get(key);

  let rgba = [255, 255, 255, 1];
  const rgbaMatch = key.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/i);
  if (rgbaMatch) {
    rgba = [
      clamp(parseInt(rgbaMatch[1], 10), 0, 255),
      clamp(parseInt(rgbaMatch[2], 10), 0, 255),
      clamp(parseInt(rgbaMatch[3], 10), 0, 255),
      rgbaMatch[4] !== undefined ? clamp(parseFloat(rgbaMatch[4]), 0, 1) : 1
    ];
  } else {
    let hex = key.replace(/^#/, '');
    if (hex.length === 3) {
      hex = hex.split('').map(c => c + c).join('');
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        rgba = [r, g, b, Number.isNaN(a) ? 1 : a];
      }
    }
  }

  if (parsedColorCache.size > 256) parsedColorCache.clear();
  parsedColorCache.set(key, rgba);
  return rgba;
}

function lerpCssColor(colorA, colorB, t) {
  const mix = clamp(t, 0, 1);
  if (mix <= 0.001 || colorA === colorB) return colorA;
  if (mix >= 0.999) return colorB;
  const [r1, g1, b1, a1] = parseCssColorToRgba(colorA);
  const [r2, g2, b2, a2] = parseCssColorToRgba(colorB);
  const r = Math.round(r1 + (r2 - r1) * mix);
  const g = Math.round(g1 + (g2 - g1) * mix);
  const b = Math.round(b1 + (b2 - b1) * mix);
  const a = a1 + (a2 - a1) * mix;
  if (a >= 0.999) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

/**
 * Finds the currently active segment for a given playback timestamp.
 */
export function findActiveSegment(segments = [], currentTime = 0) {
  if (!Array.isArray(segments) || segments.length === 0) return null;

  // Binary search upper bound on seg.start <= currentTime (with 0.05s lookahead)
  let lo = 0;
  let hi = segments.length - 1;
  let candidateIdx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].start <= currentTime + 0.05) {
      candidateIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  // Scan nearby candidates around candidateIdx: prioritize exact [start, end] match first
  const startCheck = Math.max(0, candidateIdx - 2);
  const endCheck = Math.min(segments.length - 1, Math.max(0, candidateIdx + 1));

  for (let i = startCheck; i <= endCheck; i++) {
    const seg = segments[i];
    if (currentTime >= seg.start && currentTime <= seg.end) {
      return seg;
    }
  }

  // Fallback to lookahead/grace window (-0.05s .. +0.1s)
  for (let i = startCheck; i <= endCheck; i++) {
    const seg = segments[i];
    if (currentTime >= (seg.start - 0.05) && currentTime <= (seg.end + 0.1)) {
      return seg;
    }
  }

  // Skip O(N) linear scans during silence gaps when segments are sorted
  if (isSortedSegments(segments)) {
    return null;
  }

  // Fallback linear scan in case segments are unsorted
  const exact = segments.find(seg => currentTime >= seg.start && currentTime <= seg.end);
  if (exact) return exact;
  return segments.find(seg => currentTime >= (seg.start - 0.05) && currentTime <= (seg.end + 0.1)) || null;
}

/**
 * Measures layout and performs deterministic word-wrapping on Canvas 2D.
 *
 * @param {Object} params
 * @param {Object} params.scene - Normalized CaptionScene
 * @param {Object} params.segment - Caption segment to layout
 * @param {CanvasRenderingContext2D} params.ctx - 2D Rendering context
 * @returns {Object} Measured layout with lines, word bounding boxes, and total bounds
 */
export function measureCaptionLayout({ scene, segment, ctx }) {
  if (!segment) return null;

  const style = scene.style;
  const canvasWidth = scene.canvas.width;
  const canvasHeight = scene.canvas.height;
  const scaleFactor = scene.canvas.scaleFactor;

  const fontString = buildCanvasFontString({
    fontFamily: style.fontFamily,
    fontSize: style.scaledFontSize,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle
  });

  const fontLoaded = isFontFamilyReady(style.fontFamily, style.fontWeight, style.fontStyle);
  const rawWordsArr = Array.isArray(segment.words) ? segment.words : null;
  const wordsSig = rawWordsArr
    ? rawWordsArr.map(w => `${w.word || w.text || ''}\x01${w.emoji || ''}\x01${w.isEmphasized ?? ''}\x01${w.start}\x01${w.end}`).join('\x02')
    : `${segment.text || ''}\x01${segment.start}\x01${segment.end}\x01${segment.emoji || ''}`;

  const cacheKey = [
    canvasWidth,
    canvasHeight,
    fontString,
    fontLoaded ? 1 : 0,
    style.scaledLetterSpacing,
    style.scaledWordSpacing,
    style.scaledFontSize,
    style.lineHeight,
    style.containerWidthPercent,
    style.textAlign,
    style.positionX,
    style.positionY,
    style.scaledBackgroundPaddingX,
    style.scaledBackgroundPaddingY,
    style.textTransform,
    Boolean(style.autoEmojiEnabled) ? 1 : 0,
    wordsSig
  ].join('|');

  const cachedEntry = layoutCache.get(segment);
  if (
    cachedEntry &&
    cachedEntry.key === cacheKey &&
    cachedEntry.customDict === scene?.customDictionary &&
    cachedEntry.customKeywords === scene?.customEmphasisKeywords
  ) {
    return cachedEntry.layout;
  }

  ctx.save();
  ctx.font = fontString;
  if ('letterSpacing' in ctx) {
    ctx.letterSpacing = `${style.scaledLetterSpacing}px`;
  }

  // Max allowed width for caption block
  const containerWidthPercent = style.containerWidthPercent || 90;
  const maxBlockWidth = (canvasWidth * (containerWidthPercent / 100));

  const customDict = scene?.customDictionary || {};
  const customKeywords = scene?.customEmphasisKeywords || null;

  // Extract or synthesize word tokens
  let words = [];
  if (rawWordsArr && rawWordsArr.length > 0) {
    words = rawWordsArr.map(w => {
      const rawText = w.word || w.text || '';
      return {
        id: w.id,
        rawText,
        text: transformText(rawText, style.textTransform),
        start: Number(w.start ?? segment.start),
        end: Number(w.end ?? segment.end),
        score: w.score,
        emoji: w.emoji || null,
        resolvedEmoji: w.emoji || (Boolean(style.autoEmojiEnabled) ? detectEmojiForWord(rawText, customDict) : null),
        isEmphasized: w.isEmphasized,
        keywordEmphasized: isPowerKeyword(rawText, customKeywords)
      };
    });
  } else {
    // Split segment text into synthetic words
    const rawTokens = String(segment.text || '').trim().split(/\s+/).filter(Boolean);
    const segDuration = Math.max(0.1, (segment.end - segment.start));
    const wordDur = segDuration / Math.max(1, rawTokens.length);
    words = rawTokens.map((t, idx) => ({
      id: `w-syn-${idx}`,
      rawText: t,
      text: transformText(t, style.textTransform),
      start: segment.start + idx * wordDur,
      end: segment.start + (idx + 1) * wordDur,
      score: 1.0,
      emoji: segment.emoji || null,
      resolvedEmoji: segment.emoji || (Boolean(style.autoEmojiEnabled) ? detectEmojiForWord(t, customDict) : null),
      isEmphasized: undefined,
      keywordEmphasized: isPowerKeyword(t, customKeywords)
    }));
  }

  // Measure word dimensions
  const wordSpacing = Math.max(0, style.scaledWordSpacing);
  const scaledEmojiSize = style.scaledEmojiSize || (42 * scaleFactor);
  const isInlineEmoji = Boolean(style.autoEmojiEnabled) && (style.emojiPosition === 'inline');

  const measuredWords = words.map(w => {
    const metrics = ctx.measureText(w.text);
    let width = metrics.width;
    let emojiWidth = 0;

    const hasEmoji = w.resolvedEmoji ?? w.emoji ?? (style.autoEmojiEnabled ? detectEmojiForWord(w.rawText, customDict) : null);
    if (isInlineEmoji && hasEmoji) {
      emojiWidth = scaledEmojiSize + (wordSpacing * 0.4);
      width += emojiWidth;
    }

    return {
      ...w,
      width,
      textWidth: metrics.width,
      emojiWidth,
      metrics
    };
  });

  // Deterministic line wrapping
  const lines = [];
  let currentLineWords = [];
  let currentLineWidth = 0;

  for (const w of measuredWords) {
    const additionalWidth = currentLineWords.length > 0 ? (wordSpacing + w.width) : w.width;
    if (currentLineWords.length > 0 && (currentLineWidth + additionalWidth > maxBlockWidth)) {
      lines.push({
        words: currentLineWords,
        width: currentLineWidth
      });
      currentLineWords = [w];
      currentLineWidth = w.width;
    } else {
      currentLineWords.push(w);
      currentLineWidth += additionalWidth;
    }
  }

  if (currentLineWords.length > 0) {
    lines.push({
      words: currentLineWords,
      width: currentLineWidth
    });
  }

  ctx.restore();

  // Compute block metrics and positioning
  const lineHeightPx = style.scaledFontSize * style.lineHeight;
  const totalBlockHeight = lines.length * lineHeightPx;

  // Center anchor point in pixels
  const anchorX = (canvasWidth * (style.positionX / 100));
  const anchorY = (canvasHeight * (style.positionY / 100));

  // Layout lines and words relative to anchor
  let maxLineWidth = 0;
  const positionedLines = lines.map((line, lineIndex) => {
    maxLineWidth = Math.max(maxLineWidth, line.width);
    const lineY = anchorY - (totalBlockHeight / 2) + (lineIndex * lineHeightPx) + (lineHeightPx / 2);

    let startX = anchorX - (line.width / 2); // Default center align
    if (style.textAlign === 'left') {
      startX = anchorX - (maxBlockWidth / 2);
    } else if (style.textAlign === 'right') {
      startX = anchorX + (maxBlockWidth / 2) - line.width;
    }

    let runningX = startX;
    const positionedWords = line.words.map(w => {
      const wordX = runningX + (w.width / 2); // center of word
      const wordRect = {
        left: runningX,
        top: lineY - (lineHeightPx / 2),
        width: w.width,
        height: lineHeightPx,
        centerX: wordX,
        centerY: lineY
      };
      runningX += w.width + wordSpacing;
      return {
        ...w,
        rect: wordRect,
        lineIndex
      };
    });

    return {
      ...line,
      lineY,
      startX,
      words: positionedWords
    };
  });

  let minStartX = Infinity;
  let maxEndX = -Infinity;
  for (const l of positionedLines) {
    if (l.startX < minStartX) minStartX = l.startX;
    if (l.startX + l.width > maxEndX) maxEndX = l.startX + l.width;
  }
  const actualBoxWidth = Number.isFinite(minStartX) ? (maxEndX - minStartX) : maxLineWidth;
  const blockLeft = Number.isFinite(minStartX) ? minStartX : (anchorX - (maxLineWidth / 2));

  const blockBounds = {
    left: blockLeft - style.scaledBackgroundPaddingX,
    top: anchorY - (totalBlockHeight / 2) - style.scaledBackgroundPaddingY,
    width: actualBoxWidth + (style.scaledBackgroundPaddingX * 2),
    height: totalBlockHeight + (style.scaledBackgroundPaddingY * 2),
    centerX: blockLeft + (actualBoxWidth / 2),
    centerY: anchorY
  };

  const layoutResult = {
    lines: positionedLines,
    blockBounds,
    fontString,
    totalBlockHeight,
    maxLineWidth,
    lineHeightPx,
    segment,
    segmentEmoji: segment.emoji || null
  };

  layoutCache.set(segment, {
    key: cacheKey,
    customDict: scene?.customDictionary,
    customKeywords: scene?.customEmphasisKeywords,
    layout: layoutResult
  });

  return layoutResult;
}

/**
 * Computes deterministic animation state for a word, including smooth word-to-word spotlight crossfades.
 */
function resolveWordAnimation({
  word,
  currentTime,
  animationType,
  scaleFactor,
  style,
  customKeywords = null,
  isHeldActive = false,
  wordHoldEnd = null,
  fadeDurationSec = 0.16
}) {
  const isSpoken = currentTime >= word.end;
  const isUpcoming = currentTime < word.start;
  const isWithinWord = currentTime >= word.start && currentTime <= word.end;
  const isActive = Boolean(isHeldActive || isWithinWord);

  // Check emphasis status (strictly disabled when style.autoEmphasisEnabled is false)
  const keywordFlag = word.keywordEmphasized !== undefined
    ? Boolean(word.keywordEmphasized)
    : isPowerKeyword(word.rawText || word.text, customKeywords);
  const isEmphasized = Boolean(style?.autoEmphasisEnabled) && (
    word.isEmphasized !== undefined
      ? Boolean(word.isEmphasized)
      : keywordFlag
  );

  const inactiveAlpha = clamp(Number(style?.inactiveOpacity ?? 100) / 100, 0.15, 1.0);
  const emphasisScale = Number(style?.emphasisScale || 1.15);
  const emphasisDelta = isEmphasized ? Math.max(0, emphasisScale - 1.0) : 0;

  let scale = 1.0;
  let translateY = 0;
  let alpha = isActive ? 1.0 : inactiveAlpha;
  let glowBoost = 1.0;
  let spotlightMix = isActive ? 1.0 : 0.0;

  if (isActive) {
    const effectiveEnd = wordHoldEnd ?? word.end;
    const holdDur = Math.max(0.05, effectiveEnd - word.start);
    const duration = Math.max(0.001, word.end - word.start);
    const progress = clamp((currentTime - word.start) / duration, 0, 1);
    const sinCurve = Math.sin(progress * Math.PI);

    switch (animationType) {
      case 'pop': {
        // Pop scale: smooth overshoot and settle, harmonized with emphasis without double-stacking
        const popAmp = Math.min(0.18, 0.14 + emphasisDelta * 0.3);
        scale = 1.0 + popAmp * sinCurve;
        break;
      }
      case 'bounce': {
        // Vertical bounce jump: punchy vertical motion without excessive horizontal distortion
        translateY = -10 * scaleFactor * sinCurve;
        scale = 1.0 + (isEmphasized ? 0.10 : 0.06) * sinCurve;
        break;
      }
      case 'glow': {
        glowBoost = isEmphasized ? (1.5 + 1.8 * sinCurve) : (1.0 + 1.2 * sinCurve);
        scale = 1.0 + 0.05 * sinCurve;
        break;
      }
      case 'fade': {
        const fadeInDur = Math.min(fadeDurationSec, Math.max(0.04, holdDur * 0.45));
        const tIn = clamp((currentTime - word.start) / fadeInDur, 0, 1);
        spotlightMix = 0.5 - 0.5 * Math.cos(Math.PI * tIn);
        const startAlpha = inactiveAlpha < 0.99 ? inactiveAlpha : 0.45;
        alpha = startAlpha + (1.0 - startAlpha) * spotlightMix;
        scale = isEmphasized ? Math.min(1.10, 1.0 + emphasisDelta * 0.5 * spotlightMix) : 1.0;
        break;
      }
      case 'none': {
        // Static: no active pop scaling unless keyword emphasis boost is specified
        scale = isEmphasized ? Math.min(1.10, 1.0 + emphasisDelta * 0.5) : 1.0;
        translateY = 0;
        alpha = 1.0;
        glowBoost = 1.0;
        break;
      }
      case 'karaoke':
      default: {
        scale = isEmphasized ? 1.06 : 1.02;
        break;
      }
    }
  } else if (animationType === 'fade') {
    // Smooth crossfade tail on recently completed words so they glide smoothly back to inactive state
    const holdEnd = wordHoldEnd ?? word.end;
    if (currentTime >= holdEnd && currentTime < holdEnd + fadeDurationSec) {
      const tOut = clamp(1.0 - (currentTime - holdEnd) / fadeDurationSec, 0, 1);
      spotlightMix = 0.5 - 0.5 * Math.cos(Math.PI * tOut);
      alpha = inactiveAlpha + (1.0 - inactiveAlpha) * spotlightMix;
      scale = isEmphasized ? Math.min(1.10, 1.0 + emphasisDelta * 0.5 * spotlightMix) : 1.0;
    }
  }

  // Strict clamp to guarantee words never blow out and overlap neighbors
  scale = Math.min(scale, 1.18);

  return {
    isActive,
    isSpoken,
    isUpcoming,
    isEmphasized,
    scale,
    translateY,
    alpha,
    glowBoost,
    spotlightMix
  };
}

/**
 * Draws the complete layered caption frame onto the provided 2D Canvas context.
 *
 * @param {Object} params
 * @param {CanvasRenderingContext2D} params.ctx - Target Canvas context
 * @param {Object} params.scene - Normalized CaptionScene
 * @param {Object} params.layout - Measured layout result from measureCaptionLayout
 * @param {number} params.currentTime - Playback timestamp
 */
export function drawCaptionFrame({ ctx, scene, layout, currentTime, isPlaying = false }) {
  if (hasActiveDirectorBeats(scene)) {
    drawAiDirectorFrame({ ctx, scene, segment: layout?.segment || null, currentTime });
    return;
  }

  if (layout?.segment && shouldUseDynamicGrid(scene?.style, layout.segment)) {
    drawDynamicGridFrame({ ctx, scene, segment: layout.segment, currentTime });
    return;
  }

  if (!layout || !layout.lines || layout.lines.length === 0) return;

  const style = scene.style;
  const scaleFactor = scene.canvas.scaleFactor;

  ctx.save();
  ctx.font = layout.fontString;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if ('letterSpacing' in ctx) {
    ctx.letterSpacing = `${style.scaledLetterSpacing}px`;
  }

  // ----------------------------------------------------
  // Layer 1: Background Pill / Container Box
  // ----------------------------------------------------
  if (style.backgroundEnabled && style.backgroundColor && style.backgroundColor !== 'transparent') {
    ctx.save();
    const bounds = layout.blockBounds;
    const radius = clamp(style.scaledBorderRadius, 0, Math.min(bounds.width, bounds.height) / 2);
    
    ctx.globalAlpha = clamp((style.backgroundOpacity ?? 85) / 100, 0, 1);
    ctx.fillStyle = style.backgroundColor;

    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(bounds.left, bounds.top, bounds.width, bounds.height, radius);
    } else {
      ctx.rect(bounds.left, bounds.top, bounds.width, bounds.height);
    }
    ctx.fill();

    // Background border
    if (style.backgroundBorderEnabled && style.scaledBackgroundBorderWidth > 0) {
      ctx.lineWidth = style.scaledBackgroundBorderWidth;
      ctx.strokeStyle = style.backgroundBorderColor || 'rgba(255, 255, 255, 0.25)';
      ctx.stroke();
    }
    ctx.restore();
  }

  // Flatten all words across lines and resolve held active word across micro-pauses
  const rawFlatWords = [];
  for (const line of layout.lines) {
    for (const w of line.words) {
      rawFlatWords.push(w);
    }
  }

  let resolvedActiveIdx = rawFlatWords.findIndex(w => currentTime >= w.start && currentTime <= w.end);
  if (resolvedActiveIdx === -1 && layout.segment && currentTime >= layout.segment.start && currentTime <= layout.segment.end) {
    for (let i = rawFlatWords.length - 1; i >= 0; i--) {
      if (currentTime >= rawFlatWords[i].start) {
        resolvedActiveIdx = i;
        break;
      }
    }
  }

  const FADE_CROSS_SEC = 0.16;
  const segEndTime = layout.segment?.end ?? (rawFlatWords[rawFlatWords.length - 1]?.end ?? 0);
  const allWords = rawFlatWords.map((w, idx) => {
    const wordHoldEnd = idx + 1 < rawFlatWords.length ? rawFlatWords[idx + 1].start : segEndTime;
    const anim = resolveWordAnimation({
      word: w,
      currentTime,
      animationType: style.animationType,
      scaleFactor,
      style,
      customKeywords: scene?.customEmphasisKeywords,
      isHeldActive: idx === resolvedActiveIdx,
      wordHoldEnd,
      fadeDurationSec: FADE_CROSS_SEC
    });
    return { ...w, anim };
  });

  // Draw order: fully inactive words first, crossfading words next, active words on top
  const inactiveWords = allWords.filter(item => !item.anim.isActive && item.anim.spotlightMix <= 0);
  const fadingWords = allWords.filter(item => !item.anim.isActive && item.anim.spotlightMix > 0);
  const activeWords = allWords.filter(item => item.anim.isActive);
  const drawOrderedWords = [...inactiveWords, ...fadingWords, ...activeWords];

  // ----------------------------------------------------
  // Layer 2: Outer Glow Pass
  // ----------------------------------------------------
  if (style.glowEnabled && style.scaledGlowBlur > 0) {
    ctx.save();
    const glowBaseColor = (style.glowColor && style.glowColor !== 'transparent')
      ? style.glowColor
      : (style.activeHighlightEnabled !== false ? (style.activeColor || '#FFE600') : (style.primaryColor || '#FFFFFF'));
    ctx.shadowColor = glowBaseColor;
    ctx.shadowBlur = style.scaledGlowBlur;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = glowBaseColor;

    for (const item of drawOrderedWords) {
      const { rect, anim, text } = item;
      ctx.save();
      ctx.translate(rect.centerX, rect.centerY + anim.translateY);
      ctx.scale(anim.scale, anim.scale);
      ctx.globalAlpha = anim.alpha;
      if (anim.isActive) {
        ctx.shadowBlur = style.scaledGlowBlur * anim.glowBoost;
      }
      ctx.fillText(text, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  // ----------------------------------------------------
  // Layer 3: Drop Shadow Pass
  // ----------------------------------------------------
  if (style.shadowEnabled && (style.scaledShadowBlur > 0 || style.scaledShadowOffsetX !== 0 || style.scaledShadowOffsetY !== 0)) {
    ctx.save();
    ctx.shadowColor = style.shadowColor || '#000000';
    ctx.shadowBlur = style.scaledShadowBlur;
    ctx.shadowOffsetX = style.scaledShadowOffsetX;
    ctx.shadowOffsetY = style.scaledShadowOffsetY;
    ctx.fillStyle = style.shadowColor || '#000000';

    for (const item of drawOrderedWords) {
      const { rect, anim, text } = item;
      ctx.save();
      ctx.translate(rect.centerX, rect.centerY + anim.translateY);
      ctx.scale(anim.scale, anim.scale);
      ctx.globalAlpha = anim.alpha;
      if (style.strokeEnabled && style.scaledStrokeWidth > 0) {
        ctx.strokeStyle = style.shadowColor || '#000000';
        ctx.lineWidth = style.scaledStrokeWidth;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.strokeText(text, 0, 0);
      }
      ctx.fillText(text, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  // ----------------------------------------------------
  // Layer 4: Text Stroke / Outline Pass
  // ----------------------------------------------------
  if (style.strokeEnabled && style.scaledStrokeWidth > 0) {
    ctx.save();
    ctx.strokeStyle = style.strokeColor || '#000000';
    ctx.lineWidth = style.scaledStrokeWidth;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    for (const item of drawOrderedWords) {
      const { rect, anim, text } = item;
      ctx.save();
      ctx.translate(rect.centerX, rect.centerY + anim.translateY);
      ctx.scale(anim.scale, anim.scale);
      ctx.globalAlpha = anim.alpha;
      ctx.strokeText(text, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  // ----------------------------------------------------
  // Layer 5: Word Fill & Active Color Highlight Pass
  // ----------------------------------------------------
  for (const item of drawOrderedWords) {
    const { rect, anim, text } = item;
    ctx.save();
    ctx.translate(rect.centerX, rect.centerY + anim.translateY);
    ctx.scale(anim.scale, anim.scale);
    ctx.globalAlpha = anim.alpha;

    const inactiveFill = (anim.isEmphasized && Boolean(style.autoEmphasisEnabled) && style.emphasisMode === 'always')
      ? (style.emphasisColor || '#00FF66')
      : (style.primaryColor || '#FFFFFF');
    const activeFill = (anim.isEmphasized && Boolean(style.autoEmphasisEnabled))
      ? (style.emphasisColor || '#00FF66')
      : (style.activeHighlightEnabled !== false)
        ? (style.activeColor || '#FFE600')
        : (style.primaryColor || '#FFFFFF');

    if (style.animationType === 'fade' && anim.spotlightMix > 0 && anim.spotlightMix < 1) {
      ctx.fillStyle = lerpCssColor(inactiveFill, activeFill, anim.spotlightMix);
    } else {
      ctx.fillStyle = anim.isActive ? activeFill : inactiveFill;
    }

    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  // ----------------------------------------------------
  // Layer 6: Auto-Emoji & Kinetic Sticker Pop Pass
  // ----------------------------------------------------
  if (Boolean(style.autoEmojiEnabled)) {
    const customDict = scene?.customDictionary || {};
    const scaledEmojiSize = style.scaledEmojiSize || (42 * scaleFactor);
    const emojiAnimType = style.emojiAnimation || 'pop';
    const emojiPosition = style.emojiPosition || 'above_word';

    if (emojiPosition === 'top_center') {
      // Continuous top-center emoji across the active segment window
      const segEmoji = layout.segmentEmoji || allWords.find(w => w.resolvedEmoji || w.emoji)?.resolvedEmoji || allWords.find(w => w.emoji)?.emoji || (style.autoEmojiEnabled ? allWords.map(w => detectEmojiForWord(w.rawText, customDict)).find(Boolean) : null);
      if (segEmoji && layout.segment) {
        const segStart = layout.segment.start;
        const segEnd = layout.segment.end;
        const segDuration = Math.max(0.001, segEnd - segStart);
        const progress = clamp((currentTime - segStart) / segDuration, 0, 1);

        let emojiScale = 1.0;
        let emojiTranslateY = 0;

        switch (emojiAnimType) {
          case 'pop': {
            emojiScale = 1.0 + 0.30 * Math.sin(Math.min(1, progress * 4) * Math.PI);
            break;
          }
          case 'bounce': {
            emojiTranslateY = -14 * scaleFactor * Math.sin(Math.min(1, progress * 3) * Math.PI);
            emojiScale = 1.0 + 0.12 * Math.sin(Math.min(1, progress * 3) * Math.PI);
            break;
          }
          case 'float': {
            emojiTranslateY = -6 * scaleFactor * Math.sin(currentTime * 6);
            break;
          }
          case 'none':
          default: {
            emojiScale = 1.0;
            emojiTranslateY = 0;
            break;
          }
        }

        ctx.save();
        const posX = layout.blockBounds.centerX;
        const posY = Math.max(scaledEmojiSize * 0.6, layout.blockBounds.top - (scaledEmojiSize * 0.7) + emojiTranslateY);

        ctx.translate(posX, posY);
        ctx.scale(emojiScale, emojiScale);

        const appleImg = style.emojiStyle !== 'system' ? loadAppleEmojiImage(segEmoji) : null;
        if (appleImg) {
          ctx.drawImage(appleImg, -scaledEmojiSize / 2, -scaledEmojiSize / 2, scaledEmojiSize, scaledEmojiSize);
        } else {
          ctx.font = `${scaledEmojiSize}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(segEmoji, 0, 0);
        }
        ctx.restore();
      }
    } else {
      // Word-level positioning: above_word or inline
      for (const item of drawOrderedWords) {
        const { rect, anim, emoji, resolvedEmoji, start, end, rawText } = item;
        const targetEmoji = resolvedEmoji ?? emoji ?? (style.autoEmojiEnabled ? detectEmojiForWord(rawText, customDict) : null);

        const shouldShowEmoji = Boolean(
          targetEmoji && (
            anim.isActive ||
            emojiPosition === 'inline'
          )
        );

        if (shouldShowEmoji) {
          const duration = Math.max(0.001, end - start);
          const progress = clamp((currentTime - start) / duration, 0, 1);

          let emojiScale = 1.0;
          let emojiTranslateY = 0;

          if (anim.isActive) {
            switch (emojiAnimType) {
              case 'pop': {
                emojiScale = 1.0 + 0.35 * Math.sin(progress * Math.PI);
                break;
              }
              case 'bounce': {
                emojiTranslateY = -16 * scaleFactor * Math.sin(progress * Math.PI);
                emojiScale = 1.0 + 0.15 * Math.sin(progress * Math.PI);
                break;
              }
              case 'float': {
                emojiTranslateY = -6 * scaleFactor * Math.sin(currentTime * 6);
                break;
              }
              case 'none':
              default: {
                emojiScale = 1.0;
                emojiTranslateY = 0;
                break;
              }
            }
          }

          ctx.save();
          let posX = rect.centerX;
          const wordTopExpansion = (anim.scale - 1.0) * (layout.lineHeightPx * 0.5);
          let posY = Math.max(scaledEmojiSize * 0.6, rect.top - (scaledEmojiSize * 0.75) - wordTopExpansion + anim.translateY + emojiTranslateY);

          if (emojiPosition === 'inline') {
            const wordTextW = item.textWidth || rect.width;
            posX = rect.left + wordTextW + (scaledEmojiSize * 0.5);
            posY = rect.centerY + anim.translateY + emojiTranslateY;
          }

          ctx.translate(posX, posY);
          ctx.scale(emojiScale, emojiScale);

          const appleImg = style.emojiStyle !== 'system' ? loadAppleEmojiImage(targetEmoji) : null;
          if (appleImg) {
            ctx.drawImage(appleImg, -scaledEmojiSize / 2, -scaledEmojiSize / 2, scaledEmojiSize, scaledEmojiSize);
          } else {
            ctx.font = `${scaledEmojiSize}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(targetEmoji, 0, 0);
          }
          ctx.restore();
        }
      }
    }
  }

  ctx.restore();
}

/**
 * High-level renderer for the live player preview overlay canvas.
 *
 * @param {Object} params
 * @param {HTMLCanvasElement} params.canvas - Transparent overlay canvas
 * @param {Object} params.scene - Normalized CaptionScene
 * @param {number} params.currentTime - Current video playback timestamp
 */
export function renderPreviewOverlay({ canvas, scene, currentTime, isPlaying = false }) {
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Ensure canvas internal resolution matches scene dimensions
  if (canvas.width !== scene.canvas.width || canvas.height !== scene.canvas.height) {
    canvas.width = scene.canvas.width;
    canvas.height = scene.canvas.height;
  }

  // Clear previous frame
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Trigger font preloader in background only if not already ready
  if (!isFontFamilyReady(scene.style.fontFamily, scene.style.fontWeight, scene.style.fontStyle)) {
    ensureFontLoaded(scene.style.fontFamily, scene.style.fontWeight, scene.style.fontStyle).catch(() => {});
  }

  // Find active segment (optional for ai_director standalone beats)
  const activeSegment = findActiveSegment(scene.segments, currentTime);

  if (hasActiveDirectorBeats(scene)) {
    ensureMotionDirectionFontsLoaded(scene.motionDirection).catch(() => {});
    if (scene.motionDirection.beats.some((b) => b?.mode === 'dynamic_grid')) {
      ensureFontPackLoaded(scene.style).catch(() => {});
    }
    drawAiDirectorFrame({ ctx, scene, segment: activeSegment, currentTime });
    return;
  }

  if (!activeSegment) return;

  if (shouldUseDynamicGrid(scene.style, activeSegment)) {
    ensureFontPackLoaded(scene.style).catch(() => {});
    drawDynamicGridFrame({ ctx, scene, segment: activeSegment, currentTime });
    return;
  }

  // Measure and draw
  const layout = measureCaptionLayout({ scene, segment: activeSegment, ctx });
  if (layout) {
    drawCaptionFrame({ ctx, scene, layout, currentTime, isPlaying });
  }
}

/**
 * High-level composite frame renderer used during video export.
 * Draws background video frame followed by styled caption overlay.
 *
 * @param {Object} params
 * @param {HTMLCanvasElement|OffscreenCanvas} params.canvas - Master export canvas
 * @param {CanvasImageSource} [params.videoFrame] - Decoded video frame bitmap or canvas
 * @param {Object} params.scene - Normalized CaptionScene
 * @param {number} params.currentTime - Export frame timestamp
 */
export async function renderCompositeFrame({ canvas, videoFrame, scene, currentTime, fillBackground = null, options = {} }) {
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const targetWidth = scene.canvas.width;
  const targetHeight = scene.canvas.height;

  if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
  }

  // Clear canvas
  ctx.clearRect(0, 0, targetWidth, targetHeight);

  // 1. Draw video background with aspect ratio scaling / cover (or solid fill for audio-only)
  const bgFill = fillBackground ?? options?.fillBackground ?? null;
  if (!videoFrame && bgFill) {
    ctx.fillStyle = bgFill;
    ctx.fillRect(0, 0, targetWidth, targetHeight);
  }
  if (videoFrame) {
    const srcWidth = videoFrame.width || videoFrame.naturalWidth || targetWidth;
    const srcHeight = videoFrame.height || videoFrame.naturalHeight || targetHeight;

    const userBrightness = scene.video.brightness || 100;
    const userContrast = scene.video.contrast || 100;
    if (userBrightness !== 100 || userContrast !== 100) {
      ctx.filter = `brightness(${userBrightness}%) contrast(${userContrast}%)`;
    } else {
      ctx.filter = 'none';
    }

    const fit = scene.video.fit || 'cover';
    if (fit === 'cover') {
      const scale = Math.max(targetWidth / srcWidth, targetHeight / srcHeight);
      const drawW = srcWidth * scale;
      const drawH = srcHeight * scale;
      const dx = (targetWidth - drawW) / 2;
      const dy = (targetHeight - drawH) / 2;
      ctx.drawImage(videoFrame, dx, dy, drawW, drawH);
    } else {
      // contain
      const scale = Math.min(targetWidth / srcWidth, targetHeight / srcHeight);
      const drawW = srcWidth * scale;
      const drawH = srcHeight * scale;
      const dx = (targetWidth - drawW) / 2;
      const dy = (targetHeight - drawH) / 2;
      ctx.drawImage(videoFrame, dx, dy, drawW, drawH);
    }

    ctx.filter = 'none';
  }

  // 2. Draw styled caption overlay
  const activeSegment = findActiveSegment(scene.segments, currentTime);
  if (hasActiveDirectorBeats(scene)) {
    await ensureMotionDirectionFontsLoaded(scene.motionDirection).catch(() => {});
    if (scene.motionDirection.beats.some((b) => b?.mode === 'dynamic_grid')) {
      await ensureFontPackLoaded(scene.style).catch(() => {});
    }
    drawAiDirectorFrame({ ctx, scene, segment: activeSegment, currentTime });
  } else if (activeSegment) {
    if (shouldUseDynamicGrid(scene.style, activeSegment)) {
      await ensureFontPackLoaded(scene.style).catch(() => {});
      drawDynamicGridFrame({ ctx, scene, segment: activeSegment, currentTime });
    } else {
      await ensureFontLoaded(scene.style.fontFamily, scene.style.fontWeight, scene.style.fontStyle);
      const layout = measureCaptionLayout({ scene, segment: activeSegment, ctx });
      if (layout) {
        drawCaptionFrame({ ctx, scene, layout, currentTime, isPlaying: true });
      }
    }
  }
}
