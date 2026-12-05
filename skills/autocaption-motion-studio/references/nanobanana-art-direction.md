# Nano Banana Art Direction (v6 HyperFrames)

**Core principle: the image gives the material, the code gives the type.**
Generated images supply texture, objects, worlds, and light. Every readable word is real DOM text typeset by your `hyperframes/index.html`, never baked into the image. This avoids garbled AI lettering, keeps captions editable and in sync, and separates Buck / A24 / Linear work from Canva clip-art.

## When to Use Images at All
- Use them when the concept needs **materiality or a world** that SVG/type cannot deliver convincingly: paper, receipts, labels, film, tactile objects, or a painted cutaway place.
- Skip them (`0` assets) when the idea is typographic, UI-driven, or diagrammatic. Animated SVG/Canvas beats raster art for charts, icons, UI, arrows, and numbers every time. Zero assets is often the strongest answer.
- Budget: `0–3` assets per video.

## Asset Roles (`register_scene_asset`)
| Role | What It Is | How It Is Used in `hyperframes/index.html` |
| :--- | :--- | :--- |
| `surface` | A blank physical substrate: thermal receipt, museum label card, torn paper strip, ticket stub, index card, film leader, folded letter, notebook page, enamel sign, blackboard. Shot straight-on/top-down, evenly lit, **blank**. | Spoken words are typeset *onto* it as live DOM text (CSS 3D perspective, `transform-style: preserve-3d`, slight tilt, ink-like color, optional `mix-blend-mode: multiply` against the surface). Slides, tears, flips, or stamps in on a set-piece. |
| `plate` | Full-bleed opaque cutaway world (`1.5–3s`), an illustration or still-life embodying the metaphor. | Mounted inside an opaque cutaway layer during its window: slow optical push (`scale: 1.00 -> 1.06`), mask/clip reveal keyed to a word start, live headline typeset in negative space while speaker audio continues underneath. |
| `card_art` | Spot illustration placed **inside an opaque card or split panel** (never pasted as a white box floating over live video). | Revealed with masks, offset with parallax against card type, multiply/screen blending against the card's own pixels. |

**Floating cutouts / transparent props:** Do not ship AI images with raw white boxes or chroma-green fringes over live video. If a concept genuinely requires a floating cutout or speaker-background separation, use the **`media-use`** skill's `remove-background` workflow to produce a clean transparent PNG/WebM asset cleanly matted before mounting in `hyperframes/index.html`.

## Hard Rules
1. Every prompt ends with: `no text, no letters, no numbers, no logos, no watermarks, no UI`.
2. **Never** place an image over the speaker's face, and never drop photoreal stock-photo looks behind captions.
3. **Style consistency:** After the first approved image, pass it as the reference/edit input for every subsequent asset (*"same illustrator, same paper, same ink, same light"*).
4. **Palette injection:** Put the concept's exact hex colors in the prompt and specify composition room for type (e.g., *"lower 45% empty, calm, low detail"*).
5. **Inspect before registering:** `read_file` every generated PNG. Reject garbled pseudo-text, smeared edges, extra fingers/objects, palette clash, clip-art flatness, or stock-photo vibes. Retry at most once per asset, then fall back to SVG/Canvas/type.
6. **It must move:** Every registered image animates deterministically (mask/clip reveal on a word start, slow optical push/drift, parallax against type). A static pasted image is a defect.
7. **Zero-key fallback:** If no image tool is available or generation fails, carry the concept with SVG/Canvas/CSS materials (SVG turbulence paper, seeded grain, drawn rules). Never stall to ask the user for an API key.

## Prompt Patterns (Fill Brackets From Your Concept; Never Reuse Verbatim)
- **Surface:**
  `Straight-on, evenly lit photograph of a single blank [thermal receipt / museum label card / torn kraft paper strip], [paper colour hex], subtle real fibre and print texture, soft natural edge shadow, centred with generous margin on flat [background hex], completely blank surface, no text, no letters, no numbers, no logos, no watermarks, no UI`
- **Plate (illustrated world):**
  `Editorial illustration of [metaphor], [medium: two-colour risograph / gouache / linocut / matte 3D still life], limited palette [hex1] [hex2] [hex3], one clear focal shape in the upper half, lower 45% calm and empty for typography, [video aspect ratio, e.g. 9:16 vertical], confident shapes, no text, no letters, no numbers, no logos, no watermarks, no UI`
- **Card art:**
  `Small spot illustration of [object/idea], [same medium as plate], [hex palette], isolated on flat solid [card colour hex], crisp edges, generous margin, no text, no letters, no numbers, no logos, no watermarks, no UI`
- **Consistency follow-up (with approved image attached as reference):**
  `Same artist, same medium, same palette and paper as the reference image. Now depict [next metaphor]. [composition room]. no text, no letters, no numbers, no logos, no watermarks, no UI`

## Registering & Mounting (v6 HyperFrames)
```json
{
  "project_id": "<project_id>",
  "asset_id": "receipt",
  "file_path": "<abs path to png>",
  "role": "surface",
  "description": "blank thermal receipt for the price-reveal set-piece"
}
```
Call `register_scene_asset(...)`:
- Downscales (`<= 2048px`) and saves the PNG to `projects/<id>/assets/<asset_id>.png`.
- When `projects/<id>/hyperframes/` exists (or `hyperframesScene` is active), `register_scene_asset` **immediately syncs** the file into `hyperframes/assets/media/<asset_id>.png` and returns `hyperframes_url: "./assets/media/<asset_id>.png"` (alongside `url`).
- Reference `./assets/media/<asset_id>.png` via relative `<img src="./assets/media/receipt.png">` in `hyperframes/index.html` (no leading `/`, no `async initScene`).
