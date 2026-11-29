import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSortedSegments,
  findActiveSegmentId,
  findVisibleSegmentRange,
  findActiveWordId,
  getActiveSegmentAndWord,
  formatTimecode
} from './animator.js';
import {
  getFitPixelsPerSecond,
  getPixelsPerSecond,
  calculateVisibleRulerTicks
} from './timelineGeometry.js';
import {
  resolveBackendWaveformUrl,
  generateSyntheticPeaks
} from './audioWaveformExtractor.js';

function buildLargeSortedSegments(count = 3000) {
  const segs = [];
  for (let i = 0; i < count; i++) {
    const start = i * 0.8 + 0.1;
    const end = start + 0.55; // 0.25s silence gap between every segment
    segs.push({
      id: `seg-${i}`,
      start,
      end,
      text: `Segment ${i}`,
      words: [
        { id: `w-${i}-0`, word: 'Hello', start, end: start + 0.25 },
        { id: `w-${i}-1`, word: `${i}`, start: start + 0.28, end }
      ]
    });
  }
  return segs;
}

test('isSortedSegments caches sortedness and detects unsorted or overlapping-nested arrays', () => {
  const sorted = buildLargeSortedSegments(500);
  assert.equal(isSortedSegments(sorted), true);
  assert.equal(isSortedSegments(sorted), true); // WeakMap hit

  const unsorted = [
    { id: 'a', start: 5.0, end: 6.0 },
    { id: 'b', start: 1.0, end: 2.0 }
  ];
  assert.equal(isSortedSegments(unsorted), false);

  const nestedOverlap = [
    { id: 'outer', start: 0.0, end: 10.0 },
    { id: 'inner', start: 2.0, end: 4.0 }
  ];
  assert.equal(isSortedSegments(nestedOverlap), false);
});

test('findActiveSegmentId handles hits, silence gaps without O(N) scans, and unsorted fallback', () => {
  const segs = buildLargeSortedSegments(3000);

  // Hit near beginning, middle, and end
  assert.equal(findActiveSegmentId(segs, 0.2), 'seg-0');
  assert.equal(findActiveSegmentId(segs, 1500 * 0.8 + 0.3), 'seg-1500');
  assert.equal(findActiveSegmentId(segs, 2999 * 0.8 + 0.4), 'seg-2999');

  // Silence gaps return null cleanly
  assert.equal(findActiveSegmentId(segs, 0.01), null);
  assert.equal(findActiveSegmentId(segs, 1500 * 0.8 + 0.72), null);
  assert.equal(findActiveSegmentId(segs, 99999), null);

  // Verify O(log N) performance across 10,000 silence-gap lookups on 3,000 segments
  const t0 = performance.now();
  for (let i = 0; i < 10000; i++) {
    const gapTime = (i % 2999) * 0.8 + 0.72;
    assert.equal(findActiveSegmentId(segs, gapTime), null);
  }
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 150, `Expected <150ms for 10,000 silence-gap lookups, got ${elapsedMs.toFixed(1)}ms`);

  // Unsorted fallback still finds matching segment
  const unsorted = [
    { id: 'late', start: 10.0, end: 12.0 },
    { id: 'early', start: 1.0, end: 3.0 }
  ];
  assert.equal(findActiveSegmentId(unsorted, 2.0), 'early');
  assert.equal(findActiveSegmentId(unsorted, 11.0), 'late');
});

test('findVisibleSegmentRange slices visible viewport in O(log N)', () => {
  const segs = buildLargeSortedSegments(3000);
  const { startIdx, endIdx } = findVisibleSegmentRange(segs, 800.0, 810.0);
  assert.ok(startIdx >= 998 && startIdx <= 1001);
  assert.ok(endIdx >= 1011 && endIdx <= 1014);
  assert.ok(endIdx - startIdx < 20);

  // Completely out of range
  const emptyAfter = findVisibleSegmentRange(segs, 50000, 50100);
  assert.ok(emptyAfter.endIdx < emptyAfter.startIdx);
});

test('findActiveWordId & getActiveSegmentAndWord resolve word-level timing accurately', () => {
  const segs = buildLargeSortedSegments(10);
  assert.equal(findActiveWordId(segs[2].words, segs[2].start + 0.1), 'w-2-0');
  assert.equal(findActiveWordId(segs[2].words, segs[2].start + 0.4), 'w-2-1');
  assert.equal(findActiveWordId(segs[2].words, 999), null);

  const res = getActiveSegmentAndWord(segs, segs[2].start + 0.26); // micro-gap between word 0 and word 1
  assert.equal(res.activeSegment.id, 'seg-2');
  assert.equal(res.activeWord.id, 'w-2-0');
  assert.equal(formatTimecode(2224.25), '37:04.25');
});

test('timelineGeometry supports 37-minute zoom fit and O(visible) ruler ticks', () => {
  const duration = 2224.25;
  const fitPps = getFitPixelsPerSecond(duration, 1000);
  assert.ok(fitPps < 1.0 && fitPps > 0.3, `Expected fitPps ~0.43, got ${fitPps}`);

  const pps = getPixelsPerSecond({ duration, viewportWidth: 1000, zoom: 1.0 });
  assert.ok(pps >= 60);

  // At high zoom (pps=1200) on a 37m video, windowed ticks only generate ~15-30 items
  const { ticks, step } = calculateVisibleRulerTicks(duration, 1200, 1000.0, 1001.5);
  assert.equal(step, 0.1);
  assert.ok(ticks.length > 5 && ticks.length < 30, `Expected windowed tick count, got ${ticks.length}`);

  // At Fit zoom (pps=0.43), step adapts to multi-minute intervals
  const fitTicks = calculateVisibleRulerTicks(duration, fitPps, 0, duration);
  assert.ok(fitTicks.step >= 120, `Expected multi-minute step at Fit zoom, got ${fitTicks.step}`);
  assert.ok(fitTicks.ticks.length <= 25);
});

test('audioWaveformExtractor resolves backend waveform URLs and caps synthetic peaks', () => {
  const streamUrl = 'http://127.0.0.1:8000/api/media/stream?path=C%3A%5Cvideos%5Cvideo_hevc_1.mp4';
  const resolvedStream = resolveBackendWaveformUrl({ url: streamUrl, bins: 4000 });
  assert.equal(
    resolvedStream,
    'http://127.0.0.1:8000/api/media/waveform?path=C%3A%5Cvideos%5Cvideo_hevc_1.mp4&bins=4000'
  );

  const uploadUrl = 'http://127.0.0.1:8000/static/uploads/abc123.mp4';
  const resolvedUpload = resolveBackendWaveformUrl({ url: uploadUrl, bins: 4000 });
  assert.equal(
    resolvedUpload,
    'http://127.0.0.1:8000/api/media/waveform?filename=abc123.mp4&bins=4000'
  );

  const blobUrl = 'blob:http://localhost:5173/12345';
  assert.equal(resolveBackendWaveformUrl({ url: blobUrl }), null);

  // 37-minute synthetic peaks are capped cleanly to <= 8000 samples
  const synthetic = generateSyntheticPeaks(2224.25, buildLargeSortedSegments(100), 80);
  assert.ok(synthetic instanceof Float32Array);
  assert.ok(synthetic.length <= 8000 && synthetic.length >= 1000);
});
