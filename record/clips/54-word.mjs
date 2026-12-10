// Montage V, Word: survey.docx reviewed through its markdown view (Title, headings, bold, a
// footnote and a picture kept as locked chips, a table), the agent's suggestions in the working copy. Wren
// accepts one, then Apply to Word writes the accepted text into the .docx, styles kept.
import path from "node:path";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { session } from "../lib/session.mjs";
import { at, P, MARKS, FRAME, cardButton, expectClean, scrollToLine } from "../lib/formats.mjs";
import { surveyDocx } from "../fixtures/formats-docx.mjs";

/** Where the server keeps the markdown view of a Word file (server/docx.ts, workPath). */
function workPath(home, file) {
  const key = createHash("sha1").update(path.resolve(file)).digest("hex").slice(0, 12);
  return path.join(home, "work", `${path.basename(file, path.extname(file))}-${key}`, `${path.basename(file)}.md`);
}

/** The agent's pass over the view: one replacement in the Summary, one deletion in the list. */
const PASS = [
  ["but their lichens keep a record.", "but their lichens {~~keep a record~>do~~}{>>@claude: The next sentence says how.<<}."],
  ["Record the capstones carefully before", "Record the capstones {--carefully --}{>>@claude: Recording is careful work already.<<}before"],
];

export default {
  n: 54,
  ...FRAME,
  duration: 5000,
  key: 3600, // applied: the toast, the .docx with the accepted text
  endStill: 1200,
  caption: "Word",
  alt: "A Word survey report, reviewed through its text: a title, headings, bold, a table, and its picture and footnote kept as locked chips, with the agent's two suggestions. The writer accepts \"do\", then clicks Apply to Word, and a note confirms one paragraph applied to the .docx.",
  async record(env) {
    const file = at("report", "survey.docx");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, surveyDocx({ photo: true }));
    const s = await session(env, 54, {
      files: {},
      open: file,
      ready: () => !!document.querySelector("[aria-label='Word file']") && !!document.querySelector(".cm-content .cm-lp-table"),
    });
    const { stage, close } = s;
    const page = stage.page;
    try {
      // before frame 0: the agent's suggestions land in the working copy (the Review tab is up,
      // so no toast), and the marks settle: their pulse (2 × 1.4 s) and the cards' fresh state
      // (4 s) are over before the take
      const work = workPath(s.home, file);
      let view = readFileSync(work, "utf8");
      for (const [a, b] of PASS) {
        if (!view.includes(a)) throw new Error(`the view of survey.docx has no "${a}":\n${view}`);
        view = view.replace(a, b);
      }
      await stage.agentWrite(work, view, () => document.querySelectorAll("[data-card]").length === 2);
      for (let i = 0; i < 260; i++) await stage.tick();
      await page.evaluate(() => document.activeElement?.blur?.());
      // the title near the top, so the picture under Findings and the whole table fit below
      await scrollToLine(stage, "^Field walls of Low Pasture$", 16);
      await expectClean(stage);
      await stage.place(...P);

      // 0.4: Accept on the Summary's suggestion; Apply to Word lights up. A button's tooltip
      // shows after 450 ms under the pointer: arrive without overshoot and press soon.
      await stage.until(400);
      const accept = await cardButton(stage, "keep a record", "Accept");
      await stage.moveTo(...accept, { duration: 620, overshoot: false, avoid: MARKS });
      await stage.expectAt(accept, "[data-card] button");
      await stage.click({ dwell: 120 });
      await stage.framesUntil(() => document.querySelectorAll("[data-card]").length === 1, 30);
      await stage.framesUntil(() => document.querySelector("[aria-label='Word file'] button.is-primary")?.textContent.includes("Apply to Word"), 30);

      // Apply to Word, in the bar above the text
      const apply = await stage.box("[aria-label='Word file'] button:has-text('Apply to Word')");
      const on = [Math.round(apply.x + apply.width * 0.55), Math.round(apply.y + apply.height / 2)];
      await stage.moveTo(...on, { duration: 760, overshoot: false, avoid: MARKS });
      await stage.click({ dwell: 120 });
      // back to rest at once (the button redraws under a resting pointer, and has a tooltip);
      // the toast says what went in
      await stage.moveTo(...P, { duration: 700, overshoot: false, avoid: MARKS });
      await stage.framesUntil(() => [...document.querySelectorAll(".rl-toast")].some((t) => /Applied to survey\.docx/.test(t.textContent)), 40);
      await stage.until(this.duration);
      const toasts = await page.evaluate(() => [...document.querySelectorAll(".rl-toast")].map((t) => t.textContent));
      if (toasts.length !== 1) throw new Error(`toasts at the end: ${JSON.stringify(toasts)}`);
      return await close();
    } catch (e) {
      await close().catch(() => {});
      throw e;
    }
  },
};
