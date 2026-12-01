# redline

Review an AI agent's suggested edits to a markdown file, the way you review tracked changes
in a docs app, while the file stays plain markdown on disk.

You ask your agent (Claude Code, Codex, ...) to suggest edits. It writes them into the file as
**CriticMarkup**. redline shows the file live in the browser, rendered, with every suggestion
marked: deletions struck in red, insertions in green. You accept or reject each one, select
text and comment on it, and the agent reads your comments and replies in the file on its next
turn. Character budgets per section are counted as you go, which is what a paper rebuttal or
any form with a limit needs.

```
{~~careful and very detailed~>careful~~}{>>@claude: -18 chars<<}
{==deciding what to retrieve per user==}{>>@human: Too vague.<<}{>>@claude: Named both axes below.<<}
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
| `Alt+1` / `2` / `3` | Document / Split / Markdown view |
| `Ctrl+Shift+B`, `Ctrl+.` | left panel, right panel |
| `Ctrl+Z`, `Ctrl+S` | undo any action (accepts included), save now |
| `?` | help |

### Budgets

Put the settings in the file, so the page and the agent count the same way:

```markdown
<!-- redline: limit=5000 eol=crlf sections=h1 -->
```

Every `# ` heading then starts a section counted on its own (heading excluded). `eol=crlf`
counts each line break as two characters, as OpenReview does.

Add `compact=safe` (or `max`) and the budget counts, and Copy gives, the same document in fewer
characters that renders identically: minimal table pipes, no trailing spaces or repeated blank
lines, paragraphs on one line when line breaks count double, and more
(`redline count FILE --compact max`). The file itself stays as written.

### Commands

| Command | What it does |
|---|---|
| `redline [FILE]` | open the page (`--port`, `--no-open`) |
| `redline rules` | the protocol agents follow |
| `redline count FILE` | characters per section against the limit (`--json`) |
| `redline list FILE` | open suggestions and comment threads with ids (`--json`) |
| `redline clean FILE [SECTION]` | the text with every suggestion accepted, comments removed |
| `redline accept\|reject FILE ID...\|--all` | decide suggestions |
| `redline resolve FILE ID...` | remove comment threads |
| `redline reply FILE ID TEXT --as NAME` | reply under a change or comment |
| `redline suggest FILE REVISED` | turn a revised copy into word-level suggestions |
| `redline diff BEFORE AFTER` | print a word diff as CriticMarkup |
| `redline convert FILE` | convert older `<del>`/colored-`<span>` HTML annotations |
| `redline skill [--install]` | the Claude Code skill |

## Syntax

| | |
|---|---|
| `{++text++}` | insertion |
| `{--text--}` | deletion |
| `{~~old~>new~~}` | replacement |
| `{==text==}{>>comment<<}` | comment on text |
| `{>>@name: comment<<}` | comment with an author; several in a row form a thread |

Markup inside code spans and fenced code is left alone.

## Develop

See [AGENTS.md](AGENTS.md). `npm run dev` serves the page with the API on port 5174;
`npm test` runs the core tests.
