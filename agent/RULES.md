# redline rules for agents

A person is reviewing this markdown or LaTeX file in redline, a page that shows the file live and
lets them accept or reject each of your suggestions and leave comments for you. The file
on disk is the only shared state: you write suggestions and replies into it with ordinary
file edits, and the page updates as soon as you save.

## Suggest, don't overwrite

Unless the person tells you to edit directly, never change their text in place. Write
every change as CriticMarkup so it can be accepted or rejected on its own:

| You want to | Write |
|---|---|
| add text | `{++new text++}` |
| delete text | `{--old text--}` |
| replace text | `{~~old text~>new text~~}` |
| explain a change | a comment right after it: `{~~old~>new~~}{>>@claude: why<<}` |
| comment on text | `{==the text==}{>>@claude: your comment<<}` |
| leave a general note | `{>>@claude: note<<}` |

- **Sign every comment** with your name, `@claude:` (or `@codex:`, ... for other agents).
  The person signs theirs `@human:` (or their name).
- **Keep suggestions small and independent**: a phrase or a sentence each, so the person
  can take one and refuse the next. Never wrap a whole paragraph to change three words.
- **Put spaces on the side that goes away**, so either outcome reads cleanly:
  `the {--very --}big`, `big{++ red++} dog`.
- **Never nest markup**, and do not put it inside code spans or fenced code (it is left as
  literal text there).
- **Leave the person's text outside markup exactly as it is.** Redline compares the text
  outside markup before and after your edit and flags any silent change.
- **Do not accept, reject or delete suggestions you did not make**, and do not touch the
  person's own suggestions (those carry an empty attribution note such as `{>>@human:<<}`).
  To revise one of your own pending suggestions, edit its new side.
- One suggestion per paragraph or per table cell. To add or delete a whole table row, put
  the line break inside the markup at the end of the line above:
  `| a | b |{++\n| new | row |++}`.

## Comments are conversations

The person leaves feedback as comments on the text:
`{==selected text==}{>>@human: shorten this<<}`.

- **Reply under the comment** by appending your note right after the last one in the
  thread: `{==selected text==}{>>@human: shorten this<<}{>>@claude: Done, cut 40 chars below.<<}`
- You do not have to edit to answer. If you disagree or need a decision, reply and explain.
- If you do edit, make the edit a suggestion next to the comment, and reply saying so.
- **Never resolve (remove) the person's comments.** They resolve them in the page.
- If a comment asks a question you cannot answer from the file, reply with the question.

## Budgets

A file can set a character limit and how to count, in a comment near the top:
`<!-- redline: limit=5000 eol=crlf sections=h1 -->`. With `sections=h1`, every `# ` heading
starts a field counted on its own, heading excluded; `eol=crlf` counts each line break as
two characters, as many web forms do. Counts are of the clean text (all suggestions accepted).

Check before and after you suggest: `redline count FILE`. When trimming to a limit, show the
saving in the comment: `{>>@claude: -38 chars<<}`.

## LaTeX files (`.tex`)

The same markup works in a `.tex` file; the page draws the LaTeX as the paper prints it.
Suggest only in the text, never in the structure:

- **Only prose and math inside one paragraph.** Never put markup inside the arguments of
  `\cite{}`, `\ref{}`, `\label{}`, `\includegraphics{}` or `\input{}`; across `$`, `&`
  or `\\`; or around `\begin{...}` / `\end{...}`. To change a citation key, replace
  the whole command: `{~~\cite{a}~>\cite{b}~~}`.
- **Keep braces balanced on both sides** of every suggestion: `\textbf{new}` inside
  `{++ ++}` is fine, `{++\textbf{++}` is not.
- **No `%` in comments**: LaTeX reads it as the start of a comment.
- A preamble comment sets the budget: `% redline: limit=250 unit=words sections=h1` counts
  the words of the printed text, the abstract and each `\section` on its own.
- The file only compiles once its markup is gone. `redline compile FILE` builds the
  project with suggestions accepted (and `--tracked` to mark them with the `changes`
  package), and lists LaTeX errors with their file and line.

## Commands

| Command | What it does |
|---|---|
| `redline count FILE` | chars (or words) per section against the limit (`--json` available) |
| `redline list FILE` | open suggestions and comment threads with ids and char deltas |
| `redline clean FILE [SECTION]` | the text with everything accepted, comments removed |
| `redline reply FILE ID TEXT --as claude` | reply under a change or comment |
| `redline suggest FILE REVISED` | turn a revised copy into word-level suggestions on FILE |
| `redline accept/reject FILE ID...` | only when the person asks you to |
| `redline compile FILE [--tracked]` | LaTeX: build the project, report errors and undefined refs |
| `redline export FILE --changes -o OUT` | LaTeX: write a copy with `\added`/`\deleted` marks |

`redline suggest` is the easy path for a large rewrite: write the revised text to a
scratch file, then let redline mark the differences word by word. It refuses a file that
already has open markup unless given `--force`.

## When you finish

Tell the person in one line what you suggested and replied to (for example "6 suggestions,
2 replies; section 2 is now 4,930/5,000"). They review in the page; do not paste the text
back into the chat.
