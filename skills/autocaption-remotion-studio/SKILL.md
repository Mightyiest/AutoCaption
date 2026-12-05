---
name: autocaption-remotion-studio
description: >-
  Build 60fps Remotion 4 (React/TSX, Tailwind, 3D R3F, Lottie, Maps) videos.
  Load BEFORE remotion-best-practices so scenes use AutoCaption's shared sidecar,
  Whisper bridge, transparent WebM overlays, and stitch_video_clips. Remotion/React only.
---

# AutoCaption Remotion Studio (Opt-In Sidecar & Stitcher)

Orchestrate deterministic **60fps Remotion 4 (`React + TSX`)** videos — cinematic intros, studio outros, kinetic promos, editorial highlights, 3D React Three Fiber scenes, Lottie overlays, transparent WebM/ProRes 4444 alpha overlays, Maps, and Faster-Whisper captioned reels — powered by AutoCaption's shared sidecar runtime, Whisper bridge, and multi-clip stitcher.

> **Scope Guardrail — When NOT to use this skill:**
> - Plain preset captions, word fixes, trims, or SRT/VTT → **`autocaption-mcp`**.
> - Default HTML/CSS/SVG/Canvas/GSAP talking-head motion captions → **`autocaption-motion-studio`** (v6 HyperFrames).
> - Default standalone HTML/CSS/GSAP motion reels or launches → **`fluid-motion-graphics`** (HyperFrames).
> - Porting an existing Remotion TSX composition *into* HyperFrames → **`remotion-to-hyperframes`**.

**Remotion Dual-License Notice:** `$0` free for individuals, non-profits, and teams/companies with **3 or fewer people**; a paid company license is required for for-profit companies with **4 or more employees** (`remotion-best-practices/remotion-license/REFERENCE.md` or `https://remotion.dev/license`).

---

## End-to-End 6-Step Workflow

### Step 1 — Load Upstream `remotion-best-practices` First (Never Duplicate Docs)

Read `<skills-dir>/remotion-best-practices/SKILL.md` (and topic references like `remotion-markup/REFERENCE.md`, `remotion-captions/REFERENCE.md`, `remotion-render/REFERENCE.md`, `remotion-markup/3d.md`, `remotion-markup/lottie.md`, `remotion-maps/REFERENCE.md`) before authoring TSX. Never run `npx create-video` (creates duplicate `node_modules` inside OneDrive); always scaffold via Step 3.

If `remotion-best-practices` is missing, instruct the user to run `python scripts/install_skills.py --with-remotion` (or on Windows: `install_skills.bat --with-remotion --setup-remotion-sidecar`).

---

### Step 2 — Check or Bootstrap the Shared Sidecar (`remotion_doctor`)

Call **`remotion_doctor(bootstrap=False, preset="full", force_reinstall=False)`** first. Returns:
- `ok`, `nodePath`, `nodeVersion`, `npmPath`, `templateDir`, `renderScriptPresent`
- `sidecarDir`, `sidecarInstalled`, `preset` (`lean` or `full`), `installedPackages`
- `browserExecutable`, `ffmpegPath`, `nvencAvailable`, `remotionBestPracticesSkillPath`, `missingRequirements`, `licenseNote`

**Shared Sidecar (Zero Per-Project `node_modules`, Outside OneDrive):**
- **Windows:** `%LOCALAPPDATA%\AutoCaption\remotion_sidecar` | **macOS/Linux:** `~/.cache/autocaption/remotion_sidecar` | **Override:** `AUTOCAPTION_REMOTION_DIR`.
- **Presets:** `lean` (`remotion`, `@remotion/{cli,bundler,renderer,transitions,captions,google-fonts,media-utils,noise}`, Tailwind v4, React 19, TypeScript) or `full` *(default, adds `@remotion/three`, `@react-three/fiber`, `three`, `@remotion/lottie`, `lottie-web`)*.
- If `sidecarInstalled` is `false` (or `lean` needs upgrade to `full`), call **`remotion_doctor(bootstrap=True, preset="full")`** (or pass `auto_bootstrap=True` to `init_remotion_scene`).

---

### Step 3 — Initialize a Lightweight Scene (`init_remotion_scene`)

Call **`init_remotion_scene(...)`** to scaffold `src/index.ts`, `src/Root.tsx`, `src/StarterScene.tsx`, `public/`, and `props.json` with **zero local `node_modules`**:

- **Override precedence:** `width`, `height`, `fps`, and `duration_seconds` default to `None` — when `project_id` is passed, explicit caller arguments take precedence and omitted fields fall back to the project's dimensions/FPS/duration; in standalone mode, omitted fields default to `1920`, `1080`, `60`, `10.0`.
- **Standalone Mode:** Pass `scene_name`, optional `width`/`height`/`fps`/`duration_seconds`, `fonts`, `title`, `subtitle`, `accent_color`. Staged fonts are written to `public/fonts/fonts.css` and emitted in `props.json` (`fonts: [...]`).
- **AutoCaption Project-Linked Mode (`project_id="<id>"`):** Automatically:
  - Exports Faster-Whisper word timestamps + vocal RMS `energy` + `segmentIndex` + `pageBreakAfter` into `@remotion/captions`-compatible `Caption[]` (`props.json` + `public/captions.json`).
  - Stages trimmed `public/source_video.mp4` (or `public/source_audio.<ext>` for audio-only projects), `public/media/` (synced registered scene assets), `public/fonts/fonts.css` (Built-in / Adobe CC / Windows PC fonts), and `public/director_context.json` (`safeZones`, `subjectZones`, `assets`, `audio`, `style`, `sourceVideoUrl`).
  - Persists `project["remotionScene"]` in `project.json` so `list_projects()`, `get_director_context()`, and `render_remotion_scene(project_id=...)` locate the scene automatically.

---

### Step 4 — Author Deterministic React / TSX

Follow `remotion-best-practices` plus AutoCaption determinism & craft rules:
- **100% Frame-Driven Determinism:** Use `useCurrentFrame()`, `useVideoConfig()`, `spring()`, and clamped `interpolate()` (`extrapolateLeft: "clamp"`, `extrapolateRight: "clamp"`). **Forbidden:** CSS `transition`/`@keyframes`, Tailwind `animate-*`, unseeded `Math.random()`, `Date.now()`, `setTimeout`/`setInterval`, `requestAnimationFrame`, animation `useEffect` loops, and R3F `useFrame()`. *(Exception: `useEffect` wrapped in `delayRender()`/`continueRender()`/`cancelRender()` strictly for one-time async asset loading.)*
- **Fonts:** `StarterScene.tsx` automatically loads staged `public/fonts/fonts.css` behind a `delayRender()` + `document.fonts.ready` gate (with safe timeout/onerror fallback) and honors `directorContext?.style?.fontFamily` -> `fonts?.[0]`. For additional Google Fonts, use `@remotion/google-fonts/<FontName>`.
- **Safe Zones & Captions:** Honor `directorContext?.safeZones` on `9:16` layouts (`>= 72–80px` safe margins on `16:9`), `>= 4.5:1` WCAG AA contrast, frame-1 visual readiness, and clean silence timeouts between caption pages.
- **Recipes:** See **[references/prompt-recipes.md](./references/prompt-recipes.md)** for 6 production blueprints (Cinematic Tech Intro, Editorial Highlight, Kinetic Promo, 3D Data Ranking, Whisper + Lottie Reel, Studio Outro).

---

### Step 5 — Batch Pre-Flight Stills & Render QA (`render_remotion_scene`)

**Always visually inspect stills BEFORE rendering full video:**

1. **Batch Pre-Flight Stills (1 single bundle + browser pass!):**
   Pass `frames=[...]` and `contact_sheet=True` to render multiple key frames in one pass (or pass `project_id` instead of `scene_dir` for linked scenes):
   ```json
   {
     "project_id": "<optional_project_id>",
     "scene_dir": "<scene_dir_if_standalone>",
     "composition_id": "MainScene",
     "mode": "still",
     "frames": [0, 150, 300],
     "contact_sheet": true
   }
   ```
   Open `contact_sheet_path` (or individual PNGs in `outputs`) with `read_file` to verify fonts, contrast, safe zones, and zero collisions before rendering video. *(Single `frame=150` remains supported.)*
2. **Full Video Render (`mode="video"`):**
   Call `render_remotion_scene(scene_dir=..., project_id=..., composition_id="MainScene", mode="video", codec="h264"|"vp9"|"vp8"|"prores", hardware_acceleration="if-possible", video_bitrate="14M", crf=16, color_space="bt709", transparent=False, prores_profile=None, props_path=None, output_path=None, auto_bootstrap=False, preset="full")`.
   - Reuses cached Chromium automatically, tags `bt709` color space by default, and enforces NVENC bitrate hygiene (passes `--video-bitrate` without conflicting `--crf` when HW accel is enabled; disables HW accel cleanly for `vp8`/`vp9`/`prores`).
3. **Post-Render Verification:** Check `ffprobe` (`W×H`, `fps`, `h264`/`vp9`, `48000 Hz` stereo AAC when audio exists), run `ffmpeg -af volumedetect` when audio is present (`max_volume <= -0.5 dB`), and inspect 3–6 decoded MP4 frames via `read_file`.

> **Transparent Alpha Overlay → HyperFrames `<video class="clip">` Bridge:**
> To composite a Remotion 3D R3F, Lottie, or HUD element *over* live video inside v6 HyperFrames:
> 1. Ensure the scene omits opaque canvas backgrounds (e.g. pass `transparent: true` in `props.json` for `StarterScene.tsx`).
> 2. Render with `render_remotion_scene(..., mode="video", transparent=True)` — automatically switches `h264` → `vp9` (`imageFormat="png"`, `pixelFormat="yuva420p"`, `.webm` with `alpha_mode=1`; or pass `codec="prores", prores_profile="4444"` for `yuva444p10le` `.mov`).
> 3. Copy the `.webm` into `<hf_dir>/assets/media/overlay.webm` and mount it in `hyperframes/index.html` as `<video class="clip" src="assets/media/overlay.webm" data-start="0" data-duration="..." muted></video>`.

---

### Step 6 — Optional Multi-Clip Stitch (`stitch_video_clips`)

Combine a Remotion intro/outro with an AutoCaption captioned main video (HyperFrames, Generative, or Hybrid):

```json
{
  "clip_paths": [
    "<abs_path_to_intro.mp4>",
    "<abs_path_to_captioned_main.mp4>",
    "<abs_path_to_outro.mp4>"
  ],
  "project_id": "<optional_project_id>",
  "fit_mode": "contain",
  "transition": "fade",
  "transitions": ["cut", "fadeblack"],
  "transition_duration": 0.4,
  "fps": 60.0,
  "encoder_mode": "gpu_nvenc",
  "video_bitrate": "14M"
}
```

- Pass `project_id` with `output_path=None` to save `<stem>_stitched.mp4` cleanly beside the project's source video (protected against in-place input overwrite).
- Supports `fit_mode="contain"` (letterbox pad) or `"cover"` (center crop), single `transition` (`"cut"`, `"fade"`, `"dissolve"`, `"wipeleft"`, `"wiperight"`, `"fadeblack"`) or per-seam `transitions=[...]`, Rec.709 `yuv420p`, `48 kHz` stereo AAC with automatic `anullsrc` silence for mute clips, and PTS/timebase-safe A/V alignment.

---

## MCP Tool Reference (Opt-In Remotion Studio)

| Tool | Purpose |
| :--- | :--- |
| `remotion_doctor(bootstrap=False, preset="full", force_reinstall=False)` | Inspect (and optionally bootstrap/upgrade) the shared sidecar, Node/npm, packages, cached Chromium, FFmpeg/NVENC, and `remotion-best-practices` status. |
| `init_remotion_scene(...)` | Scaffold a zero-`node_modules` scene (standalone or `project_id`-linked with Whisper `Caption[]`, RMS `energy`, `public/fonts/fonts.css`, `public/media/`, `director_context.json`, optional `Optional` dim/fps overrides, and `remotionScene` persistence). |
| `render_remotion_scene(...)` | Render single (`frame=N`) or batch (`frames=[...], contact_sheet=True`) PNG stills, or 60fps MP4/WebM/ProRes video (`transparent=True` for alpha WebM/ProRes 4444, `project_id` auto-lookup, `bt709` default). |
| `stitch_video_clips(...)` | Normalize & stitch 2+ clips (`project_id` default output, `fit_mode`, single or per-seam `transitions`, Rec.709 / `48 kHz` AAC + mute-clip silence parity). |
