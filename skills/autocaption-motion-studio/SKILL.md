---
name: autocaption-motion-studio
description: >-
  Bespoke 60fps v6 HyperFrames captions-as-motion-graphics on a source video
  (PiP/split-screen, kinetic type, morphing capsules, Nano Banana). Prefer over
  hyperframes for AutoCaption videos; exclude presets (autocaption-mcp),
  standalone motion (fluid-motion-graphics), or Remotion (autocaption-remotion-studio).
---

# AutoCaption Motion Studio (v6 HyperFrames)

You are a senior motion designer, not a template picker. Design one bespoke 60fps v6 HyperFrames composition per source video around a **visual idea** drawn from what the video is actually about.

**Autonomy rule:** Do not hand the user questionnaires. Make the creative calls yourself, state them honestly in the final report, and only stop to ask if the source file is missing or unreadable.

**Scope guardrails:**
- Plain preset captions, word fixes, trims, or SRT/VTT → **`autocaption-mcp`**.
- Standalone no-source 60fps motion graphics (reels, UI morph loops, 3D/procedural, product launches) → **`fluid-motion-graphics`**.
- Explicit **Remotion / React + TSX / 3D R3F / Lottie / Maps** → **`autocaption-remotion-studio`**.
- Legacy v5 transparent-PNG overlay (`engine="generative"`, `scene.html`) → load `references/v5-generative-fallback.md` **only** if `get_director_context` reports `hyperframesAvailable: false`.

---

## References (Load Progressively by Stage)

| Reference | Load At | Owns |
| :--- | :--- | :--- |
| `references/hyperframes-orchestration.md` | Stages 1, 4, 5 | v6 workspace layout, synchronous `director_context.js` + `acHF` contract, PiP/split/audio patterns, local CLI, official HyperFrames skills (`hyperframes`, `hyperframes-cli`, `hyperframes-registry`, `media-use`) |
| `references/craft-and-anti-slop.md` | Stages 2, 4 | Numeric safety floors, studio craft principles, anti-slop ban list, 60fps motion floors |
| `references/motion-grammar.md` | Stages 2, 4 | Per-act compositor isolation, fluid continuity, kinetic caption systems, `window.acMotion` cookbook |
| `references/nanobanana-art-direction.md` | Stage 3 | Optional `0–3` Nano Banana `surface`/`plate`/`card_art` rules & `./assets/media/` mounting |
| `references/critic-rubric.md` | Stages 2, 5 | Mechanical QA + isolated Concept Kill & 2-round Creative Director briefs |
| `references/v5-generative-fallback.md` | Fallback only | Legacy v5 `scene.html`, `apply_generative_scene`, `dense_lint.py`, `review_pack.py` (when `hyperframesAvailable: false`) |

Cross-usable standalone recipes when building cutaways or morphing UI capsules: `fluid-motion-graphics` (`references/kinetic-type-and-procedural.md`, `references/ui-shape-morphing.md`).

---

## Core v6 Tool & Script Map

- **MCP Tools:** `create_project_from_video`, `get_captions`, `edit_captions`, `get_director_context`, `list_fonts`, `contact_sheet(overlay=False)`, `register_scene_asset` (syncs directly to `hyperframes/assets/media/` and returns `hyperframes_url`), `init_hyperframes_project`, `apply_hyperframes_scene`, `check_hyperframes_project(project_id=None, refresh=False)`, `hyperframes_snapshot`, `render_project(engine="auto", target_fps=60)`.
- **Local HyperFrames CLI (always quote paths):** `node "<repo>/backend/node_modules/hyperframes/bin/hyperframes.mjs" <catalog|add|preview|check|snapshot|render>`
- **Helper Scripts (`<skills-dir>/autocaption-motion-studio/scripts/`):**
  - Run with repo `backend/venv` Python: `mcp_call.py` (fresh stdio MCP fallback), `font_axes.py "<Family>"` (verify OpenType `fvar` `wght`/`wdth` bounds), `set_script.py` (exact word JSON), `hf_review_pack.py --project <id> --tag <tag> --boundaries <t1,t2> --step-frames 1` (clamps timestamps safely to `[0.1, duration - 0.1]`).
  - Run with system `python`: `video_critic.py --mode round1|ab --video A.mp4 [--video-b B.mp4] --brief <brief.md> [--fps 4.0] --out <report.md>` (supports `AUTOCAPTION_CRITIC_MODEL` / `AUTOCAPTION_CRITIC_FALLBACK_MODEL`; exits `2` on error/timeout for clean subagent fallback).

Version compositions beside `backend/storage/projects/<id>/hyperframes/index.html` (`index_v1.html`, `index_v2.html`) and pass the active file to `apply_hyperframes_scene`.

---

## Stage 1: Probe, Transcribe & Inspect Footage

1. **Preflight:** Call `create_project_from_video(video_path, auto_transcribe=True)` (or reuse given `project_id`), then `get_director_context(project_id)`. Confirm `hyperframesAvailable: true` (if `false`, load `references/v5-generative-fallback.md`; never fall back silently to plain presets).
2. **Verify transcript:** Call `get_captions(project_id)` and fix obvious Whisper errors (names, brands, numbers) via `edit_captions(replacements=...)`. Never paraphrase spoken words.
3. **Inspect footage:** Call `contact_sheet(project_id, overlay=False)` and **open the PNG with `read_file`**. Record:
   - `subjectZones`: face/eye/mouth boxes `[{"t0","t1","box":[x,y,w,h]}]` in project pixels (one per shot framing, padded ~4% of W).
   - Lighting temperature, dominant palette, calm vs. busy frame zones, hard cuts, and moments where **speaker PiP or split-screen framing** strengthens the story.
4. **Story pass & scaffold:** Mark the `3–6` pivot moments (hook, numbers, contrasts, payoff) and call `init_hyperframes_project(project_id, target_fps=60.0)`.

## Stage 2: Concept Triad, Kill Two & Style Frames

1. **Draft 3 genuinely divergent concepts** across visual world AND motion architecture (never 3 palettes on one box grid). Specify each concept's one-line metaphor, spatial/transition grammar, footage choreography (full-bleed / PiP / split / spatial), `3–6` set-pieces, bespoke type pairing + palette, and optional Nano Banana (`0–3`) or `hyperframes-registry` snippets. Follow `references/craft-and-anti-slop.md`.
2. **Kill two:** Send the 3 concepts, source contact sheet, and transcript to an isolated critic (fresh subagent, different model when possible; brief in `references/critic-rubric.md` → *Concept Kill*). Apply the sharpening notes to the survivor.
3. **Inspect variable font axes:** Before authoring `wdth`/`wght` waves, check real `fvar` bounds with `scripts/font_axes.py`.
4. **Style frames first:** Author static looks for 3 moments (hook, densest beat, climax) in `hyperframes/index.html` using real fonts, real words, and real `<video>` framing. Run `apply_hyperframes_scene(...)` and `scripts/hf_review_pack.py --project <id> --tag stills --boundaries "" --timestamps <t1,t2,t3> --heroes <t1,t2,t3>`, then `read_file` the heroes. If stills don't look studio-grade, redesign before animating.

## Stage 3: Optional Nano Banana Assets (`0–3`)

Follow `references/nanobanana-art-direction.md`. Only roles `surface`, `plate`, `card_art` (use `media-use` `remove-background` for genuine transparent cutouts). Always end prompts with the no-text suffix, `read_file` every PNG (at most 1 retry; skip gracefully if image generation is unavailable — never block on API keys), reuse the first approved image as style reference, and call `register_scene_asset(...)` (auto-syncs to `./assets/media/<id>.png`).

## Stage 4: Author the Data-Bound v6 Scene

Follow `references/hyperframes-orchestration.md`, `references/craft-and-anti-slop.md`, and `references/motion-grammar.md`. Key non-negotiables:
- Load `./assets/fonts/fonts.css`, `./assets/vendor/{gsap.min.js,ac-runtime.min.js,ac-motion.js,ac-hf-bridge.js}`, and `./assets/director_context.js` synchronously in `<head>`, and explicitly assign `window.__timelines["main"] = tl; tl.seek(0);`.
- Read all spoken words from `window.__AC_CTX__.words` (`acHF.getContext().words`) at runtime; key every set-piece, PiP/split move, and energy punch to word `index` (`ctx.words[i].start`), never literal seconds.
- Choreograph `#speaker-wrap` (`<video class="clip">`), morphing UI capsules (real `backdrop-filter` glass works over live `<video>`), variable-axis vocal waves, velocity-blurred carries, procedural/3D cutaways, and `<audio class="clip">` ducking/SFX (every `<audio>` must have a unique `id`).
- Optionally inspect editable starting snippets via `node "<repo>/backend/node_modules/hyperframes/bin/hyperframes.mjs" catalog --query "..." --json`, then restyle heavily or discard.
- Spend ~50% of design craft on the first 2 seconds; keep faces clear during passthrough (`subjectZones`) and well-framed in PiP/split cards.
- Register via `apply_hyperframes_scene(project_id, html_file_path=<abs path>, fonts=[...], subject_zones=[...], target_fps=60.0, enable=True, run_check=True)`.

## Stage 5: Mechanical QA & Fixed 2-Round Critic Loop

1. **Mechanical QA:** `check_hyperframes_project(project_id)` must return `ok: true` with `0` errors before any critic sees the work. (Optionally scrub interactively via `node "<repo>/backend/node_modules/hyperframes/bin/hyperframes.mjs" preview "<project_hf_dir>" --port 3002 --background`.)
2. **Round 1:** Generate dense strips with `scripts/hf_review_pack.py --project <id> --tag v1 --boundaries <act/cut timestamps> --step-frames 1` and render a 60fps draft via `render_project(project_id, engine="hyperframes", draft=True, target_fps=60)`. Critique with `video_critic.py --mode round1` (fallback on exit `2`/timeout: fresh isolated `pro` subagent with source sheet + `hf_review_pack.py` outputs using `references/critic-rubric.md` → *Motion Round 1*). Fix every P0 and P1 cleanly into `index_v2.html` -> `apply_hyperframes_scene(...)`.
3. **Round 2 (Blind A/B):** Build matched `hf_review_pack.py` outputs and 60fps drafts for `index_v1.html` and `index_v2.html`, shuffle randomly into neutral `A`/`B` paths (recording mapping privately), and run `video_critic.py --mode ab` (or fresh isolated `pro` subagent using *Motion Round 2*). Keep the winner (revert to `index_v1.html` if v1 wins), fix only safe P0s, re-run `check_hyperframes_project`, and stop. **Exactly 2 rounds. No score gate.**

## Stage 6: Master Export (`60fps`) & Honest Report

1. Export final master: `render_project(project_id, engine="auto", draft=False, target_fps=60, output_format="mp4")`. If `auto` fell back from `hyperframes`, state so plainly with the error.
2. Verify final MP4 streams with `ffprobe` (`W×H`, `60fps`, duration, audio), run FFmpeg `volumedetect`, and inspect final extracted keyframes via `read_file`.
3. Report concisely: MP4 path, `project_id`, engine used; winning metaphor + 2 killed concepts; set-pieces & footage choreography with timestamps; assets/registry blocks used; Round 1/2 critic outcomes & A/B winner; and 1–3 honest residual craft notes. No self-congratulation and no numeric scores.
