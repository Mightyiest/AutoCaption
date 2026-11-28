# AutoCaption Studio ⚡

A high-performance, real-time AI video captioning, styling, and rendering studio designed for creators, editors, and social media repurposing (TikTok, YouTube Shorts, Instagram Reels).

Built with **Faster-Whisper AI**, **Apple Pro Studio Design System**, and **1:1 visual parity** between the live preview canvas and hardcoded video exports.

---

## 🌟 Key Features

### 🎙️ 1. Faster-Whisper Speech-to-Text (Offline AI)
- **Millisecond-Accurate Word Timestamps**: Powered by Faster-Whisper (CTranslate2) with Silero Voice Activity Detection (VAD).
- **Offline Model Cache Manager**: One-click download and offline execution of Whisper models (`Tiny`, `Base`, `Small`, `Medium`, `Large-v3-Turbo`, `Large-v3`).
- **Zero API Fees**: Runs 100% locally on your NVIDIA GPU (CUDA) or multi-threaded CPU with AVX2 vector instructions.

### 🎨 2. Creator Presets, Custom Styles & Fonts
- **Built-in & Custom Style Presets**:
  - **14 Built-in Presets** loaded from a canonical shared `builtinPresets.json` (`Default Clean`, `Hormozi Impact`, `MrBeast Explosive`, `Neon Cyberpunk`, `Fire Flame`, `Apple Keynote Glass`, `Clean Frosted Pill`, `Comic Marker`, and more).
  - **Custom Preset Style Creator & Manager**: Save, update, rename, duplicate, delete, import, and export custom presets (persisted to `backend/storage/custom_presets.json` and synced across the Style Inspector, Batch Mode, and MCP).
- **Adobe CC & Windows PC System Font Sync**: Automatically discovers Built-in, **Adobe Creative Cloud**, and **Windows System** fonts (e.g. *Alphabet Soup*) alongside font size, word spacing, letter spacing, placement, strokes, shadows, glow radiance, animations, and background pills.
- **Pacing & Cleanup Controls**:
  - Adjustable words per line (1 to 6), punctuation stripping, and **Persistent Transcript Cleanup Rules** (`backend/storage/cleanup_rules.json`) for saved word-removal and auto-replace rules.

### 🎛️ 3. Pro Multi-Track NLE Timeline & Subtitles
- **Real-Time Visual Audio Waveform**: Decodes audio transients to line up caption starts with spoken vocal peaks.
- **Non-Destructive Multi-Clip Video Trimmer (`Video V1`)**: Trim start/end handles, split clips, remove middle sections, and optionally ripple-sync captions automatically across both live preview and exported renders.
- **Bird's-Eye Minimap Bar**: Full-duration overview bar with a draggable viewport window to glide across long videos.
- **NLE Track Header Controls**: Left-side sticky track headers with quick audio mute (`A1`) and caption counters (`C1`).
- **Interactive Trimming, Snapping & Subtitle Export**: Drag, trim, and split blocks with magnetic snapping, plus one-click `.srt` and `.vtt` subtitle export honoring edited words and trimmed timelines.

### 🚀 4. High-Fidelity Video Export & Batch Studio
- **1:1 Visual Parity (`hybrid` & `client_canvas`)**: Browser Canvas 2D renderer (`captionCanvasRenderer.js`) paired with FFmpeg hardware NVENC / x264 compositing (`hybrid`), standalone `client_canvas`, `dom`, or fast `ass` draft exports.
- **Batch Multi-Export Studio**: Queue multiple local videos or saved projects with **Auto-Transcribe on Upload**, standalone **Transcribe All**, live caption preview per clip, custom preset overrides, and `hybrid` rendering.
- **Multi-Aspect Ratio & Native FPS**: 9:16 Vertical (Shorts/TikTok), 1:1 Square (Instagram/Feed), 4:5 Portrait, and 16:9 Landscape while preserving native framerate (FPS).

---

## ⌨️ Keyboard Shortcuts Cheat Sheet

| Shortcut | Action | Scope |
| :--- | :--- | :--- |
| <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>⌘</kbd> + <kbd>Z</kbd> | **Undo** last change (moves, text edits, splits, deletes) | Global |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> / <kbd>Ctrl</kbd> + <kbd>Y</kbd> | **Redo** previously undone action | Global |
| <kbd>Space</kbd> or <kbd>K</kbd> | **Play / Pause** video playback | Transport |
| <kbd>S</kbd> | **Split Caption Block** at current playhead | Timeline |
| <kbd>Delete</kbd> or <kbd>Backspace</kbd> | **Delete** the selected caption block | Timeline |
| <kbd>Ctrl</kbd> + <kbd>D</kbd> / <kbd>⌘</kbd> + <kbd>D</kbd> | **Duplicate** selected caption block | Timeline |
| <kbd>←</kbd> / <kbd>→</kbd> (or <kbd>J</kbd> / <kbd>L</kbd>) | **Step 0.1s** (Hold <kbd>Shift</kbd> to step 2.0s) | Transport |
| <kbd>↑</kbd> / <kbd>↓</kbd> | **Select Previous / Next Caption** | Timeline & List |
| <kbd>M</kbd> | Toggle **Magnetic Snapping** | Timeline |
| <kbd>N</kbd> | Toggle **Auto-Follow Playhead** | Timeline |
| <kbd>F</kbd> or <kbd>Ctrl</kbd> + <kbd>0</kbd> | **Zoom to Fit** entire duration | Timeline |
| <kbd>Ctrl</kbd> + <kbd>+</kbd> / <kbd>Ctrl</kbd> + <kbd>-</kbd> | **Zoom In / Out** horizontally | Timeline |
| <kbd>Ctrl</kbd> + <kbd>Wheel</kbd> | Smooth interactive timeline zooming | Timeline |
| <kbd>?</kbd> or <kbd>F1</kbd> | Open **Help & Shortcuts Cheat Sheet** | Global |
| <kbd>Escape</kbd> | Deselect block / Close modal / Exit text input | Global |

---

## ⚡ Quick Start & Setup

### 1. Prerequisites
- **Python 3.10+**
- **Node.js 18+**
- **NVIDIA GPU** (Optional, for CUDA acceleration)

### 2. Automated Installation
Run the installer script to set up Python dependencies, fonts, and frontend packages:
```cmd
install_requirements.bat
```

### 3. Launch Development Server
Launch both the FastAPI backend and Vite frontend with a single click:
```cmd
run_dev.bat
```
- **Frontend App**: `http://localhost:5173`
- **Backend API**: `http://127.0.0.1:8000`

---

## 🤖 MCP Server Automation (Antigravity / AI Agents)

AutoCaption Studio includes a **standalone local Stdio MCP server** (`backend/mcp_server.py`) so AI coding agents like **Antigravity** (or Claude Desktop / Cursor) can transcribe videos, apply custom Adobe CC presets, remove unwanted words or trailing words, trim/cut video segments, export `.srt`/`.vtt` subtitles, and render final captioned MP4s directly from natural-language prompts.

### 1. How It Works
- **On-Demand Standalone Execution**: Your MCP client launches `backend/mcp_server.py` automatically via Stdio JSON-RPC — you do **not** need `run_dev.bat` or the FastAPI web server running.
- **100% Synced with AutoCaption Web UI**:
  - Projects created or edited over MCP persist directly into `backend/storage/projects/` and appear immediately in the Web UI Projects Hub.
  - Custom presets (`backend/storage/custom_presets.json`) and persistent cleanup rules (`backend/storage/cleanup_rules.json`) are shared live between Editor, Batch Mode, and MCP.

### 2. Prerequisites
1. **Install Backend & Frontend Dependencies** (includes `mcp>=1.2.0` in `backend/venv`):
   ```cmd
   install_requirements.bat
   ```
2. **Build the Frontend Bundle** (used by the headless `hybrid` Canvas 2D renderer — also auto-rebuilt if missing or stale):
   ```cmd
   cd frontend
   npm run build
   ```
3. **Browser for `hybrid` / `dom` Rendering**: Google Chrome or Microsoft Edge installed locally on Windows (used automatically in `--headless=new` mode to execute `captionCanvasRenderer.js` with 100% preview parity and Adobe CC / PC font loading).

### 3. Antigravity MCP Configuration
Add or merge the `autocaption` server entry into your global Antigravity MCP config file at:

`C:\Users\<YOUR_USER>\.gemini\config\mcp_config.json`

```json
{
  "mcpServers": {
    "autocaption": {
      "command": "<PATH_TO_AUTOCAPTION>\\backend\\venv\\Scripts\\python.exe",
      "args": [
        "<PATH_TO_AUTOCAPTION>\\backend\\mcp_server.py"
      ],
      "env": {
        "AUTOCAPTION_MCP_MODE": "1",
        "PYTHONUNBUFFERED": "1",
        "TQDM_DISABLE": "1",
        "HF_HUB_DISABLE_PROGRESS_BARS": "1"
      }
    }
  }
}
```

> **Notes**:
> - Replace `<PATH_TO_AUTOCAPTION>` with your local repo folder (on Windows JSON, escape backslashes as `\\`, e.g. `c:\\Users\\ownin\\OneDrive\\Documents\\Antigravity Project\\AutoCaption-main`).
> - Keep `AUTOCAPTION_MCP_MODE="1"` so Whisper/FFmpeg/server logs route cleanly to `stderr` without corrupting Stdio JSON-RPC on `stdout`.
> - Reload or restart Antigravity MCP servers after editing `mcp_config.json`.
> - When using Antigravity, the companion workflow skill (`C:\Users\<YOUR_USER>\.gemini\config\skills\autocaption-mcp\SKILL.md`) automatically guides the agent on preset discovery, end-word cleanup, and `hybrid` rendering.

### 4. Core Defaults & Export Behavior
- **Default Render Engine (`engine="hybrid"`)**: Runs AutoCaption's exact browser Canvas 2D renderer (`captionCanvasRenderer.js` + `exportTransparentCaptionTrack`) in headless Chrome/Edge with Built-in + Adobe CC + Windows PC fonts, then composites the VP9 alpha overlay onto the native video via FFmpeg NVENC/x264. Pass `engine="ass"` for fast draft renders or `engine="dom"` for Chromium DOM burn-in.
- **Default Preset (`preset_id="default"`)**: Defaults to **Default Clean** (Auto-Emoji and Smart Keyword Emphasis disabled), matching the Web UI default. Pass any built-in preset (e.g. `"hormozi"`, `"mrbeast"`) or saved custom preset name/ID.
- **Default Output Location**: Saves next to your original source video as `<source_dir>/<stem>_captioned.mp4` (auto-deduplicated to `_captioned_2.mp4`, etc. so original footage is never overwritten). Internal files under `backend/storage/uploads/` fall back to `backend/storage/exports/`. Pass `output_path` to override.

### 5. Available MCP Tools (21 Tools)

| Category | Tools | Purpose |
| :--- | :--- | :--- |
| **Presets & Fonts** | `list_presets`, `get_preset`, `save_custom_preset`, `delete_custom_preset`, `list_fonts` | Discover built-in/custom styles, save reusable custom presets, and search Built-in, Adobe CC, and Windows PC fonts (e.g. `Alphabet Soup`). |
| **Media & Projects** | `probe_media`, `list_projects`, `get_project`, `delete_project`, `create_project_from_video` | Inspect video specs, manage saved Projects Hub entries, or link a local video into a synced project. |
| **Transcription & Editing** | `transcribe_project`, `get_captions`, `edit_captions` | Run Faster-Whisper word-level transcription, inspect timestamps, remove keywords/fillers, remove start/end words (`remove_end_words_count`, `remove_end_matching_word`, `remove_first_words_count`, `remove_first_matching_word`), remove time ranges, find & replace, strip punctuation, rechunk words, and toggle emojis/emphasis. |
| **Cleanup Rules** | `list_cleanup_rules`, `add_cleanup_rule`, `delete_cleanup_rule` | Manage disk-backed permanent remove/auto-replace rules (`position`: `"any"`, `"start"`, `"end"`) applied across Editor, Batch, and MCP. |
| **Styling, Trim & Render** | `apply_style`, `trim_or_cut_video`, `export_subtitles`, `render_project`, `quick_caption_and_render` | Apply presets/style overrides, perform non-destructive start/end trims or middle cuts with caption ripple, export `.srt`/`.vtt`, render final MP4 (`hybrid`/`ass`/`dom`), or run the full pipeline in one call. |

### 6. Example Agent Prompts
- *"Caption `C:\Videos\clip.mp4` using my `Alphabet Soup` custom preset, remove the word at the end, and render it next to the original file."*
- *"Check `clip.mp4`, remove filler words (`um`, `uh`) and the phrase `thanks for watching` if it appears at the end, export an `.srt` file, and render with the `hormozi` style."*
- *"Cut out `00:04.0` to `00:06.5` from my latest project, keep captions synced, apply `Default Clean` style with yellow active highlight, and render."*
- *"Add a permanent cleanup rule to always replace `auto caption` with `AutoCaption`, and remove `subscribe` when it appears at the end of a video."*

### 7. Staying in Sync with Future AutoCaption Updates
Built-in presets (`frontend/src/engine/builtinPresets.json`), custom presets, cleanup rules, clip trimming math (`caption_ops.py`), and the Canvas 2D renderer (`hybrid_headless_renderer.py` with automatic `frontend/dist` staleness rebuild) stay synced with MCP automatically. You only need to update `backend/mcp_server.py` if you introduce brand-new MCP actions or parameters.

---

## 📁 Repository Structure

```
AutoCaption/
├── backend/
│   ├── app.py                        # FastAPI REST API & routes
│   ├── mcp_server.py                 # Standalone Stdio MCP server (21 automation tools)
│   ├── hybrid_headless_renderer.py   # Headless Chrome/Edge Canvas 2D WebM + FFmpeg renderer
│   ├── transcriber.py                # Faster-Whisper AI speech alignment & VAD
│   ├── renderer.py                   # FFmpeg libass subtitle burning & hybrid compositing engine
│   ├── project_store.py              # Synced Projects Hub JSON store & export path resolution
│   ├── presets_store.py              # Shared built-in + custom presets persistence
│   ├── cleanup_rules.py              # Persistent remove / auto-replace cleanup rules
│   ├── caption_ops.py                # Word edits, trims, middle cuts & ripple projection
│   ├── subtitle_exporter.py          # SRT & WebVTT exporter
│   └── storage/                      # Local uploads, exports, projects, fonts, presets & rules
├── frontend/
│   ├── headless-render.html          # Headless Canvas 2D render harness entry
│   ├── src/
│   │   ├── components/
│   │   │   ├── Navbar.jsx                # Translucent header & AI model selector
│   │   │   ├── VideoPlayer.jsx           # Canvas video stage & transport scrubber
│   │   │   ├── CaptionListEditor.jsx     # Transcript editor, cleanup shortcut & SRT/VTT export
│   │   │   ├── StyleInspector.jsx        # Custom Preset Creator, Adobe/PC fonts & style controls
│   │   │   ├── HorizontalTimeline.jsx    # Multi-track NLE timeline & Video V1 clip trimmer
│   │   │   ├── AudioWaveformTrack.jsx    # Real-time PCM audio waveform canvas
│   │   │   ├── TimelineMinimap.jsx       # Bird's-eye overview minimap bar
│   │   │   ├── BatchExportModal.jsx      # Batch queue, Auto-Transcribe on Upload & Hybrid engine
│   │   │   ├── KeywordLibraryModal.jsx   # Keyword/Emoji & Transcript Cleanup Rules manager
│   │   │   ├── HelpModal.jsx             # Guide & keyboard shortcuts modal
│   │   │   ├── UploadModal.jsx           # Video import sheet
│   │   │   ├── ExportModal.jsx           # Resolution, engine & quality export sheet
│   │   │   └── SettingsModal.jsx         # Offline AI models manager
│   │   ├── engine/
│   │   │   ├── builtinPresets.json       # Canonical built-in presets shared with backend/MCP
│   │   │   ├── presets.js                # Preset registry, custom presets & style sanitization
│   │   │   ├── cleanupRules.js           # Client transcript cleanup engine
│   │   │   ├── subtitleExporter.js       # Client SRT / WebVTT generator
│   │   │   ├── clipTimeline.js           # Non-destructive clip trimming & caption ripple math
│   │   │   ├── audioWaveformExtractor.js # Web Audio API PCM decoder
│   │   │   ├── useGlobalShortcuts.js     # Centralized keyboard shortcuts hook
│   │   │   └── timelineGeometry.js       # Timeline math, zooming, and snapping
│   │   └── store/
│   │       └── useEditorStore.js         # Central Zustand state store
├── install_requirements.bat          # Automated environment installer
└── run_dev.bat                       # Concurrent dev runner
```

---

## 📜 License
MIT License. Built with ❤️ for video creators and editors.
