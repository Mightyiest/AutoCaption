import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_STYLE,
  PRESETS,
  sanitizeStyle,
  registerCustomPresets,
  getAllPresets,
  getPresetById
} from './presets.js';

test('built-in presets load from shared builtinPresets.json and sanitize cleanly', () => {
  assert.ok(Array.isArray(PRESETS));
  assert.ok(PRESETS.length >= 14);
  assert.equal(PRESETS[0].id, 'default');
  assert.equal(DEFAULT_STYLE.fontFamily, 'Montserrat');

  const hormozi = getPresetById('hormozi');
  assert.equal(hormozi.id, 'hormozi');
  assert.equal(hormozi.style.activeColor, '#FFE600');

  // Legacy alias check
  const beast = getPresetById('beast');
  assert.equal(beast.id, 'mrbeast');
});

test('custom preset registry integrates with getAllPresets and getPresetById (by id and name)', () => {
  const custom = [
    {
      id: 'custom_alphabet_soup',
      name: 'Alphabet Soup Viral',
      badge: 'ADOBE',
      style: {
        fontFamily: 'Alphabet Soup',
        fontSize: 46,
        wordSpacing: 12,
        letterSpacing: 1.5,
        positionY: 70,
        backgroundEnabled: true,
        backgroundColor: 'rgba(15, 23, 42, 0.8)'
      }
    }
  ];

  registerCustomPresets(custom);
  const all = getAllPresets();
  assert.equal(all[0].id, 'custom_alphabet_soup');
  assert.equal(all[0].isCustom, true);
  assert.equal(all[0].style.fontFamily, 'Alphabet Soup');
  assert.equal(all[0].style.backgroundColor, '#0F172A');
  assert.equal(all[0].style.backgroundOpacity, 80);

  const byId = getPresetById('custom_alphabet_soup');
  assert.equal(byId.name, 'Alphabet Soup Viral');

  const byName = getPresetById('alphabet soup viral');
  assert.equal(byName.id, 'custom_alphabet_soup');

  // Reset registry cleanly
  registerCustomPresets([]);
});

test('sanitizeStyle clamps boundary values safely', () => {
  const s = sanitizeStyle({
    fontSize: 999,
    positionY: -50,
    maxWordsPerSegment: 99,
    inactiveOpacity: 2
  });
  assert.equal(s.fontSize, 120);
  assert.equal(s.positionY, 5);
  assert.equal(s.maxWordsPerSegment, 6);
  assert.equal(s.inactiveOpacity, 15);
});

test('sanitizeStyle resists NaN strings and whitespace-only fontFamily, and caps custom badge length', () => {
  const s = sanitizeStyle({
    fontFamily: '   ',
    fontSize: 'not-a-number',
    wordSpacing: '',
    letterSpacing: NaN,
    positionY: undefined,
    emphasisScale: 'bad'
  });
  assert.equal(s.fontFamily, DEFAULT_STYLE.fontFamily);
  assert.equal(s.fontSize, DEFAULT_STYLE.fontSize);
  assert.equal(s.wordSpacing, DEFAULT_STYLE.wordSpacing);
  assert.equal(s.letterSpacing, DEFAULT_STYLE.letterSpacing);
  assert.equal(s.positionY, DEFAULT_STYLE.positionY);
  assert.equal(s.emphasisScale, DEFAULT_STYLE.emphasisScale);

  const custom = registerCustomPresets([
    {
      id: 'custom_long_badge',
      name: '  Trimmed Name  ',
      badge: 'SUPER_LONG_CUSTOM_BADGE_LABEL',
      style: { fontFamily: 'Alphabet Soup' }
    }
  ]);
  assert.equal(custom[0].name, 'Trimmed Name');
  assert.equal(custom[0].badge.length, 16);
  registerCustomPresets([]);
});
