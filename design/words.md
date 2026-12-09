# redline: words

Copywriter's proposal, for critique. Every product claim below was checked against `README.md`,
`agent/RULES.md` and the source; every fixture was run through the built CLI
(`redline list`, `count`, `clean`).

A motto for the three of us, from Strunk's rule 13 (*The Elements of Style*, 1918, public
domain):

> A sentence should contain no unnecessary words, a paragraph no unnecessary sentences, for the
> same reason that a drawing should have no unnecessary lines and a machine no unnecessary parts.

It covers words, art and motion equally. It stays in this file; it does not go on the page.

---

## 1. Voice

Five rules. Each has one good line and one bad one.

1. **Say the true thing, then stop.** End on the word that matters, and cut any sentence that
   explains the sentence before it.
   Good: *Each cut is counted the moment it arrives.*
   Bad: *Our real-time budget engine keeps you effortlessly on track!*

2. **Use the product's own words, with one meaning each:** file, page, suggestion, comment,
   thread, accept, reject, limit. A skimmer should be able to point to each noun on screen.
   Good: *Accept or reject each suggestion.*
   Bad: *Approve or dismiss AI proposals across your workspace.*

3. **Use at most one figure of speech per section, and it must be literally true somewhere in
   the product.** The margin, the red pencil and the last word each name something redline
   really does. If a figure needs explaining, drop it.
   Good: *The margin answers.* (Comments get replies, in the file.)
   Bad: *Where human craft and machine intelligence dance.*

4. **The agent is a colleague, not a marvel.** Give it only verbs it performs: writes,
   suggests, replies, counts. Never give it mind-verbs (understands, knows, thinks), and don't
   brag about speed.
   Good: *The agent replies beneath it, on its next turn.*
   Bad: *Claude instantly understands exactly what you meant.*

5. **Quote rarely, briefly and exactly, and only from the public domain.** Check each quotation
   against a source, name the author, and put the translation right beside it. Use one at most
   per section, and none in the hero or the install section.
   Good: *Hanc marginis exiguitas non caperet.* (Fermat)
   Bad: *"Kill your darlings," as Faulkner said.* (It is misattributed and paraphrased. The line
   is Quiller-Couch's "murder your darlings".)

**House style.** Write `redline` in lowercase everywhere, and avoid starting a sentence with it.
Use US spelling and no serial comma, as the README does. Prefer colons and semicolons to em
dashes. Titles are in sentence case and have no closing period. Use numerals for counts (116
words, 0.47 mm) and put keys in `code`. Page copy has no exclamation marks, no emoji and no
rhetorical questions.

**Words we never use:** supercharge, seamless, unleash, revolutionize, game-changing,
effortless, AI-powered, magic, intelligent, powerful, workflow, experience (as a noun),
solution, leverage, simply, just. Say "the page", not "the app" or "the UI". Say "agent", not
"assistant" or "copilot". "AI agent" appears once, in the hero, for people who search for it.

**The name.** We use "redline" in its editor's and lawyer's sense: a draft marked up for
changes. It has two other senses to stay away from. Never use "redlining" as a verb, because in
the US it names housing discrimination. Make no engine or speed puns, because "redline" is also
the red zone on a tachometer. This applies to the art too (see the notes at the end).

---

## 2. Name and tagline

**redline**
*Your agent suggests. You decide.*

**The display version** is for the hero h1 and the social image. It performs its own edit:

> Your agent
> ~~decides~~
> suggests.
> You decide.

"Decides" is struck in red and "suggests" written in green, so the verb passes from the agent
to the person. This is the art director's idea (the OG draft), with one correction. Their
draft strikes "writes", which is false: the agent does write, into the file, and section I says
so. Every line fits the 14-character h1 measure.

The tagline answers the one worry people have about an agent touching their prose: will it
overwrite me? It states the product's whole stance in five words.

My first pick, *You have the last word*, now titles section II.

**Markup for the hero.** Use `<del aria-hidden="true">decides</del>`, so screen readers hear
only "Your agent suggests. You decide." Nothing animates: the strike is drawn and stays, which
also works under reduced motion.

Four alternates:

| Tagline | Note |
|---|---|
| *Your agent suggests. You have the last word.* | Warmer, with the double sense of "last word". Too long for the h1 measure and the social image. |
| *The file is the conversation.* | The architecture turned into an aphorism. It titles section I. |
| *Your agent proposes; you dispose.* | After Thomas à Kempis, *homo proponit, sed Deus disponit*. Witty, but "dispose" can be read as "throw away". |
| *Tracked changes for plain text.* | The plain version, for the package description and GitHub topics. |

**The plain description**, for developers who skim (README, GitHub "About", package.json):

> redline shows the edits an AI agent writes into your markdown or LaTeX file as tracked
> changes, live in your browser, for you to accept, reject or answer.

**The GitHub "About" line:** *Review an AI agent's edits to markdown and LaTeX as tracked
changes, live, in a local page. Suggestions live in the file as CriticMarkup.*

---

## 3. Page copy

There are eight sections: the hero, five filmed features, install, and a closing. Visible words
total **241**. That counts the section titles, captions and notes, but not the install
commands, the plate numerals or the play button.

**How the words fit the layout** (art §3, motion §1):

- **The caption block.** Each scene is a caption block above a full-width plate. The block
  holds a label (plate numeral, 15px small caps), the h2 title (40px Fraunces), the body (20px
  Newsreader, 1–2 sentences, inside the 34em measure) and, to the right of the body, an aside.
- **Asides.** An aside is either a fact (sections I and II) or a quotation (III, IV, the
  closing). It is set in label style, 15px. The original language goes in italic, the English
  beneath it in roman, and the attribution in small caps.
- **The outer margin belongs to the art**, so no text goes there.
- **The figcaption.** Under each plate, the caption line in label style, ink tint.
- **Title lengths.** All titles are 12–16 characters except "The file is the conversation"
  (28), which fits one line at 40px in the 1120px column. The 14-character measure applies to
  the hero h1 only.

### Hero

- The **lockup** (sprig and "redline"), top left. It links home.
- **h1**, the display tagline: *Your agent / ~~decides~~ / suggests. / You decide.*
- Review an AI agent's edits to your markdown or LaTeX file as tracked changes, while it stays
  plain text.
- Two links: **Install**, **GitHub**

### I. The file is the conversation (clip I)

> Your agent writes suggestions into the file in CriticMarkup; each appears on the page as it
> lands.

*Aside:* Claude Code, Codex, any agent that edits files. No plugin, no MCP.
*Caption:* I. First pass

### II. The last word (clip II)

> Deletions in red, insertions in green. Accept or reject each with a key, and undo anything.

*Aside:* the keys `j` `k` `a` `r`, drawn in motion's keycap style, with no words.
*Caption:* II. Three kept, one refused

("Strike, or stet" is retired: too obscure for a skimmer. "The last word", my first tagline,
names what this clip shows: the writer refuses one cut.)

### III. The margin answers (clip III)

> Comment on any phrase. The agent replies beneath it, in the file, on its next turn.

*Aside:* *Hanc marginis exiguitas non caperet.* / This margin is too narrow to hold it. /
FERMAT
*Caption:* III. Asked and answered

(The joke stays unspoken: Fermat's margin had no room for his proof, and these margins hold a
whole thread.)

### IV. Within the limit (clip IV)

> Set a word or character limit per section. Each cut is counted the moment it arrives.

*Aside:* I have made this one longer only because I lacked the leisure to make it shorter. /
PASCAL, 1656
*Caption:* IV. 116 words to 95

(The quotation comes from a letter, which ties it to fixture B. The light joke is that the
agent supplies the leisure Pascal lacked.)

### V. As it prints (clip V)

> The .tex itself, drawn with numbered sections, math and citations from your .bib. Nothing is
> converted.

*Aside:* none. (There is room for *Typst, Quarto and Word too.*, 5 words, if other formats
are wanted on the page.)
*Caption:* V. A citation, unfolded

(The clip ends on `Alt+2`, with the .tex beside the page, which proves "Nothing is
converted".)

### Install

> Node 20 or later.

```bash
git clone https://github.com/wangyz1999/redline && cd redline
npm install && npm run build && npm link
redline skill --install    # optional: the Claude Code skill
redline draft.md
```

> Then ask your agent to suggest edits, following `redline rules`.

This is the same sentence Wren types in clip I's strip. Suggested art: the crozier, a
beginning.

### Closing

The closing has no section title. It ends the way a letter does. Suggested art: the
dandelion, which goes with "Shared".

> Your document stays a file on your machine, every version kept. Shared, it opens only to
> those you invite.

*Aside:* *Delere licebit quod non edideris.* / You may delete what you have not published. /
HORACE

> *Yours, in plain text,*
> **redline**

*Footer:* Open source · GitHub

### Sources for the quotations (each checked against a text)

| On the page | Source | Checked against |
|---|---|---|
| *Hanc marginis exiguitas non caperet.* | Fermat, a note in his copy of Diophantus's *Arithmetica*, c. 1637, published in 1670 | Wikipedia, "Fermat's Last Theorem" (it quotes the 1670 Latin) |
| "I have made this one longer..." | Pascal, *Les Provinciales*, Lettre XVI, dated 4 December 1656: *"Je n'ai fait celle-ci plus longue que parce que je n'ai pas eu le loisir de la faire plus courte."* | French Wikisource (Vallée edition). The translation is ours. |
| *Delere licebit quod non edideris.* | Horace, *Ars Poetica* 389–390: *"delere licebit / quod non edideris; nescit vox missa reverti"* | The Latin Library. The translation is ours. |
| The motto above | Strunk, *The Elements of Style*, rule 13 | The Project Gutenberg text |

Do not add a quotation unless it has been checked the same way. Two examples of what not to
quote: Hemingway's line on first drafts (third-hand, and not in the public domain) and
Faulkner's "darlings" (misattributed).

### Copy facts to keep true

- **What "the moment it arrives" means.** The budget counts the *clean* text: every open
  suggestion counted as if it were accepted. The count therefore falls when the agent's cuts
  land, not when you accept them, and rejecting a cut raises it again. CONTEXT.md says
  "counted live as you accept cuts", which is slightly off; the page copy follows the code
  (`BudgetPane.tsx`).
- **"Open source".** The repo has no LICENSE file yet. Add one (CONTEXT says MIT) before
  launch, and don't print "MIT" until it exists.
- **"Shared, it opens only to those you invite."** This is true of the guest port, which
  answers only invitation-bearing requests for one document. Don't strengthen it to "private"
  or "secure": the guest port speaks plain HTTP (README, "How it is reached").

---

## 4. The documents inside the videos

All three documents share one world, which gives the art a single source to draw from. **Wren**
is a naturalist who writes: an essay, a letter, a paper. Her agent is **claude**. The letter's
Ruth turns up again as an author in the paper's bibliography. Nobody needs to notice that; it
rewards whoever does.

**Recording setup (important).** The page treats an author as human only if the name is
`human`, `me` or `you`, or matches Settings → *Your name* (`src/app/lib/changes.ts`). Set that
name to `wren` in the recording's `REDLINE_HOME` (`redline ui set author=wren`, or the
Settings dialog). Otherwise `@wren` shows with the agent's robot avatar. The alternative is to
sign her notes `@you`, which works with no setup but reads oddly in the feed.

All suggestions follow `redline rules`. They are small and independent, the spaces sit on the
side that goes away, nothing is nested, and the LaTeX ones touch only prose.

### A. "The patience of lichen" (`lichen.md`): clips I and II

The premise is a short nature essay. Wren's draft has four ordinary faults: a throat-clearing
opener, a stock phrase, a factual slip (lichens are not plants) and some padding. The agent
fixes all four, and also proposes one cut that Wren refuses, rightly: "does not hurry" and "is
not waiting" are different ideas. It is 131 words before and 107 after the agent's pass.

**Before** (the file at the start of clip I):

```markdown
# The patience of lichen

I want to begin by saying that on the churchyard wall there is a disc of gray-green lichen the size of a saucer. It has been growing there very slowly since time immemorial.

A lichen is a kind of plant, but it is actually two things at once: a fungus, which builds the house, and an alga, which makes the food. Neither of them could survive on bare stone on its own. Together they can live there for centuries, asking for nothing except light and the occasional rain.

For years I walked past the wall without looking at it. Now I stop. The lichen does not hurry, and it is not waiting for anything, and I am calmer for having stood beside it for a while.
```

**After the agent's pass** (the end of clip I and the start of clip II; 9 suggestions, 3 notes):

```markdown
# The patience of lichen

{~~I want to begin by saying that on~>On~~} the churchyard wall there is a disc of gray-green lichen the size of a saucer. It has been growing there {~~very slowly since time immemorial~>a millimeter a year, for longer than I have been alive~~}{>>@claude: A measure in place of a stock phrase.<<}.

A lichen {~~is a kind of plant, but it is actually two things at once~>is not a plant but a partnership~~}{>>@claude: Lichens are not plants; this also sets up the colon.<<}: a fungus, which builds the house, and an alga, which makes the food. Neither {--of them --}could survive on bare stone {~~on its own~>alone~~}. Together they can live there for centuries, asking {~~for nothing except~>nothing but~~} light and the occasional rain.

For years I walked past the wall without looking{-- at it--}. Now I stop. The lichen does not hurry{--, and it is not waiting for anything--}{>>@claude: Close to "does not hurry". Cut for pace?<<}, and I am calmer for having stood beside it{-- for a while--}.
```

**Clip I (arrival).** The order follows the document: `redline list` ids #0 to #8. Write the
file one suggestion at a time, and let each note land together with its suggestion.

**The terminal strip for clip I** has 13 lines, exactly as below. The longest is 122
characters, which fits 1200px at JetBrains Mono 13px. The strip shows the last 5 lines and
scrolls up as lines are added. Timing, against motion's storyboard:

| Line | When (s) |
|---|---|
| 1, Wren's prompt | typed 0.4–2.0 |
| 2–3, the two commands | 2.1 and 2.35 |
| 4–12, the edits | each 150ms before its file write, 2.6–7.0 |
| 13, the summary | 7.4 |

````text
> suggest edits to lichen.md, following redline rules
  $ redline rules
  $ redline context lichen.md --as claude
  edit lichen.md  {~~I want to begin by saying that on~>On~~}
  edit lichen.md  {~~very slowly since time immemorial~>a millimeter a year, for longer than I have been alive~~}{>>…<<}
  edit lichen.md  {~~is a kind of plant, but it is actually two things at once~>is not a plant but a partnership~~}{>>…<<}
  edit lichen.md  Neither {--of them --}could
  edit lichen.md  {~~on its own~>alone~~}
  edit lichen.md  {~~for nothing except~>nothing but~~}
  edit lichen.md  without looking{-- at it--}
  edit lichen.md  hurry{--, and it is not waiting for anything--}{>>…<<}
  edit lichen.md  beside it{-- for a while--}
  9 suggestions, 3 with notes. One is a question: cut "not waiting" for pace?
````

Why the strip is true to the product:

- **The prompt** is the page's install sentence, word for word.
- **`redline rules` and `redline context`** are what `agent/SKILL.md` has an agent run first.
- **Each `edit` line** is one ordinary file edit, showing the markup it writes. Notes are
  elided as `{>>…<<}`, since the page shows them in full.
- **The last line** is the one-line report RULES asks for ("When you finish").

Don't show `redline suggest --quote` here. I replayed the pass with it, and it writes an empty
attribution note `{>>@claude:<<}` after every unannotated suggestion and turns deletions into
replacements. The file would no longer match the fixture.

**Cards in the feed.** The six suggestions without a note show no author, which is real
behavior for hand-written markup. If the feed looks bare, add `{>>@claude:<<}` after each of
them. That is honest, and it is what `redline suggest` writes, but then update the strip lines
to match.

The strip has no syntax colors, just paper-tint text on ink. Red and green belong to the page
above it.

**Clip II (decision): three kept, one refused.** Press `a` on #0, #1 and #2 (the opener, the
millimeter, the partnership). Then `j` forward to #7 and press `r`. The sentence stays as Wren
wrote it. If the storyboard wants every item decided, the rest are all accepted, and the final
text is:

> On the churchyard wall there is a disc of gray-green lichen the size of a saucer. It has been
> growing there a millimeter a year, for longer than I have been alive.
>
> A lichen is not a plant but a partnership: a fungus, which builds the house, and an alga,
> which makes the food. Neither could survive on bare stone alone. Together they can live
> there for centuries, asking nothing but light and the occasional rain.
>
> For years I walked past the wall without looking. Now I stop. The lichen does not hurry, and
> it is not waiting for anything, and I am calmer for having stood beside it.

### B. A letter to Ruth (`letter.md`): clip III

The premise: Wren returns a borrowed copy of Gilbert White's *Natural History of Selborne*,
itself a book of letters, two years late, and confesses that she wrote in its margins. So it is
a letter about marginalia, edited in the margin. It is 126 words, 118 with the suggestions
accepted.

**At the start of clip III** (the agent's earlier pass, 2 suggestions):

```markdown
Dear Ruth,

I am returning your Gilbert White two years late{--, and with an apology that is long overdue--}{>>@claude: "Two years late" is apology enough; the real one comes next.<<}. I wrote in it. Not much, and in pencil, but I wrote in it.

It began with the swallows. White half believes they sleep the winter away somewhere near Selborne, and I could not let him go on thinking so. In the margin I wrote: they are in Africa, Gilbert. After that I could not stop. I agreed with him about earthworms, laughed with him at the tortoise, and underlined every sentence about rain.

You may want to rub the notes out, and I would understand. But read them first{~~, if you can, because~>:~~} they are the nearest I have come to talking with him.

With love, and the book,
Wren
```

**Clip III (asked and answered)** has three beats:

1. The cursor selects *they are in Africa, Gilbert*. Comment (`Ctrl+Alt+M` or the toolbar),
   type *Too cheeky for Ruth?*, Enter. The page writes
   `{==they are in Africa, Gilbert==}{>>@wren: Too cheeky for Ruth?<<}`.
2. Pause for about 1.5 s: the agent's turn. A file write appends the reply inside the same
   thread:
   `{>>@claude: Fond, not cheeky. It is the line she will remember; I would keep it.<<}`
3. Optional: Wren resolves the thread with `e`.

The reply makes no edit on purpose. The point of the clip is that the margin talks: the agent
can defend the writer's own line (RULES: "You do not have to edit to answer").

The facts are checked. White did half-believe that swallows wintered torpid near Selborne. He
praised earthworms, wrote fondly of the tortoise Timothy, and kept rain records. Swallows do
winter in Africa.

### C. "Dating Field Walls by Their Lichens" (`walls.tex` + `refs.bib`): clips IV and V

The premise is a short ecology paper by Wren Ashdown and Tomas Pell. It calibrates lichen
growth on dated headstones, which is a real method called lichenometry, and uses the result to
date field walls. The abstract is 116 words against a limit of 100. Wren's note asks for cuts
that keep every number, and the agent's five cuts are all wording.

Verified with `redline count`:

| Section | Original | Clean | Limit |
|---|---|---|---|
| Abstract | 116 | 95 | 100 |
| Introduction | 77 | 75 | 100 |
| Method | 45 | 45 | 100 |

The cuts arrive in this order: −6, −5, −3, −4, −3. The count runs **116 → 110 → 105 → 102 →
98 → 95** and crosses the limit on the fourth cut.

**`walls.tex`** (the state at the end of clip IV):

```latex
\documentclass{article}
\usepackage{amsmath}
\usepackage[round]{natbib}
% redline: limit=100 unit=words sections=h1

\title{Dating Field Walls by Their Lichens}
\author{Wren Ashdown \and Tomas Pell}
\date{}

\begin{document}
\maketitle

\begin{abstract}
{>>@wren: Over by 16. Cut, but keep every number.<<}{>>@claude: Five cuts, all wording; every number stays. 95 words with all five.<<}
Lichens grow slowly and {~~at fairly steady rates, and for this reason~>steadily, so~~}{>>@claude: -6 words<<} they have long been used {--by researchers in many fields --}as a way of estimating how long a stone surface has been exposed. {~~In this paper we~>We~~} present a new calibration for the map lichen \emph{Rhizocarpon geographicum}, {~~which we obtained by measuring~>from~~} the largest thallus on each of 212 dated headstones in 14 upland churchyards. We find that the diameter of the largest thallus increases linearly with the age of the stone, at {--a rate of --}0.47\,mm per year, and that the rate does not differ significantly between churchyards. We then use it to date three field walls for which no records survive.
\end{abstract}

\section{Introduction}

A lichen on a stone is a slow clock. Lichenometry reads it by the size of the largest thallus, given a growth curve calibrated on surfaces of known age \citep{hale2019}. Headstones suit the purpose: each carries its date. \citet{orme2021} found that growth on headstones stayed {--very --}steady over two decades of resurvey, which is {--exactly --}what a clock requires. We extend their calibration to upland churchyards (Section~\ref{sec:method}) and fit the simplest curve the data allow, Eq.~\eqref{eq:growth}.

\section{Method}\label{sec:method}

In each churchyard we measured the largest thallus on every legible headstone and fitted
\begin{equation}
  d(t) = r\,(t - t_0), \label{eq:growth}
\end{equation}
where $d$ is its diameter, $t$ the age of the stone, $r$ the rate of growth, and $t_0$ the years before the first lichen arrived.

\bibliographystyle{plainnat}
\bibliography{refs}
\end{document}
```

**At the start of clip IV**, the abstract has no markup except Wren's note
(`{>>@wren: Over by 16. Cut, but keep every number.<<}`), and the Budget panel reads
116 / 100 in red. Each of the agent's cuts then arrives as its own file write, in document
order. Claude's reply lands last, inside Wren's thread. In motion's last beat, Wren copies the
Abstract row: the clean text, ready for a submission form, as the README promises.

**`refs.bib`.** The authors and journals are invented. There are no DOIs, so nothing resolves
to a real paper.

```bibtex
@article{hale2019,
  author  = {Hale, Marian and Moss, Tobias},
  title   = {Growth curves for crustose lichens on dated stone},
  journal = {Annals of Applied Lichenology},
  year    = {2019},
  volume  = {12},
  pages   = {41--58},
}

@article{orme2021,
  author  = {Orme, Ruth and Varga, Ilona and Pell, Tomas},
  title   = {Twenty years of lichens on churchyard headstones: a resurvey},
  journal = {Journal of Slow Ecology},
  year    = {2021},
  volume  = {7},
  number  = {2},
  pages   = {113--129},
}
```

**Clip V (a citation, unfolded)**, following motion's storyboard:

1. Dwell on *Orme et al. (2021)*. The peek shows its `refs.bib` entry (Ruth Orme, Ilona
   Varga, Tomas Pell, *Twenty years of lichens on churchyard headstones*, 2021). The letter's
   Ruth surfaces here.
2. Dwell on *Eq. (1)*, and the peek shows the equation.
3. `Alt+2`: Split, with the .tex beside the page.

**The file for clip V:**

- All five abstract cuts accepted.
- **Wren's thread resolved** (removed), so the paper reads clean.
- The Introduction's two small deletions (`{--very --}`, `{--exactly --}`) **left pending**, so
  the frame shows that review works in a paper too.

The page then draws *1 Introduction*, *(Hale and Moss, 2019)*, *Orme et al. (2021)*,
*Section 2* and *Eq. (1)*.

---

## 5. SEO

| | |
|---|---|
| `<title>` (56 chars) | `redline: review your AI agent's edits as tracked changes` |
| meta description (148 chars) | `Review an AI agent's edits to markdown and LaTeX as tracked changes, live, on your machine. Accept, reject, reply. Works with Claude Code and Codex.` |
| `og:title` / `twitter:title` (40 chars) | `redline: your agent suggests, you decide` |
| `og:description` (154 chars) | `Claude Code, Codex or any agent writes suggestions into your file as CriticMarkup; redline shows them live as tracked changes to accept, reject or answer.` |
| `og:image` | 1200×630 PNG rendered from `og-draft.svg`, with `twitter:card` set to `summary_large_image` |
| `og:image:alt` | `redline. Your agent decides (struck out) suggests. You decide.` |
| social image text (7 words) | The lockup, then three lines: *Your agent* / *~~decides~~ suggests.* / *You decide.* Below them, `github.com/wangyz1999/redline`. In `og-draft.svg`, replace "writes" with "decides". |

**Keywords** (for headings, alt text, the README and GitHub topics; the meta keywords tag is
ignored by search engines):

1. review AI edits markdown
2. track changes Claude Code
3. CriticMarkup editor
4. CriticMarkup preview
5. accept reject AI suggestions
6. markdown tracked changes
7. LaTeX track changes
8. review Codex edits
9. suggesting mode markdown
10. reply to comments AI agent document
11. abstract word limit counter
12. plain text track changes

**Structure:**

- `<h1>` is the display tagline, with the lockup as a home link
  (`<a href="./" aria-label="redline">`) above it.
- The h1 begins with a visually hidden `redline: `, so the name is in the page's heading
  outline. The struck word is `<del aria-hidden="true">`.
- The section titles are `<h2>`.
- The plain description sits in the first `<p>`, as text, not inside the video.
- Add `<meta name="theme-color" content="#f5f0e6">`, which is the art's paper color.
- Add `<link rel="canonical">` pointing to the Pages URL and `<html lang="en">`.
- Add JSON-LD `SoftwareApplication` with name, description, `applicationCategory:
  DeveloperApplication`, `codeRepository`, and `license` once the LICENSE exists.
- Each video poster gets the alt text from section 7.

---

## 6. README

### The opening, in full

**Images.**

- **The mark** is the art's `mark-sprig.svg`, at `docs/mark.svg` (the one image file `main`
  gains besides the favicon). Change the path if it lands elsewhere.
- **The hero** is motion's README clip, clip I with its strip as an animated WebP. It is
  loaded from Pages by absolute URL, so `main` stays clean.

````markdown
<p align="center"><img src="docs/mark.svg" width="56" alt=""></p>

<h1 align="center">redline</h1>

<p align="center"><em>Your agent suggests. You decide.</em></p>

<p align="center">
  <a href="https://wangyz1999.github.io/redline/">Website</a> ·
  <a href="#install">Install</a> ·
  <a href="agent/RULES.md">Rules for agents</a> ·
  <a href="#commands">Commands</a>
</p>

<p align="center">
  <a href="https://wangyz1999.github.io/redline/"><img src="https://wangyz1999.github.io/redline/media/readme-first-pass.webp" width="860"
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
````

The example keeps `@human`, as `agent/RULES.md` does. It shows the three kinds of markup a
reader meets first: a replacement with its reason, a plain replacement, and a comment thread
the agent answers without editing. The current build-time example is equally correct; this one
simply matches the site.

### The rest, in this order

Keep every reference section. Tighten the prose without removing facts.

1. **Why it works this way.** Keep the four bullets as they are; they are already in the voice.
2. **Install.** Unchanged. Add a line for agents other than Claude Code: "Point them at
   `redline rules`."
3. **Use.** Open a file, the sentence to say to the agent, *In the page*, then the keys table.
   Make the bullet labels match the site's words: Review, Comment, Suggesting mode, Budget,
   History.
4. **Budgets.** Move this up from the end of *Use*: it is a headline feature. Say plainly that
   counts are of the clean text.
5. **LaTeX papers**, then **Other formats** (Typst, MDX, Quarto, R Markdown, plain text, Word),
   then **Blog posts**.
6. **The page and your agent.** Profiles, `redline ui`, hints and questions, extensions.
7. **Reviewing with others.** Keep *How it is reached* word for word: it is the security
   statement.
8. **Commands** (promote it to `##`), **Syntax**, **Develop**.
9. **License.** New. Add it once the LICENSE file exists.

---

## 7. Alt text and captions

The captions are visible, set beneath each plate, and are counted in the page total. The alt
text goes on the poster `<img>` and as the video's `aria-label`. It describes what happens, so
someone using reduced motion or a screen reader loses nothing.

| Plate | Caption | Alt text |
|---|---|---|
| I | I. First pass | A short essay on lichen in redline. In a terminal strip below, the writer asks: "suggest edits to lichen.md, following redline rules". As the agent edits the file, its nine suggestions appear on the page one by one, struck in red and written in green, and its edit lines scroll past in the strip. |
| II | II. Three kept, one refused | The cursor steps through the agent's suggestions with the keyboard. Three are accepted: the struck words vanish and the green text becomes ordinary text. A fourth, which would cut "and it is not waiting for anything", is rejected, and the sentence stays as written. |
| III | III. Asked and answered | In a letter to a friend, the writer selects "they are in Africa, Gilbert" and comments "Too cheeky for Ruth?". A moment later the agent's reply appears beneath it in the same thread: "Fond, not cheeky. It is the line she will remember; I would keep it." |
| IV | IV. 116 words to 95 | A LaTeX paper whose abstract is over its limit: the budget reads 116 of 100 words, in red. The agent's cuts arrive one at a time, and the count falls to 110, 105, 102, then 98, back under the limit, and finally 95. The writer then copies the abstract's clean text. |
| V | V. A citation, unfolded | The same paper drawn as it prints: a numbered introduction, author-year citations and a numbered equation. The cursor rests on "Orme et al. (2021)" and a card opens with the bibliography entry, then on "Eq. (1)" and the equation appears in a card. Last, the view splits to show the .tex source beside the page. |

---

## Notes for the art director and the motion designer (after the critique round)

- **One story.** The art gardens and the words edit, and they meet only on things that are true
  of both: the cut, the wren, the knothole note and the herbarium label. The copy's one
  gardening word is "cut". It never says grow, bloom, seed or prune.
- **The wren is the person**, Wren, who writes all three fixtures. Never let it stand for the
  agent.
- **Which art goes where**, following art.md §4 and the page's sections:

  | Section | Art |
  |---|---|
  | Hero | the ruled field |
  | I | the knothole |
  | II | pruning |
  | III | tendrils, with the bee as the comment highlight |
  | IV | the hedge |
  | V | the herbarium sheet ("Fig. 1") |
  | Install | the crozier, a beginning |
  | Closing | the dandelion, which goes with "Shared" |

- **Red and green carry meaning.** Red is what goes and green is what comes, in the art as on
  the page.
- **Avoid** tachometers and speed (the engine "redline") and maps with red-outlined districts
  (housing "redlining").
- **Logo.** I endorse the sprig and withdraw my caret idea: the sprig already makes the strike
  and the leaf one gesture.
- **Social image.** In `og-draft.svg`, strike *decides*, not *writes*, and end on *You decide.*
- **Motion facts:**
  - The budget falls as cuts *arrive*, because it counts the clean text. Rejecting a cut
    makes it rise.
  - Set *Your name* to `wren` (seed `ui/settings.json` with `author=wren`), or `@wren`
    renders as an agent.
  - The clip I strip text is fixed in §4. Its prompt is the page's install sentence.
  - The hero's struck word is drawn once and stays: there is no accept animation, so nothing
    shifts and reduced motion needs no special case.
