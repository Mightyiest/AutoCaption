/**
 * Pure geometric and time math calculations for the zoomable multi-track timeline.
 */

export const MIN_SEGMENT_DURATION = 0.2; // minimum length in seconds
export const DEFAULT_PIXELS_PER_SECOND_BASE = 60; // base px per second at 1x zoom

/**
 * Calculates pixels per second needed to fit the full duration inside viewportWidth.
 */
export function getFitPixelsPerSecond(duration = 10, viewportWidth = 800) {
  const safeDuration = Math.max(0.1, duration);
  return Math.max(0.15, (Math.max(80, viewportWidth) - 40) / safeDuration);
}

/**
 * Calculates pixels per second based on duration, viewport width, and zoom factor.
 */
export function getPixelsPerSecond({ duration = 10, viewportWidth = 800, zoom = 1.0, minPps = null }) {
  const safeDuration = Math.max(0.1, duration);
  const fitPps = getFitPixelsPerSecond(safeDuration, viewportWidth);
  const effectiveMinPps = (minPps !== null && minPps !== undefined)
    ? Math.max(0.15, minPps)
    : Math.min(10, fitPps);
  const basePps = Math.max(fitPps, DEFAULT_PIXELS_PER_SECOND_BASE);
  return Math.max(effectiveMinPps, basePps * zoom);
}

/**
 * Converts a time in seconds to an x coordinate in content pixels.
 */
export function timeToContentX(time, pixelsPerSecond) {
  return Math.max(0, time) * pixelsPerSecond;
}

/**
 * Converts an x coordinate in content pixels to time in seconds.
 */
export function contentXToTime(x, pixelsPerSecond) {
  return Math.max(0, x / Math.max(1, pixelsPerSecond));
}

/**
 * Snaps a target time to nearby magnetic snap points (playhead, neighbor edges, frame grid).
 */
const _snapEdgeCache = new WeakMap();

function getSortedEdges(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return [];
  const cached = _snapEdgeCache.get(segments);
  const first = segments[0];
  const last = segments[segments.length - 1];
  const sig = `${segments.length}:${first?.id}:${first?.start}:${last?.id}:${last?.end}`;
  if (cached && cached.sig === sig) {
    return cached.edges;
  }
  const edges = new Array(segments.length * 2);
  let k = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    edges[k++] = { time: seg.start, id: seg.id };
    edges[k++] = { time: seg.end, id: seg.id };
  }
  edges.sort((a, b) => a.time - b.time);
  _snapEdgeCache.set(segments, { sig, edges });
  return edges;
}

export function snapTime({
  targetTime,
  currentTime = 0,
  segments = [],
  ignoreSegmentId = null,
  fps = 30,
  snapThresholdSeconds = 0.08,
  enabled = true
}) {
  if (!enabled) return targetTime;

  let bestSnap = targetTime;
  let minDiff = snapThresholdSeconds;

  // 1. Snap to Playhead
  const diffPlayhead = Math.abs(targetTime - currentTime);
  if (diffPlayhead < minDiff) {
    minDiff = diffPlayhead;
    bestSnap = currentTime;
  }

  // 2. Binary search neighbor segment boundaries within [targetTime - minDiff, targetTime + minDiff]
  const edges = getSortedEdges(segments);
  if (edges.length > 0) {
    const lowBound = targetTime - minDiff;
    let lo = 0;
    let hi = edges.length - 1;
    let startIdx = edges.length;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (edges[mid].time >= lowBound) {
        startIdx = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    for (let i = startIdx; i < edges.length; i++) {
      const edge = edges[i];
      if (edge.time > targetTime + minDiff) break;
      if (edge.id === ignoreSegmentId) continue;
      const diff = Math.abs(targetTime - edge.time);
      if (diff < minDiff) {
        minDiff = diff;
        bestSnap = edge.time;
      }
    }
  }

  // 3. Snap to frame boundary if no close object snap
  if (minDiff === snapThresholdSeconds && fps > 0) {
    const frameDuration = 1 / fps;
    const frameIndex = Math.round(targetTime / frameDuration);
    const frameSnap = frameIndex * frameDuration;
    if (Math.abs(targetTime - frameSnap) < frameDuration / 2) {
      bestSnap = frameSnap;
    }
  }

  return Math.round(bestSnap * 1000) / 1000;
}

/**
 * Formats timecode adaptively based on the tick step interval.
 */
export function formatAdaptiveTimecode(seconds, step = 1) {
  if (isNaN(seconds) || seconds < 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const minStr = mins.toString().padStart(2, '0');
  const secStr = secs.toString().padStart(2, '0');

  if (step >= 1) {
    return `${minStr}:${secStr}`;
  }

  const fraction = Math.max(0, seconds % 1);
  if (step < 0.05) {
    const ms = Math.round(fraction * 1000) % 1000;
    return `${minStr}:${secStr}.${ms.toString().padStart(3, '0')}`;
  } else if (step <= 0.25) {
    const cs = Math.round(fraction * 100) % 100;
    return `${minStr}:${secStr}.${cs.toString().padStart(2, '0')}`;
  } else {
    const ds = Math.round(fraction * 10) % 10;
    return `${minStr}:${secStr}.${ds}`;
  }
}

const RULER_CANDIDATE_STEPS = [
  0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5,
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800
];

/**
 * Computes optimal ruler tick step in seconds based on pixels-per-second.
 */
export function calculateRulerStep(pixelsPerSecond = 60) {
  const safePps = Math.max(0.05, Number(pixelsPerSecond) || 60);
  const targetPx = 80;
  const rawStep = targetPx / safePps;

  for (const s of RULER_CANDIDATE_STEPS) {
    if (s >= rawStep) {
      return s;
    }
  }
  return RULER_CANDIDATE_STEPS[RULER_CANDIDATE_STEPS.length - 1];
}

/**
 * Computes ONLY the ruler ticks visible inside [visibleStartTime, visibleEndTime].
 * O(visible ticks) regardless of video duration or zoom level.
 */
export function calculateVisibleRulerTicks(
  duration = 10,
  pixelsPerSecond = 60,
  visibleStartTime = 0,
  visibleEndTime = duration
) {
  const safeDur = Math.max(1, duration);
  const step = calculateRulerStep(pixelsPerSecond);
  const maxTime = safeDur + (step * 0.05);
  const startT = Math.max(0, Number(visibleStartTime) || 0);
  const endT = Math.min(maxTime, Math.max(startT, Number(visibleEndTime) || safeDur));

  const firstIdx = Math.max(0, Math.floor(startT / step));
  const lastIdx = Math.ceil(endT / step);
  const ticks = [];

  for (let index = firstIdx; index <= lastIdx; index++) {
    const t = index * step;
    if (t > maxTime) break;
    ticks.push({
      time: Math.round(t * 1000) / 1000,
      isMajor: index % 2 === 0
    });
  }

  return { ticks, step };
}

/**
 * Computes ruler ticks and intervals based on current pixels-per-second.
 */
export function calculateRulerTicks(duration = 10, pixelsPerSecond = 60) {
  return calculateVisibleRulerTicks(duration, pixelsPerSecond, 0, Math.max(1, duration));
}

/**
 * Clamps segment move within total duration and computes shifted words.
 */
export function clampSegmentMove({ segment, deltaSeconds, maxDuration = 1000 }) {
  const segDur = segment.end - segment.start;
  let newStart = Math.max(0, segment.start + deltaSeconds);
  let newEnd = newStart + segDur;

  if (newEnd > maxDuration) {
    newEnd = maxDuration;
    newStart = Math.max(0, newEnd - segDur);
  }

  const actualDelta = newStart - segment.start;
  const updatedWords = (segment.words || []).map(w => ({
    ...w,
    start: Math.round((w.start + actualDelta) * 1000) / 1000,
    end: Math.round((w.end + actualDelta) * 1000) / 1000
  }));

  return {
    start: Math.round(newStart * 1000) / 1000,
    end: Math.round(newEnd * 1000) / 1000,
    words: updatedWords,
    actualDelta
  };
}

/**
 * Clamps segment trimming (start or end) ensuring minimum legal duration.
 */
export function clampSegmentTrim({ segment, edge = 'start', newTime, maxDuration = 1000 }) {
  let start = segment.start;
  let end = segment.end;

  if (edge === 'start') {
    start = Math.max(0, Math.min(end - MIN_SEGMENT_DURATION, newTime));
  } else {
    end = Math.min(maxDuration, Math.max(start + MIN_SEGMENT_DURATION, newTime));
  }

  // Adjust edge words to stay within new segment interval
  const updatedWords = (segment.words || []).map(w => {
    return {
      ...w,
      start: Math.max(start, Math.min(end, w.start)),
      end: Math.max(start, Math.min(end, w.end))
    };
  }).filter(w => (w.end - w.start) > 0.01);

  return {
    start: Math.round(start * 1000) / 1000,
    end: Math.round(end * 1000) / 1000,
    words: updatedWords
  };
}
