# Craft, Runtime Contract & Anti-Slop

## 1. Runtime contract (how the engine runs your `scene.html`)
- The host wrapper loads `scene.html` in headless Chromium at exactly the project's W×H. It calls `await window.initScene(ctx)` once, then for every frame calls `window.renderAt(t, state)` and takes a screenshot. The transparent PNGs are piped to FFmpeg and composited over the source video. Smoke tests, contact sheets, drafts and finals all run this same file.
- `t` is timeline seconds (`frame / fps`, already mapped through trims). `state = { frame, fps, duration, activeSegment, activeWord, wordProgress, segments }`.
- `ctx` holds the `get_director_context` data the scene needs: `width`, `height`, `fps`, `duration`, `segments`, `words` (`{ index, word, start, end, energy }`), `assets`, `safeZones`, `subjectZones`. Read defensively (`w.word ?? w.text`).
- Bundled libraries (offline only, no CDN, network is blocked):
  - `/vendor/gsap.min.js`
  - `/vendor/ac-runtime.js` → `window.acRuntime`: `seekTime(t)`, `doubleRaf()`, `mulberry32(seed)`, `easings`, `getWordAt(ctx, t)`, `getSegmentAt(ctx, t)`, `wordProgress(word, t)`, `splitText(el)`, `SAFE_ZONES`.
  - `/vendor/ac-motion.js` → `window.acMotion`: `clamp01`, `lerp`, `mapRange`, `progress`, `cubicBezier`, `ease`, `tween`, `spring`, `slam`, `beatPulse`, `beatIndex`, `drift`, `breathe`, `splitChars`, `revealChars`, `exitChars`, `animateChars`, `tracking`, `axes`, `counter`, `scramble`, `wipe`, `iris`, `pastSamples`, `speed`, `ghosts` (see `references/motion-grammar.md`).
- Assets: `./assets/<asset_id>.png`, exactly the `url` returned by `register_scene_asset`.
- Fonts: pass exact family names (from `list_fonts`) in `apply_generative_scene(fonts=[...])`; the host injects the `@font-face` rules.

### Determinism rules (each one breaks the render if ignored)
1. `renderAt(t)` must be a **pure function of `t`**: rendering 4.2 then 1.0 then 4.2 gives identical frames. Frames may be requested out of order (contact sheets).
2. **Banned:** `Date.now()`, `performance.now()`, `Math.random()` (use `acRuntime.mulberry32(seed)`), `requestAnimationFrame` loops, `setTimeout`/`setInterval`, accumulators like `x += v` across frames, `<video>`/`<audio>` elements, and external URLs.
3. **CSS `@keyframes` and transitions are allowed** because `acRuntime.seekTime(t)` pauses and seeks every `document.getAnimations()` and puts GSAP's ticker to sleep. Call `acRuntime.seekTime(t)` first in `renderAt`.
4. **GSAP:** build one master `gsap.timeline({ paused: true })` in `initScene` and in `renderAt` call `TL.seek(t, false)` (suppress events). Never rely on `onComplete` or other callbacks for state.
5. **Fonts and images are ready before frame 0:** in `initScene`, `await document.fonts.load('<weight> 100px "<Family>"')` for every family *and weight* you use, then `await document.fonts.ready`, then `await img.decode()` for every image you create.
6. `html, body { margin:0; width:Wpx; height:Hpx; overflow:hidden; background:transparent }`. Never give `html` or `body` an opaque background. Full-frame cutaways are an opaque child element toggled on only during its `[t0, t1]`.
7. `backdrop-filter` **cannot blur the source video** (the video is composited later by FFmpeg). Over passthrough video, use soft gradient scrims or tinted fills. `backdrop-filter` and `mix-blend-mode` only work against other pixels *inside* your scene (e.g. on an opaque cutaway card).
8. WebGL/Three.js runs on software GL (SwiftShader) in headless capture and can cost 200ms+ per frame at 1080×1920. Use it only for a short set-piece, keep geometry light, use `preserveDrawingBuffer: true`, and render inside `renderAt`. Prefer SVG/Canvas2D/CSS 3D transforms.
9. Keep `renderAt` cheap (aim for < 15ms). Build DOM once in `initScene`; in `renderAt` only set transforms, opacity, clip-path and text-state classes.

### Neutral skeleton (structure only, deliberately no look)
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
  const FONT_LOADS = ['400 100px "FAMILY_A"', '700 100px "FAMILY_B"']; // every family+weight used
  let CTX, TL;

  window.initScene = async (ctx) => {
    CTX = ctx;
    for (const el of [document.documentElement, document.body]) {
      el.style.width = ctx.width + 'px'; el.style.height = ctx.height + 'px';
    }
    await Promise.all(FONT_LOADS.map((f) => document.fonts.load(f)));
    await document.fonts.ready;
    TL = gsap.timeline({ paused: true });

    // 1) Build the caption system from data, never hard-coded text.
    //    e.g. one element per segment, child spans per word (keep word.index on dataset).
    // 2) Build set-pieces keyed to word indices:
    //    const pivot = ctx.words[PIVOT_INDEX]; TL.fromTo(el, {...}, {..., ease: 'expo.out'}, pivot.start);
    // 3) Create <img src="./assets/<id>.png"> and await img.decode() for each.
  };

  window.renderAt = (t, state) => {
    acRuntime.seekTime(t);
    TL.seek(t, false);
    const seg = acRuntime.getSegmentAt(CTX, t);
    const word = acRuntime.getWordAt(CTX, t);
    // Per-frame, data-driven caption state: active word, wordProgress, energy-driven emphasis.
  };
</script>
</body></html>
```

## 2. Numeric floors (safety only, not a style)
These are minimums for legibility and platform safety. They are **not** a house style: size, weight, palette, easing and rhythm come from your concept.
- **Text size:** ≥ 44px at 1080 width (scale by `width / 1080`) for anything meant to be read. Micro-labels below that are decoration and must not carry meaning.
- **Contrast:** ≥ 4.5:1 against the *actual* pixels behind the text (the linter measures source frames). Over busy video, add a scrim, a solid shape or a shadow stack; don't just hope.
- **Safe zones:** use `ctx.safeZones` / `acRuntime.SAFE_ZONES`. If unavailable on 9:16, keep reading text out of the top 12%, the bottom 15% and the right 15% rail in the lower half.
- **Subject zones:** nothing opaque over a face box during passthrough. Text may wrap around the head, sit below the chin or live in calm background areas.
- **Read time:** each caption lockup stays settled (not animating) for at least ~0.3s per word, minimum 0.8s. No more than about 7 words on screen in passthrough. No one-word orphan lines unless it's a deliberate punch.
- **Sync:** the active word state starts within ±2 frames of `word.start` (a 1–2 frame anticipation feels right).
- **Takeovers on talking-head footage:** opaque full-frame cutaways total ≤ about 30% of runtime and ≤ about 3.5s each; viewers came for the person.

## 3. Craft principles (how good studios think)
- **Idea over decoration.** Every element should be explained by the concept. If you can't say why an element exists in terms of the idea, delete it.
- **One caption system, a few set-pieces.** Consistency builds a language; set-pieces break it on purpose at the pivots.
- **Type is the hero.** Hierarchy, scale contrast (go big when it matters), tracking, line breaks on meaning, and real typographic details (proper quotes and dashes, tabular figures for numbers).
- **Motion has physics and intent.** Asymmetric easing (fast in, long settle), staggers measured in frames, overlapping action, and things that hand off to each other (a rule becomes a border, a word holds its position while the world changes behind it) instead of fade-out/fade-in.
- **Cut on the voice.** Big changes land on word starts, energy peaks and source cuts, never in the middle of a word.
- **Contrast in density.** Breathe between hits. A quiet 3 seconds makes the next set-piece feel loud.
- **Material honesty.** Texture and grain only where they belong to the concept, seeded and stepped (e.g. regrain every 2 frames), never as a default filter.

## 4. Anti-slop ban list
Instant tells of AI or template work. Don't ship these unless the concept explicitly demands them and you can defend it:
- Purple→cyan "AI" gradients, neon glow on dark slate, glassmorphism pill spam.
- Bouncy yellow CapCut karaoke on every word; every word popping at the same scale.
- Random emoji clutter (🔥🚀💯), Lucide/stock icons in glowing circles.
- Spinning HUD rings, floating orbs and particles that mean nothing.
- Walls of text (> ~10 words at once), centred-everything layouts with no hierarchy.
- Full-screen AI stock photos behind captions; clip-art floating next to the face.
- Cross-fades as the only transition; everything easing with default `ease`/linear.
- **The house-style slop (BOTH variants banned):**
  - Warm-paper + serif + one-orange-accent + grain regardless of topic.
  - **The Swiss-ledger / poster-grid house template:** repeating a 2px `#outer-border` perimeter box, uppercase `JetBrains Mono` `//` top telemetry headers, flat chalk (`#F4F3EF`/`#ECEEF2`) + obsidian (`#0B0B0D`/`#0E1218`) rectangular cards, centered horizontal-rule single-word silence holds (`HOLD.` / `ZERO CROWN.`), and identical `120 BPM` synth beats across unrelated projects. If your chrome and transitions look copied from an earlier project, throw them out.
- **Slide-deck flatness & dead choreography:**
  - **Boxed slide decks disguised with wipes:** building 3–5 disconnected static flat layouts and sweeping a solid rectangular bar across them instead of designing continuous spatial camera movement, shared-element morphs, optical/typographic portals, or living Canvas/SVG physics.
  - **Cookie-cutter curtain wipes & unintended hard cuts:** defaulting to flat `inset()` sweeps where shared-element transforms or depth travel belong, or jumping instantaneously with zero kinetic continuity.
  - **Cross-layer SVG/Canvas bleed & ghost leaks:** shared graphics or velocity ghosts leaking across act boundaries or staying frozen outside their `[t0, t1]` sweep window.
  - **Static puppet holds & sluggish/rubbery glyph entrances:** motionless multi-second beats with zero camera drift, breathing, or overlapping follow-through, OR laggy entrances (`stagger >= 1/30`, `dur > 0.25s`, underdamped bounce).
  - **Short-hook cap-height slicing & pre-cut blackouts:** slicing a `<0.6s` opening hook mid-cap at frame 1–3, or exiting words to blank voids before a handoff completes.

## 5. Motion floors
- Render bespoke kinetic motion scenes at **`target_fps=60`** (both `draft=True` and `draft=False`).
- **Fluid continuity requirement:** include at least one continuous spatial, shared-element morphing, optical-masking, or procedural Canvas/SVG fluid motion driver so beats evolve cleanly rather than reading as flat stacked cards sliding horizontally.
- Snappy char springs / momentum curves (agile ~`1/90s` stagger when splitting glyphs, `dur: 0.16–0.20s`, crisp damping `0.78–0.85` with zero rubbery bounce; explicit `.acm-space` `min-width: 0.36em–0.42em` when needed).
- Overlapping action & follow-through across beats (secondary layers settle smoothly behind primary focal motion rather than snapping identically to frame 0).
- Zero cross-layer bleed, clean seek-back state resets for all pools/overlays, and deterministic frame-exact parity verified on random seeks (`scripts/dense_lint.py --determinism` in v5 or `check_hyperframes_project` + snapshots in v6).
