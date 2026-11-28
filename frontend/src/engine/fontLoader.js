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
    weights: ['400', '600', '700', '800']
  }
];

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

/**
 * Ensures the target font family is fully loaded and ready in document.fonts.
 */
export async function ensureFontLoaded(fontFamily = 'Montserrat', fontWeight = '900', fontStyle = 'normal') {
  if (typeof document === 'undefined' || !document.fonts) {
    return true;
  }

  const fam = String(fontFamily || 'Montserrat').trim();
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
        await document.fonts.load(fontSpec);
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
 * Preloads all common preset fonts in parallel for instant switches.
 */
export async function preloadPresetFonts() {
  await Promise.all(BUILT_IN_FONTS.map((f) => ensureFontLoaded(f.name, '900', 'normal')));
}
