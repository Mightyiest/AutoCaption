# Craft, Numeric Floors & Anti-Slop (v6 HyperFrames)

> For the v6 HyperFrames runtime contract (`index.html`, synchronous `./assets/director_context.js`, `acHF.bindRenderLoop`, `<video class="clip">` / `<audio class="clip">`, relative asset paths, and `check_hyperframes_project`), see `references/hyperframes-orchestration.md`.
> Only if `hyperframesAvailable: false`, see `references/v5-generative-fallback.md`.

---

## 1. Numeric Floors (Safety Only, Not a Style)

These are minimums for legibility and platform safety — **not** a house style. Size, weight, palette, easing, and rhythm come from your concept.

- **Text size:** `>= 44px` at `1080` width (scale by `width / 1080`) for anything meant to be read. Micro-labels below that are decoration and must never carry meaning.
- **Contrast:** `>= 4.5:1` WCAG AA against the *actual* rendered pixels behind the text. Over busy video, add a soft gradient scrim, a `backdrop-filter: blur(...)` tinted capsule, a solid card, or a disciplined shadow stack — never guess.
- **Safe zones:** Use `ctx.safeZones` / `acRuntime.SAFE_ZONES`. If unavailable on `9:16`, keep reading text out of the top `12%`, bottom `15%`, and lower-half right `15%` rail.
- **Subject zones:** Nothing opaque over a face box (`ctx.subjectZones`) during full-bleed passthrough beats. Wrap type around the head, anchor below the chin, live in calm negative space, or choreograph the speaker cleanly into a rounded PiP/split card (`acHF.layoutCardTransform`) with eyes and mouth centered.
- **Read time:** Each caption lockup stays settled (not animating) for at least `~0.3s` per word, minimum `0.8s`. Keep passthrough lockups concise (`<= ~7` words) and avoid accidental one-word orphan lines unless it is an intentional punchline.
- **Sync:** Active word state lands within `±2` frames of `word.start` (`1–2` frames anticipation feels natural).
- **Cutaway budget on talking-head footage:** Full-bleed opaque cutaways total `<= ~30%` of runtime and `<= ~3.5s` each (retaining continuous speaker voice underneath via `data-has-audio="true"` or `<audio class="clip">`); viewers came for the person.

---

## 2. Craft Principles (How Top Studios Think)

- **Idea over decoration:** Every visual element must be justified by the concept. If you cannot explain why an element exists in terms of the core metaphor, delete it.
- **One caption system, a few set-pieces:** Consistency builds a recognizable visual language; `3–6` set-pieces break it deliberately at story pivots.
- **Type is the hero:** Drive attention through scale contrast (whisper vs. monumental), hierarchy, tracking, semantic line breaks, and real typographic craft (proper quotes/dashes, tabular numerals for stats).
- **Motion has physics and intent:** Use asymmetric easing (fast in, long settle), frame-accurate staggers, overlapping follow-through, and shared-element handoffs (a rule becomes a border, letters collapse into velocity-blurred carriers, a pill morphs into a live chart card) rather than fade-out / fade-in resets.
- **Cut on the voice:** Land PiP moves, cutaways, polarity slams, and emphasis shifts on word starts, `w.energy` peaks, and source cuts — never mid-word.
- **Contrast in density:** Let frames breathe between hits. A calm `2–3s` passage makes the next set-piece feel loud.
- **Material honesty:** Apply grain, scanlines, or texture only when integral to the concept (seeded and stepped, e.g. every 2 frames), never as default wallpaper.
- **Performance hygiene:** Prefer SVG, Canvas 2D, and CSS 3D transforms over software WebGL (SwiftShader in headless Chromium can cost `200ms+/frame`). Keep per-frame `renderAt` fast (`< 15ms`); build DOM once at boot and mutate transforms, opacity, clip-paths, and classes per frame.

---

## 3. Anti-Slop Ban List

Instant tells of AI or template work. Never ship these unless the concept explicitly demands them and you can defend the choice:

- Purple→cyan "AI" gradients, neon glow on dark slate, glassmorphism pill spam.
- Bouncy yellow CapCut karaoke on every word; every word popping at the exact same scale.
- Random emoji clutter (🔥🚀💯), Lucide/stock icons inside glowing circles.
- Spinning HUD rings, floating orbs, and meaningless background particles.
- Walls of text (`> ~10` words at once), centered-everything layouts with no hierarchy.
- Full-screen AI stock photos behind captions; clip-art floating next to the face.
- Cross-fades as the only transition; default `ease` or linear timing everywhere.
- **House-style slop (BOTH variants banned):**
  - Warm-paper + serif + single orange accent + grain regardless of topic.
  - **Swiss-ledger / poster-grid house template:** repeating a `2px` `#outer-border` perimeter box, uppercase `JetBrains Mono` `//` top telemetry headers, flat chalk (`#F4F3EF`/`#ECEEF2`) + obsidian (`#0B0B0D`/`#0E1218`) box cards, centered horizontal-rule single-word silence cards, or identical cloned `120 BPM` synth beds across unrelated videos.
- **Slide-deck flatness & dead choreography:**
  - Disconnected static layouts cleared with flat solid rectangular `inset()` curtain wipes instead of spatial camera travel, shared-element morphs, optical/typographic portals, or Canvas/SVG physics.
  - Unintended hard cuts with zero kinetic continuity.
  - Cross-layer SVG/Canvas bleed or stuck velocity ghosts leaking outside their `[t0, t1]` window.
  - Motionless multi-second puppet holds with zero breathing/drift/follow-through, OR sluggish/rubbery glyph entrances (`stagger >= 1/30`, `dur > 0.25s`, underdamped bounce).
  - Short-hook cap-height slicing (`< 0.6s` opening hooks clipped mid-cap on frames `1–3`) or pre-cut blackouts leaving blank voids before a handoff completes.

---

## 4. Motion Floors (60fps v6 Standards)

- Render bespoke kinetic motion scenes at **`target_fps=60`** (both `draft=True` and `draft=False`).
- **Fluid continuity:** Include at least one continuous spatial, shared-element morphing, optical-masking, or procedural Canvas/SVG driver so beats evolve cleanly rather than feeling like stacked slides.
- **Agile glyph physics:** When using per-character springs (`acMotion.splitChars`), split once at boot with explicit `.acm-space` `min-width: 0.36em–0.42em`, favor `~1/90s` staggers, `dur: 0.16–0.20s`, and crisp damping `0.78–0.85` (zero rubbery bounce).
- **Overlapping follow-through:** Let secondary layers settle smoothly behind primary focal motion rather than stopping simultaneously on one frame.
- **Zero bleed & seek determinism:** Gate inactive act layers cleanly (`display: none`), reset pools/ghosts outside active windows, and verify frame-exact determinism via `check_hyperframes_project` and `scripts/hf_review_pack.py` (`step_frames=1`).
