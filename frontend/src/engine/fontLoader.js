/**
 * Font Preloader and Registry using browser FontFace API & document.fonts.
 * Connects Built-in Studio fonts, Adobe Creative Cloud Desktop fonts, and Windows PC fonts
 * so Canvas 2D measurement, live preview, and exports share identical glyphs.
 */

let backendBaseUrl = (typeof window !== 'undefined' && window.__AUTOCAPTION_API_BASE__)
  ? String(window.__AUTOCAPTION_API_BASE__).replace(/\/+$/, '')
  : 'http://127.0.0.1:8000';

export function getFontBackendUrl() {
  if (typeof window !== 'undefined' && window.__AUTOCAPTION_API_BASE__) {
    return String(window.__AUTOCAPTION_API_BASE__).replace(/\/+$/, '');
  }
  return backendBaseUrl;
}

export function setFontBackendUrl(url) {
  if (typeof url === 'string' && url.trim()) {
    backendBaseUrl = url.trim().replace(/\/+$/, '');
  }
}

export const BUILT_IN_FONTS = [
  {
    name: 'Montserrat',
    value: 'Montserrat',
    source: 'builtin',
    badge: 'BOLD SANS',
    sampleText: 'VIRAL HOOK',
    desc: 'Impactful geometric sans with strong readability',
    weights: ['400', '600', '700', '800', '900']
  },
  {
    name: 'Russo One',
    value: 'Russo One',
    source: 'builtin',
    badge: 'HEAVY PUNCH',
    sampleText: 'EXPLOSIVE HOOK',
    desc: 'Heavy geometric weight with ultra-high contrast',
    weights: ['400', '900']
  },
  {
    name: 'Bebas Neue',
    value: 'Bebas Neue',
    source: 'builtin',
    badge: 'CONDENSED',
    sampleText: 'CINEMATIC SHORT',
    desc: 'Tall vertical letterforms that maximize screen area',
    weights: ['400', '700', '900']
  },
  {
    name: 'Outfit',
    value: 'Outfit',
    source: 'builtin',
    badge: 'TECH SANS',
    sampleText: 'STUDIO PRO',
    desc: 'Clean rounded neo-grotesque typography',
    weights: ['400', '600', '700', '800', '900']
  },
  {
    name: 'Bangers',
    value: 'Bangers',
    source: 'builtin',
    badge: 'EXPRESSIVE',
    sampleText: 'STORY POP!',
    desc: 'Dynamic hand-drawn comic style',
    weights: ['400', '900']
  },
  {
    name: 'Plus Jakarta Sans',
    value: 'Plus Jakarta Sans',
    source: 'builtin',
    badge: 'GEOMETRIC',
    sampleText: 'PRO LUXURY',
    desc: 'Contemporary geometric sans with elegant proportions',
    weights: ['400', '600', '700', '800']
  },
  {
    name: 'Inter',
    value: 'Inter',
    source: 'builtin',
    badge: 'CLEAN',
    sampleText: 'NEUTRAL VOICE',
    desc: 'High-legibility interface typography',
    weights: ['400', '500', '600', '700', '800']
  },
  {
    name: 'UnifrakturMaguntia',
    value: 'UnifrakturMaguntia',
    source: 'builtin',
    badge: 'BLACKLETTER',
    sampleText: 'Angels',
    desc: 'Expressive gothic blackletter display typography',
    weights: ['400']
  },
  {
    name: 'Playfair Display',
    value: 'Playfair Display',
    source: 'builtin',
    badge: 'EDITORIAL SERIF',
    sampleText: 'Possibility',
    desc: 'High-contrast editorial serif with classic italic poise',
    weights: ['400', '700'],
    styles: ['normal', 'italic']
  },
  {
    name: 'JetBrains Mono',
    value: 'JetBrains Mono',
    source: 'builtin',
    badge: 'MONO HUD',
    sampleText: 'BAR 2/8',
    desc: 'Crisp technical monospace for indices and telemetry',
    weights: ['500', '700']
  }
];

export const FONT_PACKS = {
  swiss_editorial: {
    id: 'swiss_editorial',
    name: 'Swiss Editorial',
    primaryFont: 'Outfit',
    heroFont: 'Bebas Neue',
    editorialFont: 'Playfair Display',
    monoFont: 'JetBrains Mono',
    condensedUpper: true
  },
  viral_bold: {
    id: 'viral_bold',
    name: 'Viral Bold',
    primaryFont: 'Montserrat',
    heroFont: 'Outfit',
    editorialFont: 'Montserrat',
    monoFont: 'JetBrains Mono',
    condensedUpper: true
  },
  tech_brutalist: {
    id: 'tech_brutalist',
    name: 'Tech Brutalist',
    primaryFont: 'JetBrains Mono',
    heroFont: 'Bebas Neue',
    editorialFont: 'Playfair Display',
    monoFont: 'JetBrains Mono',
    condensedUpper: true
  },
  luxury_serif: {
    id: 'luxury_serif',
    name: 'Luxury Serif',
    primaryFont: 'Bebas Neue',
    heroFont: 'Playfair Display',
    editorialFont: 'Playfair Display',
    monoFont: 'JetBrains Mono',
    condensedUpper: false
  },
  human_craft: {
    id: 'human_craft',
    name: 'Human Craft',
    primaryFont: 'Inter',
    heroFont: 'UnifrakturMaguntia',
    editorialFont: 'Playfair Display',
    monoFont: 'JetBrains Mono',
    condensedUpper: false
  }
};

const BUILTIN_FONT_FILES = {
  montserrat: [
    { weight: '600', style: 'normal', file: 'Montserrat-SemiBold.ttf' },
    { weight: '700', style: 'normal', file: 'Montserrat-Bold.ttf' },
    { weight: '800', style: 'normal', file: 'Montserrat-ExtraBold.ttf' },
    { weight: '900', style: 'normal', file: 'Montserrat-Black.ttf' }
  ],
  inter: [
    { weight: '400', style: 'normal', file: 'Inter-Regular.ttf' },
    { weight: '500', style: 'normal', file: 'Inter-Medium.ttf' },
    { weight: '600', style: 'normal', file: 'Inter-SemiBold.ttf' },
    { weight: '700', style: 'normal', file: 'Inter-Bold.ttf' },
    { weight: '800', style: 'normal', file: 'Inter-ExtraBold.ttf' }
  ],
  'plus jakarta sans': [
    { weight: '600', style: 'normal', file: 'PlusJakartaSans-SemiBold.ttf' },
    { weight: '700', style: 'normal', file: 'PlusJakartaSans-Bold.ttf' },
    { weight: '800', style: 'normal', file: 'PlusJakartaSans-ExtraBold.ttf' }
  ],
  outfit: [
    { weight: '600', style: 'normal', file: 'Outfit-SemiBold.ttf' },
    { weight: '700', style: 'normal', file: 'Outfit-Bold.ttf' },
    { weight: '800', style: 'normal', file: 'Outfit-ExtraBold.ttf' }
  ],
  'russo one': [{ weight: '400 900', style: 'normal', file: 'RussoOne-Regular.ttf' }],
  'bebas neue': [{ weight: '400 900', style: 'normal', file: 'BebasNeue-Regular.ttf' }],
  bangers: [{ weight: '400 900', style: 'normal', file: 'Bangers-Regular.ttf' }],
  unifrakturmaguntia: [{ weight: '400 900', style: 'normal', file: 'UnifrakturMaguntia-Regular.ttf' }],
  'playfair display': [
    { weight: '400 600', style: 'normal', file: 'PlayfairDisplay-Regular.ttf' },
    { weight: '400 600', style: 'italic', file: 'PlayfairDisplay-Italic.ttf' },
    { weight: '700 900', style: 'normal', file: 'PlayfairDisplay-Bold.ttf' },
    { weight: '700 900', style: 'italic', file: 'PlayfairDisplay-BoldItalic.ttf' }
  ],
  'jetbrains mono': [
    { weight: '400 500', style: 'normal', file: 'JetBrainsMono-Medium.ttf' },
    { weight: '600 900', style: 'normal', file: 'JetBrainsMono-Bold.ttf' }
  ]
};

const EMBED_FONT_ALIASES = {
  unifrakturmaguntiaembed: 'UnifrakturMaguntia',
  playfairregularembed: 'Playfair Display',
  playfairitalicembed: 'Playfair Display',
  playfairboldembed: 'Playfair Display',
  playfairbolditalicembed: 'Playfair Display',
  montserratblackembed: 'Montserrat',
  intersemiembed: 'Inter',
  bebasneueembed: 'Bebas Neue',
  outfitextraboldembed: 'Outfit'
};

export function normalizeDirectorFontFamily(name = '') {
  const clean = String(name || '').replace(/["']/g, '').trim();
  if (!clean) return 'Montserrat';
  const mapped = EMBED_FONT_ALIASES[clean.toLowerCase()];
  return mapped || clean;
}

export function resolveFontPack(style = {}) {
  const s = style || {};
  const packId = FONT_PACKS[s.gridFontPack] ? s.gridFontPack : 'swiss_editorial';
  const pack = FONT_PACKS[packId];
  return {
    id: packId,
    primaryFont: String(s.gridPrimaryFont || pack.primaryFont || 'Outfit').trim() || pack.primaryFont,
    heroFont: String(s.gridHeroFont || pack.heroFont || 'Bebas Neue').trim() || pack.heroFont,
    editorialFont: String(s.gridEditorialFont || pack.editorialFont || 'Playfair Display').trim() || pack.editorialFont,
    monoFont: String(s.gridMonoFont || pack.monoFont || 'JetBrains Mono').trim() || pack.monoFont,
    condensedUpper: pack.condensedUpper !== false
  };
}

const BUILT_IN_NAMES = new Set(BUILT_IN_FONTS.map((f) => f.name.toLowerCase()));

const loadedFontsCache = new Set();
const loadingPromises = new Map();
const registeredFacesCache = new Set();
const stagedFamiliesCache = new Set();
const systemFontRegistry = new Map();
const fontLoadedListeners = new Set();
let catalogFetchPromise = null;

function notifyFontLoaded(fontFamily) {
  fontLoadedListeners.forEach((listener) => {
    try {
      listener(fontFamily);
    } catch (_) {}
  });
}

export function onFontLoaded(listener) {
  if (typeof listener !== 'function') return () => {};
  fontLoadedListeners.add(listener);
  return () => fontLoadedListeners.delete(listener);
}

/**
 * Registers Adobe CC & Windows PC font families fetched from /api/fonts/library.
 */
export function registerSystemFontLibrary(families = []) {
  systemFontRegistry.clear();
  for (const fam of families || []) {
    if (!fam || !fam.name) continue;
    systemFontRegistry.set(fam.name.toLowerCase(), fam);
  }
  for (const key of Array.from(loadedFontsCache)) {
    const famPart = key.split('-')[0];
    if (!BUILT_IN_NAMES.has(famPart)) {
      loadedFontsCache.delete(key);
    }
  }
  notifyFontLoaded(null);
}

async function ensureCatalogLoaded() {
  if (systemFontRegistry.size > 0 || typeof fetch === 'undefined') {
    return;
  }
  if (catalogFetchPromise) {
    return catalogFetchPromise;
  }
  catalogFetchPromise = (async () => {
    try {
      const res = await fetch(`${getFontBackendUrl()}/api/fonts/library`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.families) && data.families.length > 0) {
          registerSystemFontLibrary(data.families);
        }
      }
    } catch (_) {
      // Backend might be offline; ignore silently
    } finally {
      catalogFetchPromise = null;
    }
  })();
  return catalogFetchPromise;
}

export function getRegisteredFontEntry(fontFamily = '') {
  if (!fontFamily) return null;
  return systemFontRegistry.get(String(fontFamily).trim().toLowerCase()) || null;
}

/**
 * Synchronous readiness check used by Canvas layout caching to trigger background load
 * and invalidate cached line measurements once an async Adobe CC / PC font lands.
 */
export function isFontFamilyReady(fontFamily = 'Montserrat', fontWeight = '900', fontStyle = 'normal') {
  const fam = String(fontFamily || 'Montserrat').trim();
  const wt = String(fontWeight || '900');
  const st = fontStyle === 'italic' ? 'italic' : 'normal';
  const cacheKey = `${fam.toLowerCase()}-${wt}-${st}`;

  if (loadedFontsCache.has(cacheKey)) {
    return true;
  }

  ensureFontLoaded(fam, wt, st).catch(() => {});
  return false;
}

/**
 * Builds standard CSS font declaration string for Canvas context.
 */
export function buildCanvasFontString({
  fontFamily = 'Montserrat',
  fontSize = 34,
  fontWeight = '900',
  fontStyle = 'normal'
}) {
  const cleanFamily = String(fontFamily).replace(/["']/g, '');
  const cleanWeight = String(fontWeight || 'normal');
  const cleanStyle = fontStyle === 'italic' ? 'italic' : 'normal';
  const cleanSize = Number(fontSize || 34).toFixed(2);

  return `${cleanStyle} ${cleanWeight} ${cleanSize}px "${cleanFamily}", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
}

async function registerSystemFacesIntoDocument(fontFamily, fontEntry) {
  if (typeof window === 'undefined' || typeof FontFace === 'undefined' || !document.fonts) return;
  const externalFaces = (fontEntry?.faces || []).filter(
    (f) => f && f.url && (f.source === 'adobe_cc' || f.source === 'pc_system')
  );
  if (externalFaces.length === 0) return;

  const normalFaces = externalFaces.filter((f) => (f.style || 'normal') === 'normal');
  const italicFaces = externalFaces.filter((f) => f.style === 'italic');

  const toLoad = [];
  for (const face of externalFaces) {
    const styleDecl = face.style === 'italic' ? 'italic' : 'normal';
    const sameStyleCount = styleDecl === 'italic' ? italicFaces.length : normalFaces.length;
    const weightDecl = (face.is_variable || sameStyleCount === 1) ? '100 900' : String(face.weight || '400');
    const regKey = `${fontFamily.toLowerCase()}|${face.face_id}|${weightDecl}|${styleDecl}`;
    if (registeredFacesCache.has(regKey)) continue;

    registeredFacesCache.add(regKey);
    const fullUrl = face.url.startsWith('http') ? face.url : `${getFontBackendUrl()}${face.url}`;
    const loadFacePromise = (async () => {
      try {
        let sourceData = `url("${fullUrl}")`;
        try {
          const resp = await fetch(fullUrl);
          if (resp.ok) {
            sourceData = await resp.arrayBuffer();
          }
        } catch (_) {
          // Fallback to URL string
        }
        const ff = new FontFace(fontFamily, sourceData, {
          weight: weightDecl,
          style: styleDecl
        });
        const loaded = await ff.load();
        document.fonts.add(loaded);
        return true;
      } catch (_) {
        registeredFacesCache.delete(regKey);
        return false;
      }
    })();
    toLoad.push(loadFacePromise);
  }

  if (toLoad.length > 0) {
    await Promise.all(toLoad);
  }
}

function triggerBackendFontStage(fontFamily, fontWeight, fontStyle) {
  if (typeof fetch === 'undefined') return;
  const famLower = String(fontFamily || '').trim().toLowerCase();
  if (!famLower || BUILT_IN_NAMES.has(famLower)) return;
  const stageKey = `${famLower}-${fontWeight}-${fontStyle}`;
  if (stagedFamiliesCache.has(stageKey)) return;
  stagedFamiliesCache.add(stageKey);

  fetch(`${getFontBackendUrl()}/api/fonts/stage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      font_family: fontFamily,
      font_weight: String(fontWeight || '900'),
      font_style: fontStyle === 'italic' ? 'italic' : 'normal'
    })
  }).catch(() => {
    stagedFamiliesCache.delete(stageKey);
  });
}

async function registerBuiltinFacesFromBackend(fontFamily) {
  if (typeof window === 'undefined' || typeof FontFace === 'undefined' || !document.fonts) return;
  const famLower = String(fontFamily || '').trim().toLowerCase();
  const faceDefs = BUILTIN_FONT_FILES[famLower];
  if (!faceDefs || faceDefs.length === 0) return;

  const base = getFontBackendUrl();
  const toLoad = [];
  for (const def of faceDefs) {
    const regKey = `builtin|${famLower}|${def.weight}|${def.style}`;
    if (registeredFacesCache.has(regKey)) continue;
    registeredFacesCache.add(regKey);
    const url = `${base}/static/fonts/${def.file}`;
    toLoad.push((async () => {
      try {
        const ff = new FontFace(fontFamily, `url("${url}")`, {
          weight: def.weight,
          style: def.style
        });
        const loaded = await ff.load();
        document.fonts.add(loaded);
        return true;
      } catch (_) {
        registeredFacesCache.delete(regKey);
        return false;
      }
    })());
  }
  if (toLoad.length > 0) {
    await Promise.all(toLoad);
  }
}

/**
 * Ensures the target font family is fully loaded and ready in document.fonts.
 */
export async function ensureFontLoaded(fontFamily = 'Montserrat', fontWeight = '900', fontStyle = 'normal') {
  if (typeof document === 'undefined' || !document.fonts) {
    return true;
  }

  const fam = normalizeDirectorFontFamily(fontFamily || 'Montserrat');
  const wt = String(fontWeight || '900');
  const st = fontStyle === 'italic' ? 'italic' : 'normal';
  const cacheKey = `${fam.toLowerCase()}-${wt}-${st}`;

  if (loadedFontsCache.has(cacheKey)) {
    return true;
  }

  if (loadingPromises.has(cacheKey)) {
    return loadingPromises.get(cacheKey);
  }

  const loadPromise = (async () => {
    try {
      let entry = getRegisteredFontEntry(fam);
      if (!entry && !BUILT_IN_NAMES.has(fam.toLowerCase())) {
        await ensureCatalogLoaded();
        entry = getRegisteredFontEntry(fam);
      }
      if (entry) {
        await registerSystemFacesIntoDocument(fam, entry);
        triggerBackendFontStage(fam, wt, st);
      } else if (!BUILT_IN_NAMES.has(fam.toLowerCase())) {
        triggerBackendFontStage(fam, wt, st);
      }

      const fontSpec = `${st === 'italic' ? 'italic ' : ''}${wt} 32px "${fam}"`;
      if (!document.fonts.check(fontSpec)) {
        await document.fonts.load(fontSpec).catch(() => {});
      }
      if (!document.fonts.check(fontSpec) && BUILT_IN_NAMES.has(fam.toLowerCase())) {
        await registerBuiltinFacesFromBackend(fam);
        await document.fonts.load(fontSpec).catch(() => {});
      }
      await document.fonts.ready;

      loadedFontsCache.add(cacheKey);
      notifyFontLoaded(fam);
      return true;
    } catch (err) {
      console.warn(`Font load warning for ${fam}:`, err);
      loadedFontsCache.add(cacheKey);
      return false;
    } finally {
      loadingPromises.delete(cacheKey);
    }
  })();

  loadingPromises.set(cacheKey, loadPromise);
  return loadPromise;
}

/**
 * Ensures every font role required by Dynamic Grid / Font Pack style settings is loaded.
 */
export async function ensureFontPackLoaded(style = {}) {
  if (typeof document === 'undefined' || !document.fonts) {
    return true;
  }
  const s = style || {};
  const pack = resolveFontPack(s);
  const requests = new Map();
  const addReq = (family, weight = '700', fontStyle = 'normal') => {
    const fam = normalizeDirectorFontFamily(family);
    if (!fam) return;
    requests.set(`${fam.toLowerCase()}|${weight}|${fontStyle}`, [fam, weight, fontStyle]);
  };

  addReq(s.fontFamily || 'Montserrat', s.fontWeight || '800', s.fontStyle || 'normal');
  addReq(pack.primaryFont, '700', 'normal');
  addReq(pack.primaryFont, '800', 'normal');
  addReq(pack.heroFont, '400', 'normal');
  addReq(pack.heroFont, '800', 'normal');
  addReq(pack.editorialFont, '400', 'normal');
  addReq(pack.editorialFont, '400', 'italic');
  addReq(pack.editorialFont, '700', 'normal');
  addReq(pack.editorialFont, '700', 'italic');
  addReq(pack.monoFont, '500', 'normal');
  addReq(pack.monoFont, '700', 'normal');

  await Promise.all(Array.from(requests.values()).map(([f, w, st]) => ensureFontLoaded(f, w, st)));
  return true;
}

/**
 * Ensures all Human-Craft AI Motion Director fonts + custom beat fonts are loaded.
 */
export async function ensureMotionDirectionFontsLoaded(motionDirection = null) {
  if (typeof document === 'undefined' || !document.fonts) {
    return true;
  }
  const requests = new Map();
  const addReq = (family, weight = '700', fontStyle = 'normal') => {
    const fam = normalizeDirectorFontFamily(family);
    if (!fam) return;
    requests.set(`${fam.toLowerCase()}|${weight}|${fontStyle}`, [fam, weight, fontStyle]);
  };

  // Core Round-3 human-craft & slide deck font stack
  addReq('UnifrakturMaguntia', '400', 'normal');
  addReq('Playfair Display', '400', 'normal');
  addReq('Playfair Display', '400', 'italic');
  addReq('Playfair Display', '700', 'normal');
  addReq('Playfair Display', '700', 'italic');
  addReq('Inter', '600', 'normal');
  addReq('Inter', '700', 'normal');
  addReq('Montserrat', '900', 'normal');
  addReq('JetBrains Mono', '500', 'normal');
  addReq('JetBrains Mono', '700', 'normal');
  addReq('Bebas Neue', '400', 'normal');
  addReq('Outfit', '800', 'normal');

  const collectFromBeats = (beats) => {
    if (!Array.isArray(beats)) return;
    for (const beat of beats) {
      if (!beat || typeof beat !== 'object') continue;
      if (beat.fontFamily) addReq(beat.fontFamily, beat.fontWeight || '700', beat.fontStyle || 'normal');
      if (beat.tier2?.params?.fontFamily) addReq(beat.tier2.params.fontFamily, '700', 'normal');
      if (Array.isArray(beat.lines)) {
        for (const ln of beat.lines) {
          if (!ln || typeof ln !== 'object') continue;
          if (ln.font) {
            const w = String(ln.font).includes('Bold') ? '700' : String(ln.font).includes('Semi') ? '600' : '400';
            addReq(ln.font, w, ln.italic ? 'italic' : 'normal');
          }
          if (Array.isArray(ln.inline)) {
            for (const seg of ln.inline) {
              if (seg?.font) {
                const w = String(seg.font).includes('Bold') ? '700' : String(seg.font).includes('Semi') ? '600' : '400';
                addReq(seg.font, w, seg.italic ? 'italic' : 'normal');
              }
            }
          }
        }
      }
    }
  };

  if (motionDirection && typeof motionDirection === 'object') {
    collectFromBeats(motionDirection.beats);
    if (motionDirection.reels && typeof motionDirection.reels === 'object') {
      for (const r of Object.values(motionDirection.reels)) {
        if (r && typeof r === 'object') collectFromBeats(r.beats);
      }
    }
  }

  await Promise.all(Array.from(requests.values()).map(([f, w, st]) => ensureFontLoaded(f, w, st)));
  return true;
}

/**
 * Preloads all common preset fonts in parallel for instant switches.
 */
export async function preloadPresetFonts() {
  const jobs = [];
  for (const f of BUILT_IN_FONTS) {
    const wt = f.weights?.includes('900') ? '900' : (f.weights?.[f.weights.length - 1] || '400');
    jobs.push(ensureFontLoaded(f.name, wt, 'normal'));
    if (f.styles?.includes('italic')) {
      jobs.push(ensureFontLoaded(f.name, '400', 'italic'));
      jobs.push(ensureFontLoaded(f.name, '700', 'italic'));
    }
  }
  await Promise.all(jobs);
}
