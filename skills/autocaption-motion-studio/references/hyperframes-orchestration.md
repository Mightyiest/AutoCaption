# AutoCaption Brain + HyperFrames Engine (v6 Orchestration Guide)

AutoCaption v6 pairs **AutoCaption as the Brain** (project persistence, Faster-Whisper word-level timestamps, vocal RMS `energy` 0.0–1.0, Built-in / Adobe CC / Windows PC font resolution, Nano Banana asset registration, safe/subject zones) with **HyperFrames v0.10.15 as the Engine** (deterministic Chromium timeline capture of HTML/CSS/SVG/Canvas/GSAP/`acMotion` alongside live `<video class="clip">` and `<audio class="clip">` layers, live browser scrubbing, mechanical QA, and MP4/WebM rendering).

Unlike v5 transparent-only overlays, HyperFrames places **the source video, typography, charts, Nano Banana plates, and audio tracks inside one unified composition**, unlocking true **Captions-as-Motion-Graphics** choreography (speaker PiP framing, split-screen editorial layouts, energy punch zooms, `backdrop-filter` glass over live video, and multi-track audio ducking).

---

## 1. Cross-Referenced Official HyperFrames Skills

Before hand-building common effects, transitions, charts, or audio mixes, consult the installed official skills:

| Skill | Path | When to read |
| :--- | :--- | :--- |
| `hyperframes` | `~/.gemini/config/skills/hyperframes/SKILL.md` | Core HTML composition contract, `references/format.md`, `references/captions.md`, `references/overlays.md`, `references/motion.md` |
| `hyperframes-cli` | `~/.gemini/config/skills/hyperframes-cli/SKILL.md` | CLI workflows for `check`, `snapshot`, `preview`, `render`, `timeline`, `doctor` |
| `hyperframes-registry` | `~/.gemini/config/skills/hyperframes-registry/SKILL.md` | ~450 ready-made blocks & components (`catalog`, `add`) — **search before hand-building CRT scanlines, glitch, film grain, charts, chat cards, or camera shakes** |
| `media-use` | `~/.gemini/config/skills/media-use/SKILL.md` | Audio mixing & ducking (`data-automation`), color grades/treatments (`media-treatment`), speaker cutouts (`remove-background`) |

Invoke the local HyperFrames CLI directly via Node (avoids Windows `cmd.exe` space-quoting issues):
```powershell
node "backend\node_modules\hyperframes\bin\hyperframes.mjs" <command> --help
```

---

## 2. Workspace Layout & Synchronous Bridge Contract

Calling `init_hyperframes_project(project_id, fonts=..., target_fps=60.0, include_source_video=True, overwrite_html=False)` provisions `backend/storage/projects/<project_id>/hyperframes/`:

```
hyperframes/
├── index.html                  # Root composition (data-composition-id="main")
├── hyperframes.json            # HyperFrames v0.10.15 manifest (registry + paths + media.autoProxy)
├── compositions/               # Optional sub-compositions & installed registry blocks/components
└── assets/
    ├── director_context.js     # Synchronous global: window.__AC_CTX__ = { ... };
    ├── director_context.json   # Mirror JSON for external tooling
    ├── source_video.mp4        # Linked/copied (or trimmed) source footage when include_source_video=True
    ├── fonts/
    │   ├── fonts.css           # Staged @font-face rules (Built-in, Adobe CC, Windows PC)
    │   └── *.ttf / *.woff2
    ├── media/                  # Registered Nano Banana & external media (./assets/media/<id>.png)
    ├── sfx/                    # Optional SFX audio files
    └── vendor/
        ├── gsap.min.js
        ├── ac-runtime.min.js   # window.acRuntime (staged alongside ac-runtime.js so static linter skips doubleRaf)
        ├── ac-motion.js        # window.acMotion
        └── ac-hf-bridge.js     # window.acHF
```

### Synchronous Context Rule (Non-Negotiable)
HyperFrames reads `window.__timelines["main"]` synchronously at document evaluation time and blocks external network fetches during render.
- **NEVER** use `async fetch("./assets/director_context.json")` before creating or registering `window.__timelines["main"]`.
- **ALWAYS** load `./assets/director_context.js` and the vendor scripts **synchronously** in `<head>` / before your timeline script (use `ac-runtime.min.js` so HyperFrames' static linter does not flag `doubleRaf()`):
  ```html
  <link rel="stylesheet" href="./assets/fonts/fonts.css">
  <script src="./assets/vendor/gsap.min.js"></script>
  <script src="./assets/vendor/ac-runtime.min.js"></script>
  <script src="./assets/vendor/ac-motion.js"></script>
  <script src="./assets/vendor/ac-hf-bridge.js"></script>
  <script src="./assets/director_context.js"></script>
  ```
- **Static linter requirement:** HyperFrames `check` looks for literal `window.__timelines["main"]` in `index.html`, so explicitly assign `window.__timelines["main"] = tl; tl.seek(0);` after `acHF.bindRenderLoop(...)`.

### `window.acHF` Bridge API (`assets/vendor/ac-hf-bridge.js`)
- `acHF.getContext()` — returns `window.__AC_CTX__ || {}` (`video`, `width`, `height`, `fps`, `duration`, `segments`, `words` with `index` + `energy` 0–1, `assets`, `safeZones`, `subjectZones`).
- `acHF.getWordAt(t)` / `acHF.getSegmentAt(t)` / `acHF.getWordProgress(word, t)` — delegates deterministically to `acRuntime`.
- `acHF.getSubjectBoxAt(t)` — returns active `{ t0, t1, box: [x, y, w, h] }` (or `null`) from `ctx.subjectZones`.
- `acHF.bindRenderLoop(compositionId, duration, renderFn, opts)` — builds (or reuses `opts.timeline`) a paused GSAP timeline of `dur`, drives `acRuntime.seekTime(t)` + `renderFn(t, info)` via a linear dummy tween `{ __t: 0 } -> { __t: dur, ease: "none" }`, registers `window.__timelines[compositionId || "main"] = tl`, and immediately calls `tl.seek(0)` so frame 0 is styled before capture.
- `acHF.scheduleWordCues(tl, words, callback)` — attaches deterministic word-indexed cues to `tl`.
- `acHF.layoutCardTransform(box, stageW, stageH)` — computes transform values to frame a talking-head `subjectZones` box inside a PiP card or split panel.

### Mixing Native GSAP Tweens + `acMotion` + `<video>` / `<audio>`
You can pass your own `tl = gsap.timeline({ paused: true })` to `acHF.bindRenderLoop("main", dur, renderAt, { timeline: tl })` so structural GSAP `tl.fromTo(...)` tweens (e.g., PiP card slides, split-panel reveals) coexist cleanly on the same timeline with per-frame `acMotion` kinetic typography (`splitChars`, `revealChars`, `exitChars`, `wipe`, `iris`, `tracking`, `axes`, `breathe`, `scramble`, `counter`, `ghosts`).

```html
<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <link rel="stylesheet" href="./assets/fonts/fonts.css">
  <style>
    html, body { margin: 0; overflow: hidden; background: #0B0B0D; }
    #root { position: relative; width: 1080px; height: 1920px; overflow: hidden; }
    #speaker-wrap { position: absolute; inset: 0; transform-origin: 50% 35%; will-change: transform; }
    #speaker-video { width: 100%; height: 100%; object-fit: cover; display: block; }
    #stage { position: absolute; inset: 0; z-index: 10; pointer-events: none; }
    .acm-space { display: inline-block; min-width: 0.38em; }
  </style>
  <script src="./assets/vendor/gsap.min.js"></script>
  <script src="./assets/vendor/ac-runtime.min.js"></script>
  <script src="./assets/vendor/ac-motion.js"></script>
  <script src="./assets/vendor/ac-hf-bridge.js"></script>
  <script src="./assets/director_context.js"></script>
</head>
<body>
  <div id="root" data-composition-id="main" data-start="0" data-duration="15" data-width="1080" data-height="1920" data-fps="60">
    <!-- Timed <video> keeps data-start/data-duration; transform its wrapper, not the <video> directly if needed -->
    <div id="speaker-wrap">
      <video id="speaker-video" class="clip" src="assets/source_video.mp4" data-start="0" data-duration="15" data-media-start="0" data-track-index="0" data-has-audio="true"></video>
    </div>
    <div id="stage"></div>
    <!-- Optional music bed & SFX (every <audio> MUST have a unique id) -->
    <!-- <audio id="bgm" class="clip" src="assets/media/bgm.mp3" data-start="0" data-duration="15" data-volume="0.22" data-fade-in="0.4" data-fade-out="0.8"></audio> -->
  </div>
  <script>
    const ctx = acHF.getContext();
    const dur = Math.max(0.1, Number(ctx.duration) || 15);
    const root = document.getElementById("root");
    root.setAttribute("data-duration", String(dur));
    root.setAttribute("data-width", String(ctx.width || 1080));
    root.setAttribute("data-height", String(ctx.height || 1920));
    root.setAttribute("data-fps", String(ctx.fps || 60));

    const tl = gsap.timeline({ paused: true });
    // Build word-indexed DOM + GSAP tweens synchronously here using ctx.words / ctx.segments

    acHF.bindRenderLoop("main", dur, (t, info) => {
      // Pure function of t: per-frame acMotion kinetic typography, act gating, energy emphasis
    }, { timeline: tl });
    window.__timelines = window.__timelines || {};
    window.__timelines["main"] = tl;
    tl.seek(0);
  </script>
</body>
</html>
```

### HyperFrames v0.10.15 Contract Guardrails
1. **Timed elements:** Every timed media/scene element uses `class="clip"`, `data-start`, and `data-duration` (seconds). Paint order is CSS `z-index`; `data-track-index` is only a Studio lane (non-overlapping clips of the same kind share a lane).
2. **Never tween `display`, `visibility`, or `autoAlpha` on a `.clip`:** Animate a child inside it (or use `tl.set` only for instant flips, never tweens on `.clip`).
3. **Never put CSS `transform` on an element GSAP transforms,** and animate transforms (`x`, `y`, `scale`, `rotation`) rather than `left`/`top`/`width`/`height`. Time `<video>` directly via `data-start`/`data-duration`; apply choreography transforms to its wrapper (`#speaker-wrap`).
4. **Use `tl.fromTo`, not `tl.from`:** HyperFrames re-seeks arbitrarily across frames; `from` drifts on seek-back.
5. **No `play()`, `pause()`, or manual `.currentTime` seeks on `<video>`/`<audio>`:** HyperFrames seeks all media deterministically. A `<video>` keeps its sound with `data-has-audio="true"`, otherwise mark it `muted`.
6. **Every `<audio>` MUST have a unique `id`** or HyperFrames excludes it from the audio mix. No `crossorigin` attribute on media.
7. **Relative asset paths only:** Reference assets as `assets/...` or `./assets/...` (no leading `/`).
8. **Fonts:** Custom / Adobe CC / Windows PC fonts staged in `assets/fonts/fonts.css` work automatically; never rely on un-staged system fonts without `@font-face`.
9. **Determinism:** Zero `Date.now()`, unseeded `Math.random()`, `requestAnimationFrame`, timers, or `repeat: -1`. Keep per-frame `renderAt` fast (`< 15ms`).

---

## 3. Captions-as-Motion-Graphics Patterns (Talking-Head Footage)

HyperFrames turns talking-head footage from a static background into an active choreographed layer:

1. **Speaker PiP Card (`acHF.layoutCardTransform` + rounded wrapper):**
   - At an explanatory pivot (`ctx.words[i].start`), smoothly tween `#speaker-wrap` (`tl.fromTo` over `0.45–0.65s`, `power3.inOut`) from full-bleed into a rounded PiP card (`border-radius: 28px`, subtle border/shadow, `overflow: hidden`), freeing 70%+ of the canvas for kinetic diagrams, word stacks, or data breakdowns.
   - Use `data-track-index` and `data-media-start` cleanly if cutting between source segments, and compute framing offsets from `acHF.getSubjectBoxAt(t)` / `acHF.layoutCardTransform(box, stageW, stageH)` so the speaker's eyes and mouth stay centered inside the PiP crop.
2. **Split-Screen Kinetic Typography + Live Charts / Nano Banana Plates:**
   - Slide the speaker wrapper into a 50/50 split (e.g., `960×1080` landscape or top `1080×844` / `1080×960` portrait; see `hyperframes/references/overlays.md`), while the opposite half renders word-synced `acMotion` kinetic typography, animated SVG/Canvas charts (or a `hyperframes-registry` `data-chart` / `bar-chart-race`), or Nano Banana `plate`/`card_art` (`./assets/media/<id>.png`).
   - Because `<video>` lives inside the same Chromium page, **`backdrop-filter: blur(...)` glass cards work directly over the live video** (paired with a subtle dark gradient scrim when footage brightness exceeds 120).
3. **Full-Bleed Kinetic Cutaways (Continuous Voice Retention):**
   - For high-impact 1.5–3.0s typographic or illustrated cutaways, sweep an opaque `.act-layer` across the stage using `acMotion.wipe()` or `acMotion.iris()` with a leading-edge carrier rule.
   - Keep `#speaker-video` at a lower `z-index` with `data-has-audio="true"` (or extract voice to `<audio id="voice" class="clip">`) so the speaker's voice continues seamlessly underneath the cutaway without audio hiccups.
4. **Energy-Peak Punch Zooms (`w.energy`):**
   - Read `w.energy` (0.0–1.0) on key emphasized words in `ctx.words` and drive a tight, damped zoom punch (`scale: 1.00 -> 1.05 -> 1.00` or stepped editorial cut-in `1.00 -> 1.12`) on `#speaker-wrap`, anchored with `transform-origin` at the face center from `ctx.subjectZones`.
5. **Multi-Track `<audio>` Mixing & Ducking:**
   - Keep spoken audio clear (`data-has-audio="true"` on the primary `<video>` or a dedicated `<audio id="voice" class="clip">`).
   - Add background music as `<audio id="bgm" class="clip" data-volume="0.20" data-fade-in="0.5" data-fade-out="1.0">` and apply `data-automation` ducking envelopes (or consult `media-use/references/mixing.md`) so BGM dips under speech and swells in pauses.
   - Add word-synced SFX hits (`whoosh`, `pop`, `tick` in `assets/sfx/`) as `<audio id="sfx-1" class="clip" data-start="..." data-duration="...">` on real transitions and set-piece hits only (max ~1 per 3s).

---

## 4. Registry-First Rule (Don't Reinvent Boilerplate)

Before hand-coding CRT scanlines, film grain, chromatic splits, glitch overlays, lower-thirds, social/chat cards, data charts, or camera shakes, query the installed HyperFrames registry (`hyperframes-registry` skill):

```powershell
$HF_CLI = "backend\node_modules\hyperframes\bin\hyperframes.mjs"
node $HF_CLI catalog --query "film grain" --json
node $HF_CLI add grain-overlay --json
```
Installed blocks drop into `compositions/<name>.html` and components into `compositions/components/<name>.html`. Restyle their CSS variables (`--accent`, fonts) to match your concept's exact visual identity — never leave default registry colors untouched.

---

## 5. Live Scrubbing, Mechanical QA & 2-Round Critic Loop

1. **Live Browser Scrubbing (`localhost:3002`):**
   ```powershell
   node $HF_CLI preview "backend\storage\projects\<project_id>\hyperframes" --port 3002 --background
   ```
   Opens the interactive HyperFrames timeline scrubber so you (or the user) can inspect live frames, seek points, and playhead timing directly in the browser.
2. **Mechanical QA (Mandatory before any critic sees the work):**
   - Run `check_hyperframes_project(project_id)` (executes `hyperframes check --json` + verifies `index.html`, `hyperframes.json`, `assets/director_context.js`).
   - Fix every error (missing font `@font-face`, invalid `.clip` tween, `clip` bounds, contrast failure, layout overlap, JS error) until `ok: true`.
3. **Dense Visual Review Pack (`scripts/hf_review_pack.py`):**
   ```powershell
   backend\venv\Scripts\python.exe "$HOME\.gemini\config\skills\autocaption-motion-studio\scripts\hf_review_pack.py" --project <project_id> --tag v1 --boundaries 2.0,5.5,8.5 --step-frames 1
   ```
   Writes `hf_contact_sheet_v1.png`, `hf_hero_v1_*.png`, and 1-frame-apart boundary strips `hf_transition_v1_*.png` into `backend/storage/projects/<project_id>/previews/`. Inspect them with `read_file`.
4. **2-Round Isolated Creative Director Critic Loop:**
   - Render a `60fps` draft: `render_project(project_id, engine="hyperframes", draft=True, target_fps=60)`.
   - **Round 1:** Run `python scripts/video_critic.py --mode round1 --video <draft.mp4> --brief <brief.md> --model gemini-4-hydrogen --fps 4 --out <report.md>` (fallback on exit code `2` / timeout: isolated `creative-director-critic` `pro` subagent using `hf_review_pack.py` grid, heroes, and 1-frame-apart strips per `references/critic-rubric.md`). Fix every P0 and P1 cleanly in `v2`.
   - **Round 2 (Blind A/B):** Generate matched `hf_review_pack.py` + `draft=True, target_fps=60` MP4s for `v1` and `v2`, shuffle randomly into neutral `A` and `B` paths, and judge via `video_critic.py --mode ab` (or fresh `pro` subagent). Keep the winner, fix only safe P0s, re-run `check_hyperframes_project`, and export the `60fps` master.
