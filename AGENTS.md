# AutoCaption Studio — Codebase Map & Developer Rules

AutoCaption Studio is a local AI video captioning, styling, motion-graphics, and export studio delivering 1:1 visual parity across live browser previews, headless Canvas 2D exports, v6 HyperFrames compositions, and opt-in Remotion 4 sidecar renders. See [README.md](README.md) for setup and CLI usage.

## Repository Map

| Path | Role | Key Stack |
| :--- | :--- | :--- |
| [frontend/](frontend/) | Studio web editor, Canvas 2D preview/export harness, Projects Hub | React 19, Vite 8, Zustand, Canvas 2D |
| [backend/](backend/) | FastAPI server, 35-tool stdio MCP server, Whisper & render engines | Python 3.10+, FastAPI, Faster-Whisper, FFmpeg, Node 20+ |
| [backend/remotion_sidecar/](backend/remotion_sidecar/) | Opt-in Remotion 4 sidecar templates & external-scene runner | Remotion 4, React 19, Tailwind v4, TypeScript |
| [backend/storage/](backend/storage/) | Local projects, uploads, exports, fonts, vendor JS, waveforms | JSON project store, staged fonts, HyperFrames workspaces |
| [crates/](crates/) | Native Rust workspace (6 experimental/native crates) | `autocaption-{app,core,export,fonts,render,transcribe}` |
| [skills/](skills/) | 4 bundled portable Agent Skills (3 core + 1 opt-in Remotion) | `SKILL.md` + references + Python helper scripts |
| [scripts/install_skills.py](scripts/install_skills.py) | Cross-platform global/workspace skill installer & sidecar trigger | Python 3.10+ (`install_skills.bat` on Windows) |
| [run_dev.py](run_dev.py) / [run_dev.bat](run_dev.bat) | Concurrent FastAPI (`:8000`) + Vite (`:5173`) dev launchers | Python / Windows Batch |
| [install_requirements.bat](install_requirements.bat) | Full Windows setup (venv, frontend, HyperFrames, fonts, Whisper) | Windows Batch |

## Architecture Overview

### Frontend ([frontend/src/](frontend/src/))
- **State:** [frontend/src/store/useEditorStore.js](frontend/src/store/useEditorStore.js) owns project, caption, trim, style, and export state.
- **UI & Hub:** [ProjectsHub.jsx](frontend/src/components/ProjectsHub.jsx), [VideoPlayer.jsx](frontend/src/components/VideoPlayer.jsx), [StyleInspector.jsx](frontend/src/components/StyleInspector.jsx), [CaptionListEditor.jsx](frontend/src/components/CaptionListEditor.jsx), [HorizontalTimeline.jsx](frontend/src/components/HorizontalTimeline.jsx), [ExportModal.jsx](frontend/src/components/ExportModal.jsx), [BatchExportModal.jsx](frontend/src/components/BatchExportModal.jsx).
- **Canvas Engine & Headless Harness:** [captionCanvasRenderer.js](frontend/src/engine/captionCanvasRenderer.js), [builtinPresets.json](frontend/src/engine/builtinPresets.json), [dynamicGridRenderer.js](frontend/src/engine/dynamicGridRenderer.js), [aiDirectorRenderer.js](frontend/src/engine/aiDirectorRenderer.js), and [frontend/headless-render.html](frontend/headless-render.html) (used by headless Chromium for 1:1 `hybrid` exports).

### Backend ([backend/](backend/))
- **Servers & Persistence:** [app.py](backend/app.py) (FastAPI REST), [mcp_server.py](backend/mcp_server.py) (standalone 35-tool stdio MCP server, synced 1:1 with the Web UI), [project_store.py](backend/project_store.py), [presets_store.py](backend/presets_store.py), [caption_ops.py](backend/caption_ops.py), [cleanup_rules.py](backend/cleanup_rules.py).
- **Speech & Fonts:** [transcriber.py](backend/transcriber.py) (Faster-Whisper + VAD + per-word vocal RMS `energy`), [font_library.py](backend/font_library.py) (Built-in + Adobe CC + Windows PC dynamic font discovery and staging), [subtitle_exporter.py](backend/subtitle_exporter.py).
- **Render Engines** (see [backend/RENDERING_ENGINE.md](backend/RENDERING_ENGINE.md); `engine="auto"` resolves `hyperframes` > `generative` > `hybrid`):
  - **Hybrid Canvas 2D (`hybrid`, default for preset captions):** [hybrid_headless_renderer.py](backend/hybrid_headless_renderer.py) + [renderer.py](backend/renderer.py) (FFmpeg NVENC/x264 compositing).
  - **v6 HyperFrames (`hyperframes`, default for bespoke motion):** [hyperframes_renderer.py](backend/hyperframes_renderer.py) driving local pinned `backend/node_modules/hyperframes/bin/hyperframes.mjs` (`^0.10.15`) + [backend/storage/vendor/](backend/storage/vendor/).
  - **Opt-In Remotion 4 & Clip Stitcher:** [remotion_renderer.py](backend/remotion_renderer.py) + [backend/remotion_sidecar/](backend/remotion_sidecar/) (`render_scene.mjs`, `remotion.config.ts`, `starter/`), backed by one shared sidecar runtime outside OneDrive at `%LOCALAPPDATA%\AutoCaption\remotion_sidecar` (macOS/Linux: `~/.cache/autocaption/remotion_sidecar`, override `AUTOCAPTION_REMOTION_DIR`).
  - **Draft / Legacy Engines:** [renderer.py](backend/renderer.py) (`ass`), [dom_renderer.py](backend/dom_renderer.py) (`dom`), legacy v5 [generative_renderer.py](backend/generative_renderer.py) (`generative`), legacy v4 [motion_director_store.py](backend/motion_director_store.py).

### Bundled Agent Skills ([skills/](skills/))
- [autocaption-mcp](skills/autocaption-mcp/SKILL.md): Preset captioning, Adobe CC/PC fonts, word edits, trims, SRT/VTT, standard 1:1 MP4 renders.
- [autocaption-motion-studio](skills/autocaption-motion-studio/SKILL.md): Bespoke 60fps v6 HyperFrames captions-as-motion-graphics on a source video.
- [fluid-motion-graphics](skills/fluid-motion-graphics/SKILL.md): Standalone 60fps HyperFrames motion graphics (music/SFX or TTS, no talking-head captioning).
- [autocaption-remotion-studio](skills/autocaption-remotion-studio/SKILL.md) *(opt-in via `--with-remotion`)*: 60fps Remotion 4 (React/TSX, 3D R3F, Lottie, transparent WebM overlays) + Whisper bridge + `stitch_video_clips`.

## Core Developer Rules

1. **Strict MCP Stdout Hygiene:** `backend/mcp_server.py` communicates JSON-RPC over stdout. Never write logs, progress bars, or `print()` calls to stdout in MCP-imported modules — route all diagnostics to `stderr` / `log_msg` (`AUTOCAPTION_MCP_MODE=1`).
2. **Subprocess Safety (`shell=False`):** Always invoke FFmpeg, Node, HyperFrames CLI, and Remotion sidecar scripts with explicit argument lists (`shell=False`) and quoted paths in scripts/docs (repo paths commonly contain spaces).
3. **Outside-OneDrive Remotion Sidecar:** Never install per-project `node_modules` inside `backend/storage/projects/` or OneDrive folders. Keep Remotion packages solely in the shared sidecar directory (`%LOCALAPPDATA%\AutoCaption\remotion_sidecar` / `AUTOCAPTION_REMOTION_DIR`).
4. **DOM / Canvas Export Parity & Central State:** Keep visual style properties added to [StyleInspector.jsx](frontend/src/components/StyleInspector.jsx) or [builtinPresets.json](frontend/src/engine/builtinPresets.json) consistent across [captionCanvasRenderer.js](frontend/src/engine/captionCanvasRenderer.js), [hybrid_headless_renderer.py](backend/hybrid_headless_renderer.py), and [renderer.py](backend/renderer.py). Mutate frontend state only through [useEditorStore.js](frontend/src/store/useEditorStore.js).
5. **Dynamic Font Staging & Storage Discipline:** Resolve Built-in, Adobe CC, and Windows PC fonts via [font_library.py](backend/font_library.py) (staged into project `fonts.css` for Chromium/HyperFrames/Remotion). Keep project data inside `backend/storage/projects/`; MCP exports default beside the source video unless `output_path` is provided.
6. **Zero Personal Paths or Secrets:** Never commit personal user paths, usernames, or API keys (`GEMINI_API_KEY`, `ELEVENLABS_API_KEY`) into tracked source, docs, or skills.
