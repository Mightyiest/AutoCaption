/**
 * Binary-searches sorted segments (with unsorted fallback) for the active segment.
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
  return segments.find((seg) => currentTime >= seg.start && currentTime <= seg.end) || null;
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
