# Single-Object UI & Shape Morphing, Cursor Choreography & Seamless Loops

Deterministic 60fps HyperFrames cookbook for **Apple / Linear / Rauno Freiberg–caliber tactile UI morphing studies, SaaS interactive product demos, Dynamic Island micro-interactions, and infinite seamless loops** — requiring zero voiceover (powered by crisp tactile UI foley and/or minimal rhythmic pulse).

---

## 1. The Single-Container Morphing State Machine (Zero Hard Cuts)

Instead of swapping separate cards or running slide transitions, build **ONE persistent hero container (`#morph-shell`)** centered in a calm studio stage (e.g., soft radial studio light `#F3F3F0 → #E5E5E0`, or tactile velvet dark `#0D0E12 → #08090C` with soft multi-layered ambient + contact shadows):

1. Define every UI state in a clean declarative table:
   ```js
   const STATES = [
     { id: "btn",       t: 0.00, w: 224, h: 66,  r: 33, bg: "#0A0A0C", shadow: "0 16px 36px rgba(0,0,0,0.18)" },
     { id: "spinner",   t: 0.55, w: 74,  h: 74,  r: 37, bg: "#0A0A0C", shadow: "0 14px 28px rgba(0,0,0,0.20)" },
     { id: "island",    t: 1.25, w: 300, h: 66,  r: 33, bg: "#0A0A0C", shadow: "0 18px 36px rgba(0,0,0,0.22)" },
     { id: "player",    t: 1.75, w: 460, h: 224, r: 28, bg: "#0A0A0C", shadow: "0 24px 48px rgba(0,0,0,0.24)" },
     { id: "volume",    t: 3.85, w: 410, h: 60,  r: 30, bg: "#0A0A0C", shadow: "0 16px 32px rgba(0,0,0,0.20)" },
     { id: "toggle",    t: 5.35, w: 170, h: 92,  r: 46, bg: "#8A8B8E", shadow: "0 12px 24px rgba(0,0,0,0.12)" },
     { id: "segmented", t: 6.35, w: 440, h: 62,  r: 31, bg: "#FFFFFF", shadow: "0 12px 32px rgba(0,0,0,0.08)" },
     { id: "analytics", t: 7.35, w: 470, h: 312, r: 24, bg: "#FFFFFF", shadow: "0 22px 52px rgba(0,0,0,0.10)" },
     { id: "palette",   t: 10.05,w: 440, h: 274, r: 22, bg: "#FFFFFF", shadow: "0 24px 56px rgba(0,0,0,0.12)" },
     { id: "toast",     t: 11.80,w: 360, h: 62,  r: 31, bg: "#0A0A0C", shadow: "0 18px 36px rgba(0,0,0,0.20)" },
     { id: "btn-loop",  t: 12.65,w: 224, h: 66,  r: 33, bg: "#0A0A0C", shadow: "0 16px 36px rgba(0,0,0,0.18)" },
   ];
   ```
2. Drive `#morph-shell`'s `width`, `height`, `borderRadius`, `backgroundColor`, and `boxShadow` cleanly from `t` using a critically damped / slight-overshoot spring (`acMotion.spring(dt, { freq: 5.4, damping: 0.78 })` or `back.out(1.25)`), keeping `overflow: hidden` so internal layers clip gracefully to the morphing silhouette.

---

## 2. Five Tactile Micro-Physics Secrets

### A. Gaussian-Blur Optical Content Crossfade
Raw opacity fades between UI labels feel robotic. Pair opacity with a **brief optical defocus pulse (`0px → 6px → 0px`)** peaking right as the container hits maximum morph velocity:
```js
function blurFadeOut(el, p) { // p: 0..1
  el.style.opacity = (1 - p).toFixed(3);
  el.style.filter  = p > 0.01 ? `blur(${(p * 6.5).toFixed(2)}px)` : "none";
  el.style.transform = `scale(${(1 - p * 0.08).toFixed(3)})`;
}
function blurFadeIn(el, p) { // p: 0..1
  el.style.opacity = p.toFixed(3);
  el.style.filter  = p < 0.99 ? `blur(${((1 - p) * 6.5).toFixed(2)}px)` : "none";
  el.style.transform = `scale(${(0.94 + p * 0.06).toFixed(3)})`;
}
```

### B. Shared-Child Persistence (Elements Become the Next Control)
Never vanish everything inside the card when morphing — anchor **one physical child** across each boundary:
- **Media Player → Volume Capsule:** Keep the horizontal progress scrubber track alive while the card collapses vertically around it, transforming the scrubber directly into the volume slider!
- **Volume Capsule → Tactile Toggle:** Contract the slider track around its circular thumb; that thumb stays mounted and morphs into the toggle switch knob.
- **Toggle → Segmented Control → Analytics Card:** The toggle knob morphs into the sliding dark active pill (`Day | Week | Month`); when clicking `Month`, the entire segmented bar **stays pinned at top-right** while the white pill expands downward into the Analytics card!
- **Command Palette (`⌘K`) → Confirmation Toast:** Selecting a dark highlighted row (`Every frame is code`) collapses the white palette *into* that exact dark row, which becomes the dark confirmation toast pill!

### C. Squash-and-Stretch Pills & Velocity Smear Glides
When a toggle knob or segmented-control active pill slides horizontally from `x0` to `x1`:
- Compute normalized velocity `vel = Math.abs(x(t) - x(t - 0.008)) / 0.008`.
- Stretch the pill horizontally proportionally to velocity: `scaleX = 1 + Math.min(0.28, vel * 0.00028)`, `scaleY = 1 / Math.sqrt(scaleX)`, plus subtle `blur(${Math.min(2.5, vel * 0.002)}px)` at peak glide speed. Instant Apple-grade tactility!

### D. Vertical-Blur Odometer Counters + Live SVG Spline Morph + Magnetic Tooltip
- **Odometer Counter:** Format tabular numerals (`font-variant-numeric: tabular-nums`) interpolating smoothly with `expo.out`; apply vertical blur proportional to digit velocity (`blur(0px ${Math.min(4, Math.abs(dv/dt)*0.0001)}px)` via SVG `<feGaussianBlur stdDeviation="0, vy">` or light CSS blur) so fast-spinning numbers feel physically mechanical!
- **SVG Spline Morph:** Keep identical point counts `N` for Dataset A (`Month`) and Dataset B (`Week`), interpolate `y_i = lerp(yA_i, yB_i, easeP)`, rebuild smooth Catmull-Rom/cubic Bezier `d` + matching area-fill `<path>` each frame.
- **Magnetic Hover Tooltip:** As the cursor scrubs horizontally across the chart (`x`), sample exact curve height `y = sampleSplineY(x)`, snap a glowing marker dot onto `(x, y)`, drop a vertical dashed hairline to the X-axis, and float a dark value pill directly above `(x, y - 24)`.

### E. Causal Vector Cursor Choreography & Live-Filter `⌘K`
- Render a crisp inline SVG macOS/system pointer (`24×24`, subtle drop shadow) moving along cubic Bezier waypoints (`P0 -> P1 -> P2 -> P3`) with natural anticipation and ease-out landings.
- On every click timestamp `tClick`, apply a tight press-and-release pulse (`scale: 1 → 0.86 → 1` on cursor, `scale: 1 → 0.96 → 1` on `#morph-shell` over `0.14s`).
- For a live-filtering Command Palette (`⌘K`): step typed characters deterministically (`"f"`, `"fr"`, `"fra"`, `"fram"`, `"frame"`), animate non-matching rows smoothly to `height: 0; opacity: 0; filter: blur(4px)`, and spring `#morph-shell`'s height dynamically to hug the matching rows.

---

## 3. Seamless Loop Contract (`t = 0 === t = dur`)

Whenever the user requests a loop (square `1:1` showcase, website hero, social loop):
1. Final state (`t = dur - 0.6s .. dur`) MUST morph seamlessly back to exact State 0 geometry, color, shadow, label, and cursor rest position (or glide cursor cleanly back to frame-0 entry coords).
2. Verify mathematically in QA by inspecting snapshots at `t = 0.00s` and `t = duration - 1/60s` side by side — zero jump on repeat!

---

## 4. Procedural Tactile UI Foley Synthesis (Zero External Audio Dependencies)

When building a no-narration UI morph video, synthesize bespoke tactile foley directly in Python (`numpy` + `wave`, 48kHz stereo) timed to exact action timestamps (`CLICK_TIMES`, `MORPH_TIMES`, `DRAG_WINDOWS`, `KEYSTROKE_TIMES`):
- **Crisp UI Click (`12ms`):** Damped sine `1800 -> 620 Hz` + tiny `3ms` high-pass noise transient (`-14 dBFS`).
- **Tactile Toggle / Spring Pop (`45ms`):** Dual pitch-swept sine (`320 -> 580 Hz` ON, `540 -> 280 Hz` OFF) with exponential decay `exp(-t * 65)`.
- **Morph Whoosh (`140ms`):** Soft band-passed pink/white noise swept smoothly with a Hann envelope (`-22 dBFS`, never harsh!).
- **Mechanical Keystroke (`10ms`):** Tight `2400 Hz` impulse + soft `420 Hz` body thump spaced `0.06–0.09s` per character.
- **Optional Minimal Pulse Bed:** Subtle muted felt-synth chord / soft sub-pulse (`118–122 BPM`, `-20 dBFS`, seamlessly looping across `duration`) so the loop breathes without overpowering the tactile clicks.
