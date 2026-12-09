# redline: words, part 2 (plates VI and VII)

This file adds two plates to `words.md` and does not replace it. Every command, output line
and role rule below was checked against the built CLI or the source:

- `src/cli/ui.ts`, `src/server/ui.ts` (refusals, toasts)
- `src/core/collab.ts` (`writeRefusal`), `src/cli/collab.ts`
- `src/server/presence.ts`, `src/app/lib/settings.ts`

The outputs marked "real" were printed by the CLI in a scratch `REDLINE_HOME`.

---

## 1. Fixtures (for the motion designer, first)

### A. Plate VI, "Say how you read": the agent sets the page

**Premise.** Wren has the lichen essay open: `lichen.md`, the state after clip II with its
decisions made. She asks claude for a calmer page to read it in. Claude reads `context`, which
says the theme is Wren's own choice. So it changes the type and the panels, leaves the theme
alone, and asks about the theme instead of setting it.

**Seed.** Motion's `seed-home` already has the right values, all with `"by": "user"`:
`theme=light`, `author=wren`, both panels open, and the default reading font,
`source-serif-4`. The page must be open, so the CLI prints "the page follows now".

**The terminal strip** (14 lines; the output lines are real, indented 4):

````text
> make lichen.md calmer to read: larger type, no panels
  $ redline context lichen.md --as claude
    settings  author=wren (global, the person's 8 d ago); theme=light (global, the person's 8 d ago)
  $ redline ui set reading.font=eb-garamond reading.size=20 panel.left.open=false panel.right.open=false
    reading.font: source-serif-4 -> eb-garamond  (global)
    reading.size: (unset) -> 20  (global)
    panel.left.open: (unset) -> off  (global)
    panel.right.open: (unset) -> off  (global)
    the page follows now
  $ redline ask "Dark theme for evening reading?" --choice "Dark=set theme=dark" --choice "Keep light" --default "Keep light"
    question …: unanswered by …, "Keep light" stands; `redline context FILE` shows the answer
  EB Garamond at 20, both panels closed. The theme is yours, so I asked.
````

The `context` output also has lines for review, config, profile and page. Show only the
`settings` line, which is the one that matters.

**On screen, in order:**

1. **The page closes both panels and resets the essay** in EB Garamond at 20px, centered and
   wider. This is the visual beat.
2. **The agent's toast, with Undo.** The real text is
   `@claude changed Reading font to eb-garamond, Text size to 20, Left panel to off, Right panel to off`
   (`settings.ts`, `announce`). Note that the font shows as its id, `eb-garamond`, not as a
   display name.
3. **The question chip** in the document's corner: *Dark theme for evening reading?* with the
   buttons **Dark** and **Keep light**.
4. **Wren clicks Keep light.** The chip goes. Optionally, she then hovers Undo without
   clicking it.

**What the clip must not show:** the agent setting the theme. If it tried, `ui set theme=dark`
would print `redline: the person set theme; change it only when they ask (--force)`, which is
real and true. But a well-behaved agent reads `context` first and never tries, so the strip
shows the asking.

**Alternative to the question:** a hint, at most one per turn.
`redline hint "Ctrl+. brings the review back."` It is useful once the panels are closed.

### B. Plate VII, "Other hands": a shared document

**Premise.** Wren shares the paper (`walls.tex`, the state at the start of clip V: abstract cut,
thread resolved, the two Introduction deletions still pending). She shares it with her coauthor
Tomas, her friend Ruth (the lichenologist the paper cites) and Tomas's agent codex on Tomas's
machine. Ruth asks a question, Tomas answers it in the text, and codex suggests a fix from
elsewhere. The clip is Wren's view, on her machine.

**Who and roles.** These are Wren's setup commands. They don't appear in the clip; they are
here so the setup is true.

```bash
redline share walls.tex                                  # prints the plain-HTTP warning too
redline invite walls.tex tomas --role edit
redline invite walls.tex ruth --role comment
redline invite walls.tex codex --role suggest --agent    # prints REDLINE_URL and REDLINE_TOKEN
```

| Who | Role | How | What the role allows (`writeRefusal`) |
|---|---|---|---|
| @wren | owner (host) | her own page | everything, including the settings line |
| @tomas | edit | browser, invitation link | edits text directly, accepts, rejects; not the settings line |
| @ruth | comment | browser, invitation link | comments and replies only |
| @codex | suggest, agent | `REDLINE_URL`/`REDLINE_TOKEN` on Tomas's machine | suggestions and comments signed @codex; no direct edits |

**The edits, in order.** Each one was verified as allowed for its role, and the same change was
checked as refused for the wrong role.

1. **Ruth comments** on the Introduction. The comment lands in Wren's view, and Ruth's
   presence shows her in the Introduction.
   `Headstones suit the purpose: {==each carries its date==}{>>@ruth: Which date, when a stone names several burials?<<}.`
2. **Tomas types** at the end of the Method, in Editing mode, as plain text (his role is edit):
   `… and $t_0$ the years before the first lichen arrived. Where a stone names several burials, we took the earliest date.`
   His caret is visible at the Method while he types. Wren, meanwhile, is in the Introduction,
   and the two edits are merged. He then replies under Ruth's note:
   `{>>@ruth: Which date, when a stone names several burials?<<}{>>@tomas: The earliest. Added to the Method.<<}`
3. **codex suggests**, from elsewhere:
   `on {~~every legible headstone~>every legible sandstone or granite headstone~~}{>>@codex: R. geographicum grows on acid stone, not limestone; say which.<<} and fitted`
   This is exactly what `redline suggest` writes, so it is safe to show in a strip. codex's dot
   joins the presence row; agents stay listed for 2 minutes after they act.

**Optional strip** (Tomas's terminal, with his agent; label it "elsewhere"):

````text
> Wren invited you to walls.tex; suggest one fix to the Method
  $ redline context -
  $ redline suggest - --quote "every legible headstone" --with "every legible sandstone or granite headstone" --note "R. geographicum grows on acid stone, not limestone; say which."
    suggested at "every legible headstone" …
  1 suggestion in the Method, signed @codex.
````

`-` stands for the shared document: `REDLINE_URL` and `REDLINE_TOKEN` are set from Wren's
invitation, and are never shown.

**The final state of the Method** has 59 words clean, under its 100-word limit:

```latex
In each churchyard we measured the largest thallus on {~~every legible headstone~>every legible sandstone or granite headstone~~}{>>@codex: R. geographicum grows on acid stone, not limestone; say which.<<} and fitted
\begin{equation}
  d(t) = r\,(t - t_0), \label{eq:growth}
\end{equation}
where $d$ is its diameter, $t$ the age of the stone, $r$ the rate of growth, and $t_0$ the years before the first lichen arrived. Where a stone names several burials, we took the earliest date.
```

**Recording notes:**

- **Three sources.** Drive Ruth and Tomas from two more Playwright contexts that joined
  through their invitation links. Drive codex with the CLI, using the agent's URL and token.
- **"Who wrote it"** (Settings → Review) would make a fourth beat, with Tomas's sentence
  marked as his. Test it first: text written outside redline shows as *unknown*, so the
  harness-written base may come out unknown rather than Wren's. If that looks wrong, leave the
  beat out.
- **Only the owner changes the settings line** (`% redline: limit=100 …`). Don't let Tomas
  touch it.

---

## 2. Placement and copy

**Keep I–V as they are and add VI and VII after V.** No reorder: the sequence widens from the
text (I–V) to the page (VI) to other people (VII), then Install and the closing. No file or
title in I–V changes.

### VI. Say how you read (clip VI)

> Ask your agent for larger type or no panels; it sets the page, with Undo, and leaves your
> choices alone.

*Aside:* `redline ui set reading.size=20`
*Caption:* VI. Larger type, on request
*Alternate title:* The page, on request

### VII. Other hands (clip VII)

> Invite people and agents to view, comment, suggest or edit. Edits made at once, in different
> places, are merged.

*Aside:* On networks you trust, or behind your own HTTPS.
*Caption:* VII. One file, four hands

**Notes on these choices:**

- **"Hands".** It is the manuscript scholar's word for different writers on one page, and
  "Who wrote it" marks exactly that.
- **The aside** says what the product itself prints on `redline share` ("share on a network you
  trust, or put HTTPS in front"). It promises nothing more. Don't write "secure" or "private"
  anywhere: the guest port is plain HTTP.
- **"Edits made at once, in different places, are merged"** is limited on purpose. An edit
  that clashes asks which to keep, so we don't claim that everything merges.
- **Four hands** are Wren, Tomas, Ruth and codex.

### One change to `words.md` (the closing)

Sharing now has its own plate, so drop the closing's second sentence. The closing body becomes:

> Your document stays a file on your machine, every version kept.

### Word count

| | Words |
|---|---|
| `words.md` page | 241 |
| VI: title 4, body 20, aside 4, caption 4 | +32 |
| VII: title 2, body 19, aside 9, caption 4 | +34 |
| The closing loses "Shared, it opens only to those you invite." | −8 |
| **Total** | **299** |

As before, install commands and plate numerals are not counted.

### Art (for the art director)

art.md's two unused pieces fit the new plates exactly:

- **VI: the crozier**, a fern unfurling. The page opens into the shape you asked for.
- **VII: the dandelion**, seeds drifting to others. Earlier I gave the dandelion to the
  closing; move it here.

Install and the closing then have no art. The hero's wren could return small at the
sign-off.

---

## 3. Alt text and captions

| Plate | Caption | Alt text |
|---|---|---|
| VI | VI. Larger type, on request | The lichen essay in redline. In a terminal strip below, the writer asks: "make lichen.md calmer to read: larger type, no panels". The agent's commands appear. Both side panels close and the essay resets in larger EB Garamond, with a note naming the agent's changes and an Undo button. A question follows in the corner, "Dark theme for evening reading?", with buttons Dark and Keep light; the writer chooses Keep light. |
| VII | VII. One file, four hands | The lichen paper, shared. Avatars for Tomas, Ruth and the agent codex sit in the top bar. Ruth highlights "each carries its date" and asks which date counts when a stone names several burials. Meanwhile Tomas, on his own machine, types the answer into the Method, and both edits land. From elsewhere, codex suggests naming the stone: sandstone or granite. |
