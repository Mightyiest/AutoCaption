import { exportTransparentCaptionTrack } from './engine/sceneExporter';
import { sanitizeStyle } from './engine/presets';
import {
  ensureFontLoaded,
  ensureFontPackLoaded,
  ensureMotionDirectionFontsLoaded,
  registerSystemFontLibrary,
  setFontBackendUrl
} from './engine/fontLoader';
import { sanitizeMotionDirection } from './engine/motionDirectionSanitizer';

async function postError(message, stack = '') {
  try {
    await fetch('/api/headless/error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: String(message || 'Unknown headless render error'), stack: String(stack || '') })
    });
  } catch {
    // Ignore reporting failures
  }
}

async function runHeadlessHybridRender() {
  const statusEl = document.getElementById('headless-status');
  const setStatus = (msg) => {
    if (statusEl) statusEl.textContent = msg;
  };

  try {
    // Point fontLoader to this ephemeral local HTTP server so Adobe CC & PC fonts load locally
    const origin = window.location.origin;
    window.__AUTOCAPTION_API_BASE__ = origin;
    setFontBackendUrl(origin);

    setStatus('fetching job');
    const jobRes = await fetch('/api/headless/job');
    if (!jobRes.ok) {
      throw new Error(`Failed to fetch headless render job (${jobRes.status})`);
    }
    const job = await jobRes.json();

    // Load local Adobe CC / PC font catalog into fontLoader
    try {
      const fontRes = await fetch('/api/fonts/library');
      if (fontRes.ok) {
        const fontData = await fontRes.json();
        if (Array.isArray(fontData.families) && fontData.families.length > 0) {
          registerSystemFontLibrary(fontData.families);
        }
      }
    } catch {
      // Proceed with built-in fonts if catalog fetch fails
    }

    const sanitizedStyle = sanitizeStyle(job.style || {});
    const segments = Array.isArray(job.segments) ? job.segments : [];
    const motionDirection = job.motionDirection
      ? sanitizeMotionDirection(job.motionDirection, { duration: Number(job.duration) || 10 })
      : null;

    setStatus(`loading font ${sanitizedStyle.fontFamily}`);
    const fontLoadTasks = [
      ensureFontLoaded(
        sanitizedStyle.fontFamily,
        sanitizedStyle.fontWeight || '900',
        sanitizedStyle.fontStyle || 'normal'
      )
    ];
    const hasGridSegments = segments.some((s) => s?.gridMode === 'grid' || s?.gridMode === 'custom');
    if (sanitizedStyle.layoutMode === 'dynamic_grid' || sanitizedStyle.layoutMode === 'ai_director' || hasGridSegments) {
      fontLoadTasks.push(ensureFontPackLoaded(sanitizedStyle));
    }
    if (sanitizedStyle.layoutMode === 'ai_director' || motionDirection) {
      fontLoadTasks.push(ensureMotionDirectionFontsLoaded(motionDirection));
    }
    await Promise.all(fontLoadTasks);
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }

    setStatus('rendering transparent webm');
    let lastReportedPct = -1;
    const overlayBlob = await exportTransparentCaptionTrack({
      width: Number(job.width) || 1080,
      height: Number(job.height) || 1920,
      fps: Number(job.fps) || 30,
      duration: Number(job.duration) || 10,
      segments,
      style: sanitizedStyle,
      motionDirection,
      customDictionary: job.customDictionary || {},
      customEmphasisKeywords: Array.isArray(job.customEmphasisKeywords) ? job.customEmphasisKeywords : [],
      isAudioOnly: Boolean(job.isAudioOnly),
      onProgress: (stats) => {
        const pct = Math.round(stats?.percent || 0);
        if (pct >= lastReportedPct + 10 || pct === 100) {
          lastReportedPct = pct;
          setStatus(`rendered ${pct}% (${stats.currentFrame}/${stats.totalFrames})`);
          fetch('/api/headless/progress', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(stats || {})
          }).catch(() => {});
        }
      }
    });

    setStatus(`uploading ${overlayBlob.size} bytes`);
    const uploadRes = await fetch('/api/headless/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'video/webm' },
      body: overlayBlob
    });
    if (!uploadRes.ok) {
      throw new Error(`Overlay upload failed with status ${uploadRes.status}`);
    }

    setStatus('done');
  } catch (err) {
    setStatus(`error: ${err?.message || err}`);
    await postError(err?.message || String(err), err?.stack || '');
  }
}

runHeadlessHybridRender();
