import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractAllWords,
  chunkWordsIntoSegments,
  preserveSegmentOverrides,
  rechunkSegments
} from './wordChunker.js';

function makeWords() {
  return [
    { id: 'w1', word: 'STOP', start: 0.05, end: 0.40 },
    { id: 'w2', word: 'MAKING', start: 0.40, end: 0.80 },
    { id: 'w3', word: 'BORING', start: 0.80, end: 1.40 },
    { id: 'w4', word: 'videos', start: 1.40, end: 1.90 },
    { id: 'w5', word: 'TODAY', start: 1.90, end: 2.45 },
    { id: 'w6', word: 'BUILD', start: 2.50, end: 2.90 },
    { id: 'w7', word: 'MOTION', start: 2.90, end: 3.45 },
    { id: 'w8', word: 'NOW', start: 3.45, end: 3.90 }
  ];
}

test('chunkWordsIntoSegments supports up to 8 words per segment and clamps 1..8', () => {
  const words = makeWords();
  const singleSeg = chunkWordsIntoSegments(words, 8, 1.0, false);
  assert.equal(singleSeg.length, 1);
  assert.equal(singleSeg[0].words.length, 8);

  const clampedHigh = chunkWordsIntoSegments(words, 99, 1.0, false);
  assert.equal(clampedHigh.length, 1);
  assert.equal(clampedHigh[0].words.length, 8);

  const clampedLow = chunkWordsIntoSegments(words, 0, 1.0, false);
  // parseInt('0') || 3 -> 3 fallback, whereas 1 gives 1 word per segment
  assert.ok(clampedLow.length >= 3);
  const oneWord = chunkWordsIntoSegments(words, 1, 1.0, false);
  assert.equal(oneWord.length, 8);
});

test('preserveSegmentOverrides preserves grid overrides via majority word-ID overlap and remaps gridHeroWordIndex', () => {
  const words = makeWords();
  const oldSegments = [
    {
      id: 'seg-a',
      start: 0.05,
      end: 2.45,
      text: 'STOP MAKING BORING videos TODAY',
      gridMode: 'custom',
      gridTemplate: 'kinetic_collage',
      gridSeed: 2539,
      gridHeroWordIndex: 2, // BORING (w3)
      words: words.slice(0, 5)
    },
    {
      id: 'seg-b',
      start: 2.50,
      end: 3.90,
      text: 'BUILD MOTION NOW',
      gridMode: 'off',
      gridTemplate: 'brutalist_hud',
      gridSeed: 777,
      gridHeroWordIndex: 1, // MOTION (w7)
      words: words.slice(5, 8)
    }
  ];

  // Rechunk from 5+3 into groups of 2
  const rechunked = rechunkSegments(oldSegments, 2, 1.0, false);
  assert.equal(rechunked.length, 4);

  // [STOP, MAKING] -> came from seg-a; hero w3 is NOT in this slice so gridHeroWordIndex is omitted
  assert.equal(rechunked[0].gridMode, 'custom');
  assert.equal(rechunked[0].gridTemplate, 'kinetic_collage');
  assert.equal(rechunked[0].gridSeed, 2539);
  assert.equal(rechunked[0].gridHeroWordIndex, undefined);

  // [BORING, videos] -> came from seg-a; hero w3 moved from index 2 -> index 0
  assert.equal(rechunked[1].gridMode, 'custom');
  assert.equal(rechunked[1].gridTemplate, 'kinetic_collage');
  assert.equal(rechunked[1].gridSeed, 2539);
  assert.equal(rechunked[1].gridHeroWordIndex, 0);

  // [TODAY, BUILD] -> 1 word from seg-a (0.55s overlap) vs 1 word from seg-b (0.40s overlap) -> seg-a wins tiebreak
  assert.equal(rechunked[2].gridTemplate, 'kinetic_collage');

  // [MOTION, NOW] -> came from seg-b; hero w7 moved from index 1 -> index 0
  assert.equal(rechunked[3].gridMode, 'off');
  assert.equal(rechunked[3].gridTemplate, 'brutalist_hud');
  assert.equal(rechunked[3].gridSeed, 777);
  assert.equal(rechunked[3].gridHeroWordIndex, 0);
});

test('preserveSegmentOverrides falls back to time-interval overlap when word IDs are regenerated', () => {
  const oldSegments = [
    {
      id: 'seg-1',
      start: 0.0,
      end: 1.5,
      text: 'ALPHA BETA GAMMA',
      gridMode: 'grid',
      gridTemplate: 'fullframe_takeover',
      gridSeed: 9001,
      gridHeroWordIndex: 1,
      words: [
        { word: 'ALPHA', start: 0.0, end: 0.5 },
        { word: 'BETA', start: 0.5, end: 1.0 },
        { word: 'GAMMA', start: 1.0, end: 1.5 }
      ]
    }
  ];

  const freshWords = extractAllWords(oldSegments, false);
  const freshChunked = chunkWordsIntoSegments(freshWords, 3, 1.0, false);
  const preserved = preserveSegmentOverrides(freshChunked, oldSegments);

  assert.equal(preserved.length, 1);
  assert.equal(preserved[0].gridMode, 'grid');
  assert.equal(preserved[0].gridTemplate, 'fullframe_takeover');
  assert.equal(preserved[0].gridSeed, 9001);
  assert.equal(preserved[0].gridHeroWordIndex, 1);
});
