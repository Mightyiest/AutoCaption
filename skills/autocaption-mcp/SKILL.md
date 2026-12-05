---
name: autocaption-mcp
description: Automate local video captioning, styling, custom preset management, word/end-word/keyword editing, non-destructive video trimming, SRT/VTT export, and 1:1 preview-parity MP4 rendering via the local AutoCaption Studio MCP server. Use whenever the user asks to caption a video, apply an AutoCaption style or custom preset (including Adobe CC / PC fonts like Alphabet Soup), remove specific words or trailing words from captions, trim or cut video ranges, export SRT/VTT subtitles, or render an AutoCaption project without opening the UI. Also the entry point for bespoke "go all out" / dynamic motion-graphics caption requests, which it routes to the autocaption-motion-studio skill.
---

# AutoCaption Studio MCP Workflow Guide

## 0. Intent Router (read first)

| User intent | Route |
| :--- | :--- |
| Caption a video with a preset/custom preset/font, fix or remove words, cleanup rules, trim/cut, SRT/VTT export, plain render | Stay here: **Workflow A / B / C** below. |
| Bespoke / "dynamic motion graphic" captions on a local or attached video — out-of-this-world animated captions, captions-as-motion-graphics (PiP/split-screen speaker framing, variable-axis vocal waves, morphing Dynamic Island / UI caption pills, velocity-blur carries, beat-cut slams, procedural/3D cutaways, audio ducking), "go all out", "show what you're capable of", "Claude motion", Nano Banana / AI-illustrated captions | **Immediately load and execute the `autocaption-motion-studio` skill** (`~/.gemini/config/skills/autocaption-motion-studio/SKILL.md`). Do not ask the user questionnaire-style questions first; that skill is autonomous. |
| Standalone 60fps motion graphics video in **any** style (no source footage required) — kinetic typography reels, single-object UI & shape morphing loops, geometric/Truchet/3D point-cloud studies, showreels, OR multi-scene presentations (Google Launch, Apple/Linear, Swiss/Brutalist, editorial, benchmark showdowns) — with music/SFX only (no narration), silent loop, OR Gemini TTS / ElevenLabs / user narration | **Load and execute the `fluid-motion-graphics` skill** (`~/.gemini/config/skills/fluid-motion-graphics/SKILL.md`). |

When in doubt (e.g. "make it look cool"), prefer `autocaption-motion-studio` only if the user signals ambition ("go all out", "dynamic", "motion graphics", "PiP/split-screen"); otherwise use a preset workflow.

The `autocaption` local stdio MCP server runs standalone on demand (no need for `run_dev.bat` or FastAPI to be running). All created or edited projects persist directly to `backend/storage/projects/` so they remain 100% synced with the AutoCaption Web UI Projects Hub.

## Core Defaults & Guarantees

- **Default Render Engine (`engine="auto"`)**: Resolves in strict priority order: **`hyperframes` > `generative` > `hybrid`**:
  1. `"hyperframes"` when `hyperframesScene.enabled` is true (v6 all-in Chromium + `<video>`/`<audio>` composition engine).
  2. `"generative"` when `generativeScene.enabled` is true (v5 transparent PNG overlay pipe over source video).
  3. `"hybrid"` for standard preset-styled projects (AutoCaption's exact browser Canvas 2D engine `captionCanvasRenderer.js` + `exportTransparentCaptionTrack` via headless Chrome/Edge + ephemeral local server, composited via FFmpeg NVENC/x264).
  Use `engine="ass"` only when the user explicitly wants a faster draft render, or `engine="dom"` for static Chromium snapshot burn-in.
- **Default Export Path**: Saved right next to the original source video as `<source_dir>/<stem>_captioned.mp4` (or `.webm` when `output_format="webm"`, auto-deduplicated to `_captioned_2.mp4`, etc. so it never overwrites the source or earlier exports). Pass `output_path` to override.
- **UI Sync**: Any custom preset saved via `save_custom_preset` persists to `backend/storage/custom_presets.json`, cleanup rules persist to `backend/storage/cleanup_rules.json`, and projects persist to `backend/storage/projects/<id>.json`.

## Tool Reference

### 1. Discover Presets, Fonts & Projects
- `list_presets(include_style=False)` — List all built-in + user custom presets (check this first if the user names a custom style!).
- `get_preset(preset_id_or_name)` — Inspect full style properties of any built-in or custom preset by ID or name.
- `save_custom_preset(name, style=..., base_preset_id=..., project_id=...)` — Save or update a reusable custom style preset (including Adobe CC / PC fonts).
- `delete_custom_preset(preset_id)` — Delete a user custom preset.
- `list_fonts(query="", source="all")` — Search Built-in (`builtin`), Adobe CC (`adobe_cc`), and Windows PC (`pc_system`) fonts (e.g. `query="Alphabet Soup"`).
- `probe_media(file_path)` — Inspect duration, width, height, FPS, aspect ratio, audio/video streams.
- `list_projects(include_segments=False)` / `get_project(project_id)` / `delete_project(project_id)` — Manage existing AutoCaption projects.

### 2. Create, Transcribe & Edit Captions
- `create_project_from_video(video_path, preset_id="default", auto_transcribe=False, ...)` — Link a local video into a persistent AutoCaption project.
- `transcribe_project(project_id, model="base", max_words_per_segment=3, remove_punctuation=False, apply_saved_cleanup_rules=True)` — Run Faster-Whisper word-level transcription.
- `get_captions(project_id)` — Inspect segments, word timestamps, and full plain-text transcript before making targeted edits.
- `edit_captions(project_id, ...)` — Composable atomic caption editor supporting:
  - **Remove word(s) at the end** (*"don't include the word at the end"*): `remove_end_words_count=1` (removes last word unconditionally) or `remove_end_matching_word="subscribe"` (removes matching trailing word/phrase).
  - **Remove word(s) at the start**: `remove_first_words_count=1` or `remove_first_matching_word="hey"`.
  - **Remove keywords/fillers anywhere**: `remove_keywords=["um", "uh", "like"]`.
  - **Remove by time window**: `remove_time_ranges=[{"start": 4.2, "end": 5.8}]`.
  - **Find & replace**: `replacements=[{"find": "auto caption", "replace": "AutoCaption"}]`.
  - **Direct segment edit / delete**: `edit_segment={"segment_index": 0, "text": "New text"}`, `delete_segment_indices=[3]`.
  - **Punctuation & rechunking**: `strip_punctuation=True`, `rechunk_max_words=2`.
  - **Saved cleanup rules**: `apply_saved_cleanup_rules=True`.
  - **Emojis & emphasis**: `auto_emojis=True`, `set_emojis=[...]`, `auto_emphasis=True`, `set_emphasis=[...]`.

### 3. Persistent Cleanup Rules
- `list_cleanup_rules()` / `add_cleanup_rule(action, pattern, replacement="", match_mode="word", position="any")` / `delete_cleanup_rule(rule_id)` — Manage permanent remove/replace rules (`position` supports `"any"`, `"start"`, `"end"`).

### 4. Styling, Trimming & Rendering
- `apply_style(project_id, preset_id_or_name=..., style_overrides=...)` — Switch preset and/or override any style property (`fontFamily`, `fontSize`, `wordSpacing`, `letterSpacing`, `positionY`, `primaryColor`, `activeColor`, `backgroundEnabled`, `animationType`, etc.).
- `trim_or_cut_video(project_id, trim_start_seconds=..., trim_end_seconds=..., cut_ranges=[{"start": 3.0, "end": 5.0}], keep_ranges=..., reset_trim=False, link_captions=True)` — Non-destructive trims and middle cuts with automatic caption ripple.
- `export_subtitles(project_id, format="srt"|"vtt", output_path=None)` — Export `.srt` or `.vtt` honoring edited words and trims.
- `render_project(project_id, engine="auto"|"hyperframes"|"generative"|"hybrid"|"ass"|"dom", output_path=None, encoder_mode="gpu_nvenc", video_quality="crf18", draft=False, target_fps=None, output_format="mp4"|"webm", ai_upscale=False, upscale_scale=2)` — Render final MP4 or WebM (`"auto"` priority: `hyperframes` > `generative` > `hybrid`; pass `target_fps=60` for kinetic motion graphics).
- `quick_caption_and_render(video_path, preset_id_or_name="default", ...)` — One-shot end-to-end workflow for simple requests.

### 5. v5 Generative Scene Engine (legacy transparent-overlay mode)
Bespoke per-video HTML/CSS/SVG/Canvas/GSAP scenes exposing `window.renderAt(t, state)`, captured deterministically by headless Chromium as transparent PNGs and composited over the source video by FFmpeg. Retained for transparent-only overlay scenes; for all-in motion graphics, footage transforms, and multi-track audio, prefer Section 6 (v6 HyperFrames).
- `get_director_context(project_id)` — Returns `video` (`width, height, fps, duration, aspectRatio, source_path`), `segments` + `words` (each word has `index` and vocal RMS `energy` 0.0–1.0), `hyperframesScene`, `hyperframesAvailable`, `generativeScene`, registered `assets`, `safeZones`, and `vendorLibraries: ["/vendor/gsap.min.js", "/vendor/ac-runtime.js", "/vendor/ac-motion.js"]`.
- `contact_sheet(project_id, overlay=False, mode="grid"|"transition", timestamps=None, around_t=None, step_frames=2, cols=4, rows=3, include_safe_zones=True, hero_timestamps=None)`
  - `overlay=False` → raw source frames + safe-zone guides (framing, lighting, palette, face no-fly zones).
  - `overlay=True, mode="grid"` → v5 `scene.html` composited over `videoClips`-mapped source frames + optional full-res `hero_timestamps`.
  - `overlay=True, mode="transition"` → 8 frames spaced `step_frames` apart centred on `around_t`.
- `register_scene_asset(project_id, asset_id, file_path, role="plate"|"surface"|"card_art", description="")` — Copies + downscales (≤2048px) an image into `projects/<pid>/assets/<asset_id>.png`; returns `{ asset_id, url: "./assets/<asset_id>.png", ... }`.
- `apply_generative_scene(project_id, html_file_path, fonts=None, sfx_cues=None, subject_zones=None, enable=True, run_smoke_check=True)` — File path only (`projects/<pid>/scene.html`). Validates, runs headless smoke test + DOM Layout Linter.

### 6. v6 HyperFrames Motion Graphics Studio (used by `autocaption-motion-studio`)
Combines **AutoCaption as the Brain** (transcription, word `energy`, font staging, Nano Banana assets, safe/subject zones) with **HyperFrames v0.10.15 as the Engine** (`<video class="clip">`, `<audio class="clip">`, HTML/CSS/SVG/Canvas/GSAP/`acMotion`). For any bespoke / "go all out" / captions-as-motion-graphics request, load `~/.gemini/config/skills/autocaption-motion-studio/SKILL.md` and `references/hyperframes-orchestration.md`.
- `init_hyperframes_project(project_id, fonts=None, target_fps=60.0, include_source_video=True, overwrite_html=False)` — Scaffolds `backend/storage/projects/<pid>/hyperframes/` with `index.html`, `hyperframes.json`, synchronous `assets/director_context.js` (`window.__AC_CTX__`), `assets/director_context.json`, `assets/fonts/fonts.css`, `assets/vendor/{gsap.min.js, ac-runtime.min.js, ac-runtime.js, ac-motion.js, ac-hf-bridge.js}`, `assets/media/`, and `assets/source_video.mp4`.
- `apply_hyperframes_scene(project_id, html_file_path=None, fonts=None, subject_zones=None, target_fps=None, enable=True, run_check=True)` — Applies `index.html` into `hyperframes/index.html`, refreshes `director_context.js` & staged fonts, enables `hyperframesScene` (clearing `generativeScene.enabled` when `enable=True` so `engine="auto"` is unambiguous), and optionally runs `check_hyperframes_project`.
- `check_hyperframes_project(project_id)` — Runs `hyperframes check --json` + verifies required workspace files (`index.html`, `hyperframes.json`, `assets/director_context.js`).
- `hyperframes_snapshot(project_id, mode="grid"|"transition", timestamps=None, around_t=None, step_frames=1, cols=4, rows=3, hero_timestamps=None)` — Captures HyperFrames PNG stills and stitches contact sheets / 8-frame boundary strips + hero frames in `projects/<pid>/previews/`.
- `render_project(project_id, engine="auto"|"hyperframes"|"generative"|"hybrid"|"ass"|"dom", draft=False, target_fps=None, output_format="mp4"|"webm", ...)` — `engine="auto"` priority: **`hyperframes` > `generative` > `hybrid`** (falls back automatically on error when `engine="auto"`).

**Stale Host MCP Fallback:** If a new v5/v6 tool or parameter returns an unexpected schema error from the IDE's cached stdio MCP process, call `backend/venv/Scripts/python.exe` with `~/.gemini/config/skills/autocaption-motion-studio/scripts/mcp_call.py` to spawn a fresh `backend/mcp_server.py` stdio session directly.

### 7. Legacy v4 Motion Director (template-bound)
- `apply_motion_direction(project_id, motion_direction_json, set_layout_mode=True)` / `generate_custom_scene_spec(project_id, beat_id, layer_type, params=None)` — 11 fixed JSON beat modes + 5 Tier-2 geometric layers. Use only when the user explicitly asks for v4 director templates; bespoke work goes through `autocaption-motion-studio` (Section 6 / Section 5).

## Recommended Agent Workflows

### Workflow A: One-Shot Caption & Render from a Local Video File
1. If the user named a custom style or font, call `list_presets()` (and `list_fonts(query=...)` if a specific font was named) to confirm the exact preset ID/name or font family.
2. For straightforward jobs (transcribe + remove specific words/end-word + trim + style + render), call `quick_caption_and_render(...)`.
3. Report the saved `output_path`, `project_id` (so the user can reopen it in AutoCaption Studio UI), duration, word count, and a brief transcript preview.

### Workflow B: Inspect Transcript First, Then Surgical Edits & Render
Use this when the user asks to review captions, remove ambiguous phrases/endings, or tweak specific lines:
1. Call `create_project_from_video(video_path, preset_id=..., auto_transcribe=True)` (or `list_projects()` + `get_captions(project_id)` for an existing project).
2. Read the returned `transcript_preview` / `segments` to verify exact words and timestamps.
3. Apply `edit_captions(...)`, `trim_or_cut_video(...)`, and/or `apply_style(...)`.
4. Optionally call `export_subtitles(project_id, format="srt")` if requested.
5. Call `render_project(project_id, engine="hybrid")` and report the final MP4 path.

### Workflow C: Reuse a User's Custom Adobe CC Font Style
1. Call `list_presets()` to locate the user's saved custom preset (created either in the AutoCaption Style Inspector or via `save_custom_preset`).
2. Pass that custom preset's ID or exact name into `apply_style` or `quick_caption_and_render`.
3. Keep `engine="auto"` (default, which routes standard captioned projects to `"hybrid"`) so the headless Chromium renderer loads the exact Adobe CC / Windows PC font face and renders 1:1 with the editor preview.

### Workflow D: Bespoke Motion Graphics / Captions-as-Motion-Graphics ("go all out")
Load `~/.gemini/config/skills/autocaption-motion-studio/SKILL.md` and follow its 6-stage v6 HyperFrames pipeline. Never fake this with `apply_style` presets or v4 templates.
