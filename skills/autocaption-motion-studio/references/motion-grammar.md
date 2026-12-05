# Fluid Motion Grammar & Choreography Toolbox (`autocaption.hyperframes` & `v5`)

Motion is typography's grammar. A scene whose still frames look graphic-designed yet jumps between isolated flat layouts or holds at rest reads like a slide deck. This guide defines **engine reliability rules** (zero bleed, frame-0 readiness, seek-back determinism) alongside **diverse fluid motion grammars** — without locking any project into a single house chrome, palette, or wipe formula.

---

## 1. Engine Reliability Only (Zero Aesthetic Lock-In)

1. **Pure deterministic `renderAt(t)` at 60fps:** Frame order is never guaranteed (contact sheets, random seeks, transition strips jump out of order). Every position, clip path, scale, filter, shader uniform, grain frame (`mulberry32`), and font axis must compute cleanly from `t` alone.
2. **Seek-safe pools & clean state resets:** Any dynamic pool, SVG line, trailing ghost, or overlay activated during a transition window must reset cleanly (`opacity: 0; visibility: hidden;` or cleared canvas) outside its `[t0, t1]` window so elements never freeze or linger across subsequent scenes.
3. **Zero unintentional cross-layer bleed:**
   - **Unified Continuous Stage (Recommended for Fluid Worlds):** Keep one continuous camera/world where objects morph, dolly in 3D space, or pass behind depth planes seamlessly so there is nothing to cut between.
   - **Multi-Act Isolation (When Using Distinct Act Containers):** If a concept uses separate `.act-layer` sections, give each its own internal `.act-svg` / `.act-cv` and gate inactive layers cleanly (`display: none; clipPath: none;`) rather than floating shared graphics above clip masks.
4. **Frame-0 hook readiness (`< 0.6s`):** If an opening word or ultra-short beat starts at `t = 0.00s`, ensure its letters are readable at full cap height from frame 1 (e.g., driven by scale, tracking settle, optical width, or 3D camera push-in) instead of being half-sliced inside an animation mask at `t = 0.05s`.
5. **Pre-cut clearance:** Never start fading source text to empty space right before a transition unless it intentionally exits into a visual beat; either keep source elements alive until handed off/morphed into the next state or complete their collapse cleanly ahead of the beat.

---

## 2. Five Fluid Continuity & Transition Grammars

Never default to erasing the screen with flat `clip-path: inset()` rectangular curtain wipes between static card layouts. Pick or combine the motion grammar that best expresses the subject:

### A. Continuous Spatial Camera World (Zero Wipes)
One unbroken 2.5D/3D stage using CSS `perspective` + `transform-style: preserve-3d` (or WebGL/Canvas projection) with camera dollies, tilts, depth rack-focus (`blur()` + scale parallax), and layered planes (`foreground` captions, `midground` data/video, `background` depth texture). Beats advance as the camera glides to the next spatial station rather than cutting away.

### B. Shared-Element Morphing
Visual objects physically transform into the next beat's role so continuity never breaks:
- Timeline points extend vertically into chart bars.
- Chart bars compress, slide, and unfold into comparison table rows.
- A table row's accent spine expands into a full split-screen divider, or a speaker video smoothly reframes from full-bleed into a rounded PiP or split stage (`acHF.layoutCardTransform`).

### C. Typographic Portal & Optical Masking
Oversized display letterforms, aperture shapes, or organic SVG `<mask>` / `clip-path: path(...)` contours expand smoothly through the lens so the incoming visual world reveals *through* the outgoing typography or focal form before taking over the frame.

### D. Procedural Canvas 2D & Physics Motion
Bespoke Canvas 2D or animated SVG systems flowing continuously with frame-locked `t`:
- Spring-coupled Bezier ribbons connecting spoken phrases to live data nodes.
- Particle-to-form convergences, continuous coordinate fields, radial/polar arcs, or orbital paths.
- Refractive light/glass sweeps, volumetric glow falls, ink/liquid threshold reveals, or kinetic `<textPath>` trajectories.

### E. Mechanical / Editorial Cut Carrier (Optional Only)
Use directional `wipe()`, `iris()`, or physical shutters **only** when the specific concept genuinely demands mechanical, print, or hardware shutter grammar — never as a default house habit, and never cloning `#outer-border` + `#grid-svg` bar + `//` telemetry headers from previous projects.

### F. Overlapping Multi-Scene Seams & `immediateRender: false` (Multi-Scene Presentations)
For standalone multi-scene launch or editorial presentations (zero header/caption chrome), activate the `fluid-motion-graphics` skill and avoid `0.0s`-gap hard cuts between static scenes:
- Mount sub-compositions on alternating tracks (`track 1`/`2`) with `0.45–0.55s` overlap and deliberate `z-index` (e.g., transparent `#root` split-door outgoing scene placed *above* the incoming scene so doors physically unveil it).
- Sync exits dynamically via a synchronous `window.__SCENE_TIMINGS__` map loaded before GSAP; fade outgoing text over the first `0.16s` of the overlap so text never collides.
- Always pass `immediateRender: false` on repeated `tl.fromTo` tweens and late-triggered FX (click rings, exits), gate static bar tracks (`opacity: 0 -> 1`), and inspect mid-transition seam snapshots (`nextStart + 0.24s`) before rendering.

### G. Out-of-This-World Caption & Cutaway Craft (Morphing UI · Velocity Blur · 3D Math)
Pull freely from `fluid-motion-graphics/references/kinetic-type-and-procedural.md` and `ui-shape-morphing.md` to elevate spoken captions far beyond standard text overlays:
- **Morphing Dynamic Island / UI Caption Capsules:** Live spoken phrases inhabit a single tactile squircle/pill (`backdrop-filter: blur(18px)` over `<video>`) whose `width`, `height`, and `border-radius` spring-morph smoothly — using **Gaussian-blur optical crossfades (`blur(0 → 6px → 0)`)** — into stat counters (vertical-blur odometers), mini spline charts with magnetic tooltips, waveform bars, or live-filtering `⌘K` callouts right on the spoken keyword.
- **Variable-Axis Vocal Energy Waves:** Drive traveling per-glyph `'wdth'`/`'wght'` ripples directly from Faster-Whisper `word.energy` (0–1) so emphatic syllables physically expand and compress across the line.
- **Directional Velocity Blur & Letter-to-Dot Carries:** Collapse a spoken headline's letters into Canvas 2D velocity-stretched motion-blurred dots (`atan2(vy, vx)` + 3-pass alpha smear) that fly directly into chart nodes, bullet markers, or a PiP accent frame.
- **Onion-Skin Shape Morphs & Procedural Cutaways:** Pair high-energy voice pivots with `0.8–2.5s` full-bleed cutaways (keeping continuous speaker audio active underneath): equal-vertex polygon/star morphs with lag-delayed wireframe echoes, sweeping Truchet tile waves, fast Canvas 2D 576-vertex 3D parametric point-clouds (`wave → sphere → torus`, `< 4ms/frame`), or `0.25s` beat-cut polarity slams + opposing-direction stroked/filled marquees.
- **Anti-Subtitle Pure-Type Spatial Camera (Lyric & Minimalist Cuts):** When the user asks for pure typography with zero extra props, never lock phrases to a static centered horizontal subtitle box that clears to blank black between lines. Drive a continuous virtual camera (`camX, camY, camScale, camRot`) across a 2.5D typographic world with dramatic scale contrast (`50px` whispers vs `220–300px` chorus anchors), camera fly-through bokeh exits (`scale 1 → 2.4`, `blur 0 → 26px`), physical slit/tracking/proximity morphs, and vocal-onset + BPM tightening on sung music tracks (see `fluid-motion-graphics/references/kinetic-type-and-procedural.md` Section 8).

---

## 3. Fluid Typography & Momentum Physics

`window.acMotion` primitives (`splitChars`, `revealChars`, `exitChars`, `spring`, `slam`, `tracking`, `axes`, `breathe`, `counter`, `scramble`, `wipe`, `iris`, `ghosts`, etc.) are **optional utilities in a broader toolbox**, not a mandatory recipe:

- **Snappy glyph momentum:** When using per-character springs (`acMotion.revealChars`), keep staggers agile (`~1/90s` per glyph, `dur: 0.16–0.20s`, `damping: 0.78–0.85`) and set explicit word-gap widths (`.acm-space { min-width: 0.36em–0.42em }`). Wait before modifying `.textContent` after `splitChars()` so glyph spans remain intact across random seeks.
- **Continuous wave & axis cascades:** Drive wave-propagated variable-font weight/width shifts (`'wght'`, `'wdth'` verified via `scripts/font_axes.py`), baseline spring ripples, or continuous tracking compression across multi-word phrases so active text breathes physically on spoken emphasis and beat hits.
- **Overlapping action & follow-through:** Let secondary visual planes (background geometry, callout tags, camera scale drift, cursor trails, audio-reactive glow) settle `2–4` frames *after* primary motion rather than starting and stopping rigidly on the exact same keyframe.
- **Camera drift & optical breathing:** Pair gentle beat pulses (`acMotion.beatPulse`) or smooth cosine camera float (`acMotion.drift`) inside `#camera` so held informational frames retain live optical tension without jittering borders.

---

## 4. Audio-Visual & Pacing Diversity

- **Avoid stock soundtrack sameness:** Vary BPM, instrumentation, spectral density, harmonic key, and transient feel per video instead of reusing the same `120 BPM` synth pattern and centered single-word horizontal-rule silence card across unrelated projects.
- **Layer real sound design or voice:** For talking-head videos, retain native voice cleanly (`data-has-audio="true"`) with `data-automation` ducking on BGM and sparse impact SFX (`<audio id="..." class="clip">`). For standalone films, craft a distinct soundbed (`build_canvas_and_score.py` customized or generated audio/TTS narration via `gemini-api-cli`) keyed directly to visual transitions and contrast shifts.

---

## 5. `window.acMotion` Toolbox Reference (`./assets/vendor/ac-motion.js`)

Available synchronously alongside `gsap.min.js`, `ac-runtime.min.js`, and `ac-hf-bridge.js`:

- **Math & Curves:** `clamp01(x)`, `lerp(a, b, t)`, `mapRange(v, inMin, inMax, outMin, outMax)`, `progress(t, t0, dur)`, `cubicBezier(x1, y1, x2, y2)`, `ease` (`expoOut`, `expoIn`, `quartOut`, `quartIn`, `hydraulic`, etc.), `tween(t, t0, dur, from, to, easeFn)`
- **Springs & Beat Clock:** `spring(dt, { freq, damping })`, `slam(dt, dur, { overshoot, freq, decay })`, `beatPulse(t, { bpm, offset, decay, every })`, `beatIndex(t, { bpm, offset, every })`, `drift(t, t0, t1, amount)`, `breathe(t, { base, amp, bpm })`
- **Typographic Utilities (Optional):** `splitChars(el)`, `revealChars(chars, t, t0, opts)`, `exitChars(chars, t, t0, opts)`, `animateChars(chars, t, { inAt, outAt, ... })`, `tracking(el, t, t0, { from, to, dur, unit, ease })`, `axes(el, { wght, wdth, ... })`, `counter(t, t0, dur, from, to, opts)`, `scramble(targetStr, t, t0, { dur, seed })`
- **Carriers & Trails (Optional):** `wipe(p, dir)`, `iris(p, opts)`, `pastSamples(fn, t, { dt, count })`, `speed(fn, t)`, `ghosts(el, count)` (always reset with `t = 0` outside active sweep windows!)

---

## 6. Master Craft & Performance Targets

- **Render Framerate:** Always target `target_fps=60` (`draft=True` and `draft=False`) for fluid curves, spatial parallax, and crisp typography motion.
- **Performance Budget:** Keep per-frame `renderAt(t)` execution fast (`< 15ms`): pre-build DOM/Canvas buffers once at startup and mutate only composited properties (`transform`, `opacity`, `clip-path`, `filter`, SVG attributes, Canvas draws) per frame.
- **Checkable Legibility:** Bold 3D/dark/tactile palettes are encouraged — engineer clean contrast (`>= 4.5:1` for reading text via luminance values, scrims, or surface separation) rather than retreating to flat black-on-white boxes.
