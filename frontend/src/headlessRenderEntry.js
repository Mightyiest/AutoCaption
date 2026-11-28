import { exportTransparentCaptionTrack } from './engine/sceneExporter';
import { sanitizeStyle } from './engine/presets';
import { ensureFontLoaded, registerSystemFontLibrary, setFontBackendUrl } from './engine/fontLoader';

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
    setStatus(`loading font ${sanitizedStyle.fontFamily}`);
    await ensureFontLoaded(
      sanitizedStyle.fontFamily,
      sanitizedStyle.fontWeight || '900',
      sanitizedStyle.fontStyle || 'normal'
    );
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
      segments: Array.isArray(job.segments) ? job.segments : [],
      style: sanitizedStyle,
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
