import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCleanupRulesToSegments } from './cleanupRules.js';

const sampleSegments = () => [
  {
    id: 'seg-1',
    start: 0.0,
    end: 1.5,
    text: 'Um hello auto caption',
    words: [
      { id: 'w1', word: 'Um', start: 0.0, end: 0.3 },
      { id: 'w2', word: 'hello', start: 0.3, end: 0.7 },
      { id: 'w3', word: 'auto', start: 0.7, end: 1.1 },
      { id: 'w4', word: 'caption', start: 1.1, end: 1.5 }
    ]
  },
  {
    id: 'seg-2',
    start: 1.6,
    end: 3.0,
    text: 'world, thanks guys.',
    words: [
      { id: 'w5', word: 'world,', start: 1.6, end: 2.0 },
      { id: 'w6', word: 'thanks', start: 2.0, end: 2.5 },
      { id: 'w7', word: 'guys.', start: 2.5, end: 3.0 }
    ]
  }
];

test('cleanup rules remove filler words, end words, and auto-replace phrases preserving punctuation & timings', () => {
  const rules = [
    { id: 'r1', type: 'remove', pattern: 'um', matchMode: 'word', position: 'start', enabled: true },
    { id: 'r2', type: 'replace', pattern: 'auto caption', replacement: 'AutoCaption', matchMode: 'word', position: 'any', enabled: true },
    { id: 'r3', type: 'remove', pattern: 'guys', matchMode: 'word', position: 'end', enabled: true },
    { id: 'r4', type: 'replace', pattern: 'world', replacement: 'everyone', matchMode: 'word', position: 'any', enabled: true }
  ];

  const { segments, stats } = applyCleanupRulesToSegments(sampleSegments(), rules);
  assert.equal(segments.length, 2);
  assert.equal(segments[0].text, 'hello AutoCaption');
  assert.equal(segments[0].start, 0.3);
  assert.equal(segments[0].end, 1.5);
  assert.equal(segments[1].text, 'everyone, thanks');
  assert.equal(segments[1].end, 2.5);
  assert.equal(stats.removedWords, 2);
  assert.equal(stats.replacedWords, 3);
  assert.equal(stats.rulesApplied, 4);
});

test('cleanup rules support 1-to-N replacement, disabled rules, empty segments, and invalid regex safely', () => {
  const emptyRes = applyCleanupRulesToSegments([], [{ type: 'remove', pattern: 'test', enabled: true }]);
  assert.deepEqual(emptyRes.segments, []);

  const segs = [
    {
      id: 's1',
      start: 0.0,
      end: 1.0,
      text: 'gonna.',
      words: [{ id: 'w1', word: 'gonna.', start: 0.0, end: 1.0 }]
    }
  ];

  const rules = [
    { id: 'bad-rx', type: 'remove', pattern: '[invalid(', matchMode: 'regex', enabled: true },
    { id: 'disabled', type: 'remove', pattern: 'gonna', enabled: false },
    { id: 'expand', type: 'replace', pattern: 'gonna', replacement: 'going to', matchMode: 'word', enabled: true }
  ];

  const { segments } = applyCleanupRulesToSegments(segs, rules);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].text, 'going to.');
  assert.equal(segments[0].words.length, 2);
  assert.equal(segments[0].words[0].word, 'going');
  assert.equal(segments[0].words[1].word, 'to.');
  assert.equal(segments[0].words[0].start, 0.0);
  assert.equal(segments[0].words[1].end, 1.0);
});

test('cleanup rules clear orphaned segment emoji when the emoji-bearing word is removed', () => {
  const segs = [
    {
      id: 's-emoji',
      start: 0.0,
      end: 1.0,
      text: 'Hello fire',
      emoji: '🔥',
      words: [
        { id: 'w1', word: 'Hello', start: 0.0, end: 0.5 },
        { id: 'w2', word: 'fire', start: 0.5, end: 1.0, emoji: '🔥' }
      ]
    }
  ];
  const { segments } = applyCleanupRulesToSegments(segs, [
    { id: 'rm-fire', type: 'remove', pattern: 'fire', matchMode: 'word', position: 'any', enabled: true }
  ]);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].text, 'Hello');
  assert.equal(segments[0].emoji, null);
});
