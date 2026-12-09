# redline: art direction

## 1. Concept: red thread, green shoot

Revision as gardening. The red line is a gardener's string across a bed (Goethe's *roter
Faden*); along it something is cut back and something comes up green. The file is the one bed
you and the agent tend. The page is a natural-history book: five plates, notes in the margin.
**Every illustration holds exactly one red line, always a line, never a fill.** Green only
ever arrives.

Rejected: *field notebook* (scrapbook clutter); *medieval marginalia* (ornate, and gilt wants
gradients).

## 2. Palette

| | Hex | Use |
|---|---|---|
| Paper | `#f5f0e6` | page |
| Ink | `#24211c` | text, line art; captions in tint `#6f685d` |
| Vermilion | `#c23a2c` | the one red line; deletions in page text |
| Moss | `#4f6f3a` | new growth, one shoot per piece; insertions; links |
| Sage | `#b8c49e` | masses: hills, walls, resting leaves, lichen |
| Straw | `#e5c56f` | sun, seed heads, yellow lichen, a bee |

Paper ~80% of any view, vermilion under 2%. Olive moss (not the app's `#1a7f37`) keeps it
botanical, not festive. Plates sit on the app's lighter `#fbfaf7`, a fresh sheet.

**Dark variant: no**; it means redrawing every piece. Only the favicon adapts.

## 3. Typography

- **Display: Fraunces** (`@fontsource-variable/fraunces`, `full.css`): `opsz 144, SOFT 100, WONK 0`, weight 380–420.
- **Text: Newsreader** (`@fontsource-variable/newsreader`), opsz auto, 400.
- **Mono: JetBrains Mono** (`@fontsource-variable/jetbrains-mono`), 0.85em.

All ship in the app. No sans.

| | Desktop / mobile | Leading | |
|---|---|---|---|
| tagline (hero) | 64 / 40px | 1.08 | Fraunces, max 16ch |
| h2 | 40 / 30px | 1.15 | plate numeral in small caps before it |
| body | 20 / 18px | 1.6 | measure 34em |
| margin note | 15px | 1.45 | quotation italic, English roman beneath, attribution small caps |
| plate caption | 16px | 1.4 | Newsreader italic, beneath the plate |

The h1 is the lockup. In text, a deletion is struck by a hand-drawn vermilion stroke (SVG,
not `text-decoration`); an insertion is moss, hand-underlined (see `og-draft.svg`).

## 4. Illustration system

**Line:** ink strokes 2–2.5px (`vector-effect: non-scaling-stroke`), round caps. The hand
comes from authoring: curves that change direction once or twice, joins left open 2–6px,
overshoot at crossings, no perfect circles. The red line may be a tapered fill.

**Fill:** flat, off-register 4–8px down-left of the ink, edges roughened by `feTurbulence`
(fractalNoise, 0.02, 2 octaves) into `feDisplacementMap` scale 4. **Fills only**: on thin
lines it kinks. Fill about half the shapes.

**Space:** hero art ~45% of its width. Each section's text faces a ~260px margin column: the
note on top, the drawing below, sides alternating. The drawing may overlap the mat corner by
≤24px, never the screen, and shrinks beside a quotation. One inline SVG each, under 8 KB.

**Draw-on:** at most 6 stroke groups, red last. Tapered fills reveal through a mask stroke.

**Pieces** (Wren, the fixtures' writer, is the recurring wren; no people, hands or robots):
- **Hero, the ruled field:** sage hill, furrows like ruled lines; red string between stakes, three seedlings, the wren on a stake facing the tagline.
- **I. File, arrival:** swallows landing one by one on a red wire; two still in flight.
- **II. Strike, or stet:** a sprig with a moss shoot coming; one leaf falls, ink outline, red midrib.
- **III. The margin answers:** a field margin past the last furrow; a sweet pea's tendrils coil in pairs round a red string; a bee on a straw flower.
- **IV. Within the limit:** a pear espaliered flat along wires, the top wire red; one shoot clipped at it.
- **V. As it will print:** a herbarium sheet, pressed red-veined sorrel (the midrib is the red line), label *Rumex sanguineus L.*
- **Install, sowing:** a short red drill line with three seeds in it.
- **Closing, rings:** a log end, every ring ink but the newest, in red; the wren on top.

## 5. Logo

`logo/mark-sprig.svg` (**recommended**), `mark-sorrel.svg`, `mark-wren.svg`; `lockup.svg`
(sprig and "redline" in Fraunces 420, outlined); `favicon.svg` (sprig cropped, lighter
colors under `prefers-color-scheme: dark`).

- **Sprig:** a tapered vermilion stroke, a moss leaf rising from it. Strike and insertion in one gesture. A red dash and a leaf at 16px, a cut-paper shape at 512.
- **Sorrel:** a leaf with a vermilion midrib. Best small silhouette, nearest to generic leaf logos.
- **Wren:** a wren on the red line. A mascot, lost on dark tabs; it lives in the art.

Clear space: one leaf width. Never swap the two colors.

## 6. Social image

`og-draft.svg` (render to PNG with fonts loaded). Lockup; *Your agent ~~decides~~ suggests.* at
84px, the strike vermilion, "suggests" moss; *You have the last word.* at 52px; URL in mono.
Right: the hero field, a straw sun.

## 7. Video framing

- **Light theme**, 1200×750 (16:10), DPR 2; clip I is 1200×862 with its terminal strip (ink ground, paper text). Mobile: the same plates full-width, with fullscreen.
- **A mat, not a device:** no browser chrome, rounded frame or shadow. 14px of `#fbfaf7`, then a hand-drawn ink border (SVG, 1.75px, square corners) that draws on as the plate enters.
- **Cursor:** ink arrow, slightly irregular edges, 1.5px `#fbfaf7` outline, 22px; a 2px ink I-beam over text. A click draws an open, hand-drawn ink ring, as an editor circles a word: r 4 to 20px, 320ms, fading from full ink. Never red.
- **Keycaps:** paper, 1.25px ink border, flat ink bottom edge, radius 4.
- **Caption change bar:** a tapered moss stroke, or none. Never a CSS bar, never red.

## 8. Don'ts

- Gradients, shadows, blur, glass, translucent fills.
- Red and green at equal weight; red fills; the app's bright green in the art.
- Tachometers, speed, maps with red outlines.
- Fake window frames; AI clichés (sparkles, robots).
- Icon grids, emoji, paper textures, torn edges.
- Faces on creatures; a second red line.
- Art that keeps moving: it draws on once, then rests.
