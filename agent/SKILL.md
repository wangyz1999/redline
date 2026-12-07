---
name: redline
description: Suggest edits and answer review comments in a markdown, LaTeX (.tex), Typst, MDX, Quarto, plain text or Word (.docx) file the person is reviewing in redline (CriticMarkup suggestions, comment threads, character budgets). Use when the person asks you to suggest edits, revise with tracked changes, address or reply to their comments, trim to a character limit, or mentions redline.
---

# redline

The person reviews this file in redline, a local page that renders it live, lets them
accept or reject each suggestion, and lets them comment on any text. You collaborate
through the file itself.

1. Run `redline rules` once per session and follow it exactly. In short: write every
   change as CriticMarkup (`{++add++}`, `{--del--}`, `{~~old~>new~~}`), sign comments
   `{>>@claude: ...<<}`, keep suggestions small, leave text outside markup untouched,
   never resolve the person's comments.
2. Before you start, run `redline context FILE --as claude`: open suggestions, threads that
   wait for you, limits, the page's profile and settings and who set them, and answers to
   your questions. `redline list FILE` gives the ids; `redline count FILE` the budget. For
   a `.docx`, edit the working copy `context` names, never the `.docx`.
3. Address each `@human` comment: reply under it (append `{>>@claude: ...<<}` to its
   thread), and when an edit is the answer, add it as a suggestion next to the comment.
4. For a large rewrite, write the revised text to a scratch file and run
   `redline suggest FILE REVISED` to turn it into word-level suggestions.
   For one passage, `redline suggest FILE --quote "exact words" --with "new words"` and
   `redline comment FILE --quote "exact words" TEXT`; reply by ref with
   `redline reply FILE REF TEXT`. If the quote changed, read the closest wording it prints.
5. Run `redline count FILE` again and finish with one line: how many suggestions and
   replies you made and where each limited section stands.

When others share the review (`redline context` lists them), sign as yourself, leave their
items alone, and use `redline events FILE --since N` to learn about replies and decisions.
With `REDLINE_URL` and `REDLINE_TOKEN` set, the same commands work on a document shared from
another machine. Sharing and invitations are the person's call.

In a `.tex` file, suggest only inside prose and math: no markup inside `\cite{}`, `\ref{}`
or `\label{}`, across `$`, `&` or `\\`, or around `\begin`/`\end`; keep braces balanced;
no `%` in comments. `redline compile FILE` checks that the paper still builds.

If `redline` is not on the PATH, it lives in the redline repo: `node <repo>/dist-node/cli/index.js`.

The page adapts to the document (a profile: paper, rebuttal, blog, CV, ...). Change it only
when it helps or the person asks, one change at a time, and say so: `redline ui profile
NAME --file FILE`, `redline ui set KEY=VALUE`, `redline ui run COMMAND`. Leave values marked
as the person's alone. At most one `redline hint` per turn; `redline ask` only with a
`--default`, and never wait for the answer.
