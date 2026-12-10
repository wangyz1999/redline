// Montage IV, shot 2. Application: a grant form, 600 characters a question, line breaks counted
// as two (the chip reads Form). One answer is 80 over; the agent's three cuts land while the
// person watches the review (the outline counts each question), and it comes back within its
// limit. Then the Budget tab, and Copy puts the clean answer on the clipboard for the web form.
import path from "node:path";
import { session, fixture, DOCS } from "../lib/session.mjs";
import { P, MARKS } from "../lib/uses.mjs";

const Q = "Why does it matter?";
// the agent's cuts, in the order it writes them: [what it finds, what it writes]
const CUTS = [
  ["and the least well dated of them all.", "and the least {~~well dated of them all~>dated~~}."],
  ["nobody can say with any confidence which", "nobody can say{-- with any confidence--} which"],
  [
    "In the uplands, where very few written records of the walls have survived to the present day, nobody",
    "{~~In the uplands, where very few written records of the walls have survived to the present day,~>With few records,~~} nobody",
  ],
];
// the question's count (CRLF) before and after each cut
const COUNTS = [680, 663, 643, 567];
const WRITES = [500, 1100, 1700];

/** The form with the first `k` cuts written. */
function formAt(k) {
  let text = fixture("uses-application.md");
  for (const [find, put] of CUTS.slice(0, k)) {
    if (!text.includes(find)) throw new Error(`uses-application.md lost "${find}"`);
    text = text.replace(find, put);
  }
  return text;
}

export default {
  n: 42,
  duration: 6400,
  width: 1200,
  height: 750,
  key: 5000, // within the limit, "Copied"
  endStill: 600,
  caption: "Application",
  alt: "A grant application with a 600-character limit per question. The agent's three cuts bring one answer from 680 characters to 567, and the writer copies its clean text from the budget.",
  async record(env) {
    const file = path.join(DOCS, "uses/grant/application.md");
    const count = (n) => `[aria-label="Outline"] [aria-label="${n} of 600 characters"]`;
    const { stage, close } = await session(env, 42, {
      files: { [file]: formAt(0) },
      open: file,
      global: { "panel.left.open": true },
      ready: (sel) => !!document.querySelector(sel) && !!document.querySelector(".cm-content .cm-line"),
      readyArg: count(COUNTS[0]),
    });
    const page = stage.page;
    await page.evaluate(() => document.activeElement?.blur?.());
    // before frame 0: the question near the top of the page
    await page.evaluate((q) => {
      const h = [...document.querySelectorAll(".cm-content .cm-line")].find((l) => l.textContent.trim() === q);
      const sc = h.closest(".cm-scroller");
      sc.scrollTop += h.getBoundingClientRect().top - 150;
    }, Q);
    for (let i = 0; i < 30; i++) await stage.tick();
    await stage.place(...P);

    // 0.5–1.7: three cuts, each its own write; the outline's count follows, and no toast (the
    // review is showing)
    for (let k = 1; k <= CUTS.length; k++) {
      await stage.until(WRITES[k - 1] - 17);
      await stage.agentWrite(file, formAt(k), (sel) => !!document.querySelector(sel), count(COUNTS[k]));
    }
    await stage.framesUntil((n) => document.querySelectorAll("[data-card]").length === n, 30, CUTS.length);

    // 2.2: the Budget tab
    const tab = await stage.box("button:has-text('Budget')");
    const tabAt = [tab.x + tab.width * 0.74, tab.y + tab.height * 0.7]; // right of the label
    await stage.until(2200);
    await stage.moveTo(...tabAt, { avoid: MARKS });
    await stage.expectAt(tabAt, "button");
    await stage.click({ dwell: 140 });
    const row = `[role=button][aria-label="${Q}: ${COUNTS.at(-1)} characters"]`;
    await stage.framesUntil((sel) => !!document.querySelector(sel), 20, row);

    // over the question's row (its copy button shows), then Copy
    const r = await stage.box(row);
    await stage.moveTo(r.x + r.width * 0.42, r.y + r.height / 2 + 1, { duration: 460 });
    await stage.hold(180);
    const copy = await stage.box(`[aria-label="Copy ${Q}"]`);
    const at = [copy.x + copy.width / 2, copy.y + copy.height / 2];
    await stage.moveTo(...at, { duration: 320 });
    await stage.expectAt(at, `[aria-label="Copy ${Q}"]`);
    await stage.click({ dwell: 150 });
    await stage.framesUntil((q) => [...document.querySelectorAll(".rl-toast")].some((t) => t.textContent.includes(`Copied “${q}”`)), 20, Q);
    // "Copied" stays 2 s: up through the end and the fade out
    if (stage.t > this.duration - 1700) throw new Error(`shot 42 runs late: copied at ${stage.t} ms`);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    if (!copied.startsWith("Field walls are the largest monument the uplands have, and the least dated. With few records, nobody can say which")) throw new Error(`the clipboard has: ${copied}`);

    await stage.until(this.duration - 600 - 820);
    await stage.moveTo(...P, { duration: 820 });
    await stage.until(this.duration);
    return close();
  },
};
