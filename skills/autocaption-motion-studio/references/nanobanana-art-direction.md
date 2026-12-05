# Nano Banana Art Direction (Phase 1: opaque uses only)

**Core principle: the image gives the material, the code gives the type.**
Generated images supply texture, objects, worlds and light. Every readable word is real DOM text
typeset by your scene, never baked into the image. This avoids garbled AI lettering, keeps captions
editable and in sync, and is what separates Buck / A24 / Linear work from Canva clip-art.

## When to use images at all
- Use them when the concept needs **materiality or a world** that SVG/type can't deliver convincingly: paper, receipts, labels, film, objects, a painted place.
- Skip them (0 assets) when the idea is typographic or diagrammatic. Animated SVG beats an image for charts, icons, UI, arrows and numbers, every time. Zero assets is often the strongest answer.
- Budget: 0–3 assets per video.

## Phase 1 roles (the only roles allowed by `register_scene_asset`)
| role | What it is | How it's used in the scene |
| :--- | :--- | :--- |
| `surface` | A blank physical substrate: thermal receipt, museum label card, torn paper strip, ticket stub, index card, film leader, folded letter, notebook page, enamel sign, blackboard. Shot straight-on/top-down, evenly lit, **blank**. | The spoken words are typeset *onto* it as live DOM text (CSS 3D perspective, `transform-style: preserve-3d`, a slight rotation, ink-like colour, optional `mix-blend-mode: multiply` against the surface itself). The surface slides, tears, flips or is stamped in on a set-piece. |
| `plate` | Full-bleed opaque cutaway world (1.5–3s), an illustration or still-life that embodies the metaphor. | Used inside an opaque `.cutaway` during its window: slow optical push (scale 1.00→1.06 over the hold), clip-path or wipe reveal keyed to a word start, live headline typeset in the plate's negative space. |
| `card_art` | Illustration placed **inside an opaque card or panel** you build (never floating over the video). | Revealed with masks, offset with parallax against the card's type, multiply/screen blending only against the card's own pixels. |

**Not in Phase 1:** cutouts or props with transparency floating over the live video (no matting is available yet). Don't fake them with white boxes or a chroma-green fringe.

## Hard rules
1. Every prompt ends with: `no text, no letters, no numbers, no logos, no watermarks, no UI`.
2. **Never** place an image next to or over the speaker's face, and never use photoreal stock-photo looks behind captions.
3. **Style consistency:** after the first approved image, pass it as the reference/edit input for every later asset ("same illustrator, same paper, same ink, same light"). The set must look like one artist made it.
4. **Palette injection:** put the concept's exact hex colours in the prompt and specify composition room for type (e.g. "lower 45% empty, calm, low detail").
5. **Inspect before registering:** `read_file` every PNG. Reject it for garbled pseudo-text, smeared edges, extra fingers or objects, a palette clash, clip-art flatness or a stock-photo vibe. Retry at most once per asset, then fall back to SVG/type.
6. **It must move:** every registered image animates deterministically (mask/clip reveal on a word start, slow optical drift or push, parallax against the type). A static pasted image is a defect.
7. **Zero-key fallback:** if no image tool is available or generation fails, carry the concept with SVG/Canvas/CSS materials (SVG turbulence paper, seeded grain, drawn rules). Never stall to ask the user for an API key.

## Prompt patterns (fill the brackets from your concept; don't reuse them verbatim)
- **Surface:**
  `Straight-on, evenly lit photograph of a single blank [thermal receipt / museum label card / torn kraft paper strip], [paper colour hex], subtle real fibre and print texture, soft natural edge shadow, centred with generous margin on flat [background hex], completely blank surface, no text, no letters, no numbers, no logos, no watermarks, no UI`
- **Plate (illustrated world):**
  `Editorial illustration of [metaphor], [medium: two-colour risograph / gouache / linocut / matte 3D still life], limited palette [hex1] [hex2] [hex3], one clear focal shape in the upper half, lower 45% calm and empty for typography, [video aspect ratio, e.g. 9:16 vertical], confident shapes, no text, no letters, no numbers, no logos, no watermarks, no UI`
- **Card art:**
  `Small spot illustration of [object/idea], [same medium as plate], [hex palette], isolated on flat solid [card colour hex], crisp edges, generous margin, no text, no letters, no numbers, no logos, no watermarks, no UI`
- **Consistency follow-up (with the approved image attached as reference):**
  `Same artist, same medium, same palette and paper as the reference image. Now depict [next metaphor]. [composition room]. no text, no letters, no numbers, no logos, no watermarks, no UI`

## Registering
`register_scene_asset(project_id, asset_id="receipt", file_path="<abs path to png>", role="surface", description="blank thermal receipt for the price-reveal set-piece")`
→ use the returned `url` (`./assets/receipt.png`) in `scene.html`, and `await img.decode()` in `initScene`.
