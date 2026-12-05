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
  assert.ok(PRESETS.length >= 18);
  assert.equal(PRESETS[0].id, 'default');
  assert.equal(DEFAULT_STYLE.fontFamily, 'Montserrat');
  assert.equal(DEFAULT_STYLE.layoutMode, 'standard');

  const hormozi = getPresetById('hormozi');
  assert.equal(hormozi.id, 'hormozi');
  assert.equal(hormozi.style.activeColor, '#FFE600');

  // Legacy alias check
  const beast = getPresetById('beast');
  assert.equal(beast.id, 'mrbeast');

  // v3 Dynamic Grid & v4 AI Motion Director presets
  const gridPresetIds = [
    'grid_bento_editorial',
    'grid_kinetic_collage',
    'grid_brutalist_hud',
    'grid_fullframe_takeover'
  ];
  for (const id of gridPresetIds) {
    const p = getPresetById(id);
    assert.equal(p.id, id);
    assert.equal(p.style.layoutMode, 'dynamic_grid');
  }

  const aiPreset = getPresetById('ai_motion_director');
  assert.equal(aiPreset.id, 'ai_motion_director');
  assert.equal(aiPreset.style.layoutMode, 'ai_director');
  assert.equal(aiPreset.style.gridHeroFont, 'UnifrakturMaguntia');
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

test('sanitizeStyle clamps boundary values safely including 1..8 maxWordsPerSegment and Dynamic Grid / AI Director fields', () => {
  const s = sanitizeStyle({
    fontSize: 999,
    positionY: -50,
    maxWordsPerSegment: 99,
    inactiveOpacity: 2,
    layoutMode: 'ai_director',
    gridTemplate: 'unknown_tpl',
    gridChoreography: 'spotlight',
    gridEasing: 'invalid',
    gridTransitionStyle: 'chromatic_snap',
    gridFontPack: 'human_craft',
    gridPrimaryFont: '  ',
    gridSurfaceOpacity: 150,
    gridTileRadius: -10,
    gridTileGap: 999,
    gridBackdropDim: 120,
    gridSeed: 0
  });
  assert.equal(s.fontSize, 120);
  assert.equal(s.positionY, 5);
  assert.equal(s.maxWordsPerSegment, 8);
  assert.equal(s.inactiveOpacity, 15);
  assert.equal(s.layoutMode, 'ai_director');
  assert.equal(s.gridTemplate, DEFAULT_STYLE.gridTemplate);
  assert.equal(s.gridChoreography, 'spotlight');
  assert.equal(s.gridEasing, DEFAULT_STYLE.gridEasing);
  assert.equal(s.gridTransitionStyle, 'chromatic_snap');
  assert.equal(s.gridFontPack, 'human_craft');
  assert.equal(s.gridPrimaryFont, DEFAULT_STYLE.gridPrimaryFont);
  assert.equal(s.gridSurfaceOpacity, 100);
  assert.equal(s.gridTileRadius, 0);
  assert.equal(s.gridTileGap, 48);
  assert.equal(s.gridBackdropDim, 90);
  assert.equal(s.gridSeed, 1);

  const badLayout = sanitizeStyle({ layoutMode: 'bogus_mode' });
  assert.equal(badLayout.layoutMode, 'standard');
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
