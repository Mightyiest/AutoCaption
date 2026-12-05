# AutoCaption Remotion 4 Sidecar Runtime

This directory is the **tracked template** for AutoCaption's opt-in Remotion 4 sidecar runtime.
At runtime, AutoCaption syncs this template into a single shared installation **outside OneDrive** so per-project scene folders stay tiny (zero per-project `node_modules`) and cloud sync never locks or duplicates thousands of npm files:

- **Windows (default):** `%LOCALAPPDATA%\AutoCaption\remotion_sidecar`
- **macOS / Linux (default):** `~/.cache/autocaption/remotion_sidecar`
- **Custom override:** set `AUTOCAPTION_REMOTION_DIR`

---

## Presets (`lean` vs. `full`)

Choose a preset when bootstrapping (`python backend/remotion_renderer.py --bootstrap --preset full` or `python scripts/install_skills.py --with-remotion --setup-remotion-sidecar --remotion-preset full`):

| Preset | Manifest | Included Capabilities |
| :--- | :--- | :--- |
| **`lean`** | `package.lean.json` | Remotion `4.0.548` core (`remotion`, `@remotion/cli`, `@remotion/bundler`, `@remotion/renderer`), `@remotion/transitions`, `@remotion/captions`, `@remotion/google-fonts`, `@remotion/media-utils`, `@remotion/noise`, `@remotion/tailwind-v4`, `tailwindcss` v4, React `19.3.1`, TypeScript `5.9.3`. Ideal for kinetic typography, UI/editorial motion graphics, intros/outros, and Whisper-synced captions. |
| **`full`** *(default)* | `package.full.json` | Everything in **`lean`** plus **3D WebGL** (`@remotion/three`, `@react-three/fiber` v9, `three`, `@types/three`) and **Lottie vector animations** (`@remotion/lottie`, `lottie-web`). |

The active runtime records its installed preset and Remotion version in `.preset.json` inside the sidecar directory.

---

## How External Scene Rendering Works

`render_scene.mjs` bundles and renders any external Remotion entry file (e.g. `projects/<id>/remotion/src/index.ts`) using `@remotion/bundler` and `@remotion/renderer` programmatically:

- Prepends the shared sidecar's `node_modules` to Webpack's `resolve.modules` and `resolveLoader.modules` and pins single-instance `react` / `react-dom` aliases so external scenes import `remotion`, `react`, `@remotion/captions`, `@remotion/transitions`, `@remotion/google-fonts`, `@remotion/three`, `@react-three/fiber`, `three`, `@remotion/lottie`, `lottie-web`, and Tailwind v4 utilities with **zero local `node_modules`**.
- Pre-creates an isolated temp bundle directory (`ac-remotion-bundle-*`) and unconditionally removes it in `finally`, `SIGINT`, `SIGTERM`, and `exit` handlers so failed compiles or aborts never leak `%TEMP%` directories.
- Reuses an existing Chromium / `chrome-headless-shell` executable via `--browser-executable` or `REMOTION_BROWSER_EXECUTABLE` when available, and shares a single `openBrowser()` instance across all frames during batch `--frames` still renders.
- Keeps hardware acceleration (e.g. NVENC) active cleanly for H.264 by passing `--video-bitrate` when `--hardware-acceleration` is not `disable`, automatically coercing `hardwareAcceleration` to `disable` for non-HW codecs (`vp8`, `vp9`, `prores`) and transparent alpha encodes.
- Routes all bundler/render progress logs strictly to `stderr` and writes **only one single-line JSON result object** to `stdout`.

### CLI Options

| Flag | Default | Description |
| :--- | :--- | :--- |
| `--entry <abs_path>` | *(required)* | Absolute path to scene entry file (`src/index.ts` or `src/index.tsx`). |
| `--public-dir <abs_dir>` | `<sceneRoot>/public` | Optional `public/` directory served via `staticFile()`. |
| `--comp-id <id>` | `MainScene` | Remotion composition ID to select and render. |
| `--mode <video\|still>` | `video` | Render a full video (`video`) or single/batch QA frames (`still`). |
| `--out <abs_path>` | *(required unless batch)* | Output file path (`.mp4`, `.webm`, `.mov`, `.png`, `.jpg`, `.webp`). |
| `--out-dir <abs_dir>` | `dirname(--out)` | Output directory for batch `--frames` stills (`still_f<frame>.png`). |
| `--props <abs_json>` | `{}` | Optional JSON file passed as `inputProps`. |
| `--frame <int>` | `0` | Single frame index for `--mode still` (auto-clamped to composition range). |
| `--frames <csv_ints>` | *(none)* | Comma-separated frame list (e.g. `0,30,59`) rendered in one bundle + browser pass (`--mode still`). |
| `--codec <h264\|vp8\|vp9\|prores>` | `h264` | Video encoder. Auto-switches `h264` -> `vp9` when `--transparent` is set. |
| `--transparent` | `false` | Boolean flag (or `--transparent=true/false`). Enables alpha channel output (`png` frames, `vp9`/`vp8` `yuva420p` or `prores` `4444` `yuva444p10le`, `hardwareAcceleration="disable"`). |
| `--image-format <jpeg\|png>` | `jpeg` (`png` if transparent/still) | Intermediate frame capture format (`png`, `jpeg`, plus `webp`/`pdf` in still mode). |
| `--pixel-format <fmt>` | `yuv420p` | Pixel format override (e.g. `yuv420p`, `yuva420p`, `yuva444p10le`). |
| `--prores-profile <profile>` | `4444` (when transparent) | ProRes profile (`4444`, `4444-xq`, `hq`, `standard`, `light`, `proxy`). |
| `--color-space <cs>` | `bt709` | Output color space: `bt709` (default), `default`, `bt601`, `bt2020-ncl`, or `bt2020-cl`. |
| `--hardware-acceleration <mode>` | `if-possible` | `if-possible`, `disable`, or `required` (auto-coerced to `disable` for `vp8`/`vp9`/`prores` and transparent renders). |
| `--video-bitrate <rate>` | `14M` | Target bitrate (used when hardware acceleration is active or explicitly provided; mutually exclusive with `--crf`). |
| `--crf <int>` | *(none)* | Constant Rate Factor when `--hardware-acceleration disable` and no explicit `--video-bitrate` is set. |
| `--browser-executable <path>` | env / Remotion default | Path to cached Chromium or `chrome-headless-shell` binary. |

### CLI Usage Examples

Standard Rec.709 H.264 MP4 video:

```bash
node render_scene.mjs \
  --entry /abs/path/to/scene/src/index.ts \
  --public-dir /abs/path/to/scene/public \
  --comp-id MainScene \
  --mode video \
  --out /abs/path/to/output.mp4 \
  --props /abs/path/to/props.json \
  --hardware-acceleration if-possible \
  --video-bitrate 14M \
  --color-space bt709 \
  --codec h264
```

Transparent alpha WebM overlay (for HyperFrames `<video class="clip">` compositing):

```bash
node render_scene.mjs \
  --entry /abs/path/to/scene/src/index.ts \
  --comp-id MainScene \
  --mode video \
  --transparent \
  --codec vp9 \
  --out /abs/path/to/overlay.webm
```

Batch QA stills in one bundle + browser pass:

```bash
node render_scene.mjs \
  --entry /abs/path/to/scene/src/index.ts \
  --comp-id MainScene \
  --mode still \
  --frames 0,30,59 \
  --out-dir /abs/path/to/previews
```

---

## Starter Composition (`starter/`)

`starter/src/` provides a dark-tech `MainScene` (`1920x1080 @ 60fps` by default, dynamically sized via `calculateMetadata` from `props.json`) that accepts AutoCaption `inputProps` (`title`, `subtitle`, `accentColor`, `fps`, `durationInFrames`, `width`, `height`, `captions`, `fonts`, `transparent`, `directorContext`, `sourceVideo`, `sourceAudio`), automatically loads staged local fonts from `public/fonts/fonts.css` behind a safe `delayRender()` gate, honors `directorContext.safeZones` (for 9:16 TikTok/Reels/Shorts layouts), omits opaque backgrounds when `transparent: true`, and renders deterministic word-by-word `@remotion/captions` highlights with silence-aware pacing and a graceful demo fallback when `captions` is empty.

---

## Remotion Dual License Notice

Remotion is dual-licensed:

- **Free ($0):** Individuals, non-profits, and companies/teams with **3 or fewer** people.
- **Commercial Company License:** Required for for-profit companies with **4 or more** people (see [remotion.dev/license](https://www.remotion.dev/license)).

This sidecar is strictly **opt-in** and never installed unless explicitly requested.
