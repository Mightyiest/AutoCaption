import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatSrtTimestamp,
  formatVttTimestamp,
  generateSrt,
  generateVtt
} from './subtitleExporter.js';

test('timestamps format with millisecond carry safety', () => {
  assert.equal(formatSrtTimestamp(0), '00:00:00,000');
  assert.equal(formatSrtTimestamp(-5), '00:00:00,000');
  assert.equal(formatSrtTimestamp(59.9999), '00:01:00,000');
  assert.equal(formatVttTimestamp(3661.25), '01:01:01.250');
});

test('generateSrt and generateVtt honor edited words and clamp to trimmed duration', () => {
  const segments = [
    {
      id: 's1',
      start: 0.0,
      end: 1.2,
      text: 'stale text',
      words: [
        { id: 'w1', word: 'Edited', start: 0.1, end: 0.5 },
        { id: 'w2', word: 'Caption', start: 0.5, end: 1.1 }
      ]
    },
    {
      id: 's2',
      start: 1.5,
      end: 3.5,
      text: 'Trimmed cue',
      words: [
        { id: 'w3', word: 'Trimmed', start: 1.5, end: 2.2 },
        { id: 'w4', word: 'cue', start: 2.2, end: 3.5 }
      ]
    },
    {
      id: 's3',
      start: 4.0,
      end: 5.0,
      text: 'Past trim end',
      words: [{ id: 'w5', word: 'Drop', start: 4.0, end: 5.0 }]
    }
  ];

  const srt = generateSrt(segments, { maxDuration: 2.8 });
  assert.match(srt, /^1\n00:00:00,100 --> 00:00:01,100\nEdited Caption\n\n2\n00:00:01,500 --> 00:00:02,800\nTrimmed cue\n$/);
  assert.doesNotMatch(srt, /Drop/);

  const vtt = generateVtt(segments, { maxDuration: 2.8, textTransform: 'uppercase' });
  assert.match(vtt, /^WEBVTT\n\n00:00:00\.100 --> 00:00:01\.100\nEDITED CAPTION\n\n00:00:01\.500 --> 00:00:02\.800\nTRIMMED CUE\n$/);

  assert.equal(generateSrt([]), '');
  assert.equal(generateVtt([]), 'WEBVTT\n');

  // WebVTT cue text must escape '-->' so it never corrupts cue timing parsers
  const arrowSegs = [
    { id: 's-arrow', start: 0.0, end: 1.0, text: 'A --> B', words: [{ id: 'w1', word: 'A', start: 0.0, end: 0.3 }, { id: 'w2', word: '-->', start: 0.3, end: 0.6 }, { id: 'w3', word: 'B', start: 0.6, end: 1.0 }] }
  ];
  const vttArrow = generateVtt(arrowSegs);
  assert.match(vttArrow, /A --&gt; B/);
});
