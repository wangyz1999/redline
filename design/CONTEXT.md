# Branding brief: shared context

## The product

redline (github.com/wangyz1999/redline, MIT-style open source, for the general public) is a local
web page for reviewing an AI agent's suggested edits to a plain-text document (markdown, LaTeX,
Typst, Word via a markdown view). Read `README.md` for the full
feature list; `example/demo.md` is the demo document.

The core idea: the agent (Claude Code, Codex, ...) writes its suggestions straight into the file as
CriticMarkup (`{--deleted--}`, `{++inserted++}`, `{~~old~>new~~}`, `{==highlight==}{>>comment<<}`).
redline watches the file and shows it rendered, live, like tracked changes in a docs app. You
accept or reject each suggestion, select text and comment, and the agent answers in the file on
its next turn. The file on disk is the only shared state: no plugin, no MCP, no cloud. Git keeps
working.

Differentiators worth showing (killer features):
1. **The file is the conversation.** Suggestions arrive live in the page as the agent writes the
   file. Nothing to install in the agent; it just edits text.
2. **Review like an editor.** Struck red deletions, green insertions, a review feed; `j`/`k` to
   move, `a`/`r` to accept/reject, undo for everything.
3. **Margins that talk back.** Select text, comment; the agent replies in the file, threads form.
4. **The document is the editor.** Type into the rendered text; Suggesting mode turns your own
   typing into suggestions.
5. **Budgets.** Word/character limits per section (abstracts, rebuttals, forms), counted live as
   you accept cuts.
6. **LaTeX papers drawn as they print**, no conversion: numbered sections, citations from the
   .bib, refs, math, figures; hover to peek at a citation or reference.
7. **Your agent can steer the page** (`redline ui set view=split`), with a toast and Undo.
8. **Share** one document with invited people and agents (view/comment/suggest/edit roles),
   while it stays a file on your machine.

Current brand: name `redline` (lowercase). App palette: paper `#fbfaf7`, background `#f4f2ec`, ink
`#1d1b18`, deletion red `#cf222e`, insertion green `#1a7f37`. App reading fonts include EB Garamond,
Newsreader, Literata, Crimson Pro, Source Serif 4, Fraunces; UI font Inter/Geist. Current logo: a
dark rounded square with a red bar above a shorter green bar (functional, generic).

Reference screenshots of the real UI were taken from the live app (light, split and dark).

## What the owner asked for

- A GitHub Pages landing page, built with Vite (lightweight, modern; vanilla TS + CSS is fine).
  Clean and **minimal**, no heavy text, no heavy icon use, **no gradients**, readable. Artistic:
  a minimalist page with **flat, hand-drawn, nature-inspired artwork**.
- The words should feel **literary**: well-read, poetic, tasteful. Not marketing copy.
- **Branding videos showing the real interface**: several short snippets, each about a different
  feature, with an animated mouse cursor moving and clicking, showing the differentiating features.
- The snippets are presented in the page as a **smooth scroll experience**: plan the animation,
  the transitions, how a video enters, plays, and yields to the next.
- An improved **logo**, **SEO**, a **social image** (Open Graph / Twitter card), and a new GitHub
  **README**.

## Hard constraints

- No network dependencies at runtime: fonts and art are self-hosted (fontsource packages or local
  files); no CDNs, no analytics, no third-party embeds.
- No gradients anywhere (flat color only). Hand-drawn feel is welcome (irregular strokes, SVG
  turbulence filters are fine).
- Respect `prefers-reduced-motion`; videos never autoplay with sound (they have none); the page
  must stay fast (videos lazy-loaded, posters first).
- Nothing employer- or company-specific; this is a public open-source project.
- Do not copy a specific existing brand's look. Original work.
- Site source lives on an orphan `site` branch of the same repo (worktree:
  `site/`), deployed by GitHub Actions. The product `main` branch
  stays clean apart from the logo/favicon and README.
- Videos are recorded from the real app with Playwright (headless Chromium), with an injected
  cursor, and encoded with ffmpeg. Document content shown in the videos is ours to write (it need
  not be the demo blog post) and should match the literary voice.
