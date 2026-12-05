---
name: autocaption-mcp
description: Local video captioning, presets/Adobe CC fonts, word edits, trims, SRT/VTT, and 1:1 MP4 renders via AutoCaption MCP. Not for bespoke motion captions (autocaption-motion-studio), standalone motion videos (fluid-motion-graphics), or Remotion TSX (autocaption-remotion-studio).
---

# AutoCaption Studio MCP Workflow Guide

## 0. Intent Router (Read First)

| User Intent | Skill to Use |
| :--- | :--- |
| Caption a video with a preset/custom preset/font (incl. Adobe CC & PC fonts), edit/remove words, cleanup rules, trim/cut, export SRT/VTT, standard 1:1 MP4 render | **Stay here** (Workflows A / B / C below). |
| Bespoke / dynamic motion-graphic captions on a **local or attached source video** (PiP/split-screen framing, kinetic type, morphing UI capsules, cutaways, Nano Banana, "go all out") | Load **`autocaption-motion-studio`** (`<skills-dir>/autocaption-motion-studio/SKILL.md`). Autonomous — do not ask questionnaire-style questions first. |
| Standalone 60fps motion graphics MP4/WebM with **no source footage** (kinetic type reels, UI/shape morphs, 3D/procedural math, product launches, music/SFX or TTS) | Load **`fluid-motion-graphics`** (`<skills-dir>/fluid-motion-graphics/SKILL.md`). |
| Explicit **Remotion** / **React + TSX** / **Tailwind** / **3D R3F** / **Lottie** / **Maps** / **`remotion.dev/prompts`** intros, outros, promos, transparent WebM overlays, or stitched reels | Load **`autocaption-remotion-studio`** (`<skills-dir>/autocaption-remotion-studio/SKILL.md`) *before* `remotion-best-practices`. *(To port Remotion TSX into HyperFrames, use `remotion-to-hyperframes`.)* |

The `autocaption` stdio MCP server runs standalone on demand (no `run_dev.bat` or FastAPI needed) and persists projects, custom presets, and cleanup rules 1:1 with the Web UI (`backend/storage/`).

## Core Defaults & Guarantees

- **Default Engine (`engine="auto"`):** Resolves strictly as **`hyperframes` > `generative` > `hybrid`**. Standard preset projects render via **`hybrid`** (AutoCaption's exact browser Canvas 2D `captionCanvasRenderer.js` via headless Chrome/Edge + FFmpeg NVENC/x264). Use `engine="ass"` for fast draft burn-in or `engine="dom"` for static snapshots. `output_format="webm"` is supported on `hyperframes` only.
- **Default Export Path:** Saved beside the source video as `<source_dir>/<stem>_captioned.mp4` (auto-deduplicated to `_captioned_2.mp4`, etc. unless `overwrite=True` or `output_path` is passed).
- **UI Sync:** Projects save to `backend/storage/projects/<id>.json`, custom presets to `backend/storage/custom_presets.json`, cleanup rules to `backend/storage/cleanup_rules.json`.

## Core Tool Reference

### 1. Discover Presets, Fonts & Projects
- `list_presets(include_style=False)` / `get_preset(preset_id_or_name)` — Inspect built-in and custom presets (check first if the user names a custom style).
- `save_custom_preset(name, style=None, base_preset_id=None, project_id=None, description=None, badge=None, preset_id=None)` — Create or update (`preset_id=...`) a reusable custom preset.
- `delete_custom_preset(preset_id)` — Delete a user custom preset.
- `list_fonts(query="", source="all", refresh=False, limit=80)` — Search Built-in (`builtin`), Adobe CC (`adobe_cc`), and Windows PC (`pc_system`) fonts.
- `probe_media(file_path)` — Inspect duration, `W×H`, FPS, aspect ratio, and streams.
- `list_projects(include_segments=False)` / `get_project(project_id, include_words=True)` / `delete_project(project_id)` — Manage synced Projects Hub entries (`list_projects` also reports `hasHyperframesScene` and `hasRemotionScene`).

### 2. Create, Transcribe & Edit Captions
- `create_project_from_video(video_path, title=None, preset_id="default", style_overrides=None, auto_transcribe=False, model="base", language=None, max_words_per_segment=3, remove_punctuation=False, apply_saved_cleanup_rules=True)` — Link a local video into a persistent project.
- `transcribe_project(project_id, model="base", language=None, max_words_per_segment=3, remove_punctuation=False, apply_saved_cleanup_rules=True, auto_emojis=False, auto_emphasis=False)` — Run Faster-Whisper word-level alignment + vocal RMS `energy`.
- `get_captions(project_id, include_words=True)` — Inspect segments, word timestamps, and transcript text before edits.
- `edit_captions(project_id, ...)` — Atomic composable caption editor:
  - End words: `remove_end_words_count=1` or `remove_end_matching_word="subscribe"`.
  - Start words: `remove_first_words_count=1` or `remove_first_matching_word="hey"`.
  - Keywords / time windows / replace: `remove_keywords=[...]`, `remove_time_ranges=[{"start": 4.2, "end": 5.8}]`, `replacements=[{"find": "...", "replace": "..."}]`.
  - Direct edits / rechunking / styling: `edit_segment={...}`, `delete_segment_indices=[...]`, `strip_punctuation=True`, `rechunk_max_words=2`, `apply_saved_cleanup_rules=True`, `auto_emojis` / `set_emojis`, `auto_emphasis` / `set_emphasis`.

### 3. Persistent Cleanup Rules
- `list_cleanup_rules()` / `add_cleanup_rule(action, pattern, replacement="", match_mode="word", position="any", case_sensitive=False, enabled=True)` / `delete_cleanup_rule(rule_id)` — Permanent remove/replace rules (`position`: `"any"`, `"start"`, `"end"`).

### 4. Styling, Trimming, Subtitles & Rendering
- `apply_style(project_id, preset_id_or_name=None, style_overrides=None)` — Switch preset and/or override style keys (`fontFamily`, `fontSize`, `wordSpacing`, `letterSpacing`, `positionY`, `primaryColor`, `activeColor`, `backgroundEnabled`, `animationType`, etc.).
- `trim_or_cut_video(project_id, trim_start_seconds=None, trim_end_seconds=None, keep_start=None, keep_end=None, cut_ranges=None, keep_ranges=None, reset_trim=False, link_captions=True)` — Non-destructive trims/cuts with automatic caption ripple.
- `export_subtitles(project_id, format="srt"|"vtt", output_path=None, save_to_disk=True, text_transform="none")` — Export `.srt`/`.vtt` honoring edits and trims.
- `render_project(project_id, engine="auto"|"hyperframes"|"generative"|"hybrid"|"ass"|"dom", draft=False, output_path=None, encoder_mode="gpu_nvenc", video_quality="crf18", target_width=None, target_height=None, target_fps=None, ai_upscale=False, upscale_scale=2, upscale_model="realesr-animevideov3", overwrite=False, output_format="mp4"|"webm")` — Render final MP4 (or HyperFrames WebM).
- `quick_caption_and_render(video_path, preset_id_or_name="default", ..., engine="hybrid", target_fps=None, ...)` — One-shot transcribe + edit + trim + style + render (defaults to `engine="hybrid"`).

### 5. Motion Studio, Remotion & Legacy Tool Pointers (Handled by Dedicated Skills)

| Capability | Tools | Canonical Skill / Reference |
| :--- | :--- | :--- |
| **v6 HyperFrames Motion Studio** | `get_director_context`, `contact_sheet(overlay=False)`, `register_scene_asset`, `init_hyperframes_project`, `apply_hyperframes_scene`, `check_hyperframes_project(project_id=None, refresh=False)`, `hyperframes_snapshot` | **`autocaption-motion-studio`** (`references/hyperframes-orchestration.md`) |
| **Opt-In Remotion 4 & Stitcher** | `remotion_doctor(bootstrap=False, preset="full", force_reinstall=False)`, `init_remotion_scene`, `render_remotion_scene(frames, contact_sheet, transparent, project_id, ...)`, `stitch_video_clips(project_id, fit_mode, transitions, ...)` | **`autocaption-remotion-studio`** |
| **Legacy v5 / v4 Fallbacks** | `apply_generative_scene` + `contact_sheet(overlay=True)` (v5 transparent overlay only); `apply_motion_direction`, `generate_custom_scene_spec` (v4 fixed templates only) | **`autocaption-motion-studio`** (`references/v5-generative-fallback.md`) |

**Stale Host MCP Fallback:** If a recently added tool/parameter returns a schema error from a cached IDE stdio MCP session, invoke `<skills-dir>/autocaption-motion-studio/scripts/mcp_call.py` with the repo's `backend/venv` Python to call a fresh `backend/mcp_server.py` session directly.

## Recommended Workflows

### Workflow A: One-Shot Caption & Render
1. If a custom preset or font was named, call `list_presets()` / `list_fonts(query=...)` to verify exact IDs/families.
2. Call `quick_caption_and_render(...)` with requested edits, trims, and style.
3. Report `output_path`, `project_id`, duration, word count, and a concise transcript preview.

### Workflow B: Inspect Transcript, Surgical Edits & Render
1. Call `create_project_from_video(video_path, preset_id=..., auto_transcribe=True)` (or `list_projects()` + `get_captions(project_id)`).
2. Inspect `segments` / `transcript_preview`, then apply `edit_captions(...)`, `trim_or_cut_video(...)`, and/or `apply_style(...)`.
3. Call `export_subtitles(project_id, format="srt")` if requested, then `render_project(project_id, engine="auto")` and report the final MP4 path.

### Workflow C: Custom Adobe CC / Windows PC Font Style
1. Locate the preset via `list_presets()` (or save via `save_custom_preset(..., preset_id=...)`).
2. Apply it via `apply_style` or `quick_caption_and_render`, keeping `engine="auto"` (routes standard captioned projects to `"hybrid"` so headless Chromium renders the exact Adobe CC/PC font 1:1 with the editor preview).
