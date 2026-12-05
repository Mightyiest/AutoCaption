---
name: fluid-motion-graphics
description: >-
  Standalone 60fps HyperFrames MP4/WebM motion graphics: kinetic type, UI/shape
  morphs, 3D/procedural math, product launches (music/SFX or TTS). Not for
  source-video captions (autocaption-motion-studio), live decks (slideshow/slides),
  or Remotion TSX (autocaption-remotion-studio).
---

# Fluid Motion Graphics Studio (Standalone 60fps HyperFrames)

Design and render bespoke standalone 60fps MP4/WebM motion graphics in **any visual style or format** — from silent/music-driven kinetic typography reels and tactile UI-morphing loops to narrated multi-scene product launches.

**Never lock into one house style** (do not default to Google slides, Swiss ledger boxes, or mandatory narration unless requested). Match the art direction, aspect ratio, pacing, architecture, and sound design to the user's exact intent.

**Scope guardrails:**
- Talking-head or attached source-video captions-as-motion-graphics → **`autocaption-motion-studio`**.
- Live interactive presentation decks (browser presenter mode / static HTML slides) → **`slideshow`** or **`slides`**.
- Explicit **Remotion / React + TSX / Tailwind / 3D R3F / Lottie / Maps** → **`autocaption-remotion-studio`**.

**Progressive-disclosure craft references (load only what fits the piece):**
- **Kinetic type, easing physics, polygon/Truchet/3D point-cloud morphs, beat cuts:** [references/kinetic-type-and-procedural.md](./references/kinetic-type-and-procedural.md)
- **Single-object UI & shape morphing, cursor choreography, blur crossfades, seamless loops, UI foley:** [references/ui-shape-morphing.md](./references/ui-shape-morphing.md)
- **Multi-scene overlapping cross-lane transitions & `immediateRender: false` contract:** [references/overlapping-transitions.md](./references/overlapping-transitions.md)

---

## 1. Pick the Right Motion Archetype & Visual World

| Archetype | Signature Craft | Ideal Format & Audio | Reference |
| :--- | :--- | :--- | :--- |
| **A. Kinetic Typography & Easing Showreel** | Variable-font `wdth`/`wght` waves, beat-cut polarity slams, counter-scrolling stroked/filled marquees, letter-to-dot velocity-blurred carries, easing tracks with strobe ticks | `16:9` or `9:16`, `10–30s`, beat-locked groove + silence drop (no narration needed) | `kinetic-type-and-procedural.md` |
| **B. Single-Object Shape & UI Morphing Loop** | One continuous squircle/pill morphing through live UI states (button → spinner → dynamic island → media player → toggle → live spline + odometer → `⌘K` → toast → loop) with causal vector cursor + blur crossfades | `1:1` (`720×720`/`1080×1080`) or `16:9`, `10–20s`, seamless loop (`frame 0 === frame N`) + tactile UI foley | `ui-shape-morphing.md` |
| **C. Geometric Morphing & Procedural / 3D Math** | Equal-vertex `Circle → Triangle → Star → Square` morphs with lag-delayed wireframe echoes + satellites, Truchet ripple grids, Canvas 2D depth-sorted 3D point-clouds (`wave → sphere → capsule → torus`) | `16:9` or `1:1`, `10–25s`, instrumental groove + synth transitions (or minimal spoken manifesto) | `kinetic-type-and-procedural.md` |
| **D. Multi-Scene Launch & Editorial Films** | Cause-driven `0.45–0.55s` overlapping cross-lane transitions (object-becomes-world, whip-pan, iris, curtain peel, split doors), live animated UI/data proofs, zero PowerPoint cuts | `16:9` `1080p60`, `30–60s`, any brand world (Google Luminous, Apple/Linear Dark, Editorial Print, Brutalist); narrated OR music-only | `overlapping-transitions.md` |
| **E. Custom / Hybrid Prompted Styles** | Freely combine any of the above to match the exact aspect ratio (`16:9`, `1:1`, `9:16`, `4:5`), duration, and audio mode | Match prompt | Load relevant refs |

---

## 2. Workspace Scaffold & Local Render CLI

Choose one clean workspace layout (never run unquoted CLI paths or floating `npx` downloads):

- **Option A — AutoCaption MCP Workspace (recommended when staging Adobe CC/PC fonts or attaching an audio project):**
  Call `init_hyperframes_project(project_id, fonts=[...], target_fps=60.0, include_source_video=False)` to provision `backend/storage/projects/<project_id>/hyperframes/` with `index.html`, `hyperframes.json`, `assets/vendor/{gsap.min.js,ac-runtime.min.js,ac-motion.js,ac-hf-bridge.js}`, and `assets/fonts/fonts.css`.
- **Option B — Standalone Project Directory (pure no-project motion piece):**
  Create `<project_dir>/` (e.g. inside the user's requested output folder or `backend/storage/exports/<slug>_hf/`) containing:
  - `index.html` (`<div id="root" data-composition-id="main" data-start="0" data-duration="..." data-width="..." data-height="..." data-fps="60">`)
  - `hyperframes.json` (`{"version": 1, "paths": {"compositions": "compositions", "components": "compositions/components", "assets": "assets"}}`)
  - `assets/vendor/` copied from `<repo>/backend/storage/vendor/` (`gsap.min.js`, `ac-runtime.min.js`, `ac-motion.js`)
  - `assets/fonts/fonts.css` + font files (`.ttf`/`.woff2`) and `assets/audio/` if using music/SFX/TTS.

**Quoted Local HyperFrames CLI Commands (Windows PowerShell / POSIX safe):**
```powershell
$HF = "<repo>/backend/node_modules/hyperframes/bin/hyperframes.mjs"
node "$HF" check "<project_dir>"
node "$HF" snapshot "<project_dir>" --time 2.5 --out "<project_dir>/snap_2_5.png"
node "$HF" render "<project_dir>" --output "<out.mp4>" --fps 60 --quality high
```

---

## 3. Core Craft & Determinism Rules

1. **Deliver a real rendered MP4/WebM when a video is requested:** Auto-detect env keys (`ELEVENLABS_API_KEY`, `GEMINI_API_KEY`) silently when narration is wanted — never ask the user to paste keys into a browser page, and never print or log API keys.
2. **Frame-1 alive (`opacity >= 0.85` at `t = 0`):** Open immediately on a crisp visual hook or the loop's resting hero state — never a blank hold.
3. **Zero dead holds & zero PowerPoint hard cuts:** Keep purposeful motion alive inside every beat while landed reading copy stays sharp (`>= 4.5:1` WCAG AA contrast, inside 90% action-safe).
4. **Zero accidental chrome:** Omit top header bars, corner legends, or bottom subtitle bars unless requested or purposefully integrated without colliding with hero elements.
5. **100% Deterministic 60fps HyperFrames contract:**
   - Pure function of `t`: zero `Date.now()`, unseeded `Math.random()`, `requestAnimationFrame`, or `setInterval`.
   - Load `./assets/fonts/fonts.css`, `./assets/vendor/gsap.min.js`, and any timing/data script synchronously in `<head>` before registering `window.__timelines["main"] = tl; tl.seek(0);`.
   - Use `tl.fromTo` (never `tl.from`) and always set `immediateRender: false` on repeated tweens and late-triggered FX (`click-ring`, `flash`, exits).
   - Every `<audio>` clip MUST have a unique `id`. Use relative asset paths only (`./assets/...`).

---

## 4. Flexible Audio Modes (Narration Is Optional)

Match audio to the piece — **never force voiceover onto a music showreel, typography study, or UI morph loop**:

- **Mode 1 — Instrumental Groove + Tactile SFX / Foley Only (No Narration):**
  - Beat-driven reels: craft a bespoke BPM groove matched to the concept's energy (varied instrumentation per project) and lock act cuts/slams to bar/beat timestamps.
  - UI/shape morph loops: synthesize procedural tactile UI foley (`numpy` + `wave` → `assets/master_audio.wav`) timed to each cursor click/drag/keystroke (see `references/ui-shape-morphing.md`).
- **Mode 2 — Gemini TTS Narration (when narrated & `GEMINI_API_KEY` is set):**
  - Discover voices via `GET https://generativelanguage.googleapis.com/v1beta/voices` (verified: `Fenrir`, `Alnilam`, `Puck`, `Algieba`, `Charon`, `Kore`).
  - Primary model (env-overridable via `AUTOCAPTION_TTS_MODEL`, default `"gemini-3.8-flash-tts"`): `POST https://generativelanguage.googleapis.com/v1beta/interactions` (`x-goog-api-key`, `response_format={"type":"audio","mime_type":"audio/wav","sample_rate":24000}`, `generation_config={"speech_config":[{"voice": voice}]}`).
  - **Uniform timbre fallback guard:** If the primary model returns `429` or unavailable, synthesize **all** clips uniformly via `POST https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent` (`responseModalities: ["AUDIO"]`, wrapping raw 24kHz Int16 LE mono PCM to WAV) so timbre never shifts mid-film.
- **Mode 3 — ElevenLabs TTS Narration (when requested or `ELEVENLABS_API_KEY` is set):**
  - Optional voice discovery: `GET https://api.elevenlabs.io/v1/voices` (`xi-api-key`), or use `ELEVENLABS_VOICE_ID` / user-specified ID.
  - Synthesis: `POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=pcm_24000` (`model_id: "eleven_multilingual_v2"` or `"eleven_flash_v2_5"` for drafts), wrapped as WAV / resampled to 48kHz via FFmpeg.
- **Mode 4 — User-Supplied Audio or Intentional Silence:**
  - Copy user music/voiceover into `assets/`, measure beat peaks or vocal onsets (never blindly trust speech Whisper boxes on melismatic singing), or omit `<audio>` cleanly for muted web hero loops.
- **Mixing & Timing Contract:** For narrated pieces, tighten dead gaps (`ffmpeg silenceremove`), duck music `-10 dB` under voice, target `mean_volume` `-14` to `-18 dB` and `max_volume < -1.0 dBFS`. For multi-scene pieces, write both `assets/scene_timings.json` and synchronous `assets/scene_timings.js` (`window.__SCENE_TIMINGS__ = { ... };`).

---

## 5. Architecture Picker & Verification Checklist

- **Single Continuous Composition (`index.html`, `6–25s`):** Best for UI morph loops, letter-to-dot reels, geometric/3D procedural canvases, and tight beat-synced showreels.
- **Overlapping Multi-Scene Sub-Compositions (`compositions/scene-*.html`, `30–60s+`):** Best for multi-slide launches and explainers; overlap adjacent scenes by `0.45–0.55s` on alternating tracks with explicit `z-index` (see `references/overlapping-transitions.md`).

**Mandatory Verification Before Delivery:**
1. `node "<repo>/backend/node_modules/hyperframes/bin/hyperframes.mjs" check "<project_dir>"` exits with **0 errors** across Lint, Runtime, Layout, Motion, Contrast (`100%` WCAG AA), and Audio.
2. **Visual QA (`read_file`):** Inspect snapshots at every act/state midpoint, peak morph / mid-seam instants (`nextStart + 0.24s`), and — if looping — `t = 0.00s` vs `t = duration - 1/60s`.
3. Render at `60fps` (`--fps 60 --quality high`), verify streams with `ffprobe` (`60/1 fps`, exact `W×H`, H.264 + 48kHz stereo AAC when audio exists) + `ffmpeg -af volumedetect`, and inspect 3–4 frames decoded from the final MP4.
