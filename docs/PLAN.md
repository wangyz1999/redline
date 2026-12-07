# Plan: agent-native redline, more formats, LaTeX tables

As of 2026-12-07, every workstream is implemented and checked on `feat/agent-native`;
§1.4–1.7, the Typst previews and LaTeX column moves are in the working tree, not yet
committed.

Each workstream ships on its own after `npm test`, `npm run typecheck` and
`npm run build` pass.

## Goals

1. **Agent-native UI.** Anything a person can change in the page, an agent can change too,
   from its terminal, and the agent can tell what is possible. The page picks a setup
   that fits what is being written (a note, a blog post, a paper, a rebuttal, a CV) and
   shows only what that setup needs. Agents can adjust it further, give tips, and ask
   questions that never block.
2. **More formats.** Typst (`.typ`), MDX (`.mdx`), Quarto (`.qmd`), R Markdown (`.Rmd`),
   plain text (`.txt`) and Word (`.docx`).
3. **LaTeX tables are editable** in place, as a grid.
4. **Quieter LaTeX cards.** The preamble, table and comment cards lose their text labels
   and their Hide buttons; clicking outside an opened card closes it.

## Principles

- **Parity.** Every setting and command has an id in one registry. The Settings dialog,
  the command palette, `redline ui schema` and `redline ui set|run` are all built from it.
  A test fails when a setting lacks a label or description.
- **Files are the interface.** UI state lives in JSON files under `~/.redline` that people
  and agents can read and edit. The CLI is a convenience over them; the page watches
  them and updates live.
- **The page picks first, the agent refines.** Detection is deterministic and cheap
  (extension, front matter, settings comment, headings). The agent switches, adjusts or
  creates profiles; it is often not running when the page opens.
- **Adapt at moments.** The setup changes when a file opens or when someone asks, never
  while typing. The document stays where it is; only the panels around it change.
- **No silent agent actions.** Every change an agent makes to the page shows a toast
  naming the agent, with Undo. A value last set by the person is not changed by an agent
  unless the person asks (the context output marks who set what).
- **Agent code needs consent.** Profiles, settings and CSS apply at once; an extension
  (JavaScript) stays off until the person enables it, and is disabled again when it
  changes.
- **The golden rule for converted formats.** When a converter sits between the view and
  the source (`.docx`), the source is never edited directly: edits go to a working copy,
  and **Apply** writes the accepted content back. Only content changes: what the view
  shows is content, what it hides or locks is style. Apply verifies this mechanically
  and saves the previous source in history first.
- **Questions never block.** A question carries a default; unanswered, it expires and the
  default stands. Answering applies its action at once and is recorded for the agent.

## 1. Agent-native UI

### 1.1 The registry (`src/core/ui.ts`)

The core defines `UI_SETTINGS`, `UI_COMMANDS`, typed coercion, value
provenance and parsing for hint and question actions. `test/ui.test.ts` covers these
along with profile detection and settings comments. The CLI and page still need to
consume the shared registry and verify parity with the existing controls.

The registry is pure TypeScript for the page, server and CLI to share.

- `UI_SETTINGS`: id, type (`enum` | `number` | `boolean` | `string` | `list`), values,
  default, scope (`global` | `file`), group, label, description, `common` (shown in the
  Settings dialog). Ids are dotted: `theme`, `reading.font`, `reading.size`, `view`,
  `panel.left.open`, `panel.right.tab`, `budget.panel` (`auto` | `show` | `hide`),
  `tips.enabled`, ...
- `coerce(id, raw)` turns CLI strings into typed values and rejects bad ones.
- `resolveUi(layers)`: defaults, then the profile's settings, then global, then per file.
  Each resolved value carries its source (`default`, `profile`, `global`, `file`) and who
  set it (`user`, or an agent name).

### 1.2 Profiles (`src/core/profiles.ts`)

A profile is data: which panels and tabs exist, settings, tips, CSS, and detection rules.

```json
{ "id": "review-response", "label": "Review response", "extends": "rebuttal",
  "detect": { "formats": ["markdown"], "headings": "^(Reviewer|Response|R\\d)", "config": ["limit"] },
  "panels": { "right": ["review", "budget"] },
  "settings": { "panel.right.tab": "budget" },
  "tips": ["budget", "compact"] }
```

Built-ins: `note` (markdown, txt), `blog` (front matter, MDX), `paper` (LaTeX, Typst),
`rebuttal` and `form` (sections with limits), `notebook` (Quarto, R Markdown),
`cv` (awesome-cv and similar classes), `word` (.docx). User profiles live in
`~/.redline/profiles/*.json` and may extend built-ins.

`detectProfile(path, text)` scores every profile and returns the winner with the reasons.
Precedence: a profile the person or agent chose for this file, then
`<!-- redline: profile=... -->` in the file, then detection.

`budget.panel` takes an explicit `show` or `hide`. In `auto`, the **budget panel**
shows when the profile lists it or the file sets a `limit=`. The page still needs to
apply the resolved profile and budget visibility.

### 1.3 Storage and API (`src/server/ui.ts`)

The backend implements the JSON store, audit log, UI routes, file watcher,
page reports, and server discovery for both Vite and the standalone server. The store
tracks who set each value. Protecting user-owned settings and profiles and restoring
prior values through Undo are still part of the CLI and page integration.

```
~/.redline/ui/settings.json          global values + who set them
~/.redline/ui/files/<key>.json       per-file values, profile choice
~/.redline/ui/inbox.json             hints and questions, answers
~/.redline/ui/log.jsonl              every UI change: when, what, who
~/.redline/ui/page.json              latest page report
~/.redline/ui/extensions.json        extension consent by content hash
~/.redline/profiles/*.json           user profiles
~/.redline/user.css                  user CSS, applied to every page
~/.redline/extensions/<id>/          extensions
~/.redline/server.json               the running server's port (for the CLI)
```

API (localhost only, like the rest):

| Route | What |
|---|---|
| `GET /api/ui?path=&fresh=1` | schema, values with sources, profiles, chosen profile, CSS, extensions, inbox. `fresh=1` reruns detection. |
| `PATCH /api/ui` | `{path?, scope?, set, unset, by}` with global, file or automatic scope |
| `POST /api/ui/profile` | `{path, id, by}` with `null` or `auto` to clear the choice |
| `POST /api/ui/run` | `{command, arg?, by}` broadcasts a command to open pages |
| `POST /api/ui/report` | the page reports what is on screen |
| `POST /api/ui/hint`, `/api/ui/ask`, `/api/ui/answer`, `/api/ui/dismiss` | the inbox |
| `GET /api/ui/events` | `ui` events name changed stores, including inbox. `run` events carry commands. |
| `POST /api/ext/enable`, `/api/ext/disable` | update the extension's stored consent |
| `GET /api/ext/<id>/<file>` | serve a file from an enabled extension |

The server watches UI settings, profiles, CSS, extensions and the inbox while a page
subscribes. Inbox storage records answers and computes the default for expired
questions. The page still needs to run the action when a person answers.

### 1.4 CLI

Start with `src/cli/ui.ts` and wire it into `src/cli/index.ts` and its help output.
Use the registry and local store for offline reads and writes, `server.json` to find
open pages for live commands, and the page report to show what the person sees.
`context` should include the document's format, review state, config, UI provenance
and Word working-copy path when applicable. `config` can reuse `updateConfig`.

```
redline ui [--json]                    what the page shows now (or would show)
redline ui schema [--json]             every setting and command
redline ui set KEY=VALUE... [--file F] [--as NAME]
redline ui unset KEY... [--file F]
redline ui run COMMAND [ARG]           any command the page has (needs an open page)
redline ui profile [NAME|auto] [--file F]
redline ui profiles [--json]
redline context FILE [--json]          everything an agent needs at the start of a turn
redline hint TEXT [--action LABEL=COMMAND] [--file F]
redline ask QUESTION --choice LABEL[=COMMAND]... [--default LABEL] [--file F]
redline config FILE KEY=VALUE...       the settings comment in the file (limit, unit, ...)
redline ext new|list|enable|disable|docs
```

Commands in `--action` / `--choice` are `ui run` commands or `set KEY=VALUE`.

### 1.5 The page

- The current page uses localStorage for settings. Fetch UI state on open or explicit
  refresh and subscribe to UI events for updates. Apply the profile's panel and tab
  choices, budget visibility and CSS without resetting the editor selection or scroll.
- `settings.ts` keeps its API (`useSettings`) but reads resolved values from the server
  and writes through `PATCH /api/ui`; localStorage is only a cache for the first paint.
- A **command registry** (`src/app/lib/commands.ts`): view switches, panels, review
  navigation, accept/reject all, export, compile, theme, profile switch, ...
- **Command palette** (`Ctrl+Shift+P`): commands, settings and profiles, searched together.
- **Profile chip** in the top bar: names the profile; tooltip says why it was picked;
  click to switch.
- **Agent changes** show a toast "@claude changed View to Split · Undo".
- **Inbox**: hints and questions as quiet chips in the corner of the document.
  Built-in tips are keyed by profile and shown once each, at most one per session.
- **Reports**: the page posts what it shows (profile, view, panels, tab, theme) so
  `redline ui` answers "what does the person see".

### 1.6 Extensions

The server discovers extensions, tracks consent by content hash and serves files
for enabled extensions. The page loader, registration API, enable prompts, error
handling and CLI template and docs remain open.

```
~/.redline/extensions/<id>/extension.json   { id, name, version, description, main, style }
~/.redline/extensions/<id>/index.js         export function activate(redline) { ... }
~/.redline/extensions/<id>/style.css        optional
```

`activate(redline)` receives: `doc` (path, format, text, parse, stats, clean), `on(event,
fn)`, `panels.register({ id, title, side, render(el) })`, `commands.register({ id,
label, run })`, `status.register({ id, render(el) })`, `edit(from, to, text)` (goes
through suggesting mode), `toast(text)`. A new or changed extension asks to be enabled
(an inbox question); errors disable it and show a toast. `redline ext new NAME` writes a
working template; `redline ext docs` prints this API.

### 1.7 Agent instructions

`agent/RULES.md` and `agent/SKILL.md` gain **Adjusting the page**: run `redline context
FILE` first; adjust the page when it helps the task, at the start or when asked, one
change at a time and say so; profile first, then settings, then CSS, an extension last;
never undo the person's own choices; at most one hint per turn; questions only as
`redline ask` with a default.

## 2. Formats

### 2.1 Languages and formats (`src/core/lang.ts`)

- `Lang` (how CriticMarkup and literals are read): `markdown`, `latex`, `typst`, `plain`.
- `Format` (what the file is): `markdown`, `mdx`, `quarto`, `rmarkdown`, `latex`,
  `typst`, `text`, `docx`. `formatOf(path)`, `langOf(path)`.
- Typst reads backtick raw text like markdown code; plain text has no literals.

### 2.2 Per format

| Format | Preview | Count | Build |
|---|---|---|---|
| `.txt` | paragraphs only, no markdown syntax | as written | none |
| `.mdx` | markdown; `import`/`export` lines and JSX blocks as quiet source | markdown | none |
| `.qmd`, `.Rmd` | markdown; ```` ```{r} ```` chunks labelled by language, `#|` options dimmed, `:::` divs quiet | markdown, code excluded | none (later: `quarto render`) |
| `.typ` | new `typstPreview.ts`: headings (numbered when `#set heading(numbering)` asks), `*strong*`, `_emph_`, raw, math source, labels hidden, refs and cites as chips, `#set`/`#show`/`#import` preamble as a card, lists, `#link`, `#image`, `#figure` | plain text of the markup, per `=` section | PDF pane via `typst compile` when on PATH |
| `.docx` | working copy (markdown) | markdown | Apply, Export with changes |

Settings comment per format: `<!-- redline: ... -->` (markdown, Quarto, R Markdown,
txt and Word's working copy), `{/* redline: ... */}` (MDX), `% redline: ...` (LaTeX),
`// redline: ...` (Typst).

The Typst preview handles headings, inline markup, raw text, math source, setup cards,
lists, links and `@` references. Headings carry their numbers (`#set heading(numbering:
..)`, Typst's counting: the pattern's last piece repeats, unnumbered headings still
count). `#image` draws the image; `#figure` draws its image and a "Figure N:" label
before the caption, which stays editable, and numbers tables and listings on their own
counters. The PDF pane builds with `typst compile` from a clean mirror (suggestions
accepted, comments removed); both a successful build (Typst 0.15.1) and a missing
`typst` were exercised.

### 2.3 Word (`src/core/docx/`)

Pure TypeScript (no DOM, no Node): a small ZIP reader/writer (`fflate`), an XML scanner
that keeps byte offsets, and the model.

- **Read**: `word/document.xml` paragraphs → runs flattened to text with a map back to
  each run; styles (`styles.xml`) for heading levels; numbering for lists; tables;
  tracked changes (`w:ins`, `w:del`) and comments (`comments.xml`,
  `commentsExtended.xml` for replies). Fields, drawings, equations, footnote references,
  tabs and breaks become atoms `⟦n⟧` the view locks.
- **View** (the working copy, markdown): headings `#`, lists `-`, paragraphs separated by
  blank lines, bold/italic as `**`/`*`, tables as pipe tables, the document's own tracked
  changes and comments as CriticMarkup signed by their authors.
- **Apply** (content only): align old and new view paragraphs; rebuild only the
  paragraphs whose content changed, keeping `w:pPr`, run properties, hyperlinks,
  bookmarks and atoms; leave every other byte of every part as it was. The no-edit
  round trip is byte-identical per part (tested).
- **Export with changes**: a copy where pending suggestions are `w:ins` / `w:del` with
  author and date, and comment threads are Word comments with replies.
- **Server**: opening `x.docx` creates or refreshes the working copy under
  `~/.redline/work/<key>/x.docx.md`; the page shows the working copy with a bar
  (source, Apply, Export). Reporting the working path via `redline context x.docx`
  remains part of §1.4.
- **Limits (v1)**: adding or removing table rows or columns, editing headers and
  footers, text boxes, tracked formatting changes, `.doc`.

## 3. LaTeX tables (`src/core/textable.ts`, `src/app/editor/texTableWidget.ts`)

- Parse a `tabular`-like environment into rows and cells with source ranges (rules,
  `\multicolumn`, `\cellcolor`, comments kept as they are).
- The widget draws the grid (cells through `texHtml`), selects cells, edits a cell's
  LaTeX in place (Enter / double-click / typing), Tab and arrows move. In Suggesting mode
  a cell edit becomes a suggestion inside that cell.
- In Editing mode, insert, delete or move rows, and insert, delete or move columns. A
  new column adds a letter to the column spec. A moved column trades places with its
  neighbour in every row and in the spec, taking `>{..}`, `[..]` and `<{..}` with its
  letter. A `\multicolumn` over both columns stays; one that crosses the move, a
  repeated spec (`*{n}{..}`) or a cell ending in a comment is refused with a message.
- "Edit LaTeX" opens the source in place; leaving it shows the table again.

## 4. Quieter LaTeX cards

- The preamble card shows the title if there is one and nothing else.
- No "Hide" labels: an opened card (preamble, end of document, comment run, table
  source, front matter) closes by itself when the cursor leaves it or a click lands
  outside.
- Clicking a card opens it with the cursor at its start.

## Testing

The working tree passes 146 tests, typecheck and build (Vite's chunk-size warning
only). A live server with a temporary `REDLINE_HOME` and headless Chromium checked, on
synthetic files: profile detection and its tooltip; an agent's `ui set` toast and Undo
(which pins the person's value); `ui run goto.section` with Back; the refusal of
person-only commands; `ask` answered in the page; the palette; profile protection;
extension consent (served only once on, off again after a file changes, off with its
error after a throw); Typst numbers, figures and images, matching Typst's own PDF;
a Typst build into the PDF pane; LaTeX column moves. No page errors. `crossSite` refuses requests from other sites (`test/api.test.ts`).

- Core: registry and coercion, profile detection, format detection, Typst scanning and
  counting, docx read/view/apply/export (synthetic documents built in the tests), LaTeX
  table parse and ops. Test documents are synthetic only (never personal documents).
- Server and CLI: smoke-test schema and context output, settings and profile writes
  with and without a page, direct JSON edits over SSE, and inbox and extension state
  with a temporary `REDLINE_HOME`.
- Page: check the palette, automatic and explicit profile choice, budget visibility,
  setting provenance and Undo, inbox answers and expiry, and extension consent after
  editing an extension.

## Checklist

### Committed on `feat/agent-native`

- [x] §4 Quieter LaTeX cards (`3c670d5`)
- [x] §3 LaTeX table grid, cell editing, row operations and column insert/delete (`3c670d5`)
- [x] §2.1 Languages and formats (`665d08e`)
- [x] §2.2 Plain text, MDX, Quarto and R Markdown (`665d08e`)
- [x] §2.2 Typst live preview, budgets and PDF build wiring (`665d08e`)
- [x] §2.3 Word working copy, Apply, and tracked export (`5b259c6`)

- [x] §1.1 Core registry and tests in `src/core/ui.ts` and `test/ui.test.ts`
- [x] §1.2 Profile detection, settings-comment keys and budget logic in `src/core/profiles.ts` and `src/core/count.ts`
- [x] §1.3 JSON storage, UI routes, SSE and server discovery in `src/server/ui.ts`, `src/server/api.ts`, `src/server/serve.ts` and `vite.config.ts`

### In the working tree

- [x] §1.4 CLI: `ui schema|show|set|unset|run|profile|profiles`, `context`, `hint`, `ask`, `config`
- [x] §1.5 Page settings, profile layout, palette, page reports, agent toasts with Undo, inbox and tips
- [x] §1.6 Extension loader, consent prompts, registration API and CLI tooling (`ext`)
- [x] §1.7 Agent instructions, README and AGENTS.md
- [x] Agent UI CLI, API and browser smoke checks
- [x] §2.2 Typst heading numbering, image and figure previews, and a successful PDF build
- [x] §3 LaTeX column moves
