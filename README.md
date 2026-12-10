<p align="center">
  <a href="https://wangyz1999.github.io/redline/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/logo-dark.svg">
      <img src=".github/assets/logo-light.svg" width="300" alt="redline">
    </picture>
  </a>
</p>

<p align="center"><em>Your agent suggests. You decide.</em></p>

<p align="center">
  <a href="https://wangyz1999.github.io/redline/">Website</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="agent/RULES.md">Rules for agents</a> ·
  <a href="#commands">Commands</a>
</p>

<p align="center">
  <a href="https://wangyz1999.github.io/redline/"><img src=".github/assets/readme.gif" width="860"
     alt="An agent is asked to suggest edits to a short essay on lichen. As it edits the file, the suggestions appear in redline: deletions struck in red, insertions in green, notes beside them."></a>
</p>

Review an AI agent's suggested edits to a markdown, LaTeX, Typst or Word file the way you
review tracked changes in a docs app, while the file stays plain text on disk.

Your agent (Claude Code, Codex, ...) writes its suggestions into the file as **CriticMarkup**.
redline shows the file live in the browser, rendered, with every suggestion marked: deletions
struck in red, insertions in green. Accept or reject each one, select text to comment on it,
and the agent replies in the file on its next turn. It suits notes, docs, blog posts and LaTeX
papers alike, and when a piece has a word or character limit, each section is counted as you
go. There is no plugin, no MCP and no cloud: the file is the only shared state, and Git keeps
working.

```
It has been growing there {~~very slowly since time immemorial~>a millimeter a year~~}{>>@claude: A measure in place of a stock phrase.<<}.
A lichen is {~~a kind of plant~>not a plant but a partnership~~}: a fungus and an alga.
{==For years I walked past the wall without looking.==}{>>@human: Too plain?<<}{>>@claude: Plain suits it; it sets up "Now I stop."<<}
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

## Quick start

Give your coding agent the repository and ask it to install redline:

```
Install and set up redline from https://github.com/wangyz1999/redline.
```

### Manual installation

```bash
git clone https://github.com/wangyz1999/redline && cd redline
npm install
npm run build
npm link              # puts `redline` on your PATH
redline skill --install   # optional: the Claude Code skill, into ~/.claude/skills/redline
```

Node 20 or later. For agents other than Claude Code, point them at `redline rules`.

## Use

```bash
redline draft.md      # opens http://localhost:4747 with draft.md; a running redline is reused
```

Then, in your agent's terminal: *"Suggest edits to draft.md following `redline rules`; reply to
my comments."* With the skill installed, "suggest edits to draft.md" is enough.

<p align="center">
  <img src=".github/assets/readme-uses.gif" width="720"
     alt="Three kinds of writing, each with what it needs; the chip in the top bar names the profile. Paper: a LaTeX paper drawn as it prints, where a suggested citation whose key is missing is flagged. Application: a grant answer over its character limit, trimmed by the agent's cuts. Blog post: front matter as a card, images in place.">
</p>

In the page:

- **The document is the editor.** Type straight into the rendered text; markdown syntax only
  appears around the spot you are editing, and suggestion markup never does. `/` on an empty
  line inserts headings, lists, tables, math, dividers.
- **Review**: every suggestion and comment thread in document order. Accept or reject a
  suggestion, resolve a comment, reply to either.
- **Comment**: select text in the document to comment on it or format it.
- **Suggesting mode**: everything you type becomes a suggestion too, attributed to you
  (Editing / Suggesting in the top bar).
- **Budget**: words or characters per section against a limit (see [Budgets](#budgets)).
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
| `Ctrl+Shift+P` | command palette: commands, settings, profiles |
| `?` | help |

## Budgets

Put the settings in the file, so the page and the agent count the same way:

```markdown
<!-- redline: limit=5000 eol=crlf sections=h1 -->
```

Every `# ` heading then starts a section counted on its own (heading excluded). `eol=crlf`
counts each line break as two characters, as many web forms do. `unit=words` counts words
instead.

The count is of the clean text: every open suggestion as if accepted, so it falls as the
agent's cuts arrive and rises again if you reject one. Beside it, the difference from the
original (every suggestion rejected). Copy a section's counted text straight into a form.

Add `compact=safe` (or `max`) and the budget counts, and Copy gives, the same document in fewer
characters that renders identically: minimal table pipes, no trailing spaces or repeated blank
lines, paragraphs on one line when line breaks count double, and more
(`redline count FILE --compact max`). The file itself stays as written.

## LaTeX papers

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

## Other formats

Typst (`.typ`), MDX, Quarto (`.qmd`), R Markdown (`.Rmd`) and plain text (`.txt`) open like
markdown, each with its own preview and settings comment (`// redline:` in Typst,
`{/* redline: */}` in MDX). Typst compiles to the PDF pane when `typst` is installed.

<p align="center">
  <img src=".github/assets/readme-formats.gif" width="720"
     alt="Four files, one kind each, reviewed the same way. LaTeX: a paper drawn as it prints, with a citation's bibliography entry on hover. Markdown: a blog post where a typed slash inserts a math block. Typst: field notes with numbered headings, a figure and the word limit as a chip. Word: a .docx reviewed through its text, then Apply to Word.">
</p>

A **Word file** (`.docx`) is reviewed through a markdown view of its text, kept under
`~/.redline/work`; the `.docx` itself changes only when you press **Apply**, which writes the
accepted text in and keeps Word's styles. **Export with changes** gives Word users a copy with
the suggestions as tracked changes and the threads as comments.

### Blog posts

Markdown with YAML front matter (a Medium, Substack or static-site post) shows the front
matter as a card, and images by relative path. Paste or drop an image into the page and it is
saved in `images/` next to the file. **Export → Copy as rich text** puts the post on the
clipboard formatted, suggestions accepted, front matter and comments left out, images
embedded, ready to paste into Medium.

## The page and your agent

The page picks a **profile** for what you are writing (note, blog post, paper, rebuttal, form,
CV, notebook, Word) from the format, front matter, settings comment, document class and
headings, and shows what it needs: a rebuttal opens on the budget, a paper offers the PDF. The
chip in the top bar names the profile; hover it to see why, click it to switch.

Every setting and command has an id in one registry, so your agent can do what you can, from
its terminal: `redline context FILE` tells it what the page shows and who set what,
`redline ui set view=split`, `redline ui run goto.section 2`, `redline ui profile paper`. Each
change it makes shows a toast naming it, with **Undo**; it leaves the settings you chose alone
unless you ask. It can leave a hint, or ask a question with buttons that never blocks: left
unanswered, its default stands. `Ctrl+Shift+P` searches every command, setting and profile.

It is all files under `~/.redline` (`ui/`, `profiles/`, `user.css`, `extensions/`), read and
edited by hand as well as by the CLI; the page follows live. An **extension** (`redline ext
new`) adds panels and commands; it runs only once you turn it on, and again only after you
agree to each change (`redline ext docs`).

<p align="center">
  <img src=".github/assets/readme-looks.gif" width="720"
     alt="The lichen essay restyled six times. In a terminal strip, the writer asks for each look in one line and the page changes as the agent edits its stylesheet: a typewriter page, a newspaper front page, a night theme, a green phosphor screen, a word cloud panel, and a focus mode.">
</p>

## Reviewing with others

Most of the time it is you and your agent, and nothing below changes that. When a draft needs
more people, **Share** (top bar, or `redline share FILE`) lets the people and agents you invite
open that one document from their own machines, while it stays a file on yours.

<p align="center">
  <img src=".github/assets/readme-hands.gif" width="720"
     alt="A shared paper. Avatars for Tomas, Ruth and the agent codex sit in the top bar. Ruth comments on a phrase, Tomas types into the Method from his own machine, both edits land, and codex suggests an edit from elsewhere.">
</p>

- **Invite** a person (they get a link) or an agent (it gets `REDLINE_URL` and `REDLINE_TOKEN`)
  as one of: **view**, **comment**, **suggest** (every edit becomes a suggestion) or **edit**
  (edits, accepts and rejects). Invitations end after 7 days unless you pick another time;
  remove someone and their link stops at once.
- **The owner** is you until you hand the document to someone. The owner invites, changes
  roles and the settings comment (the word limit), and stops sharing. You can always take
  your file back, or stop sharing it.
- **Your own view**: everyone keeps their theme, fonts, layout and panels; an agent can change
  them for the session (`redline ui set theme=dark --scope session`) or keep them.
- **Together**: you see who is here and where they are; edits made at the same time in
  different places are merged, and an edit that clashes asks you which to keep.
- **Who wrote it** (Settings, Review) marks the text by who wrote it and who accepted it,
  including suggestions that are now plain text; edits made outside redline show as unknown.

Agents aim at the text, not at line numbers: `redline suggest FILE --quote "the ice thinned
fast" --with "the ice thinned quickly"`, `redline comment FILE --quote ... TEXT`,
`redline reply FILE REF TEXT` (refs from `redline list` stay the same as the text changes),
and `redline events FILE --since N --wait 60` to hear about replies and decisions. When a
quote has changed, the command fails with the closest wording now.

**How it is reached.** redline listens only on `127.0.0.1`. Sharing opens a second port on your
private network address (home or office LAN, or a tailnet), only while something is shared, and
it answers only requests that carry an invitation, for the one document it names. That port
speaks plain HTTP: anyone who can watch your network can read the document and the invitation
links. Share on networks you trust, or put HTTPS in front: `redline share FILE --host 127.0.0.1`
and a tunnel or reverse proxy you run (an SSH forward, a tailnet's HTTPS), passing its address
with `--url https://...` so the links use it. Stop with `redline unshare FILE`.

## Commands

| Command | What it does |
|---|---|
| `redline [FILE]` | open the page (`--port`, `--no-open`) |
| `redline rules` | the protocol agents follow |
| `redline count FILE` | characters (or words) per section against the limit (`--json`) |
| `redline list FILE` | open suggestions and comment threads with ids (`--json`) |
| `redline clean FILE [SECTION]` | the text with every suggestion accepted, comments removed |
| `redline accept\|reject FILE ID...\|--all` | decide suggestions |
| `redline resolve FILE ID...` | remove comment threads |
| `redline reply FILE REF TEXT --as NAME` | reply under a change or comment (a ref or `#id` from `list`) |
| `redline suggest FILE REVISED` | turn a revised copy into word-level suggestions |
| `redline suggest FILE --quote TEXT --with NEW` | one suggestion on a quoted passage (`--section`, `--note`) |
| `redline comment FILE --quote TEXT COMMENT` | a comment on a quoted passage |
| `redline events FILE [--since N] [--wait S]` | what happened: suggestions, decisions, replies, with who |
| `redline share FILE`, `redline unshare FILE` | share the document on your network, or stop |
| `redline invite FILE NAME --role R [--agent]` | a link (person) or `REDLINE_URL`/`REDLINE_TOKEN` (agent) |
| `redline people\|role\|revoke\|transfer FILE ...` | who is in it; change a role, remove, hand over |
| `redline diff BEFORE AFTER` | print a word diff as CriticMarkup |
| `redline convert FILE` | convert older `<del>`/colored-`<span>` HTML annotations |
| `redline compile FILE [--tracked]` | LaTeX: build the project, list errors and undefined refs |
| `redline export FILE --changes [-o OUT]` | LaTeX: a copy with `changes`-package marks |
| `redline config FILE KEY=VALUE...` | the settings comment: `limit`, `unit`, `sections`, `eol`, `compact`, `profile` |
| `redline context FILE` | for agents: review state, limits, profile, the page, who set what (`--json`) |
| `redline ui [schema\|set\|unset\|run\|profile\|profiles]` | what the page shows; change it (`--as NAME`) |
| `redline hint TEXT`, `redline ask QUESTION --choice ...` | a hint, or a question with a default |
| `redline ext new\|list\|enable\|disable\|docs` | page extensions |
| `redline apply FILE.docx` | write the accepted text into the Word file |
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

The website lives on the separate `site` branch (no shared history with `main`), so a clone
of `main` holds only the product; `git clone --single-branch` skips the site's history too.
Pushing to `site` publishes it to GitHub Pages.
