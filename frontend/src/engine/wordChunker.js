/**
 * Word Chunking & Viral Segmentation Engine
 * Dynamically re-segments word tokens into 1-word, 2-word, 3-word, or N-word captions
 * with exact millisecond start/end boundaries and punctuation awareness.
 */

/**
 * Strips all punctuation marks from text.
 *
 * @param {string} text
 * @returns {string}
 */
export function stripPunctuation(text = '') {
  if (!text) return '';
  return String(text)
    .replace(/^[\s.,/!;:{}=\-_`~()?"'«»“”‘’—–]+|[\s.,/!;:{}=\-_`~()?"'«»“”‘’—–]+$/g, '')
    .trim();
}

/**
 * Extracts a flattened, sorted list of all word tokens from caption segments.
 *
 * @param {Array} segments - Current caption segments
 * @param {boolean} [removePunctuation=false] - Whether to strip punctuation from words
 * @returns {Array} List of word objects
 */
export function extractAllWords(segments = [], removePunctuation = false) {
  if (!Array.isArray(segments) || segments.length === 0) return [];
  const words = [];

  for (const seg of segments) {
    if (seg.words && seg.words.length > 0) {
      for (const w of seg.words) {
        let cleanWord = String(w.word || '').trim();
        if (removePunctuation) {
          cleanWord = stripPunctuation(cleanWord);
        }
        if (cleanWord) {
          const startTs = Number(w.start) || 0;
          const endTs = Math.max(startTs + 0.05, Number(w.end) || (startTs + 0.2));
          words.push({
            id: w.id || `w-${Math.random().toString(36).slice(2, 9)}`,
            word: cleanWord,
            start: startTs,
            end: endTs,
            confidence: Number(w.confidence) || 0.95,
            emoji: w.emoji || null,
            isEmphasized: w.isEmphasized
          });
        }
      }
    } else if (seg.text && seg.text.trim()) {
      // Fallback: tokenize manual segment text into words
      let rawText = seg.text.trim();
      if (removePunctuation) {
        rawText = stripPunctuation(rawText);
      }
      const textWords = rawText.split(/\s+/).filter(Boolean);
      const totalDur = Math.max(0.1, (Number(seg.end) || 1) - (Number(seg.start) || 0));
      const wordDur = totalDur / Math.max(1, textWords.length);
      const segStart = Number(seg.start) || 0;

      textWords.forEach((tw, idx) => {
        words.push({
          id: `w-${Math.random().toString(36).slice(2, 9)}`,
          word: tw,
          start: Math.round((segStart + idx * wordDur) * 1000) / 1000,
          end: Math.round((segStart + (idx + 1) * wordDur) * 1000) / 1000,
          confidence: 0.95,
          emoji: idx === 0 ? (seg.emoji || null) : null,
          isEmphasized: undefined
        });
      });
    }
  }

  // Sort by start timestamp to ensure sequential order
  return words.sort((a, b) => a.start - b.start);
}

/**
 * Rechunks word tokens into viral short-form segments based on maxWords per screen.
 *
 * @param {Array} wordsList - Array of word objects
 * @param {number} [maxWords=3] - Maximum words per caption block (1-8)
 * @param {number} [maxGap=1.0] - Maximum silence gap (seconds) before forcing a new segment
 * @param {boolean} [removePunctuation=false] - Whether to strip punctuation from tokens
 * @returns {Array} Array of rechunked caption segments
 */
export function chunkWordsIntoSegments(wordsList = [], maxWords = 3, maxGap = 1.0, removePunctuation = false) {
  const safeMax = Math.max(1, Math.min(8, parseInt(maxWords, 10) || 3));
  if (!Array.isArray(wordsList) || wordsList.length === 0) return [];

  const segments = [];
  let currentWords = [];

  for (const wordObj of wordsList) {
    let cleanWord = String(wordObj.word || '').trim();
    if (removePunctuation) {
      cleanWord = stripPunctuation(cleanWord);
    }
    if (!cleanWord) continue;

    const formattedWordObj = {
      ...wordObj,
      word: cleanWord,
      emoji: wordObj.emoji || null,
      isEmphasized: wordObj.isEmphasized
    };

    if (currentWords.length === 0) {
      currentWords.push(formattedWordObj);
      continue;
    }

    const prevWord = currentWords[currentWords.length - 1];
    const timeGap = formattedWordObj.start - prevWord.end;
    const prevText = prevWord.word.trim();
    const hasSentencePunct = !removePunctuation && Boolean(prevText && ['.', '?', '!'].includes(prevText[prevText.length - 1]));

    // Check chunk break conditions:
    // 1. Reached max words per screen limit
    // 2. Audible pause/silence between words (> maxGap)
    // 3. Strong sentence ending punctuation (. ? !)
    if (currentWords.length >= safeMax || timeGap > maxGap || hasSentencePunct) {
      const segStart = currentWords[0].start;
      const segEnd = currentWords[currentWords.length - 1].end;
      const segText = currentWords.map(w => w.word.trim()).join(' ');
      const segEmoji = currentWords.find(w => w.emoji)?.emoji || null;

      segments.push({
        id: `seg-${Math.random().toString(36).slice(2, 9)}`,
        start: Math.round(segStart * 1000) / 1000,
        end: Math.round(segEnd * 1000) / 1000,
        text: segText,
        emoji: segEmoji,
        words: [...currentWords]
      });
      currentWords = [formattedWordObj];
    } else {
      currentWords.push(formattedWordObj);
    }
  }

  // Flush remaining words
  if (currentWords.length > 0) {
    const segStart = currentWords[0].start;
    const segEnd = currentWords[currentWords.length - 1].end;
    const segText = currentWords.map(w => w.word.trim()).join(' ');
    const segEmoji = currentWords.find(w => w.emoji)?.emoji || null;

    segments.push({
      id: `seg-${Math.random().toString(36).slice(2, 9)}`,
      start: Math.round(segStart * 1000) / 1000,
      end: Math.round(segEnd * 1000) / 1000,
      text: segText,
      emoji: segEmoji,
      words: [...currentWords]
    });
  }

  return segments;
}

/**
 * Strips all punctuation from an existing array of segments in-place.
 *
 * @param {Array} segments
 * @returns {Array} Cleaned segments
 */
export function stripPunctuationFromSegments(segments = []) {
  if (!Array.isArray(segments)) return [];
  return segments.map((seg) => {
    const cleanedWords = (seg.words || []).map((w) => ({
      ...w,
      word: stripPunctuation(w.word)
    })).filter(w => w.word.length > 0);

    const cleanedText = cleanedWords.length > 0
      ? cleanedWords.map(w => w.word).join(' ')
      : stripPunctuation(seg.text);

    return {
      ...seg,
      text: cleanedText,
      words: cleanedWords
    };
  });
}

const VALID_GRID_MODES = new Set(['auto', 'grid', 'standard', 'custom', 'off']);
const VALID_GRID_TEMPLATES = new Set(['bento_editorial', 'kinetic_collage', 'brutalist_hud', 'fullframe_takeover']);

function hasGridOverrides(seg) {
  if (!seg || typeof seg !== 'object') return false;
  return (
    seg.gridMode !== undefined && seg.gridMode !== null ||
    seg.gridTemplate !== undefined && seg.gridTemplate !== null ||
    seg.gridSeed !== undefined && seg.gridSeed !== null ||
    seg.gridHeroWordIndex !== undefined && seg.gridHeroWordIndex !== null
  );
}

/**
 * Preserves per-segment Dynamic Grid overrides (gridMode, gridTemplate, gridSeed, gridHeroWordIndex)
 * across rechunking via majority word-ID overlap (falling back to time-interval overlap) and
 * remaps gridHeroWordIndex onto the hero word's new index within the segment.
 */
export function preserveSegmentOverrides(newSegments = [], oldSegments = []) {
  if (!Array.isArray(newSegments)) return [];
  if (!Array.isArray(oldSegments) || oldSegments.length === 0) return newSegments;

  return newSegments.map((newSeg) => {
    if (!newSeg || typeof newSeg !== 'object') return newSeg;
    const newWords = Array.isArray(newSeg.words) ? newSeg.words : [];
    const newWordIds = new Set(newWords.map((w) => w?.id).filter(Boolean));
    const newStart = Number(newSeg.start) || 0;
    const newEnd = Math.max(newStart, Number(newSeg.end) || newStart);

    let bestOld = null;
    let bestIdOverlap = 0;
    let bestTimeOverlap = 0;

    for (const oldSeg of oldSegments) {
      if (!oldSeg || typeof oldSeg !== 'object') continue;
      const oldWords = Array.isArray(oldSeg.words) ? oldSeg.words : [];
      let idOverlap = 0;
      if (newWordIds.size > 0) {
        for (const ow of oldWords) {
          if (ow?.id && newWordIds.has(ow.id)) idOverlap += 1;
        }
      }
      const oldStart = Number(oldSeg.start) || 0;
      const oldEnd = Math.max(oldStart, Number(oldSeg.end) || oldStart);
      const timeOverlap = Math.max(0, Math.min(newEnd, oldEnd) - Math.max(newStart, oldStart));

      if (idOverlap > 0) {
        if (
          idOverlap > bestIdOverlap ||
          (idOverlap === bestIdOverlap && timeOverlap > bestTimeOverlap)
        ) {
          bestOld = oldSeg;
          bestIdOverlap = idOverlap;
          bestTimeOverlap = timeOverlap;
        }
      } else if (bestIdOverlap === 0 && timeOverlap > Math.max(0.01, bestTimeOverlap)) {
        bestOld = oldSeg;
        bestTimeOverlap = timeOverlap;
      }
    }

    if (!bestOld || !hasGridOverrides(bestOld)) {
      return newSeg;
    }

    const nextSeg = { ...newSeg };

    if (bestOld.gridMode !== undefined && bestOld.gridMode !== null) {
      const gm = String(bestOld.gridMode).trim().toLowerCase();
      if (VALID_GRID_MODES.has(gm)) {
        nextSeg.gridMode = gm;
      }
    }

    if (bestOld.gridTemplate !== undefined && bestOld.gridTemplate !== null) {
      const gt = String(bestOld.gridTemplate).trim().toLowerCase();
      if (VALID_GRID_TEMPLATES.has(gt)) {
        nextSeg.gridTemplate = gt;
      }
    }

    if (bestOld.gridSeed !== undefined && bestOld.gridSeed !== null) {
      const gs = Number(bestOld.gridSeed);
      if (Number.isFinite(gs)) {
        nextSeg.gridSeed = Math.max(1, Math.min(99999, Math.round(gs)));
      }
    }

    if (bestOld.gridHeroWordIndex !== undefined && bestOld.gridHeroWordIndex !== null) {
      const oldIdx = Math.trunc(Number(bestOld.gridHeroWordIndex));
      const oldWords = Array.isArray(bestOld.words) ? bestOld.words : [];
      if (Number.isFinite(oldIdx) && oldIdx >= 0 && oldIdx < oldWords.length && newWords.length > 0) {
        const oldHero = oldWords[oldIdx];
        let remappedIdx = -1;
        if (oldHero?.id) {
          remappedIdx = newWords.findIndex((w) => w?.id === oldHero.id);
        }
        if (remappedIdx === -1 && oldHero) {
          const heroText = String(oldHero.word || '').trim().toLowerCase();
          const heroStart = Number(oldHero.start) || 0;
          remappedIdx = newWords.findIndex(
            (w) =>
              String(w?.word || '').trim().toLowerCase() === heroText &&
              Math.abs((Number(w?.start) || 0) - heroStart) <= 0.05
          );
        }
        if (remappedIdx >= 0 && remappedIdx < newWords.length) {
          nextSeg.gridHeroWordIndex = remappedIdx;
        }
      }
    }

    return nextSeg;
  });
}

/**
 * Convenience helper that extracts words, rechunks up to maxWords (1..8), and preserves overrides.
 */
export function rechunkSegments(segments = [], maxWords = 3, maxGap = 1.0, removePunctuation = false) {
  const words = extractAllWords(segments, removePunctuation);
  const chunked = chunkWordsIntoSegments(words, maxWords, maxGap, removePunctuation);
  return preserveSegmentOverrides(chunked, segments);
}
