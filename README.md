# AutoCaption Studio ⚡

A high-performance, real-time AI video captioning, styling, motion graphics, and export studio designed for creators, editors, and social media repurposing (TikTok, YouTube Shorts, Instagram Reels, and YouTube Product Launch films).

Built with **Faster-Whisper AI**, **HyperFrames (`v0.10.15`)**, **Canvas 2D / Chromium Motion Engines**, **Opt-In Remotion 4 (`React + TSX`) + Multi-Clip Stitcher (`stitch_video_clips`)**, and **1:1 visual parity** between live previews and rendered MP4/WebM exports.

---

## 🌟 Key Features

### 🎙️ 1. Faster-Whisper Speech-to-Text (Offline AI)
- **Millisecond-Accurate Word Timestamps**: Powered by Faster-Whisper (CTranslate2) with Silero Voice Activity Detection (VAD) and per-word vocal RMS `energy` extraction.
- **Offline Model Cache Manager**: One-click download and offline execution of Whisper models (`Tiny`, `Base`, `Small`, `Medium`, `Large-v3-Turbo`, `Large-v3`).
- **Zero API Fees**: Runs 100% locally on your NVIDIA GPU (CUDA) or multi-threaded CPU with AVX2 vector instructions.

### 🎨 2. Creator Presets, Custom Styles & System Fonts
- **Built-in & Custom Style Presets**: 14+ canonical built-in presets (`builtinPresets.json`), Dynamic Grid & AI Motion Director presets, plus a full Custom Preset Style Creator persisted to `backend/storage/custom_presets.json`.
- **Adobe CC & Windows PC System Font Sync**: Automatically discovers Built-in, **Adobe Creative Cloud**, and **Windows System** fonts and stages them automatically for headless Chromium, `libass`, HyperFrames, and Remotion compositions.
- **Pacing & Cleanup Controls**: Adjustable words per line (1 to 8), punctuation stripping, and persistent Transcript Cleanup Rules (`backend/storage/cleanup_rules.json`).

### 🎬 3. v6 HyperFrames Motion Graphics & Multi-Style Animation Studio
- **v6 HyperFrames Engine (`engine="hyperframes"`)**: Unifies source `<video>` and `<audio>` tracks with deterministic HTML/CSS/SVG/Canvas/GSAP/`acMotion` scenes at **60fps**, unlocking speaker PiP reframing, split-screen kinetic typography, variable-axis vocal waves, morphing Dynamic Island UI caption capsules, energy punch zooms, multi-track audio ducking, and 1-frame-accurate QA snapshots.
- **Opt-In Remotion 4 Studio & Multi-Clip Stitcher (`autocaption-remotion-studio` + `stitch_video_clips`)**: Zero per-project `node_modules` via one shared sidecar outside OneDrive (`lean`/`full` presets with React 19, Tailwind v4, 3D React Three Fiber, Lottie, Maps), Faster-Whisper `Caption[]` + staged Adobe CC/PC font bridge, single-pass batch QA stills, **transparent WebM/ProRes 4444 alpha overlays** (`<video class="clip">` ready for HyperFrames), and Rec.709 / `48 kHz` AAC multi-clip stitching (`cut`, `fade`, `dissolve`, `wipe*`, `fadeblack`, per-seam transitions, and `contain`/`cover` framing).
- **Multi-Style Fluid Motion Graphics (`fluid-motion-graphics` skill)**: Standalone 60fps HyperFrames videos across **any** motion design style — kinetic typography & variable-font reels, single-object UI & shape morphing loops, geometric/Truchet/3D point-cloud animations, showreels, and multi-scene presentations (Google Keynote, Apple/Linear craft, Swiss/Brutalist, editorial) — with music/SFX-only (no narration), tactile UI foley, seamless loops, OR **Gemini TTS** / **ElevenLabs** (`xi-api-key`) voiceovers.
- **Legacy v5 Generative Engine (`engine="generative"`)**: Preserved transparent-PNG headless Chromium overlay fallback (`scene.html`) when HyperFrames is unavailable.

### 🎛️ 4. Pro Multi-Track NLE Timeline & Batch Export
- **Real-Time Audio Waveform, Minimap & Non-Destructive Trimmer (`Video V1`)**: Split, trim, ripple-sync captions, and export `.srt` / `.vtt`.
- **1:1 Visual Parity Exports**: Hardware NVENC / x264 compositing (`hybrid`), HyperFrames (`hyperframes`), Generative (`generative`), `client_canvas`, `dom`, and `ass` draft modes across `9:16`, `1:1`, `4:5`, and `16:9`.

---

## ⚡ Quick Start & Setup (AutoCaption + HyperFrames)

### 1. Prerequisites
- **Python 3.10+**
- **Node.js 20+** *(required for Vite frontend & HyperFrames CLI/Chromium rendering)*
- **FFmpeg & FFprobe** installed and available on your system `PATH`
- **Google Chrome or Microsoft Edge** installed locally for headless Canvas 2D / HyperFrames rendering
- **NVIDIA GPU** *(optional, for CUDA Whisper & NVENC encoding)*

### 2. Automated Installation (Recommended)
Run the installer script to set up the Python venv (`backend/venv`), frontend npm packages, **backend HyperFrames (`hyperframes@^0.10.15` + `puppeteer-core`)**, fonts, and Whisper models:
```cmd
install_requirements.bat
```

### 3. Manual Setup / Verifying HyperFrames
If installing manually step by step (or troubleshooting HyperFrames):

```powershell
# 1. Backend Python environment
python -m venv backend\venv
backend\venv\Scripts\python.exe -m pip install -r backend\requirements.txt

# 2. Frontend dependencies & production bundle
cd frontend
npm install
npm run build
cd ..

# 3. Backend HyperFrames engine dependencies
cd backend
npm install

# 4. Verify HyperFrames Chromium, Node & FFmpeg environment
node node_modules\hyperframes\bin\hyperframes.mjs doctor
cd ..
```

### 4. Launch Development Server
Launch both FastAPI (`http://127.0.0.1:8000`) and Vite (`http://localhost:5173`) concurrently:
```cmd
run_dev.bat
```

---

## 🤖 Installing Global & Repo Agent Skills (Antigravity / Claude Code / Codex / Cursor)

AutoCaption ships with **three core portable AI Agent Skills** plus **one opt-in Remotion Studio skill** inside [`skills/`](skills/) so any coding agent can operate the full AutoCaption MCP + HyperFrames + multi-style motion graphics (+ optional Remotion 4) pipeline:

| Skill | Folder | Install | Purpose |
| :--- | :--- | :--- | :--- |
| **`autocaption-mcp`** | [`skills/autocaption-mcp/`](skills/autocaption-mcp/SKILL.md) | Core (default) | Transcribe, edit end-words/fillers, apply custom Adobe CC/PC presets, trim video, export SRT/VTT, and render 1:1 MP4s via MCP. |
| **`autocaption-motion-studio`** | [`skills/autocaption-motion-studio/`](skills/autocaption-motion-studio/SKILL.md) | Core (default) | Orchestrate out-of-this-world 60fps v6 HyperFrames + v5 Generative video captions: speaker PiP/split-screen, variable-axis vocal waves, morphing UI caption pills, velocity-blur carries, procedural/3D cutaways, Nano Banana plates, and 2-round visual QA. |
| **`fluid-motion-graphics`** | [`skills/fluid-motion-graphics/`](skills/fluid-motion-graphics/SKILL.md) | Core (default) | Build standalone 60fps motion graphics in any style — kinetic typography reels, single-object UI/shape morphing loops, geometric/Truchet/3D point-cloud studies, showreels, and multi-scene presentations (Google, Apple/Linear, Brutalist, editorial) — music/SFX-only (no narration) OR Gemini/ElevenLabs voiced. |
| **`autocaption-remotion-studio`** | [`skills/autocaption-remotion-studio/`](skills/autocaption-remotion-studio/SKILL.md) | **Opt-in** (`--with-remotion`) | Build deterministic 60fps **Remotion 4 (`React + TSX`)** intros, outros, promos, 3D React Three Fiber scenes, Lottie overlays, Maps, and Whisper-driven reels via AutoCaption's shared sidecar & multi-clip stitcher. |

### Option A — One-Click Windows Skill Installer
Installs all core AutoCaption skills to `~/.gemini/config/skills/` **and** syncs the full official 9-skill HyperFrames pack (`hyperframes`, `hyperframes-cli`, `hyperframes-registry`, `media-use`, `figma`, `remotion-to-hyperframes`, `reverse-any-video`, `slideshow`, `style-sampling`):
```cmd
install_skills.bat
```
*(Pass `--no-pause` for non-interactive shells or CI.)*

### Option B — Cross-Platform Python Installer
```bash
# Core Antigravity / Gemini global skills + official HyperFrames skills
python scripts/install_skills.py --with-hyperframes

# Also mirror to Claude Code (~/.claude/skills), ~/.agents/skills, or this repo's .agents/skills:
python scripts/install_skills.py --with-hyperframes --claude --agents --workspace

# Preview without copying files:
python scripts/install_skills.py --dry-run
```

### Option C — Opt-In Remotion Studio (`autocaption-remotion-studio`)
Add **Remotion 4 (`React + TSX`, Tailwind v4, `@remotion/captions`, `@remotion/transitions`, `@remotion/google-fonts`)** alongside HyperFrames for `remotion.dev/prompts`-style cinematic intros, studio outros, 3D data visuals, Lottie overlays, and Whisper-synced reels — with **zero per-project `node_modules`**:

```cmd
:: Windows one-click (Core + HyperFrames + Remotion skill + upstream remotion-best-practices + Full sidecar)
install_skills.bat --with-remotion --setup-remotion-sidecar
```

```bash
# Cross-platform Python installer (explicit Full preset — includes 3D R3F & Lottie)
python scripts/install_skills.py --with-hyperframes --with-remotion --setup-remotion-sidecar --remotion-preset full

# Or lightweight Lean preset (skip 3D React Three Fiber & Lottie):
python scripts/install_skills.py --with-hyperframes --with-remotion --setup-remotion-sidecar --remotion-preset lean
```

- **Single Shared Runtime Outside OneDrive:** Bootstrapped once at `%LOCALAPPDATA%\AutoCaption\remotion_sidecar` (Windows) or `~/.cache/autocaption/remotion_sidecar` (macOS/Linux), overridable via `AUTOCAPTION_REMOTION_DIR`. Reuses HyperFrames' cached `chrome-headless-shell` and NVIDIA NVENC bitrate encoding automatically.
- **Presets:**
  - **`lean`:** `remotion`, `@remotion/{cli,bundler,renderer,transitions,captions,google-fonts,media-utils,noise}`, Tailwind v4, React 19, TypeScript.
  - **`full` *(default)*:** Everything in `lean` **plus** `@remotion/three`, `@react-three/fiber`, `three`, `@remotion/lottie`, and `lottie-web`.
- **Remotion Dual-License Notice:** Remotion is **`$0` free** for individuals, non-profits, and teams/companies with **3 or fewer people**; a paid Remotion company license is required for for-profit companies with **4 or more employees** (see [remotion.dev/license](https://remotion.dev/license)).

### Option D — Universal `skills` CLI or Manual HyperFrames / Remotion Skill Sync
```bash
# Install AutoCaption skills via Vercel/Agent Skills CLI:
npx skills add Mightyiest/AutoCaption

# Install ONLY the umbrella Remotion skill (avoids caption/markup trigger collisions from all 14 skills):
npx skills add remotion-dev/skills --skill remotion-best-practices -a antigravity -g -y

# Install/refresh HyperFrames official skills directly from backend/:
cd backend
npx hyperframes skills
```

### Optional Environment Variables (Voice Providers & Repo Auto-Discovery)
The helper scripts inside `autocaption-motion-studio` auto-detect the repo when invoked from the repo directory; when invoking from another directory, set `AUTOCAPTION_REPO`. Standalone motion graphics (`fluid-motion-graphics`) work out of the box with music/SFX only (zero API keys needed); configure a TTS provider only when you want synthesized narration:

```powershell
# Optional: only needed when running skill scripts outside the repo folder
$env:AUTOCAPTION_REPO = "C:\path\to\AutoCaption"

# Optional: override the shared Remotion sidecar location (default: %LOCALAPPDATA%\AutoCaption\remotion_sidecar)
$env:AUTOCAPTION_REMOTION_DIR = "C:\path\to\remotion_sidecar"

# Option 1: Gemini TTS (default for launch narration)
$env:GEMINI_API_KEY = "your-gemini-api-key"

# Option 2: ElevenLabs TTS (bring your own voice / cloned voice ID)
$env:ELEVENLABS_API_KEY = "your-elevenlabs-api-key"
$env:ELEVENLABS_VOICE_ID = "your-preferred-voice-id"   # optional
```

---

## 🛠️ MCP Server Automation (`backend/mcp_server.py`)

AutoCaption Studio runs a **standalone local Stdio MCP server** (no `run_dev.bat` or FastAPI needed) synced 1:1 with the Web UI Projects Hub (`backend/storage/projects/`), presets, and cleanup rules.

### Antigravity MCP Configuration
Add to `~/.gemini/config/mcp_config.json`:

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

### Available MCP Tools (35 Tools: 31 Core + 4 Opt-In Remotion & Stitcher)

| Category | Tools | Purpose |
| :--- | :--- | :--- |
| **Presets & Fonts** | `list_presets`, `get_preset`, `save_custom_preset`, `delete_custom_preset`, `list_fonts` | Discover built-in/custom styles, save custom presets, and search Built-in, Adobe CC, and Windows PC fonts. |
| **Media & Projects** | `probe_media`, `list_projects`, `get_project`, `delete_project`, `create_project_from_video` | Inspect media specs, manage Projects Hub entries, or create synced projects. |
| **Transcription & Edits** | `transcribe_project`, `get_captions`, `edit_captions`, `list_cleanup_rules`, `add_cleanup_rule`, `delete_cleanup_rule` | Whisper word timestamps + energy, surgical word/range edits, and persistent cleanup rules. |
| **Styling, Trim & Render** | `apply_style`, `trim_or_cut_video`, `export_subtitles`, `render_project`, `quick_caption_and_render` | Apply styles, non-destructive trims/cuts with ripple, export `.srt`/`.vtt`, render (`auto`/`hyperframes`/`generative`/`hybrid`/`ass`/`dom`). |
| **v6 HyperFrames Motion Studio** | `get_director_context`, `contact_sheet` *(raw source frames `overlay=False`)*, `register_scene_asset`, `init_hyperframes_project`, `apply_hyperframes_scene`, `check_hyperframes_project` *(also env doctor when `project_id` omitted)*, `hyperframes_snapshot` | Provision `hyperframes/` workspaces with `director_context.js` + staged fonts, sync Nano Banana assets immediately into `hyperframes/assets/media/`, validate & snapshot seams, and render 60fps bespoke compositions. |
| **Legacy v5 / v4 Director** | `apply_generative_scene` *(Legacy v5)*, `contact_sheet(overlay=True)` *(Legacy v5)*, `apply_motion_direction` *(Legacy v4)*, `generate_custom_scene_spec` *(Legacy v4)* | Preserved legacy transparent-PNG (`scene.html`) and template-bound JSON beat director fallbacks; prefer v6 HyperFrames for all new bespoke motion graphics. |
| **Remotion Studio & Stitcher (Opt-In)** | `remotion_doctor` *(supports `bootstrap=True`)*, `init_remotion_scene`, `render_remotion_scene` *(batch `frames` + `contact_sheet`, `transparent` WebM/ProRes 4444 alpha, `project_id`)*, `stitch_video_clips` *(per-seam `transitions`, `fit_mode`, `project_id`)* | Diagnose/bootstrap shared Remotion sidecar (`lean`/`full`), scaffold zero-`node_modules` TSX scenes (standalone or Whisper-linked), render pre-flight stills/60fps MP4s/transparent alpha overlays, and stitch clips with Rec.709 / 48 kHz AAC parity. |

### Bridging HyperFrames & Remotion
1. **Whisper → Remotion Captions:** Call `init_remotion_scene(project_id=...)` to auto-export Faster-Whisper word timestamps, RMS vocal `energy`, staged Adobe CC/PC fonts, and trimmed media into `@remotion/captions` `Caption[]` + `props.json`.
2. **Transparent Alpha Overlays → HyperFrames:** Render Remotion 3D/Lottie/HUD elements with `render_remotion_scene(..., mode="video", transparent=True)` (`vp9` `yuva420p` `.webm` or `prores` `4444` `.mov`) and drop straight into `hyperframes/index.html` as `<video class="clip">`.
3. **Intro + Main + Outro Assembly:** Combine any Remotion intro/outro with an AutoCaption main export via `stitch_video_clips(clip_paths=[...], transition="fade", project_id=...)` with Rec.709 / `48 kHz` stereo AAC normalization.

---

## ⌨️ Keyboard Shortcuts Cheat Sheet

| Shortcut | Action | Scope |
| :--- | :--- | :--- |
| <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>⌘</kbd> + <kbd>Z</kbd> | **Undo** last change | Global |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> / <kbd>Ctrl</kbd> + <kbd>Y</kbd> | **Redo** undone action | Global |
| <kbd>Space</kbd> or <kbd>K</kbd> | **Play / Pause** video playback | Transport |
| <kbd>S</kbd> | **Split Caption Block** at playhead | Timeline |
| <kbd>Delete</kbd> / <kbd>Backspace</kbd> | **Delete** selected block | Timeline |
| <kbd>Ctrl</kbd> + <kbd>D</kbd> / <kbd>⌘</kbd> + <kbd>D</kbd> | **Duplicate** selected block | Timeline |
| <kbd>←</kbd> / <kbd>→</kbd> (`J` / `L`) | **Step 0.1s** (`Shift` = 2.0s) | Transport |
| <kbd>F</kbd> or <kbd>Ctrl</kbd> + <kbd>0</kbd> | **Zoom to Fit** timeline | Timeline |
| <kbd>?</kbd> or <kbd>F1</kbd> | Open **Help & Shortcuts** | Global |

---

## 📁 Repository Structure

```
AutoCaption/
├── backend/
│   ├── app.py                        # FastAPI REST API & routes
│   ├── mcp_server.py                 # Standalone Stdio MCP server
│   ├── hyperframes_renderer.py       # v6 HyperFrames scaffolding, font staging & CLI render bridge
│   ├── remotion_renderer.py          # Opt-in Remotion 4 sidecar bridge, Whisper Caption[] export & clip stitcher
│   ├── remotion_sidecar/             # Lean/Full Remotion 4 sidecar templates & external-scene bundler/renderer
│   ├── generative_renderer.py        # v5 Generative Chromium PNG overlay renderer
│   ├── hybrid_headless_renderer.py   # Headless Chrome/Edge Canvas 2D WebM + FFmpeg renderer
│   ├── transcriber.py                # Faster-Whisper AI speech alignment & vocal energy
│   ├── renderer.py                   # FFmpeg libass subtitle burning & hybrid/audio muxing
│   ├── project_store.py              # Synced Projects Hub JSON store
│   ├── presets_store.py              # Shared built-in + custom presets persistence
│   ├── package.json                  # Backend Node dependencies (hyperframes ^0.10.15)
│   └── storage/                      # Local uploads, exports, projects, fonts & vendor assets
├── frontend/
│   ├── headless-render.html          # Headless Canvas 2D render harness entry
│   └── src/                          # React 19 Studio UI, Canvas 2D / Dynamic Grid / AI Director engines
├── skills/                           # Portable bundled Agent Skills (installed via install_skills.py)
│   ├── autocaption-mcp/
│   ├── autocaption-motion-studio/
│   ├── autocaption-remotion-studio/  # Opt-in Remotion 4 (React/TSX, 3D R3F, Lottie, Stitcher) skill
│   └── fluid-motion-graphics/        # Multi-style 60fps motion graphics (type, UI morph, 3D, launches)
├── scripts/
│   └── install_skills.py             # Cross-platform global/workspace skill installer
├── AGENTS.md                         # Codebase map & developer architecture/hygiene rules
├── install_requirements.bat          # Full Windows installer (Python, Frontend, HyperFrames, Fonts, Whisper)
├── install_skills.bat                # One-click Agent Skills + HyperFrames skills installer (+ optional --with-remotion)
└── run_dev.bat                       # Concurrent FastAPI + Vite dev runner
```

---

## 📜 License
MIT License. Built with ❤️ for video creators and editors.
