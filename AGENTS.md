# redline: notes for agents working on this repo

redline is a local web page for reviewing an AI agent's suggested edits to a markdown or
LaTeX file.
The file on disk is the only shared state; suggestions and comments live in it as
CriticMarkup. `README.md` explains the product; `agent/RULES.md` is the protocol agents
follow when they *use* redline (printed by `redline rules`).

## Layout

| Path | What |
|---|---|
| `src/core/` | Pure TypeScript shared by the page, the CLI and the tests: `critic.ts` (parse, accept/reject, comments), `suggest.ts` (suggesting mode), `count.ts` (budgets and the `<!-- redline: -->` / `% redline:` settings), `render.ts` (sentinels for annotated rendering), `diff.ts` (word diff to CriticMarkup), `table.ts`, `locate.ts`, `legacy.ts`; for LaTeX `lang.ts` (language by extension), `tex.ts` (scanner, macros, numbering), `texrender.ts` (print tree, plain text), `bib.ts` (BibTeX, citation labels), `texnav.ts` (what a label points at, where it is used, macro definitions, close keys), `texexport.ts` (`changes` package export). No DOM, no Node APIs. |
| `src/server/` | `api.ts` (HTTP API, live updates over SSE, localhost only), `store.ts` (recent files and history under `~/.redline`), `serve.ts` (standalone server), `tex.ts` (LaTeX project: root, macros, labels, bibliography, assets, latexmk builds in `~/.redline/build`). |
| `src/cli/` | The `redline` command. |
| `src/app/` | The React page (Vite, Tailwind v4, CodeMirror 6, markdown-it, KaTeX, Font Awesome). |
| `agent/` | `RULES.md` and the Claude Code skill `SKILL.md`. |
| `test/` | Vitest, pure logic. |
| `example/demo.md` | Demo document with every kind of markup (a short blog post). Keep it unmodified. |

## Rules

- Core stays pure and tested: a change to `src/core/` comes with a test in `test/`.
- Offsets are UTF-16 string indices everywhere, so CodeMirror positions match core offsets.
- Pass the document's `Lang` to every core call that parses (`parse`, `accept`, `cleanText`, ...):
  LaTeX reads ``` `` ``` as a quote, not a code span. The editors get it from the `docLang` facet.
- The `.tex` file is the source of truth: the LaTeX preview only decorates it, it never converts.
- Text crosses the API with LF; the server restores a file's CRLF and BOM on write.
- Do not add network dependencies at runtime: fonts, icons and math render offline.
- Keep the UI compact and clean: no helper sentences, explanations or secondary stats in panels, cards or dialogs. A label names a control; anything more goes in a tooltip (`data-tip`).
- Before committing: `npm test`, `npm run typecheck`, `npm run build` all clean.
- Conventional Commits; stage explicit paths; never commit `.redline-dev/`, `dist/`, `dist-node/`, `screenshots/`.

## Commands

```bash
npm install
npm run dev            # page + API on http://localhost:5174 (REDLINE_FILE=abs/path.md to pick the file)
npm test               # core tests
npm run build          # dist/ (page) + dist-node/ (server, CLI)
node dist-node/cli/index.js FILE      # what `redline FILE` runs; `npm link` puts it on PATH
```

Use `REDLINE_HOME=.redline-dev` while developing so history and recent files stay out of `~/.redline`.
