# redline: the website

This branch (`site`) holds the landing page at <https://wangyz1999.github.io/redline/>. It
shares no history with `main`, so a clone of the product never carries it; pushing here
publishes the page (`.github/workflows/pages.yml`).

| Path | What |
|---|---|
| `index.html`, `src/` | the page: Vite, vanilla TypeScript, plain CSS; `src/art/` the drawings |
| `brand/` | logo files, the social image, icons and the SEO head (`npm run brand`) |
| `record/` | the clips, recorded from the real app (`npm run record`) |
| `design/` | the brief the page was made from: art, words, motion, and the rulings |

```bash
npm install
npm run brand                  # public/og.png, public/icons/
npm run record                 # public/media/: needs a built redline checkout (default: ..)
npm run dev                    # http://localhost:5173/redline/
npm run build                  # dist/
```

Locally the branch is a worktree inside the product checkout (`git worktree add site site`),
so `npm run record` finds the app at `..`; CI checks `main` out into `app/` and passes
`--app app`. Generated files (`public/media/`, `public/og.png`, `public/icons/`) are not
committed: CI rebuilds them, re-recording the clips only when `main` or `record/` changes.
