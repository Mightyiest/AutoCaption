import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mulberry32,
  measureWithTracking,
  fitTextSize,
  computeDynamicGridStageBounds,
  computeGridBlueprint,
  classifyGridWords,
  GRID_TEMPLATES
} from './dynamicGridLayout.js';

function createMockMeasureCtx({ descentMode = 'normal' } = {}) {
  const ctx = {
    font: '800 32px "Bebas Neue"',
    textBaseline: 'middle',
    measureText(text) {
      const m = String(this.font).match(/(\d+(?:\.\d+)?)px/);
      const size = m ? parseFloat(m[1]) : 32;
      const str = String(text || '');
      const width = str.length * size * 0.46;
      const ascent = size * 0.72;
      let descent = size * 0.14;
      if (descentMode === 'zero') descent = 0;
      if (descentMode === 'nan') descent = Number.NaN;
      if (descentMode === 'undefined') descent = undefined;
      return {
        width,
        actualBoundingBoxAscent: ascent,
        actualBoundingBoxDescent: descent
      };
    }
  };
  return ctx;
}

function makeSegment(wordCount, heroIdx = -1) {
  const sampleWords = ['STOP', 'MAKING', 'BORING', 'videos', 'TODAY', 'WITH', 'BETTER', 'HOOKS'];
  const words = Array.from({ length: wordCount }, (_, i) => ({
    id: `w-${i}`,
    text: sampleWords[i % sampleWords.length],
    start: 0.1 + i * 0.3,
    end: 0.4 + i * 0.3
  }));
  return {
    id: `seg-${wordCount}-${heroIdx}`,
    start: 0.0,
    end: 0.5 + wordCount * 0.3,
    gridHeroWordIndex: heroIdx >= 0 && heroIdx < wordCount ? heroIdx : undefined,
    words
  };
}

function boxesOverlap(a, b, eps = 0.5) {
  return (
    a.x < b.x + b.w - eps &&
    a.x + a.w > b.x + eps &&
    a.y < b.y + b.h - eps &&
    a.y + a.h > b.y + eps
  );
}

function isReadingOrderValid(tiles) {
  // For every pair i < j:
  // tile[j] must never be strictly above tile[i], and if sharing the same vertical row band,
  // tile[j] must be to the right of tile[i] (except the explicit left-column stack [i/j] beside tall right tile [k]).
  for (let i = 0; i < tiles.length; i++) {
    for (let j = i + 1; j < tiles.length; j++) {
      const a = tiles[i];
      const b = tiles[j];
      if (b.y + b.h <= a.y + 1.5) return false;
      const sameRowBand = Math.abs(a.y - b.y) < Math.min(a.h, b.h) * 0.35;
      if (sameRowBand && b.x < a.x - 1.5) return false;
    }
  }
  return true;
}

test('mulberry32 produces deterministic identical sequences for the same seed', () => {
  const r1 = mulberry32(42);
  const r2 = mulberry32(42);
  const r3 = mulberry32(99);
  const seq1 = Array.from({ length: 10 }, () => r1());
  const seq2 = Array.from({ length: 10 }, () => r2());
  const seq3 = Array.from({ length: 10 }, () => r3());
  assert.deepEqual(seq1, seq2);
  assert.notDeepEqual(seq1, seq3);
  for (const v of seq1) {
    assert.ok(v >= 0 && v < 1);
  }
});

test('measureWithTracking enforces alphabetic baseline and handles zero/non-finite descent safely', () => {
  const zeroCtx = createMockMeasureCtx({ descentMode: 'zero' });
  const mz = measureWithTracking(zeroCtx, 'BORING', 2, 48);
  assert.equal(zeroCtx.textBaseline, 'alphabetic');
  assert.equal(mz.descent, 0);
  assert.ok(Number.isFinite(mz.height) && mz.height > 0);
  assert.ok(mz.width > 0);

  const nanCtx = createMockMeasureCtx({ descentMode: 'nan' });
  const mn = measureWithTracking(nanCtx, 'BORING', 2, 48);
  assert.equal(mn.descent, 48 * 0.12);

  const undefCtx = createMockMeasureCtx({ descentMode: 'undefined' });
  const mu = measureWithTracking(undefCtx, 'videos', 0, 40);
  assert.equal(mu.descent, 40 * 0.12);
});

test('14-step fitTextSize guarantees text fits inside bounding rect without clipping', () => {
  const ctx = createMockMeasureCtx();
  const size = fitTextSize(ctx, 'LONGHEADLINE', 'hero', 'swiss_editorial', 240, 120, 180, 12, 0.03);
  ctx.font = `800 ${size}px "Bebas Neue"`;
  const m = measureWithTracking(ctx, 'LONGHEADLINE', size * 0.03, size);
  assert.ok(m.width <= 240.01, `width ${m.width} exceeded 240`);
  assert.ok(m.height <= 120.01, `height ${m.height} exceeded 120`);
  assert.ok(size >= 12 && size <= 180);
});

test('computeDynamicGridStageBounds scales cleanly across 9:16, 4:5, 1:1, and 16:9', () => {
  const aspects = [
    { width: 1080, height: 1920, name: '9:16' },
    { width: 1080, height: 1350, name: '4:5' },
    { width: 1080, height: 1080, name: '1:1' },
    { width: 1920, height: 1080, name: '16:9' }
  ];
  for (const dim of aspects) {
    for (const tpl of GRID_TEMPLATES) {
      const bounds = computeDynamicGridStageBounds({
        style: { gridTemplate: tpl, positionX: 50, positionY: 58 },
        canvasSize: dim
      });
      assert.equal(bounds.scaleFactor, dim.height / 1920);
      assert.ok(bounds.x >= 0 && bounds.y >= 0, `${dim.name} ${tpl} negative origin`);
      assert.ok(bounds.x + bounds.w <= dim.width + 0.5, `${dim.name} ${tpl} overflow X`);
      assert.ok(bounds.y + bounds.h <= dim.height + 0.5, `${dim.name} ${tpl} overflow Y`);
    }
  }
});

test('blueprint sweep: 1..8 words x 4 templates x 25 seeds x 4 aspect ratios has zero overlap and valid reading order', () => {
  const aspects = [
    { width: 1080, height: 1920 },
    { width: 1080, height: 1350 },
    { width: 1080, height: 1080 },
    { width: 1920, height: 1080 }
  ];

  for (const canvasSize of aspects) {
    const sf = canvasSize.height / 1920;
    for (const template of GRID_TEMPLATES) {
      for (let wordCount = 1; wordCount <= 8; wordCount++) {
        for (let seed = 1; seed <= 25; seed++) {
          const heroOverride = wordCount >= 3 && seed % 2 === 0 ? 1 : -1;
          const seg = makeSegment(wordCount, heroOverride);
          const bp = computeGridBlueprint({
            template,
            segment: seg,
            seed,
            style: { gridTemplate: template, positionX: 50, positionY: 58 },
            canvasSize
          });

          assert.equal(bp.tiles.length, wordCount, `Expected ${wordCount} tiles for ${template} seed=${seed}`);
          for (let i = 0; i < bp.tiles.length; i++) {
            const t = bp.tiles[i];
            assert.ok(t && Number.isFinite(t.x) && Number.isFinite(t.y) && Number.isFinite(t.w) && Number.isFinite(t.h));
            assert.ok(t.w > 10 && t.h > 10, `Tile ${i} collapsed in ${template} n=${wordCount}`);
            assert.ok(t.x >= -0.5 && t.x + t.w <= canvasSize.width + 0.5, `Tile ${i} out of X bounds`);
            assert.ok(t.y >= -0.5 && t.y + t.h <= canvasSize.height + 0.5, `Tile ${i} out of Y bounds`);
            for (let j = i + 1; j < bp.tiles.length; j++) {
              assert.equal(
                boxesOverlap(t, bp.tiles[j]),
                false,
                `Overlap between tile ${i} and ${j} in ${template} n=${wordCount} seed=${seed} ${canvasSize.width}x${canvasSize.height}`
              );
            }
          }

          assert.equal(
            isReadingOrderValid(bp.tiles),
            true,
            `Reading order violated in ${template} n=${wordCount} seed=${seed} ${canvasSize.width}x${canvasSize.height}`
          );

          // Zero-orphan & tight-gap invariant for kinetic_collage
          if (template === 'kinetic_collage' && wordCount >= 2) {
            const sortedByY = [...bp.tiles].sort((a, b) => a.y - b.y);
            for (let r = 1; r < sortedByY.length; r++) {
              const prev = sortedByY[r - 1];
              const curr = sortedByY[r];
              const gapY = curr.y - (prev.y + prev.h);
              if (gapY > 0) {
                assert.ok(
                  gapY <= 36 * sf + 1,
                  `Excessive vertical void (${gapY}px) in kinetic_collage n=${wordCount} seed=${seed}`
                );
              }
            }
          }
        }
      }
    }
  }
});

test('classifyGridWords respects gridHeroWordIndex override', () => {
  const words = [
    { text: 'STOP' },
    { text: 'MAKING' },
    { text: 'BORING' },
    { text: 'videos' },
    { text: 'TODAY' }
  ];
  const classified = classifyGridWords(words, 1);
  assert.equal(classified[1].role, 'hero');
  const classifiedDefault = classifyGridWords(words, -1);
  assert.ok(classifiedDefault.some((w) => w.role === 'hero'));
});
