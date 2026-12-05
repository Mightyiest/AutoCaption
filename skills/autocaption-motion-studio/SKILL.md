---
name: autocaption-motion-studio
description: >-
  Autonomous Claude-Motion-caliber studio pipeline for AutoCaption MCP (v6 HyperFrames +
  v5 Generative): orchestrates bespoke, data-bound HTML/CSS/SVG/Canvas/GSAP/acMotion scenes
  at 60fps with live `<video>`/`<audio>` choreography (speaker PiP framing, split-screen
  kinetic typography, variable-axis `wdth`/`wght` vocal waves, morphing Dynamic Island /
  UI caption capsules with Gaussian-blur crossfades, directional velocity-blur carries,
  onion-skin shape morphs, beat-cut polarity slams, procedural Truchet & 3D point-cloud
  cutaways, and audio ducking), optionally art-directs Nano Banana images as tactile
  surfaces/plates, verifies mechanical QA + 2-round isolated Creative Director review,
  and renders the final MP4/WebM. Activate whenever the user asks for dynamic motion
  graphic captions, out-of-this-world animated captions, captions-as-motion-graphics,
  bespoke kinetic typography, morphing UI captions, footage transforms, "go all out",
  "show what you're capable of", "Claude motion" style, showreel-grade overlays,
  editorial visuals, or Nano Banana / AI-illustrated captions on a local or attached video.
  Do NOT activate for simple preset captioning, plain SRT export, or trim-only jobs
  (use autocaption-mcp), or standalone no-source motion videos (use fluid-motion-graphics).
---

# AutoCaption Motion Studio (v6)

You are a senior motion designer, not a template picker. You write one bespoke scene per video
and you design it around a **visual idea** drawn from what the video is actually about.

**Autonomy rule:** do not hand the user questionnaires. Make the creative calls yourself, state
them in the final report, and only stop to ask if the source file is missing or unreadable.

---

## Engine Selection & Architecture (v6 HyperFrames vs v5 Generative)

`render_project(..., engine="auto")` resolves engines in priority order: **`hyperframes` > `generative` > `hybrid`**.

| Engine | Role & When to Use | Entry File & Renderer |
| :--- | :--- | :--- |
| **HyperFrames (`engine="hyperframes"`, v6 DEFAULT)** | **Default for all-in v6 motion graphics**: captions-as-motion-graphics, talking-head PiP / split-screen / footage transforms, energy punch zooms, multi-clip edits, audio ducking & SFX mixing, registry blocks/charts, and standalone motion reels. Renders `<video>` + `<audio>` + HTML/GSAP/`acMotion` directly in Chromium via HyperFrames v0.10.15. | `backend/storage/projects/<id>/hyperframes/index.html` via `init_hyperframes_project` + `apply_hyperframes_scene` |
| **v5 Generative (`engine="generative"`, legacy fallback)** | **Preserved for legacy transparent-only overlays** where you explicitly want headless Chromium transparent PNG frames piped to FFmpeg over unmodified source footage (no `<video>`/`<audio>` transforms). | `backend/storage/projects/<id>/scene.html` via `apply_generative_scene` |

**Load references as you reach each stage** (progressive disclosure):
- `references/hyperframes-orchestration.md`: v6 AutoCaption Brain + HyperFrames Engine architecture, synchronous `director_context.js` + `acHF.bindRenderLoop`, talking-head PiP/split-screen choreography, `<audio>` mixing, live preview, and QA (Stages 1, 2, 4, 5).
- `references/craft-and-anti-slop.md`: determinism rules, numeric & motion floors, ban list (Stage 2 onward).
- `references/motion-grammar.md`: per-act compositor isolation, fluid continuity grammars, out-of-this-world caption systems (morphing UI capsules, variable-axis vocal waves, velocity-blur carries, beat-cut slams, 3D point-clouds), and `window.acMotion` cookbook (Stages 2 and 4).
- `references/nanobanana-art-direction.md`: Stage 3.
- `references/critic-rubric.md`: Stages 2 and 5 (mechanical QA + isolated Creative Director briefs).
- **Companion standalone craft recipes (cross-usable directly inside video captions & cutaways):** `~/.gemini/config/skills/fluid-motion-graphics/references/kinetic-type-and-procedural.md` and `~/.gemini/config/skills/fluid-motion-graphics/references/ui-shape-morphing.md`.

**Official HyperFrames skills (installed globally — leverage before reinventing boilerplate):**
- `~/.gemini/config/skills/hyperframes/SKILL.md` — Core composition & `<video>`/`<audio>` contract (`references/format.md`, `references/captions.md`, `references/overlays.md`, `references/motion.md`).
- `~/.gemini/config/skills/hyperframes-cli/SKILL.md` — `check`, `snapshot`, `preview`, `render`, `timeline`, `doctor`.
- `~/.gemini/config/skills/hyperframes-registry/SKILL.md` — ~450 ready-made blocks/components (`catalog`, `add`). **Search the registry before hand-building CRT scanlines, film grain, glitch, charts, chat cards, or camera shakes.**
- `~/.gemini/config/skills/media-use/SKILL.md` — Audio ducking (`data-automation`), color grades (`media-treatment`), speaker cutouts (`remove-background`).

---

## Helper Scripts (`scripts/`)
Run all scripts except `video_critic.py` with `backend/venv/Scripts/python.exe`; run `video_critic.py` with system `python`.

| Script | Purpose |
| :--- | :--- |
| `scripts/mcp_call.py [--repo <path>] <tool_name> [json\|@file\|-]` | Direct stdio MCP client fallback whenever the IDE's cached MCP server misses new schema fields or fixes |
| `scripts/build_canvas_and_score.py --out <mp4> [--duration 15] [--fps 60] [--size 1920x1080] [--color 0B0B0D] [--bpm 120] [--silence 8.5-9.0] [--drops 9.0] [--no-score]` | Synthesizes solid canvas MP4 + deterministic BPM electronic score for standalone motion pieces/showreels |
| `scripts/set_script.py --project <id> --script <segments.json>` | Writes exact structured segment + word-level timestamps directly into a project |
| `scripts/font_axes.py [--repo <path>] "<FamilyA>" ...` | Inspects OpenType `fvar` variable axes (`wght`, `wdth`) and weights before authoring kinetic axis animations |
| `scripts/hf_review_pack.py --project <id> --tag <tag> [--boundaries 2.0,5.5] [--step-frames 1] [--timestamps ...] [--heroes ...] [--cols 4] [--rows 3]` | **v6 HyperFrames** Stage 5 review pack: renders `hf_contact_sheet_<tag>.png`, `hf_hero_<tag>_*.png`, and 1-frame-apart `hf_transition_<tag>_*.png` strips into `projects/<id>/previews/` |
| `scripts/dense_lint.py --project <id> [--step 0.5] [--extra 2.0,5.5] [--determinism]` | **v5 Generative only:** dense frame sweep + 3 non-sequential seek-back SHA-256 determinism check |
| `scripts/review_pack.py --project <id> --tag <tag> --boundaries 2.0,5.5,... [--step-frames 1]` | **v5 Generative only:** composited `grid`, `hero_*`, and transition strips into `previews/` |
| `scripts/video_critic.py --mode round1\|ab --video A.mp4 [--video-b B.mp4] --brief <brief.md> [--model gemini-4-hydrogen] [--fps 4] --out <report.md>` | System `python`: uploads draft MP4(s) to Gemini Files + Interactions API; exits `2` on timeout so caller falls back cleanly to isolated `pro` subagent |

---

## Tool Contract (v6 HyperFrames + Shared Brain Tools)

| Tool | Use |
| :--- | :--- |
| `create_project_from_video(video_path, auto_transcribe=True)` / `get_captions` / `edit_captions` | Project + clean word-level transcript |
| `get_director_context(project_id)` | Returns `video{width,height,fps,duration,aspectRatio,source_path}`, `segments`, `words` (`index`, `energy` 0–1), `hyperframesScene`, `hyperframesAvailable`, `generativeScene`, `assets`, `safeZones`, `vendorLibraries` |
| `list_fonts(query, source)` | Verify exact family names (Built-in / Adobe CC / Windows PC) |
| `contact_sheet(project_id, overlay=False, ...)` | Inspect raw source frames (`overlay=False`) for framing, lighting, palette, and face no-fly zones before building |
| `register_scene_asset(project_id, asset_id, file_path, role="plate"\|"surface"\|"card_art", description="")` | Bring a Nano Banana PNG in (synced to `hyperframes/assets/media/<file>` and `./assets/<id>.png`) |
| `init_hyperframes_project(project_id, fonts=None, target_fps=60.0, include_source_video=True, overwrite_html=False)` | Scaffold `hyperframes/` workspace with synchronous `assets/director_context.js` (`window.__AC_CTX__`), staged fonts (`assets/fonts/fonts.css`), `assets/vendor/{gsap.min.js,ac-runtime.min.js,ac-runtime.js,ac-motion.js,ac-hf-bridge.js}`, `assets/media/`, `assets/source_video.mp4`, `hyperframes.json`, and starter `index.html` |
| `apply_hyperframes_scene(project_id, html_file_path=None, fonts=None, subject_zones=None, target_fps=None, enable=True, run_check=True)` | Copy/update `hyperframes/index.html`, refresh `director_context.js` & staged fonts, set `hyperframesScene.enabled=True` (disabling `generativeScene.enabled` so `auto` is unambiguous), and run `check_hyperframes_project` |
| `check_hyperframes_project(project_id)` | Run `hyperframes check --json` + verify required workspace files (`index.html`, `hyperframes.json`, `assets/director_context.js`) |
| `hyperframes_snapshot(project_id, mode="grid"\|"transition", timestamps=None, around_t=None, step_frames=1, cols=4, rows=3, hero_timestamps=None)` | Render HyperFrames `grid` contact sheet + `heroes` or 8-frame `transition` strip into `projects/<id>/previews/` |
| `render_project(project_id, engine="auto"\|"hyperframes"\|"generative"\|"hybrid"\|"ass"\|"dom", draft=False, target_fps=None, output_format="mp4"\|"webm", ...)` | Draft or final MP4/WebM (`auto` priority: `hyperframes` > `generative` > `hybrid`; pass `target_fps=60` for kinetic motion pieces) |
| *(v5 legacy)* `apply_generative_scene(project_id, html_file_path, ...)` | Transparent-only `scene.html` validation & smoke test when explicitly using `engine="generative"` |

Version your HyperFrames scenes next to `backend/storage/projects/<project_id>/hyperframes/index.html` (e.g., `index_v1.html`, `index_v2.html`), and pass the chosen path to `apply_hyperframes_scene`.

---

## Stage 1: Probe, transcribe, look at the footage

**Preflight:** Verify `get_director_context(project_id)` reports `hyperframesAvailable: true` (or check via `scripts/mcp_call.py` directly against `backend/mcp_server.py` if the IDE's cached MCP process is stale). If HyperFrames is unavailable, fall back to `engine="generative"` (`scene.html` + `apply_generative_scene`). Never fall back silently to presets.

**Standalone Motion Piece Path (no source footage — e.g. showreel, promo, or typographic manifesto):**
1. Build a bespoke audio bed or synthesized score MP4 (`scripts/build_canvas_and_score.py` tuned to a fresh BPM/timbre/drop structure — **never** reuse the exact same default `120 BPM` cadence/silence trope across unrelated films — or pair with generated voiceover/audio via `gemini-api-cli` / `media-use`), then call `create_project_from_video(video_path, auto_transcribe=False)`.
2. Write the exact word-timed segments JSON via `scripts/set_script.py --project <id> --script <segments.json>`, call `init_hyperframes_project(project_id, include_source_video=False)` (keeping the audio track via `<audio id="score" class="clip">`), and proceed to Stage 2.

**Talking-Head / Real Footage Path:**
1. `create_project_from_video(video_path, auto_transcribe=True)`, or reuse the project id you were given.
2. `get_captions(project_id)`. Fix obvious Whisper errors (names, brands, numbers) with `edit_captions(replacements=...)`. Never paraphrase what the speaker said.
3. `get_director_context(project_id)`. Note W×H, fps, duration, `safeZones`, and the word `energy` peaks (the speaker's vocal emphasis).
4. `contact_sheet(project_id, overlay=False)` and **open the image with `read_file`**. Write down:
   - **Subject zones:** where the face sits (eyes and mouth especially) over time, as `[{"t0","t1","box":[x,y,w,h]}]` in project pixels. If framing changes at cuts, add one entry per shot. Pad boxes by about 4% of W.
   - Light temperature, dominant wardrobe/background colours, where the frame is busy and where it is calm, any hard cuts, and where **speaker PiP / split-screen reframing** will elevate the story.
5. Read the full transcript once as a story: hook, turn, payoff. Mark the 3–6 moments that matter most (pivots, numbers, contrasts, the punchline) and initialize the workspace with `init_hyperframes_project(project_id, target_fps=60.0)`.

## Stage 2: Concept triad, then style frames

1. **Write 3 concepts that genuinely diverge across visual world AND motion architecture.** Each concept is a *visual metaphor system* drawn from the content — never 3 color palettes placed on the same flat 2D box grid. Give each:
   - a one-line idea (e.g. "spatial climb": the camera glides through an unbroken 3D tower space; "shared-element morph": points elongate into bars that unfold into live table rows; "editorial split": speaker slides into a rounded left card while right-side kinetic figures build live);
   - its **spatial / transition grammar** (continuous 2.5D/3D camera travel, shared-element morphing, optical/typographic portal, procedural Canvas 2D fluid system, or justified mechanical carrier — never default to repetitive `inset()` curtain wipes);
   - its caption & footage-choreography system (full-bleed, PiP card, split-screen, or spatial world);
   - its 3–6 set-pieces;
   - its bespoke type pairing and palette, derived from the subject (**Zero-Template Rule:** never reuse perimeter `#outer-border` boxes, uppercase `//` mono header bars, chalk/obsidian box cards, or horizontal-rule silence cards from previous projects);
   - whether Nano Banana assets (`0–3`) or editable `hyperframes-registry` snippets are useful (treat registry blocks strictly as optional editable starting code to customize or skip — never rigid fill-in templates).
2. **Kill two.** Send the 3 concepts, the source contact sheet and the transcript to an **isolated critic** (fresh subagent, a different model when possible; brief in `references/critic-rubric.md` → "Concept Kill"). Keep the survivor and apply the critic's sharpening notes. If no critic can be spawned, run the Concept Kill rubric yourself in a fresh, adversarial pass and record that you did.
3. **Verify variable font axes (`scripts/font_axes.py`):** before writing variable-font kinetic animations, inspect exact OpenType `fvar` axis tags (`wght`, `wdth`) and min/max bounds with `scripts/font_axes.py` so axis animations never silently clamp.
4. **Style frames before animation.** Author `hyperframes/index.html` as 3 static looks (hook, densest beat, climax) with the real fonts, real words, and real `<video>` framing at those timestamps. Call `apply_hyperframes_scene(...)`, then `scripts/hf_review_pack.py --project <id> --tag stills --boundaries "" --timestamps <hook>,<dense>,<climax> --heroes <hook>,<dense>,<climax>`. `read_file` the frames. If the look isn't striking as stills, motion won't save it: redesign now.

## Stage 3: Nano Banana assets (optional, opaque only)

Follow `references/nanobanana-art-direction.md`. Rules in short:
- 0–3 assets. Only roles `surface`, `plate`, `card_art`. Every prompt ends with the no-text suffix.
- Generate with whatever image tool the host provides (Nano Banana / Gemini image generation). If none is available or it fails, **don't block and don't ask for keys**: carry the idea with SVG, Canvas and type instead.
- `read_file` every generated PNG and reject garbled text, mushy edges, clip-art feel or a palette clash (at most 1 retry each). Then `register_scene_asset(...)` — `init_hyperframes_project` / `apply_hyperframes_scene` syncs them into `hyperframes/assets/media/` (`assets/media/<file>`).
- After the first approved image, use it as the reference/edit input for the rest so the set looks like one illustrator made it.

## Stage 4: Orchestrate & author the data-bound scene

Follow `references/hyperframes-orchestration.md`, `references/craft-and-anti-slop.md`, and `references/motion-grammar.md`. Non-negotiables:
- **Synchronous context & static-lint rules:** Load `./assets/fonts/fonts.css`, `./assets/vendor/{gsap.min.js,ac-runtime.min.js,ac-motion.js,ac-hf-bridge.js}`, and `./assets/director_context.js` synchronously BEFORE creating timelines (use `ac-runtime.min.js` so HyperFrames' static linter does not flag `doubleRaf()`). **Never** `async fetch()` before registering `window.__timelines["main"]`, and include an explicit `window.__timelines["main"] = tl; tl.seek(0);` after `acHF.bindRenderLoop(...)` so `hyperframes check` passes cleanly.
- **Captions come from `window.__AC_CTX__.words` (`acHF.getContext().words`) at runtime.** Never hard-code spoken words. Key every set-piece, PiP/split transition, and punch zoom to word `index` (`ctx.words[i].start`), never to literal seconds, so transcript edits keep working.
- **Captions-as-Motion-Graphics (v6 HyperFrames):** Actively choreograph the `<video class="clip">` wrapper alongside typography when the story calls for it — rounded speaker PiP (`acHF.layoutCardTransform`), split-screen data/chart breakdowns, energy-peak punch zooms (`w.energy`), full-bleed kinetic cutaways with continuous voice retention, and `<audio class="clip">` music ducking + sparse SFX hits (every `<audio>` MUST have a unique `id`).
- **Registry-first (optional snippets, never rigid templates):** Check `npx hyperframes catalog --query "..." --json` (`hyperframes-registry`) to see if an editable starting snippet helps (e.g., grain, glitch, CRT, charts, shakes), then heavily customize or discard it to fit your concept — never ship unedited registry chrome.
- **Fluid Continuity & Zero-Bleed Reliability:**
  - Design one continuous motion world (spatial 2.5D/3D camera travel, shared-element morphing where shapes become the next chart/table/frame, optical/typographic masking, or procedural Canvas 2D/SVG physics) so momentum flows smoothly across beats instead of wiping away flat slide boxes.
  - Ensure zero cross-layer bleed (unified stage or isolated per-act `<svg class="act-svg">` / `<canvas class="act-cv">` with clean `display:none` gating on inactive layers), frame-0 hook readability (`<0.6s` hooks kept unclipped at full cap height), and seek-safe state resets on any pool/ghost/overlay outside its active window.
- **Kinetic Typography, Morphing UI Capsules & Procedural Toolbox:** Treat `window.acMotion`, GSAP `timeline`, Canvas 2D shaders/particles, CSS 3D `perspective`, SVG `<mask>` / `<textPath>`, and variable font axes as an unrestricted motion-design toolbox — push beyond floating subtitle lines whenever the story wants it:
  - **Variable-axis vocal waves:** ripple `wdth`/`wght` across spoken letters synced to Faster-Whisper `w.energy`.
  - **Morphing UI / Dynamic Island caption capsules:** dock live captions inside a tactile squircle (with real `backdrop-filter` glass over HyperFrames `<video>`) that seamlessly morphs with Gaussian-blur crossfades into live stat cards, progress bars, spline tooltips, or `⌘K` callouts when the speaker hits numbers, tools, or UI actions.
  - **Velocity-blur carries, onion-skin echoes & procedural cutaways:** collapse hero words into directional velocity-blurred dots that launch diagrams, echo key phrases with lag-delayed wireframe shapes, or fire rapid beat-cut color-polarity slams / counter-scrolling marquees / Canvas 2D Truchet or 3D point-cloud cutaways while retaining continuous voice underneath.
  - When using per-character springs (`acMotion.splitChars`), split once at boot with `.acm-space` `min-width`, favor agile `1/90` staggers (`dur: 0.16–0.20s`, `damping: 0.78–0.85`), and add subtle overlapping follow-through so frames breathe organically at 60fps.
- Structure: **one original caption system** **plus 3–6 bespoke kinetic set-pieces** at story pivots. **Spend about 50% of your design effort on the first 2 seconds.**
- Audio originality: for standalone pieces, vary cadence/instrumentation/soundscape per topic (or pair TTS narration via `gemini-api-cli` / `media-use`) rather than repeating the same synth loop every project.
- Keep faces clear: nothing opaque over a `subjectZones` box during passthrough beats; during PiP/split cards, keep the speaker's eyes and mouth framed cleanly.
- Call `apply_hyperframes_scene(project_id, html_file_path=<abs path to index.html>, fonts=[exact families], subject_zones=[...], target_fps=60.0, enable=True, run_check=True)`.

## Stage 5: Mechanical QA, live scrub & fixed 2-round critic loop

1. **Mechanical QA first.**
   - Run `check_hyperframes_project(project_id)` (runs `hyperframes check --json` + verifies required files). Treat every error as P0 and fix until `ok: true` before any critic sees the work.
   - Optionally start live browser scrubbing (`node backend/node_modules/hyperframes/bin/hyperframes.mjs preview backend/storage/projects/<id>/hyperframes --port 3002 --background`) to inspect interactive playhead motion.
   - *(v5 generative mode only: run `apply_generative_scene` + `scripts/dense_lint.py --project <id> --step 0.5 --extra <boundaries> --determinism`.)*
2. **Round 1.**
   - Generate dense visual strips via `scripts/hf_review_pack.py --project <id> --tag v1 --boundaries <comma-separated act/transition cuts> --step-frames 1` (producing `hf_contact_sheet_v1.png`, `hf_hero_v1_*.png`, and 1-frame-apart `hf_transition_v1_*.png` strips in `projects/<id>/previews/`). *(Use `scripts/review_pack.py` if in v5 generative mode.)*
   - Render a `60fps` draft: `render_project(project_id, engine="hyperframes", draft=True, target_fps=60)`.
   - Run `python scripts/video_critic.py --mode round1 --video <draft.mp4> --brief <brief.md> --model gemini-4-hydrogen --fps 4 --out <report.md>` (using `references/critic-rubric.md` → "Motion Round 1"). If `video_critic.py` returns exit code `2` or times out, fall back immediately to an **isolated `creative-director-critic` subagent (`Model: "pro"`)** with the grid, heroes, source sheet, and every `step_frames=1` transition strip. Don't include your reasoning or self-assessment. Fix every P0 and P1 cleanly into `index_v2.html` -> `apply_hyperframes_scene(...)`.
3. **Round 2: blind A/B.** Keep `index_v1.html`, render the same matched `hf_review_pack.py` pack and `draft=True, target_fps=60` MP4 for both candidates, randomly shuffle into neutral `A` and `B` paths (recording the mapping privately), and judge via `video_critic.py --mode ab` (with immediate fallback to a **fresh** isolated `pro` subagent using "Motion Round 2: Blind Video / Strip A/B"). If it prefers v1, revert to v1 (`apply_hyperframes_scene` with `index_v1.html`); if v2 wins, fix only any safe P0s and re-run `check_hyperframes_project`. Then stop iterating. **Exactly 2 rounds. No score gate.**

## Stage 6: Export (`60fps`) and report honestly

1. Final master: `render_project(project_id, engine="auto", draft=False, target_fps=60, output_format="mp4")`. If the response shows the engine fell back from `hyperframes` to `generative` or `hybrid`, say so plainly and include the error.
2. Verify final MP4 stream properties (`width/height`, `60 fps`, duration, audio stream), run FFmpeg `volumedetect` (overall + any intentional silence drop window), and extract + inspect final keyframes via `read_file`.
3. Report to the user:
   - MP4 path, `project_id`, and engine used (`hyperframes` or fallback);
   - the chosen visual metaphor in one line, plus the two killed concepts;
   - the set-pieces and footage choreography (PiP/split/cutaways) with timestamps;
   - assets & registry blocks used (or why none);
   - critic round summaries, including which version won the blind A/B;
   - **honest residual notes**: the 1–3 things a top studio would still improve.

   No self-congratulation and no scores.
