---
name: redline
description: Suggest edits and answer review comments in a markdown or LaTeX (.tex) file the person is reviewing in redline (CriticMarkup suggestions, comment threads, character budgets). Use when the person asks you to suggest edits, revise with tracked changes, address or reply to their comments, trim to a character limit, or mentions redline.
---

# redline

The person reviews this file in redline, a local page that renders it live, lets them
accept or reject each suggestion, and lets them comment on any text. You collaborate
through the file itself.

1. Run `redline rules` once per session and follow it exactly. In short: write every
   change as CriticMarkup (`{++add++}`, `{--del--}`, `{~~old~>new~~}`), sign comments
   `{>>@claude: ...<<}`, keep suggestions small, leave text outside markup untouched,
   never resolve the person's comments.
2. Before you start, run `redline list FILE` to see open suggestions and the person's
   comments (`@human`), and `redline count FILE` if the file sets a character limit.
3. Address each `@human` comment: reply under it (append `{>>@claude: ...<<}` to its
   thread), and when an edit is the answer, add it as a suggestion next to the comment.
4. For a large rewrite, write the revised text to a scratch file and run
   `redline suggest FILE REVISED` to turn it into word-level suggestions.
5. Run `redline count FILE` again and finish with one line: how many suggestions and
   replies you made and where each limited section stands.

In a `.tex` file, suggest only inside prose and math: no markup inside `\cite{}`, `\ref{}`
or `\label{}`, across `$`, `&` or `\\`, or around `\begin`/`\end`; keep braces balanced;
no `%` in comments. `redline compile FILE` checks that the paper still builds.

If `redline` is not on the PATH, it lives in the redline repo: `node <repo>/dist-node/cli/index.js`.
