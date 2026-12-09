# redline: motion, part 2 (clips VI and VII)

Fixtures from `words-2.md` §1; tested, shots in `/tmp/rlbrand/motion/shots/` (`A4-*`, `B4-*`).

## 1. Storyboards

As motion.md §2: P is (1010, 700), times in seconds, cursor back at P for the last 0.6s.

**VI. Larger type, on request, 12s.** 1200×862, the app above a 112px strip, as I. `lichen.md` as clip II leaves it, both panels open.
- 0.4–2.2: Wren types the request; 2.6: `context` (settings line only).
- 3.4: `ui set`. 150ms later the page cuts: panels gone, EB Garamond 20, centered. The toast rises at (380, 640), 440×94.
- 3.7–4.3: five output lines, 120ms apart.
- 5.4: `ask`; the chip pops in at (864, 100) with **Dark** and **Keep light**.
- 6.0–7.4: the cursor curves from P to Keep light (988, 164) and clicks; the chip goes, the theme stays.
- 8.0: the closing line. 9.0–10.4: the cursor rests just short of Undo.
- End frame: the calm page, the toast, no chip.

**VII. One file, four hands, 14s.** Wren's window above a strip labeled `elsewhere`, 1200×862. `walls.tex` at clip V's start, `review.authors` on, avatars R and T present.
- 0.6–1.8: Ruth's tinted selection grows over "each carries its date", with her named caret.
- 2.3: her highlight and card land, with the toast "@ruth updated the file".
- 3.0–7.0: Tomas's sentence lands word by word at the end of the Method, underlined in his color ("Who wrote it").
- 4.4–5.2: Wren clicks the "very" card's Accept (896, 470) mid-sentence; both stand (merged cleanly in my test). The merge, shown, not told.
- 7.6: Tomas's reply lands under Ruth's note.
- 8.2–9.4: codex's commands in the strip; 9.6: its suggestion and card land, C joins the bar.
- 10.4–14: back to P, hold. End: three avatars, the answered thread, both hands in the Method.

## 2. Framing VII: Wren's window and a strip

- **Two 960 panes** show at 0.57× (text ≈10 px), and below 1200px the review panel hides.
- **Picture-in-picture** is illegible and repeats presence.
- **Window and strip** keeps I and VI's geometry at 0.92×. Presence already draws the others in her window; that is the claim, their work arrives in your file. Only codex has no page, so it gets the strip.

## 3. For the recording engineer

- **Agent calls.** Delete `REDLINE_AGENT` from the env (`lib/app.mjs` sets `""`, which fails: "--as is a name") and pass `--as claude` / `--as codex`.
- **VI seed.** Seed PERSON without `panel.*.open`: if they are set `--as user`, the agent's whole `ui set` is refused and nothing changes. Unset, the output matches words-2. The real `settings` line also lists `mode` and `tips.enabled`.
- **VI selectors.** `.rl-toast button:has-text('Undo')` and `.rl-chip.rl-pop button:has-text('Keep light')`.
- **VII setup.**
  - Run `redline share walls.tex --host 127.0.0.1 --port <port+1>`.
  - Run `redline invite walls.tex NAME --role R [--agent] --json`. It returns `link`, or `url` and `token` for an agent.
  - Invite every take: a link works once per browser context.
  - codex runs `redline suggest - --quote … --with … --note … --as codex` with `REDLINE_URL`, `REDLINE_TOKEN` and its own `REDLINE_HOME`.
- **Guests.** Two unrecorded Playwright contexts.
  - Ruth drag-selects, presses `Control+Alt+m`, types, then Enter.
  - Tomas clicks after "first lichen arrived.", presses `End`, then types.
  - Tomas replies via `button:has-text('Reply')` (untested).
- **Live typing.** Guest saves wait 400ms after the last key, presence 300ms, so at real speed Wren gets the sentence at once. Install `page.clock` on Tomas's page and `runFor(420)` per word; on Wren's page wait for the word before stepping.
- **Scroll.** The Introduction's first line at y≈112 keeps the Method's end above the toast.
- **Caret names.** Hover-only; use `.cm-peer-name{opacity:1}` in `user.css`, or show it while active (product).
- **Who wrote it.** Seed it; harness-written text stays unmarked.

## 4. What looks wrong on camera

1. **Tomas's edits look external.** His plain edits (edit role) count as made outside redline. Wren gets the "Edited outside suggestions" banner, which pushes the page down 41px, and the toast "The file changed on disk", which never names @tomas. Fix in the product: attribute guest saves and skip the banner. The fallback, Tomas typing in Suggesting mode, loses the edit role.
2. **Robot icon for people.** Every remote toast carries it (`tone: "agent"` in `App.tsx`).
3. **Two colors per person.** Presence hashes a color from the name, and the card badges use another: Ruth is green in the bar and blue on her card. Ruth and Tomas are also both greens.
4. **Truncated filename.** Wren's filename collapses to "w…" once three avatars join, next to the Paper chip and the PDF tab. The fix is a minimum width for the name. The fallback is `user.css` hiding `.rl-profile-chip`.
5. **Raw font id.** VI's toast says `eb-garamond`, not "EB Garamond".
6. **The reflow is a cut.** Keep it that way.
7. **`lichen-after.md` is undecided.** It still has nine open suggestions.
8. **codex's section.** Its presence tooltip says "Document" where its card says "Method".
