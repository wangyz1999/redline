# brand

The sprig, a vermilion stroke with a moss leaf rising from it, and everything drawn from it.

- `logo/`: `mark.svg` (64×64), `lockup.svg` and `lockup-dark.svg` (wordmark outlined from Fraunces 420), `favicon.svg` (the small-size cut, lighter under `prefers-color-scheme: dark`), `maskable.svg` (paper to the edge, mark inside the 40% safe circle). Hand-edited sources.
- `og.svg`: the social image, 1200×630. Its text is live; the fonts load from `../node_modules/@fontsource-variable`.
- `render.mjs`: `npm run brand` draws `public/og.png` and `public/icons/` (icon-32, apple-touch-icon, icon-192, icon-512, maskable-512, favicon.ico with 16/32/48, favicon.svg) in headless Chromium, offline. It needs `npm ci` and `npx playwright-core install chromium`. CI runs it; the output is git-ignored.
- `head.html`: title, description, canonical, icons, Open Graph, Twitter card, JSON-LD. `vite.config.ts` puts it at `<!-- head -->` and expands `%BASE%` and `%URL%`.
- `readme/` (the repo README header, 360×96, transparent) and `app/` (the app's tab icon and its `Logo()`) are for `main`. Copy them there; they are not used here.

**Colors.** Paper `#f5f0e6`, ink `#24211c`, moss `#4f6f3a`, vermilion `#c23a2c`. On dark grounds, moss `#93b276`, vermilion `#e2624f` and a paper wordmark; that pair is the only other coloring.
**Use.** Never swap the two colors, and never use the app's red and green. No outlines, shadows, gradients or tiles behind the lockup. Leave one leaf width clear on every side. Under 64 px, use the favicon cut (a solid leaf and a heavier stroke). The name is always lowercase: redline.
