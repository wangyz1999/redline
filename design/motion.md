# redline: motion

One take, real UI, a quiet page. Nothing moves until the reader reaches it.

## 1. Scroll experience

No pinning, scroll-jacking, smooth-scroll library or parallax. The code is `src/scenes.ts` (about 150 lines, IntersectionObserver) plus CSS; with nothing to scrub or pin, a library adds only weight.

**Grid.** Scenes sit 18vh apart. Each scene is a title row (title, sentence and margin note), then the plate in its mat, then the plate caption ("Plate I. First pass", label style, left-aligned under the plate).
- **1280px and wider (1440 shown):**
  - Columns: `minmax(168px,1fr) minmax(0,1104px) minmax(168px,1fr)`, which gives 168 · 1104 · 168. Clips show at 0.92×.
  - Title row inside the middle column: `minmax(0,34em) 1fr minmax(240px,320px)`. The text is on the left; the note sits on the right, aligned with the plate's right edge and the title's first line.
  - Art goes in an outer column beside the lower third of the plate, alternating I right, II left, III right, and so on. It may bleed off the viewport and may overlap the mat by at most 14px, which is the mat's width. It never covers the video.
- **720–1279px (1024 shown):**
  - Columns `32px 1fr 32px` (plate 960px, 0.8×); title row `minmax(0,34em) minmax(200px,280px)`.
  - One art piece, at most 140px, sits at the plate's bottom-right corner: over the mat by at most 14px, and into the gap below. The caption keeps the bottom-left.
- **Below 720px (390 shown):**
  - One column with 16px gutters, in this order: title, sentence, note (indented 1.5em), then the full-bleed plate (mat included), the caption, and one art piece of at most 120px aligned right.
  - Margin II's keycaps sit inline.
- **The hero** shares the middle column. The headline sits left (14ch maximum). The art takes the right 45% and bleeds off the edge (40% at 720–1279px, below the headline under 720px). The hero ends at 70vh, so plate I shows on load.

**Hero line**, played once on `fonts.ready`:
- At 0.6s, a hand-drawn vermilion strike draws across "decides": dashoffset, 420ms, `cubic-bezier(0.65,0,0.35,1)`.
- At 1.1s, "suggests." writes in moss: `clip-path` from left to right, 560ms, ease-out. Its underline draws for 360ms after that.
- After a 900ms hold, the deletion is accepted: "decides" fades (200ms) and its inline width collapses to 0 (420ms).
- Only that line changes width. It is `aria-hidden`; a visually hidden h1 carries the final text.
- Under reduced motion, or wherever "decides suggests." would wrap (most phones), the page shows the final text from the start.

**Entry.** Each scene enters once, when its top crosses 80% of the viewport, and never reverses. All curves are `cubic-bezier(0.22,1,0.36,1)` unless noted.
- Change bar beside the title (3px, flat, the app's margin mark): `scaleY` 0→1, 520ms.
- Title row: fade in and rise 12px, 560ms.
- Plate and its caption: fade in and rise 20px, 720ms, starting 90ms after the title row.
- Mat border: draws on with dashoffset 1→0 on `pathLength="1"`, 900ms.
- Illustrations: draw on the same way, 1200ms, `cubic-bezier(0.65,0,0.35,1)`, 70ms stagger, 6 strokes at most. Fills follow after 300ms.

**Playback.**
- **Loading:** sources attach within 1.5 viewports. The poster is frame 0, so the start is seamless.
- **Play and pause:** play at an intersection ratio of 0.65 or more (plate I: 0.5) and pause below 0.35. Only the most visible plate plays, and every plate pauses when the tab is hidden.
- **End:** clips end on a 1.2s still. The start poster fades in over it (480ms, `cubic-bezier(0.45,0,0.55,1)`), the video seeks to 0, and the poster drops on `playing`. After 3 plays the plate rests on its last frame.
- **Leaving:** a plate that leaves the screen pauses where it is. Back within 20s, it resumes; later, it restarts.
- **Element:** `muted playsinline`, no native controls, no `loop`. A 36px paper button (bottom right; on hover, focus or pause) toggles playback, and a reader's pause sticks. Each video gets an `aria-label` and a one-sentence description.

**Reduced motion:** 160ms fades only; no draw-on, autoplay or loop. The poster is the key frame, with a "Play · 10 s" button.

**Data saver:** posters only; load on click.

**Mobile** (under 720px): `<source media>` serves 960×600 files at 30fps, and each clip plays at most twice. An expand button goes fullscreen (`webkitEnterFullscreen()` on iOS) for reading in landscape. The art director's 4:5 crop suits only plate V; the rest act in the side panel.

## 2. Storyboards

The documents are from `words.md` §4.

Every clip: 1200×750, light theme, Document view, Editing mode, left panel closed, Review tab unless noted. The cursor starts at P (1010, 700) and is back there for the last 0.6s, hiding the loop seam. Times in seconds.

**I. First pass, 10s.** The frame is 1200×862: the app above a 112px terminal strip. `lichen.md` before the pass, with an empty feed.
- 0.4–2.0: Wren types `suggest edits to lichen.md, following redline rules` into the strip, then Enter.
- 2.6–7.0: nine writes (#0–#8), 0.55s apart (seeded ±0.12s). For each:
  - a strip line appears, e.g. `edit lichen.md …{~~very slowly since time immemorial~>a millimeter a year, …~~}`;
  - 150ms later the file is written;
  - the mark pulses, a card slides in, and the single toast's count updates in place (the lead's fix).
- No cursor. The end frame is clip II's start.

**II. Three kept, one refused, 9s.** `lichen.md` after the pass. Editor blurred, no mouse.
- 0.8: `j`.
- 1.6, 2.3, 3.0: `a` three times (opener, millimeter, partnership).
- 3.9, 4.4, 4.9, 5.4: `j` four times, to #7.
- 6.6: `r`; "not waiting" stands.

**III. Asked and answered, 11s.** `letter.md`.
- 0.5–1.8: the I-beam moves to "they are in Africa, Gilbert" and drag-selects it.
- 2.5: clicks the selection bubble's Comment (`[aria-label=Selection] >> text=Comment`).
- 2.7–4.6: types "Too cheeky for Ruth?", then Enter. The @wren card slides in.
- 6.3: the harness appends Claude's reply into the thread, and a toast appears.
- 7.2: the cursor rests near the reply.
- Hold to 11.0. The clip ends on the answer; no resolve.

**IV. 116 words to 95, 12s.** `walls.tex` with only Wren's note. Budget tab open, Abstract at 116/100 in red.
- 1.0–6.6: five cut writes, 1.1s apart. The count runs 110, 105, 102, 98, 95, and the bar turns green on the fourth.
- 7.6: Claude's reply lands.
- 9.4: hover the Abstract row and click `[aria-label="Copy Abstract"]`. "Copied" replaces the agent toast.

**V. A citation, unfolded, 11s.** `walls.tex` with the cuts accepted, both panels closed.
- Before frame 0: set `.cm-scroller.scrollTop` so the Introduction is in view.
- 0.6: dwell on "Orme et al. (2021)"; `.rl-peek` shows the entry.
- 3.2: dwell on "Eq. (1)"; the peek shows the equation.
- 5.6: keycap `Alt` `2`: Split, with the .tex beside the page as it prints.

## 3. Recording spec

**Environment.**
- Playwright headless shell, `deviceScaleFactor: 2`: 2400×1500 PNGs at 60fps.
- Light color scheme, `reducedMotion: "no-preference"`, timezone UTC.
- Width must be at least 1200; below that the panels become overlays (`App.tsx`).

**Fresh state per clip.** Each clip gets its own `REDLINE_HOME`, copied from `record/seed-home/`:
- `ui/settings.json`, values set `by: "user"`: theme, `tips.enabled=false`, `author=wren`, mode, panels.
- Fallback only, until the lead's fix is in `main` (agent-write toasts replace each other): a `user.css` with `.rl-toast:not(:last-child){display:none}`.
- Documents go in `/home/wren/essays/`: the empty feed prints the absolute path.

**Capture: deterministic stepped frames.**
- Not screencast (CSS pixels only), `recordVideo` (soft, variable-rate) or `setPlaybackRate` (JS timers keep running).
- Before `goto`, call `page.clock.install({time: Date.now()})` to fake timers, requestAnimationFrame and Date.
- An init script:
  - pauses each new entry in `document.getAnimations()` and sets `currentTime = t − birth` every frame;
  - replaces the feed's smooth `scrollIntoView` with a 360ms requestAnimationFrame ease.
- Per frame:
  1. send the input;
  2. `clock.runFor(17|17|16)`;
  3. wait for in-flight fetches;
  4. seek the animations;
  5. `screenshot({animations:"allow", caret:"initial"})`.
- About 190ms per frame. The implementation is `record/`.
- Agent writes: pause stepping, write atomically (tmp + rename), and wait in real time for the page to change.
- Write the markup by hand; `redline suggest FILE REVISED` fragments reorderings.
- The strip is `record/strip.html` on the same clock (JetBrains Mono 13/20 on ink), stacked under the app with ffmpeg `vstack`.

**Encoding.**
- **H.264, 1920×1200:** `scale=1920:1200:flags=lanczos,format=yuv420p -c:v libx264 -preset veryslow -tune animation -crf 20 -level 5.0 -movflags +faststart -an`, 1.8 MB or less.
- **AV1 WebM:** `libsvtav1 -preset 4 -crf 38`, 0.9 MB or less.
- **Mobile, 960×600 at 30fps:** 450 KB or less.
- **Posters:** start and key frames, `cwebp -q 80`.
- **README hero:** clip I at 1000×625 and 20fps, through `img2webp -lossy -q 70 -d 50`, 4 MB or less.

**Cursor.**
- **Injection:** `addInitScript` appends `#__rec` (`position:fixed; pointer-events:none; z-index:2147483647`) to `document.documentElement`, outside React's root.
  - It and `page.mouse` share one point per frame, so hover, selection and clicks are real. Await `fonts.ready`; discard 1s of warm-up.
- **Look:** the art director's 22px arrow, ink `#24211c` with a 1.5px `#fbfaf7` outline; a 2px ink I-beam where the computed `cursor` is `text`; never a hand.
- **Motion:**
  - Bézier paths bowed 6–10%, with minimum-jerk timing (`10u³−15u⁴+6u⁵`).
  - T = clamp(280 + 0.75·d, 320, 1100) ms, about 600–1200 px/s.
  - Moves over 240px overshoot by up to 6px and settle in 140ms.
  - Drags run at 260 px/s.
- **Click:**
  - Dwell 180–260ms; 650ms when a tooltip should teach a key.
  - 80ms press, with the arrow scaled to 0.9.
  - An open ink ring at the tip, never red: 1.5px with a 30° gap. It grows 0→20px in 220ms, `cubic-bezier(0.2,0.8,0.3,1)`, and its opacity goes .45→0 over 320ms.
- **Keycaps** (shortcuts only; the same component as margin II's keycaps on the page): bottom left, 20px in; 30px tall, paper fill, 1.25px ink border, 3px bottom edge, radius 7, JetBrains Mono 600 13px. Rise in 140ms, sink 1px on press, fade 650ms after the last key.
- **Typing:** 105 ± 35ms per character, +90ms per word, +260ms after punctuation, no typos. Strip lines take 4 frames.
- **Determinism:** all jitter comes from a seeded PRNG, so re-renders are identical.

## 4. Risks

- **State bleed:** mode, view, hints and tips persist in `REDLINE_HOME`, so use a fresh home per take.
- **Review keys** go into the text if the editor has focus, so blur it first. Until the lead's fix lands, they are also ignored while a toast is up.
- **Plain text** written outside markup raises "Edited outside suggestions".
- **A `{>>…<<}`** separated from its suggestion by punctuation becomes a "General comment" card.
- **Toasts** vanish abruptly 7s after the last update, so let them outlive the clip.
- **`j` and accept** re-center the document instantly. That is real, so keep it and add no scrolling of our own.
- **4:2:0 chroma** can fringe the red strikes: downscale from 2x with lanczos and check a frame at 100%.
- **Hover bars:** a path across a suggestion pops its hover bar, so route moves through whitespace.
