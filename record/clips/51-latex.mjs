// Montage V, LaTeX: walls.tex as it prints, numbered sections, a numbered equation and a
// booktabs table, with the agent's suggestions in the .tex. The cursor rests on a citation
// (its refs.bib entry opens), then clicks it: the \citet source shows where the caret is.
import path from "node:path";
import { session, fixture } from "../lib/session.mjs";
import { at, P, MARKS, FRAME, scrollToLine, docHas, expectClean } from "../lib/formats.mjs";

const CITE = "Hale and Moss (2019)";

export default {
  n: 51,
  ...FRAME,
  duration: 4800,
  key: 2500, // the citation's entry open over the page
  endStill: 0,
  caption: "LaTeX",
  alt: "A LaTeX paper drawn as it prints: numbered sections, a numbered equation and a ruled table, with the agent's suggestions in red and green. The cursor rests on the citation \"Hale and Moss (2019)\" and a card opens with its bibliography entry; a click on it shows its source, \\citet{hale2019}, in its place.",
  async record(env) {
    const file = at("paper", "walls.tex");
    const { stage, close } = await session(env, 51, {
      files: { [file]: fixture("formats-walls.tex"), [at("paper", "refs.bib")]: fixture("refs.bib") },
      open: file,
      ready: () => document.querySelectorAll("[data-card]").length === 2 && [...document.querySelectorAll(".cm-content")].some((c) => c.textContent.includes("Hale and Moss (2019)")),
    });
    const page = stage.page;
    await page.evaluate(() => document.activeElement?.blur?.());
    // before frame 0: the Method at the top, the Results table below it
    await scrollToLine(stage, "^\\s*\\d+\\s*Method", 18);
    await expectClean(stage);
    await stage.place(...P);

    // 0.4: to the citation; its card shows the refs.bib entry
    await stage.until(400);
    const cite = await stage.textRect(CITE);
    const on = [cite.x + cite.w * 0.42, cite.y + cite.h * 0.55];
    await stage.moveTo(...on, { avoid: MARKS });
    await stage.framesUntil(() => !!document.querySelector(".rl-peek"), 60);

    // 3.0: a click on it: the caret goes in, and the citation reads as its source
    await stage.until(2950);
    await stage.click({ dwell: 200 });
    await stage.framesUntil(docHas, 20, "\\citet{hale2019}");
    await stage.framesUntil(() => !document.querySelector(".rl-peek"), 20);

    // 3.5: back to rest, off the source; it stays where the caret is
    await stage.until(3500);
    await stage.moveTo(...P, { duration: 650, avoid: MARKS });
    await stage.until(this.duration);
    return close();
  },
};
