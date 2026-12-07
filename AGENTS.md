# redline: notes for agents working on this repo

redline is a local web page for reviewing an AI agent's suggested edits to a markdown or
LaTeX file.
The file on disk is the only shared state; suggestions and comments live in it as
CriticMarkup. `README.md` explains the product; `agent/RULES.md` is the protocol agents
follow when they *use* redline (printed by `redline rules`).

## Layout

| Path | What |
|---|---|
| `src/core/` | Pure TypeScript shared by the page, the CLI and the tests: `critic.ts` (parse, accept/reject, comments), `suggest.ts` (suggesting mode), `count.ts` (budgets and the `<!-- redline: -->` / `% redline:` settings), `render.ts` (sentinels for annotated rendering), `diff.ts` (word diff to CriticMarkup), `table.ts`, `locate.ts`, `legacy.ts`; for LaTeX `lang.ts` (language by extension), `tex.ts` (scanner, macros, numbering), `texrender.ts` (print tree, plain text), `bib.ts` (BibTeX, citation labels), `texnav.ts` (what a label points at, where it is used, macro definitions, close keys), `texexport.ts` (`changes` package export); for working with others `merge.ts` (word-level three-way merge), `collab.ts` (roles and the write check, refs, quoted and section targets, aimed edits, review events), `authorship.ts` (who wrote and approved each stretch); for the page's setup `ui.ts` (the registry of settings and commands, layers, actions), `profiles.ts` (profiles, detection, tips, budget visibility), `uistate.ts` (the shapes the API sends). No DOM, no Node APIs. |
| `src/server/` | `api.ts` (HTTP API, live updates over SSE, localhost only), `store.ts` (recent files and history under `~/.redline`), `serve.ts` (standalone server), `tex.ts` (LaTeX project: root, macros, labels, bibliography, assets, latexmk builds in `~/.redline/build`), `ui.ts` (the page's setup on disk under `~/.redline/ui`: values and who set them, profiles, inbox, extension consent, page reports, `server.json`), `collab.ts` (shared files, invitations as hashed tokens, ownership, the event log and authorship records), `presence.ts` (who is here, in memory). `api.ts` also serves the guest port: only invited requests, only for the shared file. |
| `src/cli/` | The `redline` command: `index.ts`, `args.ts`, `live.ts` (read and save through the running server, or a shared document elsewhere with `REDLINE_URL`/`REDLINE_TOKEN`), `collab.ts` (`share`, `invite`, `people`, `role`, `revoke`, `transfer`, `unshare`, aimed `suggest`/`comment`/`reply`, `events`), `ui.ts` (`context`, `ui`, `hint`, `ask`, `config`), `ext.ts`. |
| `src/app/` | The React page (Vite, Tailwind v4, CodeMirror 6, markdown-it, KaTeX, Font Awesome). `lib/settings.ts` reads and writes the setup through the API, `lib/commands.ts` runs commands by id, `lib/extensions.ts` loads extensions. |
| `agent/` | `RULES.md`, the Claude Code skill `SKILL.md`, and `EXTENSIONS.md` (`redline ext docs`). |
| `test/` | Vitest, pure logic. |
| `example/demo.md` | Demo document with every kind of markup (a short blog post). Keep it unmodified. |

## Rules

- Core stays pure and tested: a change to `src/core/` comes with a test in `test/`.
- Offsets are UTF-16 string indices everywhere, so CodeMirror positions match core offsets.
- Pass the document's `Lang` to every core call that parses (`parse`, `accept`, `cleanText`, ...):
  LaTeX reads ``` `` ``` as a quote, not a code span. The editors get it from the `docLang` facet.
- The `.tex` file is the source of truth: the LaTeX preview only decorates it, it never converts.
- Text crosses the API with LF; the server restores a file's CRLF and BOM on write.
- Parity: a setting or command goes in the registry (`src/core/ui.ts`) with a label and a
  description; a command also goes in `PAGE_COMMANDS` (`src/app/lib/commands.ts`) with a
  handler in `App.tsx`. The Settings dialog, the palette, `redline ui schema` and
  `redline ui set|run` all follow from it.
- An agent never changes what the person set unless forced (`patchUi`, `setProfile`); an
  extension runs only for the content hash the person turned on.
- The API refuses requests from other sites (`crossSite`): keep it so for every new route.
- The host port binds `127.0.0.1` only. The guest port (only while a file is shared) answers
  only routes in `GUEST_ROUTES`, only for the shared file, with the role checked by
  `writeRefusal` on every write: a new route a guest needs goes there, with a test in
  `test/share.test.ts` both ways.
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
