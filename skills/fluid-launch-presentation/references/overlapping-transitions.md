# Overlapping Cross-Lane Fluid Transitions & Sub-Composition Contract

Back-to-back scenes with `0.0s` overlap read like a PowerPoint slideshow. Always overlap adjacent scenes by `0.45–0.55s` on alternating lanes with deliberate `z-index` layering.

## 1. Alternating Lanes & `z-index` Table

| Seam | Overlap | Outgoing Track & `z-index` | Incoming Track & `z-index` | Cause-Driven Transition |
| :--- | :--- | :--- | :--- | :--- |
| **1 → 2** | `0.45s` | Track 1, `z-index: 25` *(ABOVE)* | Track 2, `z-index: 20` | **Object Becomes the World:** Hero pill zooms `scale: 1 → 24` to fill 100% white, then fades `1 → 0` over final `0.12s` onto Scene 2 underneath. |
| **2 → 3** | `0.45s` | Track 2, `z-index: 20` | Track 1, `z-index: 30` *(ABOVE)* | **Horizontal Whip-Pan Carry:** Outgoing stage sweeps `x: 0 → -1920` (`power3.in`, blur `0 → 10px`); incoming sweeps `x: 1920 → 0` (`power3.out`, blur `10 → 0px`). |
| **3 → 4** | `0.50s` | Track 1, `z-index: 30` | Track 2, `z-index: 40` *(ABOVE)* | **UI-Click Iris Portal:** Vector cursor clicks UI button at `(x%, y%)` at `SLOT - 0.52`; incoming scene opens `clip-path: circle(0% at x% y%) → circle(155% at x% y%)` (`power3.inOut`). |
| **4 → 5** | `0.45s` | Track 2, `z-index: 40` | Track 1, `z-index: 50` *(ABOVE)* | **Vertical Curtain Peel:** Outgoing content launches up (`y: 0 → -220`); incoming reveals `clip-path: inset(100% 0% 0% 0%) → inset(0% 0% 0% 0%)` (`expo.out`). |
| **5 → 6** | `0.48s` | Track 1, `z-index: 50` | Track 2, `z-index: 60` *(ABOVE)* | **Ring Lens Zoom:** Outgoing SVG ring zooms `scale: 1 → 5.8` (`power3.in`); incoming opens `clip-path: circle(0% at 50% 50%) → circle(110% at 50% 50%)` + scale `0.90 → 1.0`. |
| **6 → 7** | `0.48s` | Track 2, `z-index: 60` | Track 1, `z-index: 75` *(ABOVE)* | **Opposing Split Doors:** Incoming left/right halves slide in `x: ±960 → 0` (`expo.out`) locking cleanly at center. |
| **7 → 8** | `0.55s` | Track 1, `z-index: 75` *(ABOVE)* | Track 2, `z-index: 70` *(UNDER)* | **Sliding-Door Aperture:** Outgoing `#root` stays transparent; left/right halves slide apart `x: 0 → ±980` (`power3.inOut`) physically revealing Scene 8 rising (`scale: 0.92 → 1.0`) underneath. |

## 2. Sub-Composition Contract & Hard-Won Pitfalls

1. **Dynamic Slot Exit Sync:** Every scene reads `const SLOT = (window.__SCENE_TIMINGS__ && window.__SCENE_TIMINGS__["scene-id"]) || 5.2;` so exit transitions lock to `[SLOT - overlapOut, SLOT]` automatically.
2. **Clear Outgoing Text Early:** Fade outgoing readable text `opacity: 1 → 0` during the first `0.16s` of `[SLOT - overlapOut, SLOT]` and delay incoming text entrance until `+0.22s` so overlapping scenes never collide readable text in `hyperframes check`.
3. **Mandatory `immediateRender: false` Rule:** GSAP `tl.fromTo` defaults to `immediateRender: true`. Always set `immediateRender: false` on:
   - Any 2nd/repeated `tl.fromTo` targeting an element already animated earlier (e.g. sphere convergence, sliding-door exit, ring zoom exit).
   - Any late-triggered burst/ring/glow (`click-ring`, `flash`) whose CSS starts at `opacity: 0` — otherwise it flashes visibly at `t = 0` during incoming whip-pans.
4. **Gate Background Bar/Track Elements:** Start static progress tracks at `opacity: 0` and fade them in with their labels so bare bars never float alone during mid-transition dissolves.
5. **Seek-Safe Deterministic Counters:** Animate numbers via `const obj = { v: 0 }; tl.fromTo(obj, { v: 0 }, { v: 61, duration: 0.85, ease: "expo.out", onUpdate: () => { el.textContent = String(Math.round(obj.v)); } }, 0.35);` — zero `requestAnimationFrame` or `setInterval`.
