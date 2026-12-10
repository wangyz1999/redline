// Montage V, Typst: notes.typ drawn as it reads: its `// redline:` settings as a chip, the setup
// folded away, headings numbered from its #set rule, emphasis and strong, a list, a figure with
// its number. Wren accepts the first suggestion; then the agent's next one lands in the text
// while she has the review open (so no toast: the card and the mark show it).
import { readFileSync } from "node:fs";
import { session, fixture } from "../lib/session.mjs";
import { at, P, MARKS, FRAME, cardButton, expectClean, scrollToLine } from "../lib/formats.mjs";

/** The agent's next pass: one deletion in the Discussion's paragraph (its line has room for the mark). */
const NEXT = ["widens by a steady ", "widens by {--a steady --}{>>@claude: A rate a year is steady already.<<}"];

export default {
  n: 53,
  ...FRAME,
  duration: 4600,
  key: 3400, // "predates" accepted, the agent's next suggestion in (between the pulses of its mark)
  endStill: 0,
  caption: "Typst",
  alt: 'Typst field notes drawn as a finished page: the word limit from the file\'s settings comment as a chip, numbered headings, italic and bold, a list and a numbered figure of a map lichen. The writer accepts the agent\'s "predates", and the agent\'s next suggestion, to strike "a steady", lands in the text with its card.',
  async record(env) {
    const file = at("notes", "notes.typ");
    const { stage, close } = await session(env, 53, {
      files: { [file]: fixture("formats-field-notes.typ"), [at("notes", "thallus.svg")]: fixture("formats-thallus.svg") },
      open: file,
      ready: () =>
        document.querySelectorAll("[data-card]").length === 2 &&
        !!document.querySelector(".cm-content .cm-lp-preamble") &&
        document.querySelectorAll(".cm-content .cm-lp-secnum").length >= 3 &&
        [...document.querySelectorAll(".cm-content .cm-lp-typfig img")].some((i) => i.complete && i.naturalWidth > 0),
    });
    const page = stage.page;
    await page.evaluate(() => document.activeElement?.blur?.());
    // the settings chip at the top, so the figure and its caption fit below the list
    await scrollToLine(stage, "^Limit 150 words", 8);
    await expectClean(stage);
    await stage.place(...P);

    // 0.4: Accept on the first card ("is older than" → "predates"), and away at once (the next
    // card slides up under the pointer, and its buttons have tooltips)
    await stage.until(400);
    const accept = await cardButton(stage, "is older than", "Accept");
    await stage.moveTo(...accept, { duration: 640, overshoot: false, avoid: MARKS });
    await stage.expectAt(accept, "[data-card] button");
    await stage.click({ dwell: 120 });
    await stage.moveTo(...P, { duration: 700, overshoot: false, avoid: MARKS });
    await stage.framesUntil(() => document.querySelectorAll("[data-card]").length === 1, 30);

    // 2.2: the agent's next suggestion lands in the file on disk (after the accept was saved)
    await stage.until(2200);
    const now = readFileSync(file, "utf8");
    if (now.includes("is older than") || !now.includes("predates")) throw new Error(`the accept was not saved:\n${now}`);
    if (!now.includes(NEXT[0])) throw new Error(`notes.typ has no "${NEXT[0]}"`);
    await stage.agentWrite(file, now.replace(NEXT[0], NEXT[1]), () => [...document.querySelectorAll("[data-card]")].some((c) => c.textContent.includes("steady already")));
    await stage.until(this.duration);
    const toasts = await page.evaluate(() => [...document.querySelectorAll(".rl-toast")].filter((t) => t.getClientRects().length).map((t) => t.textContent));
    if (toasts.length) throw new Error(`toasts in the Typst shot: ${JSON.stringify(toasts)}`);
    return close();
  },
};
