# Legacy v5 Generative Fallback (`engine="generative"`)

> **When to load this file:** ONLY when `get_director_context(project_id)` reports `hyperframesAvailable: false`, or when the user explicitly requests a transparent-only PNG overlay over unmodified source footage with no `<video>`/`<audio>` choreography. For all normal v6 HyperFrames work, follow `references/hyperframes-orchestration.md` and `references/craft-and-anti-slop.md` instead.

---

## 1. Runtime Contract (`scene.html`)

- Headless Chromium loads `backend/storage/projects/<project_id>/scene.html` at exact `W×H`, calls `await window.initScene(ctx)` once, then calls `window.renderAt(t, state)` per frame and pipes transparent PNG frames to FFmpeg to composite over the source video.
- `t` is timeline seconds (`frame / fps`, already mapped through trims). `state = { frame, fps, duration, activeSegment, activeWord, wordProgress, segments }`.
- `ctx` contains `width`, `height`, `fps`, `duration`, `segments`, `words` (`{ index, word, start, end, energy }`), `assets`, `safeZones`, `subjectZones`. Read defensively (`w.word ?? w.text`).
- **v5 bundled libraries (offline, served by the v5 local wrapper at `/vendor/`):**
  - `/vendor/gsap.min.js`
  - `/vendor/ac-runtime.js` → `window.acRuntime`: `seekTime(t)`, `doubleRaf()`, `mulberry32(seed)`, `easings`, `getWordAt(ctx, t)`, `getSegmentAt(ctx, t)`, `wordProgress(word, t)`, `splitText(el)`, `SAFE_ZONES`.
  - `/vendor/ac-motion.js` → `window.acMotion`: `clamp01`, `lerp`, `mapRange`, `progress`, `cubicBezier`, `ease`, `tween`, `spring`, `slam`, `beatPulse`, `beatIndex`, `drift`, `breathe`, `splitChars`, `revealChars`, `exitChars`, `animateChars`, `tracking`, `axes`, `counter`, `scramble`, `wipe`, `iris`, `pastSamples`, `speed`, `ghosts`.
- **v5 assets:** `./assets/<asset_id>.png` (the `url` returned by `register_scene_asset`). Call `await img.decode()` inside `initScene`.
- **v5 fonts:** pass exact family names (from `list_fonts`) in `apply_generative_scene(fonts=[...])`; the host injects `@font-face` rules.

### v5-Specific Determinism & Compositing Rules
1. `renderAt(t)` must be a pure function of `t` (frames may be requested out of order for contact sheets).
2. **Banned in v5:** `Date.now()`, `performance.now()`, `Math.random()` (use `acRuntime.mulberry32(seed)`), `requestAnimationFrame` loops, `setTimeout`/`setInterval`, cross-frame accumulators (`x += v`), `<video>`/`<audio>` elements, and external URLs.
3. Call `acRuntime.seekTime(t)` first inside `renderAt(t)` (pauses/seeks CSS `@keyframes`/transitions and puts GSAP's ticker to sleep), then `TL.seek(t, false)` on one master `gsap.timeline({ paused: true })`. Never rely on `onComplete` callbacks for state.
4. In `initScene`, await `document.fonts.load('<weight> 100px "<Family>"')` for every family/weight, then `await document.fonts.ready`, then `await img.decode()` for every image.
5. `html, body { margin:0; width:Wpx; height:Hpx; overflow:hidden; background:transparent }`. Never give `html` or `body` an opaque background; full-frame cutaways must be an opaque child toggled on only during `[t0, t1]`.
6. **`backdrop-filter` limitation (v5 only):** `backdrop-filter` cannot blur the source video because FFmpeg composites the transparent PNGs later. Over passthrough video, use soft gradient scrims or tinted fills; `backdrop-filter` and `mix-blend-mode` only affect pixels inside `scene.html`.
7. Keep `renderAt` fast (`< 15ms`); build DOM once in `initScene`. Prefer SVG/Canvas 2D/CSS 3D over software WebGL (SwiftShader).

### v5 Neutral Skeleton (`scene.html`)
```html
<!doctype html>
<html><head><meta charset="utf-8">
<style>
  html, body { margin:0; overflow:hidden; background:transparent; }
  #stage { position:absolute; inset:0; }
  .cutaway { position:absolute; inset:0; visibility:hidden; }
</style>
<script src="/vendor/gsap.min.js"></script>
<script src="/vendor/ac-runtime.js"></script>
<script src="/vendor/ac-motion.js"></script>
</head>
<body><div id="stage"></div>
<script>
  const FONT_LOADS = ['400 100px "FAMILY_A"', '700 100px "FAMILY_B"'];
  let CTX, TL;

  window.initScene = async (ctx) => {
    CTX = ctx;
    for (const el of [document.documentElement, document.body]) {
      el.style.width = ctx.width + 'px'; el.style.height = ctx.height + 'px';
    }
    await Promise.all(FONT_LOADS.map((f) => document.fonts.load(f)));
    await document.fonts.ready;
    TL = gsap.timeline({ paused: true });
    // Build data-bound DOM from ctx.segments/ctx.words, key set-pieces to word indices, decode images.
  };

  window.renderAt = (t, state) => {
    acRuntime.seekTime(t);
    TL.seek(t, false);
    const seg = acRuntime.getSegmentAt(CTX, t);
    const word = acRuntime.getWordAt(CTX, t);
    // Pure per-frame caption & animation update.
  };
</script>
</body></html>
```

---

## 2. v5 MCP Tools & Helper Scripts

- **Apply & smoke-test:** `apply_generative_scene(project_id, html_file_path=<abs path to scene.html>, fonts=[...], sfx_cues=[...], subject_zones=[...], enable=True, run_smoke_check=True)`. *(Setting `enable=True` clears `hyperframesScene.enabled` so `engine="auto"` routes cleanly to `"generative"`.)*
- **Dense lint + determinism check:**
  ```powershell
  backend\venv\Scripts\python.exe "<skills-dir>\autocaption-motion-studio\scripts\dense_lint.py" --project <id> --step 0.5 --extra 2.0,5.5 --determinism
  ```
  Verifies JS errors, broken `<img>`, forbidden `<video>`, text `< 44px`, contrast `< 4.5:1` against real source pixels, safe-zone/`subjectZones` overlaps, and 3 non-sequential random-seek SHA-256 determinism pairs.
- **v5 contact sheets & review pack (`overlay=True`):**
  - MCP tool: `contact_sheet(project_id, overlay=True, mode="grid"|"transition", ...)` (note: `overlay=True` is v5-only; v6 uses `hyperframes_snapshot`).
  - Helper script:
    ```powershell
    backend\venv\Scripts\python.exe "<skills-dir>\autocaption-motion-studio\scripts\review_pack.py" --project <id> --tag v1 --boundaries 2.0,5.5 --step-frames 1
    ```
- **Render:** `render_project(project_id, engine="generative", draft=True|False, target_fps=60)` (or `engine="auto"` once `generativeScene.enabled=True`). Note that `output_format="webm"` is HyperFrames-only; v5 outputs `.mp4`.
