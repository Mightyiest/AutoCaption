# Kinetic Typography, Velocity Physics & Procedural / 3D Motion Recipes

Deterministic 60fps HyperFrames recipes for **beat-synced showreels, kinetic typography animations, easing/physics visualizations, geometric shape morphs, generative tile waves, and Canvas 2D 3D parametric surfaces** — designed to run effortlessly with pure music/SFX (zero narration) OR voice-synced beats.

---

## 1. Variable-Font Width/Weight Traveling Wave (`wdth` / `wght`)

Instead of moving whole words as rigid blocks, ripple individual letterforms horizontally with a traveling spring/sine wave across `font-variation-settings` (or calibrated `scaleX` + flex-basis when using static fonts):

1. Verify actual `fvar` axes first with `<repo>/backend/venv` Python running `<skills-dir>/autocaption-motion-studio/scripts/font_axes.py "<Family>"` (e.g., `Roboto Flex`, `Syne`, `Oswald`, `Inter`, `Bricolage Grotesque`, `Plus Jakarta Sans`).
2. Wrap each glyph in `<span class="ch">` inside a flex container (`align-items: baseline; justify-content: center; gap: 0.01em`).
3. At deterministic time `t`:
   ```js
   chars.forEach((el, i) => {
     const phase = (t - t0) * 5.2 - i * 0.65;
     const wave = 0.5 + 0.5 * Math.sin(phase); // 0..1 traveling pulse
     // Variable font with 'wdth' (e.g. 60..145) & 'wght' (400..900):
     const wdth = (72 + wave * 73).toFixed(1);
     const wght = (550 + wave * 350).toFixed(0);
     el.style.fontVariationSettings = `"wdth" ${wdth}, "wght" ${wght}`;
     // Static-font fallback: el.style.transform = `scaleX(${(0.74 + wave * 0.44).toFixed(3)})`;
   });
   ```
4. **High-contrast typographic pairing:** Contrast ultra-heavy geometric sans headlines (dynamic `wdth`) with an understated editorial italic serif subtitle (`Playfair Display` / `Instrument Serif` / `Newsreader`) unmasking cleanly from its baseline (`clip-path: inset(100% 0 0 0) -> inset(0 0 0 0)`).

---

## 2. Letter-to-Dot Shared-Element Collapse & Directional Velocity Blur

Never wipe away a hero title with a generic box when the letters themselves can **transform into the next act's visual elements**:

1. **Collapse phase (`[tCollapse, tCollapse + 0.30s]`):** Stagger each letter (`i * 0.035s`) down to `scale(0.08)` + `opacity: 0` while spawning a circular particle/dot at each glyph's exact bounding-box center `(gx, gy)`.
2. **Directional Velocity Blur (Canvas 2D):** When dots or UI pills travel fast across the canvas, render real directional motion blur along the exact velocity vector `(vx, vy)` computed by finite difference `p(t) - p(t - 0.008)`:
   ```js
   function drawVelocityDot(ctx, x, y, vx, vy, r, color) {
     const speed = Math.hypot(vx, vy);
     const angle = Math.atan2(vy, vx);
     const stretch = Math.min(3.4, 1 + speed * 0.0018);
     const squash  = 1 / Math.sqrt(stretch);
     // 3-pass layered alpha smear along trajectory (fast, crisp, zero CSS filter lag)
     for (let s = 3; s >= 0; s--) {
       const lag = s * 0.006;
       ctx.save();
       ctx.translate(x - vx * lag, y - vy * lag);
       ctx.rotate(angle);
       ctx.scale(stretch * (1 + s * 0.14), squash);
       ctx.globalAlpha = s === 0 ? 1 : 0.18 / s;
       ctx.fillStyle = color;
       ctx.beginPath();
       ctx.arc(0, 0, r, 0, Math.PI * 2);
       ctx.fill();
       ctx.restore();
     }
   }
   ```
3. **Carry into the next world:** Let the 6 dots fly along curved Bezier arcs directly onto 6 track origins (or fuse into 1 center circle that scales `r: 20 -> 1400` to flood the canvas with the next act's background polarity!).

---

## 3. Easing & Physics Comparison Tracks (With Strobe Frame-Spacing Ticks)

Make motion math tangible by visualizing **multiple easing laws racing across the exact same distance & duration**:
- Pair each horizontal lane (`linear`, `ease-in-out`, `expo-out`, `back-out`, `elastic`, `bounce`) with a live animated mini-graph `(u, ease(u))` on the left.
- Along the horizontal track, stamp tiny vertical **strobe ticks** at equal time intervals `u = 0, 1/24, 2/24, ... <= p` at `x = lerp(xA, xB, ease(u))` — viewers immediately see clustered ticks during slow deceleration and stretched gaps during acceleration, plus physical overshoot past marker `B` on `back-out` / `elastic`!

---

## 4. Geometric Polygon Morphing + Onion-Skin Trails + Orbiting Satellites

Smoothly morph any closed shapes (**Circle → Triangle → 5-Point Star → Square → Hexagon**) with zero topological kinks:

1. **Uniform vertex resampling:** Sample every target shape into an identical array of `N = 96` points parameterized by angle `theta ∈ [0, 2π)` (starting at `-π/2` top-center so vertices never twist unpredictably):
   - **Circle:** `(R * cos θ, R * sin θ)`
   - **Regular K-gon (Triangle `K=3`, Square `K=4`):** intersect ray `θ` with the polygon edge between vertices `k` and `k+1`.
   - **5-Point Star:** interpolate radially between alternating outer (`R`) and inner (`0.42 * R`) vertices across 10 segments.
2. **Spring-interpolated morph (`morphPts(A, B, springP)`):** Use `acMotion.spring` or `back.out(1.4)` so corners overshoot slightly with playful tension as they lock into the new shape.
3. **Lag-delayed Onion-Skin Wireframe Echoes:** Before painting the solid cream/white hero polygon at time `t`, stroke `3–4` thin accent wireframes evaluated at `t - 0.03s`, `t - 0.06s`, `t - 0.09s`, `t - 0.12s` with decaying alpha (`0.55, 0.35, 0.20, 0.10`) and slight rotation lag (`rot(t - lag)`).
4. **Synchronized Satellite Ring:** Arrange `12` mini-clones of the exact same morphed polygon along an outer radius `R_orbit`, rotating continuously (`rot = t * 0.45`) and breathing radially on the BPM beat pulse!

---

## 5. Procedural Generative Tile Systems (Truchet Wave Grid)

Turn a solid square from the previous act into a living generative pattern by subdividing it (`3×3` → full-bleed `16×9` or `12×12` grid):
- Each cell `(col, row)` of size `S` draws two opposite quarter-circle arcs connecting adjacent edge midpoints; rotating the cell `0` or `π/2` flips the local maze topology smoothly!
- Drive a **traveling color + flip ripple wave** across the grid:
  ```js
  const wavePos = (t - tWaveStart) * 9.5; // columns/sec
  const dist = col * 0.85 + row * 0.35 - wavePos;
  const flipP = clamp01((dist + 1.4) / 1.4); // smooth 0..1 transition band
  const angle = (baseState(col, row) + easeInOutCubic(flipP)) * (Math.PI / 2);
  const accentMix = Math.exp(-dist * dist * 0.45); // vermilion pulse along wavefront
  ```
- **Exit vortex:** Scale cell sizes radially by distance from center so the maze dissolves smoothly into a dot matrix ready for a 3D point-cloud act.

---

## 6. Fast Canvas 2D Software 3D Parametric Point-Clouds (Zero WebGL Overhead)

Headless Chromium software WebGL (`SwiftShader`) can slow 60fps renders to `200ms+/frame`. Render silky 3D morphing surfaces at **< 4ms/frame** directly on Canvas 2D with `24×24 = 576` parametric vertices `(u, v) ∈ [0, 1]²`:
- **Wave Sheet:** `(x, y, z) = ((u-0.5)*760, 55*sin(u*8 + t*3)*cos(v*6), (v-0.5)*760)`
- **Sphere:** `φ = v*π, θ = u*2π` → `(R*sinφ*cosθ, R*cosφ, R*sinφ*sinθ)`
- **Twisted Ribbed Capsule:** modulate sphere radius `R(φ, θ) = R0 * (1 + 0.14*sin(12*θ + 4*φ))`
- **Torus:** `( (R + r*cosφ)*cosθ, r*sinφ, (R + r*cosφ)*sinθ )`
- **Morph & Project:** Linearly/spring-blend `(x, y, z)` between surfaces, apply 3D rotation `(rotY, rotX)`, perspective-project `scale = FOCAL / (FOCAL + z)` (`FOCAL = 1400`), sort back-to-front by `z`, and draw depth-sized dots (`r = baseR * scale`, alpha fading smoothly with depth, highlighting every Nth latitude ring in accent color)!

---

## 7. Beat-Cut Polarity Typography Slams & Counter-Scrolling Marquees

For high-voltage climaxes (`0.22–0.50s` per beat, preceded by a `0.20–0.30s` black-screen + audio silence drop):
- **Violent Polarity + Width Alternation:** Flip full-screen background and type scale/width on every beat (e.g., Vermilion + ultra-wide black `EASE` → Pitch Black + cream `IN.` → Off-White + 90%-height ultra-condensed cobalt `EASE` → Cobalt + wide cream `OUT.` → Acid Chartreuse `#E3FF44` + black `NEVER`).
- **Counter-Scrolling Kinetic Marquee (`0.40–0.80s` burst):** Stack 5 full-bleed rows of the hero word where the center row is solid black fill and outer rows are crisp `2px` hollow strokes (`-webkit-text-stroke`), scrolling alternating left/right at `x = ±t * 680`!
- **Conceptual Punchline Beat:** Contrast the kinetic chaos with one stark graphic visual gag (e.g., `LINEAR.` resting literally along a cold diagonal `f(t) = t` line on pure black) before exploding into the closing emblem + micro-confetti lockup.

---

## 8. Anti-Subtitle Spatial Kinetic Typography (Pure-Type & Music Lyric Films)

When creating a **pure-typography or minimalist lyric motion video** (zero extra graphical props), centering one horizontal line at `(W/2, H/2)` and fading it out before showing the next line reads like **elevated karaoke subtitles** rather than real kinetic typography. Follow these 4 studio laws instead:

1. **Continuous Virtual Camera Travel (Zero Blank-Between-Lines Resets):** Place phrases inside one continuous 2D/2.5D `#world` transformed by a deterministic virtual camera (`camX(t), camY(t), camScale(t), camRot(t)`). Move the camera smoothly from phrase to phrase (panning, pushing through an outgoing hero word into foreground bokeh `scale: 1 → 2.4, blur: 0 → 26px`, or tilting `±4°–12°` on structural turns) so outgoing words drift naturally out of focus in space instead of vanishing to an empty void.
2. **Dramatic Scale Contrast (Whisper → Monumental):** Never keep every phrase at a uniform `80–95px` subtitle size across 30–60s. Contrast intimate whisper passages (`48–68px` editorial italic) against monumental, frame-filling chorus anchors (`190–300px` display type) so emotional peaks register physically in scale and composition.
3. **Physical Typography Choreography Over Static Fades:** Drive emphasis through real typographic mechanics — slit-mask baseline rises, elastic horizontal width/tracking blooms, directional velocity-blur drifts (reversing momentum on contrast words), proximity pulls (words literally gliding closer together), and continuous horizontal-pan syllable hinges where one shared syllable stays razor-sharp while prefixes melt into bokeh and suffixes emerge out of bokeh.
4. **Sung-Vocal Onset & Groove Locking (Never Blind Speech-Whisper Boxes):** Faster-Whisper is trained on spoken speech; on melismatic singing over instruments, word boundaries can drift `0.15–0.40s`. Always cross-check Whisper timestamps against a fine `20–50ms` vocal-band (`300–2600 Hz`) spectral onset curve and the track's BPM pocket so phrase entrances lock tightly to the actual vocal attack and drum groove.
