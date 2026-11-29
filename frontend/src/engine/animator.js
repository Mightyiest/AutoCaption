const _sortedSegmentsCache = new WeakMap();

/**
 * Checks (and caches per array reference) whether segments have monotonically
 * non-decreasing start and end times so binary search can skip O(N) fallbacks
 * during silence gaps.
 */
export function isSortedSegments(segments) {
  if (!Array.isArray(segments) || segments.length <= 1) return true;
  const cached = _sortedSegmentsCache.get(segments);
  if (cached !== undefined) return cached;

  let sorted = true;
  for (let i = 1; i < segments.length; i++) {
    const prev = segments[i - 1];
    const curr = segments[i];
    if (!prev || !curr || curr.start < prev.start || curr.end < prev.end) {
      sorted = false;
      break;
    }
  }
  _sortedSegmentsCache.set(segments, sorted);
  return sorted;
}

/**
 * Binary-searches sorted segments (with unsorted fallback only when unsorted)
 * for the active segment.
 */
function findActiveSegmentFast(segments, currentTime) {
  if (!Array.isArray(segments) || segments.length === 0) return null;
  let lo = 0;
  let hi = segments.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].start <= currentTime) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const start = Math.max(0, idx - 2);
  const end = Math.min(segments.length - 1, Math.max(0, idx + 1));
  for (let i = start; i <= end; i++) {
    const seg = segments[i];
    if (currentTime >= seg.start && currentTime <= seg.end) return seg;
  }
  if (isSortedSegments(segments)) {
    return null;
  }
  return segments.find((seg) => currentTime >= seg.start && currentTime <= seg.end) || null;
}

/**
 * Binary-searches sorted segments for the inclusive [startIdx, endIdx] range
 * overlapping [minTime, maxTime]. Falls back to full array range if unsorted.
 */
export function findVisibleSegmentRange(segments, minTime, maxTime) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return { startIdx: 0, endIdx: -1 };
  }
  if (!isSortedSegments(segments)) {
    return { startIdx: 0, endIdx: segments.length - 1 };
  }

  // First index with seg.end >= minTime
  let lo = 0;
  let hi = segments.length - 1;
  let startIdx = segments.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].end >= minTime) {
      startIdx = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  if (startIdx >= segments.length) {
    return { startIdx: 0, endIdx: -1 };
  }

  // Last index with seg.start <= maxTime
  lo = startIdx;
  hi = segments.length - 1;
  let endIdx = startIdx - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].start <= maxTime) {
      endIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return { startIdx, endIdx };
}

/**
 * Returns the active word ID (or null) inside a segment's words array using binary search.
 */
export function findActiveWordId(words, currentTime) {
  if (!Array.isArray(words) || words.length === 0) return null;
  let lo = 0;
  let hi = words.length - 1;
  let candidateIdx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start <= currentTime) {
      candidateIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const start = Math.max(0, candidateIdx - 1);
  const end = Math.min(words.length - 1, Math.max(0, candidateIdx + 1));
  for (let i = start; i <= end; i++) {
    const w = words[i];
    if (currentTime >= w.start && currentTime <= w.end) {
      return w.id ?? i;
    }
  }
  return null;
}

/**
 * Returns just the active segment id for lightweight store/component selectors.
 */
export function findActiveSegmentId(segments, currentTime) {
  const seg = findActiveSegmentFast(segments, currentTime);
  return seg ? seg.id : null;
}

/**
 * Locates the active segment and active word for the given playback time.
 */
export function getActiveSegmentAndWord(segments, currentTime) {
  if (!segments || segments.length === 0) {
    return { activeSegment: null, activeWord: null, activeWordIndex: -1 };
  }

  // Find active segment in O(log N)
  const activeSegment = findActiveSegmentFast(segments, currentTime);

  if (!activeSegment || !activeSegment.words || activeSegment.words.length === 0) {
    return { activeSegment: activeSegment || null, activeWord: null, activeWordIndex: -1 };
  }

  // Binary search active word in segment
  const words = activeSegment.words;
  let lo = 0;
  let hi = words.length - 1;
  let candidateIdx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start <= currentTime) {
      candidateIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  let activeWordIndex = -1;
  if (candidateIdx !== -1 && currentTime >= words[candidateIdx].start && currentTime <= words[candidateIdx].end) {
    activeWordIndex = candidateIdx;
  } else {
    activeWordIndex = words.findIndex((w) => currentTime >= w.start && currentTime <= w.end);
  }

  // If time is within segment but between words, pick closest previous word
  if (activeWordIndex === -1 && currentTime >= activeSegment.start) {
    if (candidateIdx !== -1) {
      activeWordIndex = candidateIdx;
    } else {
      for (let i = words.length - 1; i >= 0; i--) {
        if (currentTime >= words[i].start) {
          activeWordIndex = i;
          break;
        }
      }
    }
  }

  const activeWord = activeWordIndex !== -1 ? words[activeWordIndex] : null;

  return {
    activeSegment,
    activeWord,
    activeWordIndex
  };
}

/**
 * Calculates time offset formatted as MM:SS.ms
 */
export function formatTimecode(seconds) {
  if (isNaN(seconds) || seconds < 0) return '00:00.00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 100);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(2, '0')}`;
}
