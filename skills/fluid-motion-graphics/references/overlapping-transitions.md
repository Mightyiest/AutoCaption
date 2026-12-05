# Overlapping Cross-Lane Fluid Transitions & Sub-Composition Contract

Use this reference for **multi-scene presentations and launch films** (`compositions/scene-*.html`). Back-to-back scenes with `0.0s` overlap read like a static PowerPoint slideshow. Always overlap adjacent scenes by `0.45–0.55s` on alternating lanes with deliberate `z-index` layering — and tailor the visual palette (Google Luminous, Apple/Linear Dark, Brutalist Editorial, SaaS Demo) to the user's brief.

## 1. Alternating Lanes & `z-index` Transition Library

Mix and match cause-driven seams so every cut has physical momentum:

| Transition Pattern | Overlap | Layer Order (`z-index`) | Mechanics |
| :--- | :--- | :--- | :--- |
| **Object Becomes the World** | `0.45s` | Outgoing *ABOVE* incoming (`25 > 20`) | A focal pill, card, or dot zooms `scale: 1 → 24` to fill 100% of the canvas with the next scene's background color, then fades `1 → 0` over its final `0.12s` revealing the incoming scene underneath. |
| **Horizontal Whip-Pan Carry** | `0.45s` | Incoming *ABOVE* outgoing (`30 > 20`) | Outgoing stage sweeps `x: 0 → -W` (`power3.in`, `blur(0 → 10px)`); incoming enters simultaneously `x: +W → 0` (`power3.out`, `blur(10 → 0px)`). |
| **UI-Click Iris Portal** | `0.50s` | Incoming *ABOVE* outgoing (`40 > 30`) | Vector cursor clicks a focal UI button at `(x%, y%)` at `SLOT - 0.52`; incoming scene expands `clip-path: circle(0% at x% y%) → circle(155% at x% y%)` (`power3.inOut`). |
| **Vertical Curtain Peel** | `0.45s` | Incoming *ABOVE* outgoing (`50 > 40`) | Outgoing elements accelerate upward (`y: 0 → -220`); incoming unveils `clip-path: inset(100% 0% 0% 0%) → inset(0% 0% 0% 0%)` (`expo.out`). |
| **Ring / Aperture Lens Zoom** | `0.48s` | Incoming *ABOVE* outgoing (`60 > 50`) | Outgoing ring/emblem zooms `scale: 1 → 5.8` (`power3.in`); incoming opens `clip-path: circle(0% at 50% 50%) → circle(110% at 50% 50%)` + `scale: 0.90 → 1.0`. |
| **Opposing Split Doors (Close)** | `0.48s` | Incoming *ABOVE* outgoing (`75 > 60`) | Incoming left/right panels slide inward `x: ±W/2 → 0` (`expo.out`) locking cleanly along the center seam. |
| **Sliding-Door Aperture (Open)** | `0.55s` | Outgoing *ABOVE* incoming (`75 > 70`) | Outgoing `#root` stays transparent; left/right panels part `x: 0 → ±(W/2 + 20)` (`power3.inOut`) physically revealing the finale scene rising (`scale: 0.92 → 1.0`) underneath. |

*(For tight `6–25s` typography reels, shape morphs, or single-object UI loops, prefer a **Single Continuous Composition** instead of multi-scene iframes so objects physically persist across beats — see `kinetic-type-and-procedural.md` and `ui-shape-morphing.md`.)*

## 2. Sub-Composition Contract & Hard-Won Pitfalls

1. **Dynamic Slot Exit Sync:** Every sub-composition reads `const SLOT = (window.__SCENE_TIMINGS__ && window.__SCENE_TIMINGS__["scene-id"]) || 5.2;` from synchronous `assets/scene_timings.js` loaded before GSAP so exit transitions lock automatically to `[SLOT - overlapOut, SLOT]`.
2. **Clear Outgoing Text Early:** Fade outgoing readable text `opacity: 1 → 0` during the first `0.16s` of `[SLOT - overlapOut, SLOT]` and delay incoming text entrance until `+0.22s` so overlapping scenes never trigger text-collision warnings in `hyperframes check`.
3. **Mandatory `immediateRender: false` Rule:** GSAP `tl.fromTo` defaults to `immediateRender: true`. Always set `immediateRender: false` on:
   - Any 2nd/repeated `tl.fromTo` targeting an element already animated earlier (convergence, sliding-door exit, ring zoom exit).
   - Any late-triggered burst/ring/glow (`click-ring`, `flash`) whose CSS starts at `opacity: 0` — otherwise it flashes visibly at `t = 0` during incoming whip-pans.
4. **Gate Background Bar/Track Elements:** Start static progress tracks at `opacity: 0` and fade them in with their labels so bare tracks never float alone mid-dissolve.
5. **Seek-Safe Deterministic Counters:** Animate numbers via `const obj = { v: 0 }; tl.fromTo(obj, { v: 0 }, { v: 61, duration: 0.85, ease: "expo.out", onUpdate: () => { el.textContent = String(Math.round(obj.v)); } }, 0.35);` — zero `requestAnimationFrame` or `setInterval`.
