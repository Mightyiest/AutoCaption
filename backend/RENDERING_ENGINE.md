# Rendering Engine Architecture

AutoCaption is built for **1:1 visual fidelity** between the live browser preview and exported MP4 videos across every aspect ratio (`9:16`, `16:9`, `1:1`, `4:5`) and output resolution.

---

## 1. Canonical Scale & Dimension Rules

All typography, stroke widths, shadow offsets, border radii, and line metrics share a single canonical reference height of `1920px`:

```
scale = target_height / 1920.0
```

- **Frontend Preview & Export**: `captionScene.js`, `captionCanvasRenderer.js`, and `layoutMeasurer.js` all compute geometry and typography in `height / 1920.0` units.
- **Backend Engines**: Both `backend/renderer.py` (`ASS`) and `backend/dom_renderer.py` (`Chromium`) scale CSS typography parameters using `video_height / 1920.0` instead of width-only scaling.
- **Even Dimensions**: Every render pipeline enforces even dimensions (`(dim // 2) * 2`, minimum `2`) so `yuv420p` encoders (`h264_nvenc`, `libx264`) never fail on odd frame sizes.

---

## 2. Three Export Pipelines

### A. Hybrid Hardware Pipeline (`/api/render-hybrid` + `captionCanvasRenderer.js`) — Default
1. The browser renders a transparent caption overlay track (Canvas 2D + Mediabunny / WebCodecs + preloaded Apple emojis) at exact project resolution and FPS.
2. `App`/`ExportModal` streams the transparent overlay alongside project settings to `POST /api/render-hybrid`.
3. FFmpeg hardware-composites the crisp browser-rendered caption overlay directly over the full-resolution source video using GPU (`h264_nvenc`) with automatic fallback to `libx264`.

### B. Pure Browser Pipeline (`sceneExporter.js` + `captionCanvasRenderer.js`)
- Zero-backend client-side video export using Canvas 2D compositing (`renderCompositeFrame`) and WebCodecs hardware encoding.
- Supports audio-only sources via solid canvas background fill (`fillBackground`) and preloads all Apple emoji bitmaps via `preloadSceneEmojis` prior to encoding.
- Automatically recycles and disposes WebCodecs encoders, canvases, and `VideoSourceCache` decoders in `finally` blocks.

### C. Backend Rendering Engines (`POST /api/render`)

#### 1. Multi-Layer ASS Burn-In (`backend/renderer.py`)
Used when `engine_type = "ass"` for high-speed FFmpeg `ass=...` filter burning:
- **Layer 0 (Background Pill)**: Cubic-Bezier rounded-rectangle `\p1` vector path (`_build_rounded_rect_ass_path`) emitted when `backgroundEnabled` and `measured_word_boxes` are present, respecting `backgroundOpacity` and `rgba(...)` CSS alpha.
- **Layer 1 (Outer Neon Glow & Base Words)**: Gaussian halo (`\blur` + `\1c` with `\bord0\shad0`) isolated behind the main glyph stroke, plus non-active word tokens in anchored-box mode.
- **Layer 2 (Stroke Silhouette, Drop Shadow & Active Word)**: Matching CSS `paint-order: stroke fill`, `\bord` expands outward by `strokeWidth * scale * 0.5`. Independent `\xshad` / `\yshad` and `\blur` remain active even when `strokeWidth == 0` so drop shadows never vanish, paired with per-word micro-pause hold (`<= 150ms`) and ASS override tags (`pop`, `bounce`, `fade`, `scale`, `slide_up`, `glow`).

#### 2. Headless DOM Renderer (`backend/dom_renderer.py`)
Used when `engine_type = "dom"`:
- Renders frame-accurate DOM overlays via headless browser/Playwright without external network font fetches.
- Embeds local `.ttf` fonts from `backend/storage/fonts/` as an `@lru_cache` base64 `@font-face` stylesheet covering weights `400`, `700`, `800`, and `900`.
- Escapes `ffconcat` file paths and runs clean FFmpeg NVENC/CPU video encoding with tree-level process termination on cancellation.

---

## 3. Color Space & Aspect Ratio Framing

- **Color Preservation**: Sources are normalized toward **Rec.709** (`bt709`) color metadata (`color_primaries`, `color_trc`, `colorspace`) to match browser CSS color rendering and prevent washed-out gamma shifts.
- **Cover-Fill Scaling**: Aspect ratio conversion uses `scale=W:H:force_original_aspect_ratio=increase,crop=W:H` to fill the target frame cleanly without unintended letterboxing.
