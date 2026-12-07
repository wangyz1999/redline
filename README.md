# redline

Review an AI agent's suggested edits to a markdown or LaTeX file, the way you review tracked
changes in a docs app, while the file stays plain markdown (or plain `.tex`) on disk.

You ask your agent (Claude Code, Codex, ...) to suggest edits. It writes them into the file as
**CriticMarkup**. redline shows the file live in the browser, rendered, with every suggestion
marked: deletions struck in red, insertions in green. You accept or reject each one, select
text and comment on it, and the agent reads your comments and replies in the file on its next
turn. It works for notes, docs, blog posts and LaTeX papers alike; when a piece has a length
limit, words or characters per section are counted as you go.

```
The site now builds in {~~about three minutes~>48 seconds~~}{>>@claude: Lead with the number.<<}
{==even when one page changed==}{>>@human: Still true with the watcher?<<}{>>@claude: Only for full builds.<<}
```

## Why it works this way

- **The file is the only shared state.** Agents already edit files well; they need no plugin,
  no server and no MCP to take part. Git, diff tools and other editors keep working.
- **CriticMarkup** is an existing plain-text format for suggestions and comments. It reads fine
  as raw text, survives copy and paste, and lets every suggestion be decided on its own.
- **A local server** watches the file and pushes each change to the page over server-sent
  events, so you watch the agent's suggestions arrive. It keeps your recent files and a
  history of every version under `~/.redline`.
- **A CLI for agents** (`redline rules`, `count`, `list`, `reply`, `suggest`, ...) gives them the
  protocol and the numbers without parsing markup themselves.

## Install

```bash
git clone https://github.com/wangyz1999/redline && cd redline
npm install
npm run build
npm link              # puts `redline` on your PATH
redline skill --install   # optional: the Claude Code skill, into ~/.claude/skills/redline
```

Node 20 or later.

## Use

```bash
redline draft.md      # opens http://localhost:4747 with draft.md; a running redline is reused
```

Then, in your agent's terminal: *"Suggest edits to draft.md following `redline rules`; reply to
my comments."* With the skill installed, "suggest edits to draft.md" is enough.

In the page:

- **The document is the editor.** Type straight into the rendered text; markdown syntax only
  appears around the spot you are editing, and suggestion markup never does. `/` on an empty
  line inserts headings, lists, tables, math, dividers.
- **Review** feed: every suggestion and comment thread in document order. Accept or reject a
  suggestion, resolve a comment, reply to either.
- **Select text** in the document to comment on it or format it.
- **Editing / Suggesting** modes. In Suggesting mode everything you type becomes a suggestion
  too, attributed to you.
- **Budget**: clean characters (all accepted) and original characters (all rejected), per
  section, against a limit. Copy a section's counted text straight into a form.
- **Outline**, collapsible headings, tables you can edit in place, math (KaTeX), light and dark
  themes, a choice of reading fonts.
- **History** of every version (opened, changed by the agent, decided by you) with compare and
  restore; **recent files** across sessions.

| Keys | |
|---|---|
| `j` / `k`, `Enter` | next / previous item in the review feed, jump to it |
| `a` / `r` / `e` / `c` | accept, reject, resolve, reply |
| `Ctrl+Shift+E` | Editing / Suggesting |
| `Ctrl+Alt+M` | comment on the selection |
| `Alt+1` / `2` / `3` / `4` | Document / Split / Markdown (or LaTeX) view; PDF beside the document (LaTeX) |
| `Ctrl+Shift+B`, `Ctrl+.` | left panel, right panel |
| hover, `Ctrl+click`, `Alt+←` | peek at a link, citation or reference; go to it; come back |
| `Ctrl+Z`, `Ctrl+S` | undo any action (accepts included), save now |
| `?` | help |

### LaTeX papers

Open a `.tex` file the same way (`redline paper/main.tex`). The suggestions go in the `.tex`
itself, and the page draws it as the paper prints it, with no conversion and nothing to
round-trip:

- sections numbered, the abstract set apart, `\textbf`/`\emph` and your own macros applied,
  math through KaTeX with your `\newcommand`s, equations numbered;
- `\cite` as the bibliography prints it (`Wang et al. (2025)`, from the project's `.bib`),
  `\ref` as the number it resolves to, unknown keys flagged;
- figures shown (PDF figures drawn by pdf.js), tables drawn from their `tabular`;
- the preamble, commented-out runs and tables fold into cards; a click opens the source;
- hover a citation, reference, label, macro, `\input` file, image or link to peek at what it
  points to (the paper's entry and links, the figure, table, equation or section, where a label
  is used, the macro's definition, the file's headings); Ctrl+click goes there, across files,
  and Alt+Left comes back; right-click for the rest. Macros, labels and the bibliography come
  from the whole project (the root found through `\documentclass`, a `% !TEX root` comment, or
  the file that inputs this one).
- with the PDF open, Ctrl+click on text shows its page (SyncTeX).

**PDF** (`Alt+4`) compiles the project with `latexmk` beside the document: read-only, every
suggestion as if accepted, no comments. Review and comments stay in the editor. Compile errors
link to their line. It needs a TeX installation; the rest of redline does not.

**Export** gives the clean `.tex`, or a copy with suggestions as `\added`, `\deleted` and
`\replaced` of the `changes` package for coauthors who review in a PDF
(`redline export main.tex --changes -o tracked.tex`).

Budgets count the words or characters of the printed text, the abstract and each section on
its own: `% redline: limit=250 unit=words sections=h1`.

### Blog posts

Markdown with YAML front matter (a Medium, Substack or static-site post) shows the front
matter as a card, and images by relative path. Paste or drop an image into the page and it is
saved in `images/` next to the file. **Export → Copy as rich text** puts the post on the
clipboard formatted, suggestions accepted, front matter and comments left out, images
embedded, ready to paste into Medium.

### Budgets

Put the settings in the file, so the page and the agent count the same way:

```markdown
<!-- redline: limit=5000 eol=crlf sections=h1 -->
```

Every `# ` heading then starts a section counted on its own (heading excluded). `eol=crlf`
counts each line break as two characters, as many web forms do.

Add `compact=safe` (or `max`) and the budget counts, and Copy gives, the same document in fewer
characters that renders identically: minimal table pipes, no trailing spaces or repeated blank
lines, paragraphs on one line when line breaks count double, and more
(`redline count FILE --compact max`). The file itself stays as written.

### Commands

| Command | What it does |
|---|---|
| `redline [FILE]` | open the page (`--port`, `--no-open`) |
| `redline rules` | the protocol agents follow |
| `redline count FILE` | characters (or words) per section against the limit (`--json`) |
| `redline list FILE` | open suggestions and comment threads with ids (`--json`) |
| `redline clean FILE [SECTION]` | the text with every suggestion accepted, comments removed |
| `redline accept\|reject FILE ID...\|--all` | decide suggestions |
| `redline resolve FILE ID...` | remove comment threads |
| `redline reply FILE ID TEXT --as NAME` | reply under a change or comment |
| `redline suggest FILE REVISED` | turn a revised copy into word-level suggestions |
| `redline diff BEFORE AFTER` | print a word diff as CriticMarkup |
| `redline convert FILE` | convert older `<del>`/colored-`<span>` HTML annotations |
| `redline compile FILE [--tracked]` | LaTeX: build the project, list errors and undefined refs |
| `redline export FILE --changes [-o OUT]` | LaTeX: a copy with `changes`-package marks |
| `redline skill [--install]` | the Claude Code skill |

## Syntax

| | |
|---|---|
| `{++text++}` | insertion |
| `{--text--}` | deletion |
| `{~~old~>new~~}` | replacement |
| `{==text==}{>>comment<<}` | comment on text |
| `{>>@name: comment<<}` | comment with an author; several in a row form a thread |

Markup inside code spans and fenced code is left alone (in LaTeX: inside `\verb` and
verbatim environments).

## Develop

See [AGENTS.md](AGENTS.md). `npm run dev` serves the page with the API on port 5174;
`npm test` runs the core tests.
