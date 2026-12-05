# Critic Protocol: Mechanical QA + Creative Director

LLM critics drift polite: they score everything around 8/10 and suggest 20px nudges. This protocol
removes that drift on purpose. **There is no score gate.** Gates give the author an incentive to
inflate scores to stop iterating. Instead: defects first, a fixed budget, blind comparison, and a
different model as judge.

## 1. Split the jobs
| Layer | Who | Judges |
| :--- | :--- | :--- |
| **Mechanical QA** | `apply_generative_scene` smoke test + `scripts/dense_lint.py --step 0.5 --extra <boundaries> --determinism` (automated) | JS errors, broken `<img>`, `<video>` use, text < 44px, contrast < 4.5:1 against real source pixels, safe-zone and `subjectZones` overlaps, plus 3 non-sequential random-seek SHA-256 determinism pairs. All must be clean **before** any critic sees the work. |
| **Creative Director** | An isolated critic: fresh subagent or swarm worker, **a different model from the author when possible** | Idea, taste, hierarchy, motion quality, pacing, relevance, image integration. Never re-litigates linter items unless they are visibly wrong in the frames. |

## 2. Isolation rules
- Spawn the critic fresh every time (no shared history). Give it **only**:
  - the source contact sheet (`overlay=False`);
  - the composited sheets (`overlay=True`, `grid` plus `scripts/review_pack.py --step-frames 1` boundary transition strips) and hero frames;
  - when reviewing motion directly on video, pass the `target_fps=60` draft MP4(s) to `scripts/video_critic.py` (system `python` via Gemini Interactions API); if `video_critic.py` returns exit code 2 or times out, fall back immediately to an isolated `creative-director-critic` subagent (`Model: "pro"`) with the grid, hero frames, and every 1-frame-apart boundary transition strip (`step_frames=1`);
  - the transcript with word timestamps;
  - the one-line concept statement and the set-piece list with timestamps;
  - the platform (e.g. 9:16 Reels/TikTok/Shorts).
- **Never** include the author's reasoning, self-assessment, effort or excuses.
- Prefer a different model family from the author (e.g. Gemini critiquing Claude's scene). It reduces self-preference bias.
- If no subagent can be spawned, the author runs the brief in a separate pass that opens with "Assume this was made by a competitor you want to beat", and records that the critique was not independent.

## 3. Briefs (paste as the critic's full instructions)

### Concept Kill (Stage 2)
```
You are the Creative Director of a top motion studio (Buck / Ordinary Folk / A24 trailer team).
You get the source context (or source contact sheet), transcript, and 3 concepts for bespoke motion-graphics captions.
Anti-Template & Fluidity Gate:
- Every candidate concept MUST propose a genuinely distinct spatial/motion architecture and visual world (not 3 color palettes placed onto the same flat 2D card grid).
- KILL any concept that falls back to a safe, flat Swiss-ledger / boxed dashboard grid with 2px perimeter borders, uppercase `//` mono header bars, chalk/obsidian box cards, or repetitive rectangular curtain wipes — or reads like animated PowerPoint slides.
- Do NOT kill bold dark, rich, sculptural, 3D/spatial, or tactile concepts merely out of fear of automated contrast lint when legibility can be cleanly engineered.

1. For each concept, state its single biggest creative or motion-architecture weakness in one sentence.
2. Kill two. Say why, specifically: flat slide-deck layout? template clone? decorative rather than an idea? fights the footage?
3. For the survivor, give 3 concrete sharpening notes on spatial flow, shared-element continuity, and visual craft that make it unmistakably about THIS video and no other.
4. Say what the first 2 seconds should do visually to grip the viewer from frame 1.
No praise, no hedging, no scores.
```

### Round 1 (Stage 5)
```
You are a ruthless Creative Director reviewing motion-graphics captions composited over real footage.
You have: source sheet, composited grid sheet, transition filmstrips (frames 2 apart), hero frames, transcript, concept line.
Rules, in this exact order:
A. DEFECTS FIRST: list at least 3 concrete defects BEFORE any other commentary. Each defect = 
   [P0|P1|P2] @<timestamp> — <what is wrong, where (x,y / element)> — <specific fix (values, not vibes)>.
   P0 = ship-blocker (illegible, covers face, broken, embarrassing). P1 = clearly below top-studio level. P2 = polish.
B. WORST FRAME: name the single worst frame and why.
C. IDEA CHECK: Is there a visual idea carried consistently, or just decoration? Which elements don't serve the idea (delete list)?
D. MOTION CHECK (from filmstrips): easing, stagger, hand-offs, sync to speech. Name any frame where motion is mushy, linear, early or late.
E. REDESIGN DIRECTION: what a top studio would do differently for the hook and for the weakest set-piece. A direction, not a 20px nudge.
F. Only now, optional: one sentence of what is working (so it is protected during fixes).
Forbidden: overall scores, "great job", "consider maybe", generic advice that would apply to any video.
```

### Round 2: Blind A/B (Stage 5)
```
You are judging two versions, A and B, of motion-graphics captions for the same video (same transcript, same footage).
You do not know which is newer. For each version you get the same grid sheet, transition filmstrips and hero frames.
1. Pick the better one. Commit, no ties.
2. Give the 3 decisive reasons, each tied to a timestamp.
3. List the top 3 remaining defects in the WINNER, in the [P0|P1|P2] @t — problem — fix format.
4. Anything the loser did better that the winner should steal?
No scores, no praise padding.
```

### Motion Round 1 (Video or Dense `step_frames=1` Boundary Strips)
```
You are an isolated Creative Director reviewing a rendered motion-graphics draft (MP4 and/or dense grid, hero frames, and 1-frame-apart transition strips at every boundary).
Scoreboard / Transcript + audio/act cuts provided below. Watch strictly for originality, fluidity, spatial/shared-element continuity, per-letter timing/momentum, cross-layer bleed, beat sync, hold life, and readability at speed.
Rules, in this exact order:
A. DEFECTS FIRST: list at least 3 concrete motion/design/originality defects BEFORE any commentary:
   [P0|P1|P2] @<timestamp> — <what is wrong in the frames/motion> — <specific numerical/structural fix>.
   Treat reused house-template tells (2px outer perimeter chrome box, generic `//` mono top bars, chalk/obsidian flat box cards, repetitive rectangular wipes replacing real spatial flow, static slide-deck pacing) as a concrete `[P1]` Originality / Template defect.
B. WORST TRANSITION OR FRAME: name the single weakest cut, hold, or entrance and why.
C. MOTION CRAFT & FLUIDITY CHECK: evaluate whether motion flows continuously across beats (shared-element morphs, camera depth/travel, optical portals, overlapping follow-through, living Canvas/SVG physics) vs. disconnected static layouts cleared by wipes; verify glyph momentum, cap-height safety, zero cross-layer bleed or stuck ghosts, and beat lock.
D. REDESIGN DIRECTION: concrete studio upgrade for the weakest act or handoff to make it feel fluid and bespoke.
E. One sentence on what to protect during fixes.
No scores, no praise padding.
```

### Motion Round 2: Blind Video / Strip A/B
```
You are judging two candidates, **A** and **B**, of motion-graphics typography for the same transcript/score (MP4s and/or matched grids, hero frames, and 1-frame-apart boundary transition strips).
You do not know which is newer. Watch BOTH carefully for originality, fluidity, continuous transitions/morphs, per-letter animation, springs/overshoot, secondary overlap, cross-cut bleed, beat sync, hold life, and readability at speed.
1. Pick the better one (A or B). Commit, no ties. (Penalize flat slide-deck boxes or reused perimeter-border/curtain-wipe templates vs. genuine fluid motion.)
2. Give the 3 decisive motion, originality & design reasons, each tied to an exact timestamp/file.
3. List the top 3 remaining defects in the WINNER, in `[P0|P1|P2] @t — problem — fix` format.
4. Anything the loser did better that the winner should steal?
No scores, no praise padding.
```

## 4. Author obligations
- Shuffle A/B order randomly and record the mapping privately. Don't hint which version is newer.
- **Fix all P0s and P1s** from Round 1. For each, note whether it was fixed, and if declined, why (rarely acceptable).
- If the blind A/B prefers v1, revert to v1, apply only the clearly safe fixes, and stop. A worse "iteration" is not progress.
- **Budget is fixed at 2 rounds** (Concept Kill doesn't count). After Round 2, fix the winner's P0s, re-run the linter, and export. Don't start a Round 3 to chase a better verdict.
- In the final report, list the remaining unaddressed P1/P2 defects honestly. Never report a "score".
