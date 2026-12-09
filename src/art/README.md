# redline art

Ten flat ink drawings for the landing page, one family with the logo. Every piece is
self-contained: no external references, palette only (`#f5f0e6` `#24211c` `#c23a2c`
`#4f6f3a` `#b8c49e` `#e5c56f`), exactly one red line, ids prefixed with the file name,
`aria-hidden="true"` on the root. They are decoration: give them no alt text.

`preview.html` shows them all at each breakpoint, with a draw-on replay
(`npm run dev`, then `/redline/src/art/preview.html`).

## Pieces and widths

The strokes are authored 1:1 with the viewBox at the widest size. The files carry no
`width`/`height`: set the width in CSS, `height: auto`.

| File | viewBox | 1280+ | 720–1279 | < 720 | Bleeds | Subject |
|---|---|---|---|---|---|---|
| `hero.svg` | 0 0 660 520 | 660 (45% of the column + margin, right-anchored) | 416 | 390, full width | right | ruled field, red string, three seedlings, the wren on the far stake |
| `plate-1.svg` | 0 0 180 170 | 180 | 140 | 120 | right | swallows on a red wire, two in flight |
| `plate-2.svg` | 0 0 180 180 | 180 | 140 | 120 | left | sprig with a moss shoot; a falling leaf with a red midrib |
| `plate-3.svg` | 0 0 180 190 | 180 | 140 | 120 | left, right | sweet pea tendrils coiled round a red string; a bee on a straw flower |
| `plate-4.svg` | 0 0 180 170 | 180 | 140 | 120 | left | pear espaliered on wires, the top wire red, one shoot clipped at it |
| `plate-5.svg` | 0 0 180 230 | 180 | 140 | 120 | none | herbarium sheet, red-veined sorrel, label *Rumex sanguineus L.* |
| `plate-6.svg` | 0 0 180 190 | 180 | 140 | 120 | left | croziers unfurling from a red ground line, the main tip moss; an open frond, its tip still curled |
| `plate-7.svg` | 0 0 180 200 | 180 | 140 | 120 | right | a dandelion clock on a red stem; four seeds drift off, one has come up green |
| `install.svg` | 0 0 180 78 | 180 | 140 | 120 | none | a red drill line with three seeds |
| `closing.svg` | 0 30 180 158 | 180 | 140 | 120 | none | log end, the newest ring red, the wren on top |

"Bleeds" are the sides where lines run off the viewBox; set the piece flush to that
edge, i.e. the viewport edge or the mat. The bleeds fit the brief's alternation: I right,
II left, and so on through VII. The `closing.svg` viewBox starts at y=30 on purpose.

## Draw-on hook

Inline the SVG markup (not `<img>`), so page CSS reaches inside. Inline each piece once
and resize it per breakpoint: the mask ids are not unique if a piece appears twice.

- `.d`: a stroke that draws on. It has one subpath and `pathLength="1"`, either on
  itself or, for `<use class="d">`, on the referenced `<defs>` path.
- `data-order="1".."6"`: its stagger step. The red line is always `class="d r"` with
  `data-order="6"`, so it lands last.
- `.f`: fills (sage, straw, moss, the plate V label text). They fade in.
- The silhouettes (the wren, the swallows) are revealed by a `<mask>` holding a thick
  `.d` stroke, so they draw on like ink.
- `--k`: constant line weight. The ink groups use `stroke-width: calc(2.2px * var(--k, 1))`.
  Set `--k = viewBox width / rendered width`, clamped to 1–1.4. Do not use
  `vector-effect: non-scaling-stroke`, which breaks `pathLength` dashing in Chromium.

```css
.art .d { stroke-dasharray: 1 1; }
.art.pre .d { stroke-dashoffset: 1; }
.art.pre .f { opacity: 0; }
.art.play .d {
  stroke-dashoffset: 0;
  transition: stroke-dashoffset 1200ms cubic-bezier(.65, 0, .35, 1) calc((var(--o, 1) - 1) * 70ms);
}
.art.play .f { opacity: 1; transition: opacity 400ms ease-out 300ms; }
```

```js
for (const el of svg.querySelectorAll("[data-order]")) el.style.setProperty("--o", el.dataset.order);
const k = svg.viewBox.baseVal.width / svg.getBoundingClientRect().width;
svg.style.setProperty("--k", Math.min(Math.max(k, 1), 1.4));    // again on resize
svg.classList.add("pre");                                        // before it is in view
// on entry: svg.classList.replace("pre", "play")
```

Under reduced motion, never add `pre`: the file as written is the final drawing.

## Notes

- The label on `plate-5.svg` is live text in Newsreader italic, with `textLength`, so
  it stays inside its box whatever font loads. Load the Newsreader italic face on the
  page; Georgia italic is the fallback.
- Fills are set off-register, 4–8 units down-left of the ink, and roughened by a
  per-piece `feTurbulence` filter. The ink is never filtered.
- The wren is Wren, the person. Keep it on the hero and the closing only.
