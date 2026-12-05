import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MOTION_DIRECTION_SCHEMA_VERSION,
  ALLOWED_BEAT_MODES,
  ALLOWED_TIER2_LAYERS,
  sanitizeMotionDirection,
  createDemoMotionDirection
} from './motionDirectionSanitizer.js';

test('Round-3 demo reels round-trip cleanly through sanitizeMotionDirection', () => {
  for (const reelId of ['editorial_hook', 'kinetic_slides', 'quiet_luxury_reel']) {
    const demo = createDemoMotionDirection(reelId);
    assert.equal(demo.schemaVersion, MOTION_DIRECTION_SCHEMA_VERSION);
    assert.equal(demo.beats.length, 4);

    const roundTripped = sanitizeMotionDirection(JSON.parse(JSON.stringify(demo)));
    assert.deepEqual(roundTripped, demo);

    for (const beat of roundTripped.beats) {
      assert.ok(ALLOWED_BEAT_MODES.includes(beat.mode));
    }
  }

  // Verify editorial_hook transparent overlay modes vs opaque slide modes
  const hook = createDemoMotionDirection('editorial_hook');
  assert.equal(hook.beats[0].mode, 'editorial_cluster');
  assert.equal(hook.beats[0].bgOpacity, 0);
  assert.equal(hook.beats[0].lines[1].font, 'UnifrakturMaguntia');

  const slides = createDemoMotionDirection('kinetic_slides');
  assert.equal(slides.chrome.type, 'slide_dots');
  assert.equal(slides.beats[3].bgOpacity, 1);

  const luxury = createDemoMotionDirection('quiet_luxury_reel');
  assert.equal(luxury.tier2Enabled, true);
  assert.equal(luxury.beats[3].tier2.layerType, 'concentric_ring');
  assert.ok(ALLOWED_TIER2_LAYERS.includes(luxury.beats[3].tier2.layerType));
});

test('sanitizeMotionDirection strips/rejects unsafe Tier-2 and script payloads', () => {
  const malicious = {
    schemaVersion: MOTION_DIRECTION_SCHEMA_VERSION,
    prompt: '<script>alert(1)</script>',
    beats: [
      {
        id: 'bad-1',
        start: 0,
        end: 2,
        mode: 'custom_scene',
        sfx: ['whoosh', 'rm -rf', 'pop'],
        tier2: {
          layerType: 'concentric_ring',
          code: 'eval("process.exit(1)")',
          params: {
            ringText: 'SAFE RING',
            radiusRef: 99999,
            speed: 99,
            accentColor: 'red; background:url(javascript:alert(1))'
          }
        }
      },
      {
        id: 'bad-2',
        start: 2,
        end: 4,
        mode: 'custom_scene',
        tier2: {
          layerType: 'arbitrary_js_eval',
          params: { fn: '() => alert(1)' }
        }
      }
    ]
  };

  // Non-strict mode strips unsafe fields and clamps Tier-2 params
  const cleaned = sanitizeMotionDirection(malicious);
  assert.equal(cleaned.prompt, '');
  assert.deepEqual(cleaned.beats[0].sfx, ['whoosh', 'pop']);
  assert.equal(cleaned.beats[0].tier2, undefined);
  assert.equal(cleaned.beats[0].mode, 'editorial_cluster');
  assert.equal(cleaned.beats[1].tier2, undefined);
  assert.equal(cleaned.beats[1].mode, 'editorial_cluster');

  // Strict mode throws on forbidden script payloads
  assert.throws(() => sanitizeMotionDirection(malicious, { strict: true }));

  // Valid Tier-2 params get safely clamped
  const validTier2 = sanitizeMotionDirection({
    beats: [
      {
        id: 't2-ok',
        start: 0,
        end: 2,
        mode: 'custom_scene',
        tier2: {
          layerType: 'concentric_ring',
          params: { radiusRef: 5000, speed: -50, opacity: 4, accentColor: '#FF4422' }
        }
      }
    ]
  });
  assert.equal(validTier2.beats[0].mode, 'custom_scene');
  assert.equal(validTier2.beats[0].tier2.layerType, 'concentric_ring');
  assert.equal(validTier2.beats[0].tier2.params.radiusRef, 900);
  assert.equal(validTier2.beats[0].tier2.params.speed, -4);
  assert.equal(validTier2.beats[0].tier2.params.opacity, 1);
});

test('sanitizeMotionDirection normalizes out-of-order and overlapping beat timestamps monotonically', () => {
  const messy = {
    beats: [
      { id: 'late', start: 3.0, end: 5.0, mode: 'minimal_story' },
      { id: 'early', start: 0.0, end: 2.0, mode: 'editorial_cluster' },
      { id: 'overlap', start: 1.2, end: 2.5, mode: 'accent_punch' }
    ]
  };

  const norm = sanitizeMotionDirection(messy, { duration: 4.5 });
  assert.equal(norm.beats.length, 3);
  assert.equal(norm.beats[0].id, 'early');
  assert.equal(norm.beats[1].id, 'overlap');
  assert.equal(norm.beats[2].id, 'late');

  for (let i = 0; i < norm.beats.length; i++) {
    assert.ok(norm.beats[i].end > norm.beats[i].start);
    assert.ok(norm.beats[i].end <= 4.5);
    if (i > 0) {
      assert.ok(norm.beats[i].start >= norm.beats[i - 1].end);
    }
  }
});

test('createDemoMotionDirection scales beats to custom duration and binds segmentIds', () => {
  const segs = [
    { id: 'seg-10', start: 0, end: 3.75, text: 'First' },
    { id: 'seg-20', start: 3.75, end: 15.0, text: 'Second' }
  ];
  const scaled = createDemoMotionDirection('editorial_hook', segs, 15.0);
  assert.equal(scaled.duration, 15);
  assert.equal(scaled.beats[0].start, 0);
  assert.equal(scaled.beats[3].end, 15);
  assert.equal(scaled.beats[0].segmentId, 'seg-10');
  assert.equal(scaled.beats[1].segmentId, 'seg-20');
});

test('sanitizeMotionDirection resolves role->font defaults, auto-stacks omitted yOffsets, and preserves percent anchors', () => {
  const md = sanitizeMotionDirection({
    beats: [
      {
        id: 'b1',
        start: 0,
        end: 2,
        mode: 'editorial_cluster',
        anchorXPercent: 50,
        anchorYPercent: 62,
        align: 'center',
        lines: [
          { text: 'If the', role: 'quiet', size: 34 },
          { text: 'Angels', role: 'blackletter', size: 92 },
          { text: 'spoke in serif', role: 'serif', size: 44 }
        ]
      }
    ]
  });

  const b = md.beats[0];
  assert.equal(b.anchorXPercent, 50);
  assert.equal(b.anchorYPercent, 62);
  assert.equal(b.align, 'center');
  assert.equal(b.lines[0].font, 'Inter');
  assert.equal(b.lines[1].font, 'UnifrakturMaguntia');
  assert.equal(b.lines[1].glow, true);
  assert.equal(b.lines[2].font, 'Playfair Display');
  assert.equal(b.lines[0].yOffset, 0);
  assert.ok(b.lines[1].yOffset > b.lines[0].yOffset);
  assert.ok(b.lines[2].yOffset > b.lines[1].yOffset);
});
