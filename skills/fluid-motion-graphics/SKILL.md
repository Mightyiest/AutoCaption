---
name: fluid-motion-graphics
description: >-
  Produce bespoke 60fps HyperFrames motion graphics videos across any design style —
  kinetic typography & variable-font reels, single-object UI & shape morphing loops,
  geometric/procedural/3D mathematical animations, showreels, and multi-scene product
  launch or editorial presentations (Google Keynote, Apple/Linear craft, Swiss/Brutalist,
  editorial, SaaS demos). Supports music/SFX-only (no narration), tactile UI foley,
  seamless loops, any aspect ratio (16:9, 1:1, 9:16, 4:5), OR narrated films via
  Gemini TTS, ElevenLabs TTS, or user-supplied audio. Use whenever the user asks for
  standalone motion design, typography animation, shape/UI morphing, product launch
  presentations, multi-slide motion videos, showreels, or benchmark/explainer films.
---

# Fluid Motion Graphics Studio (Multi-Style 60fps HyperFrames)

Design and render bespoke 60fps MP4/WebM motion graphics in **any visual style or format** — from silent/music-driven kinetic typography reels and tactile UI-morphing loops to narrated multi-scene product launches.

**Never lock into one house style** (do not default to Google slides, Swiss ledger boxes, or mandatory narration unless the prompt calls for them). Match the art direction, aspect ratio, pacing, architecture, and sound design to the user's exact creative intent.

**Progressive-disclosure craft references (load only what fits the piece):**
- **Kinetic type, easing physics, polygon/Truchet/3D point-cloud morphs, beat cuts:** [references/kinetic-type-and-procedural.md](./references/kinetic-type-and-procedural.md)
- **Single-object UI & shape morphing, cursor choreography, blur crossfades, seamless loops, UI foley:** [references/ui-shape-morphing.md](./references/ui-shape-morphing.md)
- **Multi-scene overlapping cross-lane transitions & `immediateRender: false` contract:** [references/overlapping-transitions.md](./references/overlapping-transitions.md)

---

## 1. Pick the Right Motion Archetype & Visual World (Never One-Size-Fits-All)

| Archetype | Signature Craft | Ideal Format & Audio | Reference to Load |
| :--- | :--- | :--- | :--- |
| **A. Kinetic Typography & Easing Showreel** | Variable-font `wdth`/`wght` traveling waves, beat-cut full-bleed color-polarity slams, multi-row counter-scrolling stroked/filled marquees, letter-to-dot velocity-blurred carries, easing tracks with strobe tick trails | `16:9` or `9:16`, `10–30s`, beat-locked electronic groove + silence drop (no narration needed) | `kinetic-type-and-procedural.md` |
| **B. Single-Object Shape & UI Morphing Loop** | One continuous squircle/pill container morphing through live UI states (button → spinner → dynamic island → media player → volume → squash-stretch toggle → segmented control → live spline card w/ odometer blur + hover tooltip → live-filter `⌘K` → toast → loop) driven by a causal vector cursor + Gaussian-blur crossfades | `1:1` (`720×720`/`1080×1080`) or `16:9`, `10–20s`, seamless loop (`frame 0 === frame N`), subtle pulse + tactile UI click/drag/keystroke foley | `ui-shape-morphing.md` |
| **C. Geometric Morphing & Procedural / 3D Math** | Equal-vertex `Circle → Triangle → Star → Square` morphs with lag-delayed wireframe onion-skin echoes + synchronized orbiting satellites, Truchet/Voronoi ripple grids, fast Canvas 2D depth-sorted 3D parametric point-clouds (`wave → sphere → capsule → torus`) | `16:9` or `1:1`, `10–25s`, instrumental groove + synth transitions (or minimal spoken manifesto) | `kinetic-type-and-procedural.md` |
| **D. Multi-Scene Launch & Editorial Presentations** | Cause-driven `0.45–0.55s` overlapping cross-lane transitions (object-becomes-world, whip-pan, UI-click iris, curtain peel, ring zoom, split doors), live animated UI/data proofs, zero PowerPoint cuts, zero persistent header/subtitle clutter | `16:9` `1080p60`, `30–60s`, any brand world (**Google Luminous**, **Apple/Linear Dark Craft**, **Editorial Print**, **Brutalist High-Contrast**); narrated OR music-only | `overlapping-transitions.md` |
| **E. Custom / Hybrid Prompted Styles** | Combine any of the above freely — e.g., a Google-style launch whose center beat morphs into a tactile single-object UI demo, or a brutalist kinetic-type hook into a 3D point-cloud data reveal | Match prompt's exact aspect ratio (`16:9`, `1:1`, `9:16`, `4:5`), duration, and audio mode | Load relevant references |

---

## 2. Core Craft Rules (Universal Across Every Style)

1. **Deliver a real rendered MP4/WebM when a video is requested:** Auto-detect configured env keys (`$env:ELEVENLABS_API_KEY`, `$env:GEMINI_API_KEY`) silently when narration is wanted — never ask the user to paste an API key into a browser page, and never print or log API keys.
2. **Frame-1 alive (`opacity >= 0.85` at `t = 0`):** Open immediately on a crisp visual hook or the loop's resting hero state — never a blank black hold or slow 6-second warm-up.
3. **Zero dead holds & zero PowerPoint hard cuts:** Keep purposeful motion alive inside every beat (rolling odometers, live spline draws, cursor drags, width waves, orbital satellites, gentle camera drift, or rhythmic beat hits) while landed reading copy stays sharp and legible (`>= 4.5:1` WCAG AA contrast, inside 90% action-safe).
4. **Zero accidental chrome:** Do not add top header bars, corner legends, or bottom subtitle bars unless the user asks for them (or micro-telemetry is an intentional showreel design element kept ultra-subtle and never overlapping hero elements).
5. **100% Deterministic 60fps HyperFrames contract:**
   - Pure function of `t`: zero `Date.now()`, unseeded `Math.random()`, `requestAnimationFrame`, or `setInterval`.
   - Load `./assets/fonts/fonts.css`, `./assets/vendor/gsap.min.js`, and any timing/data script synchronously in `<head>` before registering `window.__timelines["main"]`.
   - Use `tl.fromTo` (never `tl.from`) and always set `immediateRender: false` on repeated tweens and late-triggered FX (`click-ring`, `flash`, exits).
   - Every `<audio>` clip MUST have a unique `id`.

---

## 3. Flexible Audio Modes (Narration Is Optional!)

Choose the audio mode that matches the user's request — **never force voiceover onto a music-driven showreel, typography study, or UI morph loop**:

### Mode 1 — Instrumental Groove + Tactile SFX / Foley Only (No Narration)
- **Beat-driven showreels & kinetic type:** Synthesize or stage a bespoke BPM groove matched to the concept's energy (e.g., `116–134 BPM` varied instrumentation — never clone the exact same loop across unrelated films), lock act cuts and kinetic slams directly to bar/beat timestamps, and drop audio to near-silence (`-91 dB`, `0.20–0.35s`) right before the climax slam.
- **UI / shape morph loops:** Synthesize crisp procedural tactile UI foley (`numpy` + `wave` -> `assets/master_audio.wav`, optionally layered over a subtle low-volume minimal pulse): soft muted mouse clicks (`8–15ms` bandpass impulse), resonant spring pops, subtle filtered-noise drag/slide whooshes, and soft mechanical keystrokes timed to the exact millisecond of each cursor action (see `references/ui-shape-morphing.md`).

### Mode 2 — Gemini TTS Narration (When Narrated & `$env:GEMINI_API_KEY` Is Set)
- **Voice discovery:** `GET https://generativelanguage.googleapis.com/v1beta/voices` (verified picks: `Fenrir` energetic launch male, `Alnilam` commanding keynote male, `Puck` upbeat explainer, `Algieba` calm low-pitch male, `Charon` documentary baritone, `Kore` clear female).
- **Primary synthesis:** `POST https://generativelanguage.googleapis.com/v1beta/interactions` with `x-goog-api-key`, `model="gemini-3.8-flash-tts"`, `response_format={"type":"audio","mime_type":"audio/wav","sample_rate":24000}`, `generation_config={"speech_config":[{"voice": voice}]}`.
- **Uniform timbre fallback guard:** If `3.8` returns `429` daily quota limit, synthesize **all** clips uniformly via `POST https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent` (`responseModalities: ["AUDIO"]`, wrapping raw 24kHz Int16 LE mono PCM to WAV) so the narrator's timbre never changes mid-video.

### Mode 3 — ElevenLabs TTS Narration (When User Requests ElevenLabs or Provides `$env:ELEVENLABS_API_KEY`)
- **Voice discovery (optional):** `GET https://api.elevenlabs.io/v1/voices` with header `xi-api-key: os.environ["ELEVENLABS_API_KEY"]`, or accept `$env:ELEVENLABS_VOICE_ID` / user-specified voice ID.
- **Synthesis:** `POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=pcm_24000` (header `xi-api-key`, body: `{"text": text, "model_id": "eleven_multilingual_v2", "voice_settings": {"stability": 0.45, "similarity_boost": 0.78, "style": 0.35}}`; use `"eleven_flash_v2_5"` for rapid drafts). Wrap raw 24kHz signed 16-bit LE mono PCM with a WAV header (or request `mp3_44100_128` and resample to 48kHz via `ffmpeg`).

### Mode 4 — User-Supplied Audio or Intentional Silence
- **Attached voiceover or music track:** Copy into `assets/`, measure beat peaks (for music) or Faster-Whisper word timestamps (for narration), and lock every cut, morph, and emphasis peak directly to the audio.
- **Silent motion study / hero loop:** Omit `<audio>` cleanly when explicitly requested for muted web hero embeds or UI loops.

### Mixing & Timing Contract
- For narrated pieces: tighten dead gaps with `ffmpeg silenceremove` + optional `atempo` (`1.00–1.20` to match desired vibe), duck music `-10 dB` under voice, target `mean_volume` `-14` to `-18 dB`, `max_volume < -1.0 dBFS`.
- For multi-scene pieces: write BOTH `assets/scene_timings.json` AND synchronous `assets/scene_timings.js` (`window.__SCENE_TIMINGS__ = { ... };`) loaded before GSAP.

---

## 4. Architecture Picker & Optional `/swarm` Split

- **Single Continuous Composition (`index.html`, recommended for `6–25s`):** Best for **single-object UI morph loops**, **shared-element letter-to-dot reels**, **continuous geometric/3D procedural canvases**, and tight beat-synced showreels. One master timeline + unified Canvas/DOM stage guarantees unbroken object continuity and zero seam glitches.
- **Overlapping Multi-Scene Sub-Compositions (`compositions/scene-*.html`, recommended for `30–60s+`):** Best for multi-slide product launches and explainers. Overlap adjacent scenes by `0.45–0.55s` on alternating tracks with explicit `z-index` (see `references/overlapping-transitions.md`). When building 6+ scenes under `/swarm`, split cleanly into `audio-director`, `scenes-early`, `scenes-late`, and `qa-renderer` with zero file overlap.

---

## 5. Verification Checklist (Mandatory Before Delivery)

1. `node backend/node_modules/hyperframes/bin/hyperframes.mjs check <dir>` passes with **0 errors** across Lint, Runtime, Layout, Motion, Contrast (`100%` WCAG AA), and Audio.
2. **Critical-Moment Visual QA (`read_file`):** Inspect snapshots at:
   - Every act/state midpoint;
   - **Peak morph & mid-seam instants** (`nextStart + 0.24s` for multi-scene seams, or peak blur-crossfade / mid-glide instants for UI/shape morphs) to catch stray `immediateRender` flashes, clipped type, or text collisions;
   - **Seamless loop check (if looping):** compare `t = 0.00s` against `t = duration - 1/60s` to verify exact visual return-to-origin.
3. Render at `60fps` (`--fps 60 --quality high`), verify streams with `ffprobe` (`60/1 fps`, exact target `W×H`, H.264 + 48kHz stereo AAC when audio is present) + `ffmpeg -af volumedetect`, and inspect 3–4 frames decoded directly from the final MP4.
