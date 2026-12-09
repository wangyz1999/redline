// IV. 116 words to 95 (motion.md §2): the Budget tab open on the paper; the agent's five cuts
// land one at a time and the Abstract's count falls; then Wren copies the clean Abstract.
import path from "node:path";
import { session, fixture, DOCS } from "../lib/session.mjs";
import { keepOnly } from "../lib/critic.mjs";

const REPLY = "{>>@claude: Five cuts, all wording; every number stays. 95 words with all five.<<}";
const COUNTS = [116, 110, 105, 102, 98, 95];
const P = [1010, 700];

/** walls.tex with the first `k` cuts written; Wren's note always, the reply only when asked. */
export function wallsAt(k, { reply = false } = {}) {
  const end = fixture("walls.tex");
  if (!end.includes(REPLY)) throw new Error("walls.tex lost Claude's reply");
  // units: 0 Wren's thread, 1–5 the abstract's cuts, 6–7 the Introduction's two deletions
  const text = keepOnly(end, (u, i) => i === 0 || i >= 6 || i <= k);
  return reply ? text : text.replace(REPLY, "");
}

export default {
  n: 4,
  duration: 12000,
  width: 1200,
  height: 750,
  key: 9200,
  endStill: 1200,
  caption: "IV. 116 words to 95",
  alt: "A LaTeX paper whose abstract is over its limit: the budget reads 116 of 100 words, in red. The agent's cuts arrive one at a time, and the count falls to 110, 105, 102, then 98, back under the limit, and finally 95. The writer then copies the abstract's clean text.",
  async record(env) {
    const dir = path.join(DOCS, "papers");
    const file = path.join(dir, "walls.tex");
    const row = (n) => `[role=button][aria-label="Abstract: ${n} words"]`;
    const { stage, close } = await session(env, 4, {
      files: { [file]: wallsAt(0), [path.join(dir, "refs.bib")]: fixture("refs.bib") },
      open: file,
      file: { "panel.right.tab": "budget" },
      ready: (sel) => !!document.querySelector(sel) && !!document.querySelector(".cm-content .cm-line"),
      readyArg: row(116),
    });
    const page = stage.page;
    await page.evaluate(() => document.activeElement?.blur?.());
    await stage.place(...P);

    // 1.0–5.8: five cuts, each its own write; the Abstract's count follows
    for (let k = 1; k <= 5; k++) {
      await stage.until(1000 + (k - 1) * 1200 - 17);
      await stage.agentWrite(file, wallsAt(k), (sel) => !!document.querySelector(sel), row(COUNTS[k]));
    }
    // 6.6: Claude's reply in Wren's thread
    await stage.until(6600 - 17);
    await stage.agentWrite(file, wallsAt(5, { reply: true }), () => [...document.querySelectorAll(".rl-toast")].some((t) => /repl/.test(t.textContent)));

    // 6.85: Wren has read the agent's toast and closes it (it stays 7 s, past the end, and the
    // copy's own toast would stack under it)
    const DISMISS = '.rl-toast button[aria-label="Dismiss"]';
    const x = await stage.box(DISMISS);
    const xat = [x.x + x.width / 2, x.y + x.height / 2];
    await stage.until(6850);
    await stage.moveTo(...xat, { duration: 450 });
    await stage.expectAt(xat, DISMISS);
    await stage.click({ dwell: 150 });
    await stage.framesUntil(() => !document.querySelector(".rl-toast"), 20);

    // 8.0: over the Abstract row, then its copy button ("Copied" is up for 2 s, gone before the end still)
    const abs = await stage.box(row(95));
    await stage.moveTo(abs.x + abs.width * 0.45, abs.y + abs.height / 2 + 1, { duration: 420 });
    await stage.hold(200);
    const copy = await stage.box('[aria-label="Copy Abstract"]');
    const at = [copy.x + copy.width / 2, copy.y + copy.height / 2];
    await stage.moveTo(...at, { duration: 300 });
    await stage.expectAt(at, '[aria-label="Copy Abstract"]');
    await stage.click({ dwell: 150 });
    await stage.framesUntil(() => [...document.querySelectorAll(".rl-toast")].some((t) => t.textContent.includes("Copied")), 20);
    if (stage.t > 8800) throw new Error(`plate 4 runs late: copied at ${stage.t} ms, its toast would vanish in the end still`);
    await stage.until(this.duration - this.endStill - 1000);
    await stage.moveTo(...P, { duration: 1000 });
    await stage.until(this.duration);
    return close();
  },
};
