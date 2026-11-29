/**
 * Layout & Typography Measurer Engine v2
 * 
 * Replicates the exact DOM geometry from VideoPlayer.jsx to measure
 * individual word bounding boxes, line groupings, and vertical offsets
 * for 1:1 mathematical ASS subtitle positioning.
 */

import { ensureFontLoaded as ensureFontFaceRegistered } from './fontLoader';

let measurementHost = null;

function getOrCreateHost() {
  if (typeof document === 'undefined') return null;
  if (!measurementHost) {
    measurementHost = document.createElement('div');
    measurementHost.id = 'autocaption-measurement-host';
    measurementHost.style.position = 'fixed';
    measurementHost.style.top = '-9999px';
    measurementHost.style.left = '-9999px';
    measurementHost.style.visibility = 'hidden';
    measurementHost.style.pointerEvents = 'none';
    measurementHost.style.zIndex = '-9999';
    measurementHost.style.contain = 'layout style size';
    document.body.appendChild(measurementHost);
  }
  return measurementHost;
}

/**
 * Ensures specific font family, weight, and style are fully loaded in DOM before measuring
 */
export async function ensureFontLoaded(style = {}, containerHeight = null) {
  if (typeof document === 'undefined' || !document.fonts) return;
  
  try {
    const fontFamily = style.fontFamily || 'Montserrat';
    const fontWeight = style.fontWeight || '900';
    const fontStyle = style.fontStyle === 'italic' ? 'italic' : 'normal';
    const fontSize = style.fontSize || 34;

    await ensureFontFaceRegistered(fontFamily, fontWeight, fontStyle);
    
    const resolvedHeight = Number(containerHeight) > 0 ? Number(containerHeight) : 1920;
    const fontScale = resolvedHeight / 1920;
    const fontSpec = `${fontStyle} ${fontWeight} ${(Number(fontSize) * fontScale).toFixed(2)}px "${fontFamily}"`;
    
    if (document.fonts.load) {
      await Promise.all([
        document.fonts.load(fontSpec, 'ABCDEFGHIKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'),
        document.fonts.ready
      ]);
    } else if (document.fonts.ready) {
      await document.fonts.ready;
    }
  } catch (e) {
    // Fallback gracefully
  }
}

function computeSegmentMeasurementParams(style = {}, previewWidth = 360, containerHeight = null) {
  const resolvedHeight = Number(containerHeight) > 0 ? Number(containerHeight) : (previewWidth * (16 / 9));
  const scale = resolvedHeight / 1920;
  const containerWidthPercent = Math.max(40, Math.min(100, Number(style.containerWidthPercent ?? 90)));
  const boxWidthPx = previewWidth * (containerWidthPercent / 100.0);
  const scaledFontSize = (Number(style.fontSize) || 34) * scale;
  const padX = Number(style.backgroundPaddingX ?? style.backgroundPadding ?? 0) * scale;
  const padY = Number(style.backgroundPaddingY ?? style.backgroundPadding ?? 0) * scale;
  const wordMarginPx = (Math.max(0, Number(style.wordSpacing ?? 8)) * scale) / 2.0;
  const letterSpacingVal = Number(style.letterSpacing ?? (style.fontFamily === 'Bebas Neue' ? 1.0 : -0.5)) * scale;
  const lineHeightVal = Number(style.lineHeight ?? 1.02);
  const fontWeightVal = String(style.fontWeight || '900');
  const fontStyleVal = style.fontStyle === 'italic' ? 'italic' : 'normal';
  const textAlignVal = style.textAlign || 'center';
  const strokeWidth = Number(style.strokeWidth ?? 0) * scale;
  const strokeColor = style.strokeColor || '#000000';
  return {
    resolvedHeight,
    scale,
    containerWidthPercent,
    boxWidthPx,
    scaledFontSize,
    padX,
    padY,
    wordMarginPx,
    letterSpacingVal,
    lineHeightVal,
    fontWeightVal,
    fontStyleVal,
    textAlignVal,
    strokeWidth,
    strokeColor,
    fontFamily: style.fontFamily || 'Montserrat',
    textTransform: style.textTransform || 'uppercase',
    rawFontSize: style.fontSize || 34
  };
}

function buildSegmentMeasureDom(words, params) {
  const outer = document.createElement('div');
  outer.style.width = `${Math.floor(params.boxWidthPx)}px`;
  outer.style.maxWidth = `${Math.floor(params.boxWidthPx)}px`;
  outer.style.boxSizing = 'border-box';
  outer.style.textAlign = params.textAlignVal;
  outer.style.padding = (params.padX > 0 || params.padY > 0) ? `${params.padY}px ${params.padX}px` : '0px';

  const inner = document.createElement('div');
  inner.style.width = '100%';
  inner.style.fontFamily = params.fontFamily;
  inner.style.fontSize = `${params.scaledFontSize.toFixed(2)}px`;
  inner.style.fontWeight = params.fontWeightVal;
  inner.style.fontStyle = params.fontStyleVal;
  inner.style.lineHeight = String(params.lineHeightVal);
  inner.style.textTransform = params.textTransform;
  inner.style.letterSpacing = `${params.letterSpacingVal}px`;
  inner.style.textAlign = params.textAlignVal;
  inner.style.whiteSpace = 'normal';
  inner.style.boxSizing = 'border-box';

  const spans = words.map((w, idx) => {
    const span = document.createElement('span');
    span.textContent = (w.word || '').trim();
    span.dataset.idx = idx;
    span.style.display = 'inline-block';
    span.style.margin = `0 ${params.wordMarginPx}px`;
    span.style.letterSpacing = `${params.letterSpacingVal}px`;
    span.style.fontStyle = params.fontStyleVal;
    span.style.fontWeight = params.fontWeightVal;
    span.style.boxSizing = 'border-box';
    span.style.paintOrder = 'stroke fill';
    span.style.transformOrigin = 'center center';
    if (params.strokeWidth > 0) {
      span.style.webkitTextStroke = `${params.strokeWidth}px ${params.strokeColor}`;
    }
    inner.appendChild(span);
    return span;
  });

  outer.appendChild(inner);
  return { outer, spans };
}

function readSegmentMeasureDom(outer, spans, words, params) {
  const outerRect = outer.getBoundingClientRect();
  const outerCenterX = outerRect.left + outerRect.width / 2.0;
  const outerCenterY = outerRect.top + outerRect.height / 2.0;

  const lineTolerance = 2.5;
  const linesGroup = [];

  const spanInfos = spans.map((span, idx) => {
    const rect = span.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2.0 - outerCenterX;
    const centerY = rect.top + rect.height / 2.0 - outerCenterY;
    return { index: idx, rect, centerX, centerY };
  });

  spanInfos.forEach((info) => {
    let matchedLine = linesGroup.find(
      (l) => Math.abs(l.top - info.rect.top) <= lineTolerance
    );
    if (!matchedLine) {
      matchedLine = { top: info.rect.top, indices: [], infos: [] };
      linesGroup.push(matchedLine);
    }
    matchedLine.indices.push(info.index);
    matchedLine.infos.push(info);
  });

  linesGroup.sort((a, b) => a.top - b.top);

  const lines = linesGroup.map((l) => l.indices);
  const lineOffsets = linesGroup.map((l) => {
    const avgTop = l.infos.reduce((sum, inf) => sum + inf.rect.top, 0) / l.infos.length;
    const avgHeight = l.infos.reduce((sum, inf) => sum + inf.rect.height, 0) / l.infos.length;
    return avgTop + avgHeight / 2.0 - outerCenterY;
  });

  const wordBoxes = [];
  linesGroup.forEach((l, lineIdx) => {
    l.infos.forEach((inf) => {
      wordBoxes.push({
        index: inf.index,
        line: lineIdx,
        center_x: Math.round(inf.centerX * 100) / 100,
        center_y: Math.round(inf.centerY * 100) / 100,
        width: Math.round(inf.rect.width * 100) / 100,
        height: Math.round(inf.rect.height * 100) / 100
      });
    });
  });

  wordBoxes.sort((a, b) => a.index - b.index);

  const avgLineHeight = linesGroup.length > 0
    ? linesGroup.reduce((sum, l) => {
        const lHeight = l.infos.reduce((s, inf) => s + inf.rect.height, 0) / l.infos.length;
        return sum + lHeight;
      }, 0) / linesGroup.length
    : params.rawFontSize * params.lineHeightVal;

  return {
    lines: lines.length > 0 ? lines : [words.map((_, i) => i)],
    lineOffsets: lineOffsets.length > 0 ? lineOffsets : [0],
    lineHeight: avgLineHeight,
    wordBoxes,
    outerRect: {
      width: Math.round(outerRect.width * 100) / 100,
      height: Math.round(outerRect.height * 100) / 100
    }
  };
}

/**
 * Measures the exact word-wrapping lines and per-word bounding box coordinates
 * relative to the outer caption container center.
 */
export function measureSegmentLines(words, style = {}, previewWidth = 360, containerHeight = null) {
  const params = computeSegmentMeasurementParams(style, previewWidth, containerHeight);

  if (!words || words.length === 0) {
    return {
      lines: [[]],
      lineOffsets: [0],
      lineHeight: 0,
      wordBoxes: [],
      outerRect: { width: params.boxWidthPx, height: 40 }
    };
  }

  const host = getOrCreateHost();

  if (!host) {
    return {
      lines: [words.map((_, i) => i)],
      lineOffsets: [0],
      lineHeight: params.scaledFontSize * params.lineHeightVal,
      wordBoxes: words.map((_, i) => ({
        index: i,
        line: 0,
        center_x: 0,
        center_y: 0,
        width: 50,
        height: params.scaledFontSize * params.lineHeightVal
      })),
      outerRect: { width: params.boxWidthPx, height: 40 }
    };
  }

  const { outer, spans } = buildSegmentMeasureDom(words, params);
  host.appendChild(outer);
  const measured = readSegmentMeasureDom(outer, spans, words, params);
  host.removeChild(outer);
  return measured;
}

/**
 * Measures layout for all segments in chunked batches (100 segments/chunk:
 * single DocumentFragment write -> batch getBoundingClientRect read -> yield)
 * to eliminate forced synchronous layout thrashing on 1,000-3,000+ segment videos.
 */
export async function measureAllSegmentsLayout(segments, style, previewWidth, previewHeight) {
  await ensureFontLoaded(style, previewHeight);

  const list = Array.isArray(segments) ? segments : [];
  const params = computeSegmentMeasurementParams(style, previewWidth, previewHeight);
  const host = getOrCreateHost();
  const CHUNK_SIZE = 100;

  let totalOuterHeight = 0;
  const measuredSegments = new Array(list.length);

  if (!host) {
    for (let i = 0; i < list.length; i++) {
      const seg = list[i];
      const words = seg.words || [];
      const { lines, lineOffsets, lineHeight, wordBoxes, outerRect } = measureSegmentLines(words, style, previewWidth, previewHeight);
      totalOuterHeight = Math.max(totalOuterHeight, outerRect.height);
      measuredSegments[i] = {
        ...seg,
        measured_lines: lines,
        measured_line_offsets: lineOffsets,
        measured_line_height: lineHeight,
        measured_word_boxes: wordBoxes
      };
    }
  } else {
    for (let offset = 0; offset < list.length; offset += CHUNK_SIZE) {
      const end = Math.min(list.length, offset + CHUNK_SIZE);
      const fragment = document.createDocumentFragment();
      const pendingNodes = [];

      // 1. Batch write phase
      for (let i = offset; i < end; i++) {
        const seg = list[i];
        const words = seg.words || [];
        if (words.length === 0) {
          totalOuterHeight = Math.max(totalOuterHeight, 40);
          measuredSegments[i] = {
            ...seg,
            measured_lines: [[]],
            measured_line_offsets: [0],
            measured_line_height: 0,
            measured_word_boxes: []
          };
          continue;
        }
        const { outer, spans } = buildSegmentMeasureDom(words, params);
        fragment.appendChild(outer);
        pendingNodes.push({ index: i, seg, words, outer, spans });
      }

      if (pendingNodes.length > 0) {
        host.appendChild(fragment);

        // 2. Batch read phase (single layout calculation for entire chunk)
        for (let k = 0; k < pendingNodes.length; k++) {
          const item = pendingNodes[k];
          const { lines, lineOffsets, lineHeight, wordBoxes, outerRect } = readSegmentMeasureDom(
            item.outer,
            item.spans,
            item.words,
            params
          );
          totalOuterHeight = Math.max(totalOuterHeight, outerRect.height);
          measuredSegments[item.index] = {
            ...item.seg,
            measured_lines: lines,
            measured_line_offsets: lineOffsets,
            measured_line_height: lineHeight,
            measured_word_boxes: wordBoxes
          };
        }

        // 3. Clean up chunk DOM nodes
        for (let k = 0; k < pendingNodes.length; k++) {
          if (pendingNodes[k].outer.parentNode === host) {
            host.removeChild(pendingNodes[k].outer);
          }
        }
      }

      // 4. Yield to main thread between chunks so UI remains responsive
      if (end < list.length) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
  }

  const previewMetrics = {
    version: 2,
    container_width: previewWidth,
    container_height: previewHeight,
    caption_outer_width: Math.round(params.boxWidthPx * 100) / 100,
    caption_outer_height: Math.round(totalOuterHeight * 100) / 100,
    background_padding: Number(style.backgroundPadding ?? 0),
    box_width: params.boxWidthPx,
    font_size: style.fontSize,
    stroke_width: Number(style.strokeWidth ?? 0),
    shadow_blur: Number(style.shadowBlur ?? 0),
    shadow_offset_x: Number(style.shadowOffsetX ?? 0),
    shadow_offset_y: Number(style.shadowOffsetY ?? 4),
    position_x: Number(style.positionX ?? 50),
    position_y: Number(style.positionY ?? 74),
    word_spacing: Number(style.wordSpacing ?? 8),
    letter_spacing: Number(style.letterSpacing ?? 0),
    line_height: Number(style.lineHeight ?? 1.02),
    text_align: style.textAlign || 'center',
    font_weight: style.fontWeight || '900',
    font_style: style.fontStyle || 'normal'
  };

  return {
    segments: measuredSegments,
    preview_metrics: previewMetrics
  };
}

/**
 * Captures live measurement data for active segment and logs details to console.
 */
export function captureAndLogLayoutMetrics(segment, style, previewWidth, previewHeight, exportWidth = 1080, exportHeight = 1920) {
  if (!segment || !segment.words) return null;

  const { lines, lineOffsets, wordBoxes, outerRect } = measureSegmentLines(segment.words, style, previewWidth, previewHeight);
  const scale = exportHeight / (previewHeight || (previewWidth * (16 / 9)));
  const scaledFontSize = Math.round((style.fontSize || 34) * (exportHeight / 1920));
  const strokeWidth = Number(style.strokeWidth ?? 0);
  const scaledStrokeWidth = Math.round(strokeWidth * (exportHeight / 1920));
  const containerWidthPercent = Math.max(40, Math.min(100, Number(style.containerWidthPercent ?? 90)));

  const lineTexts = lines.map((lineIndices) =>
    lineIndices.map((i) => segment.words[i]?.word || '').join(' ')
  );

  const logData = {
    segment_text: segment.text,
    preview_viewport: `${previewWidth}px × ${previewHeight}px`,
    caption_box_width: `${(previewWidth * (containerWidthPercent / 100.0)).toFixed(1)}px (${containerWidthPercent}% width)`,
    caption_outer_rect: `${outerRect.width}px × ${outerRect.height}px`,
    font_style: `${style.fontSize}px ${style.fontFamily} (Weight: ${style.fontWeight}, Style: ${style.fontStyle || 'normal'}, Casing: ${style.textTransform}, Align: ${style.textAlign || 'center'})`,
    spacing: `WordSpacing: ${style.wordSpacing ?? 8}px, LetterSpacing: ${style.letterSpacing ?? 0}px, Leading: ${style.lineHeight ?? 1.15}`,
    position: `X: ${style.positionX}%, Y: ${style.positionY}%`,
    stroke: `${strokeWidth}px ${style.strokeColor}`,
    shadow: `Blur: ${style.shadowBlur}px ${style.shadowColor} (Offset: ${style.shadowOffsetX ?? 0}, ${style.shadowOffsetY ?? 4})`,
    measured_lines: lineTexts,
    measured_word_boxes: wordBoxes,
    export_scaling: {
      target_resolution: `${exportWidth} × ${exportHeight}`,
      scale_factor: scale.toFixed(3),
      scaled_font_size: `${scaledFontSize}px`,
      scaled_stroke_width: `${scaledStrokeWidth}px (50% outward)`
    }
  };

  console.groupCollapsed(`%c📐 [LayoutMeasurer v2] ${segment.text}`, 'color: #38BDF8; font-weight: bold;');
  console.table(logData.export_scaling);
  console.log('Word Bounding Boxes:', wordBoxes);
  console.log('Full Measurement Snapshot:', logData);
  console.groupEnd();

  return logData;
}
