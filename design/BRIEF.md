# redline: the brief (final)

The lead's rulings after the critique round. Where this file and a proposal disagree, this file
wins; otherwise `art.md` (look), `words.md` (every visible word and the fixtures) and
`motion.md` (scroll, storyboards, capture) are the spec. `CONTEXT.md` holds the constraints.

## Rulings

1. **Tagline (hero and social image):** *Your agent ~~decides~~ suggests. You decide.* The verb
   passes from the agent to you. The struck word is drawn in vermilion, the insertion in moss
   with a hand-drawn underline. On the page it plays once (motion §1); screen readers and
   reduced motion get the final text "Your agent suggests. You decide."
2. **Logo:** the sprig (`logo/mark-sprig.svg`, `lockup.svg`, `favicon.svg`). Never recolor.
3. **Capture:** 1200×750 at DPR 2 (plate I: 1200×862, app over a 112px terminal strip).
4. **Cursor:** 22px ink arrow `#24211c` with a 1.5px `#fbfaf7` outline; I-beam over text; never a
   hand. Click ring: an open, hand-drawn ring path in full ink, grows 0→20px in 220ms, fades
   out by 320ms. Never red. Keycaps: radius 4, flat ink bottom edge (art §critique).
5. **Caption change bar:** a short tapered **moss** stroke that draws on; never red.
6. **Layout:** motion.md §1 grid. Title, body and aside above the plate; the plate caption
   (numeral + caption) beneath it, as in a book. The outer margin belongs to the art. Art may
   overlap the mat by at most 14px and never covers the video. 14ch is the hero h1 only.
7. **Section titles:** I The file is the conversation · II The last word · III The margin
   answers · IV Within the limit · V As it prints. Copy exactly as words.md §3.
8. **Illustrations:** the revised list in art.md §4 (swallows, espalier, herbarium label, tree
   rings, the wren). One red line per piece, always a line. Draw on once, then rest.
9. **No licence claim.** The repo has no LICENSE yet: the page and README say neither "MIT" nor
   "open source". The footer reads "GitHub" (and the year), nothing more.
10. **No runtime network:** fonts from `@fontsource-variable/*` (installed in `site/`), art
    inline, media same-origin. No analytics, no CDN, no embeds.
11. The two product quirks are fixed in `main` (commit 5110940): review keys work while a toast
    is up; "updated the file" toasts replace each other. No `user.css` workaround needed.

## Ownership (build phase)

| Who | Owns | Delivers |
|---|---|---|
| Recording | `site/record/` | `npm run record [-- --app PATH] [--only N]` → `public/media/plate-{1..5}.{mp4,webm}`, `plate-N-960.mp4`, `plate-N.webp` (poster, first frame), `plate-N-key.webp` (key frame), `readme.gif`, `media.json` (durations, sizes) |
| Illustration | `site/src/art/` | `hero.svg`, `plate-1.svg` … `plate-5.svg`, `install.svg`, `closing.svg`; `src/art/README.md` (ids, how each draws on) |
| Page | `site/index.html`, `site/src/*.ts`, `site/src/*.css` | the page; it reads art and media by name and works with placeholders until they land |
| Brand & SEO | `site/brand/`, `site/public/` (not `public/media/`) | `brand/head.html` (injected at `<!-- head -->` by `vite.config.ts`), `npm run brand` → `public/og.png`, icons, `site.webmanifest`, `robots.txt`, `sitemap.xml`; logo files for the README in `brand/readme/` |
| Lead | `main` | README, the app's logo and favicon, repo metadata, commits, push |

Paths in the page are relative to Vite's `base` (`/redline/`). `public/media/`, `public/og.png`
and `public/icons/` are generated (git-ignored) and rebuilt in CI.
