// I. First pass (motion.md §2): Wren asks in the terminal strip; the agent's nine writes land
// one by one, each line in the strip 150ms before its file write. No cursor.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { session, fixture, DOCS } from "../lib/session.mjs";
import { SidePage } from "../lib/stage.mjs";
import { replay, units } from "../lib/critic.mjs";
import { rng, typingTimes, clamp } from "../lib/motion.mjs";

const STRIP = path.join(path.dirname(fileURLToPath(import.meta.url)), "../strip.html");

export default {
  n: 1,
  duration: 10000,
  width: 1200,
  height: 862,
  key: 8600, // all nine in, the summary in the strip
  endStill: 2500,
  strip: true,
  gif: { width: 880, fps: 20 },
  caption: "I. First pass",
  alt: 'A short essay on lichen in redline. In a terminal strip below, the writer asks: "suggest edits to lichen.md, following redline rules". As the agent edits the file, its nine suggestions appear on the page one by one, struck in red and written in green, and its edit lines scroll past in the strip.',
  async record(env) {
    const file = path.join(DOCS, "essays/lichen.md");
    const after = fixture("lichen-after.md");
    const states = replay(after, units(after).map((_, i) => i));
    if (states[0] !== fixture("lichen-before.md")) throw new Error("lichen-after.md does not revert to lichen-before.md");
    const lines = fixture("strip.txt").replace(/\n$/, "").split("\n");
    if (lines.length !== 13) throw new Error("the strip has 13 lines");

    const { stage, close } = await session(env, 1, { files: { [file]: states[0] }, open: file, ready: () => !!document.querySelector(".cm-content .cm-line") && !!document.querySelector(".rl-label") });
    const rand = rng(env.seed * 31 + 1);

    // when things happen (ms)
    const writes = [];
    for (let i = 0; i < 9; i++) writes.push(i === 0 || i === 8 ? 2600 + 550 * i : Math.round(2600 + 550 * i + rand.jitter(0, 120)));
    const prompt = lines[0].slice(2);
    const typed = typingTimes(prompt, rand);
    const scale = 1500 / typed.at(-1); // the prompt is typed 0.4–1.9, Enter at 2.0
    const keyAt = typed.map((t) => 400 + Math.round(t * scale));
    const lineAt = [0, 2100, 2350, ...writes.map((w) => w - 150), 7400];

    const strip = await SidePage.open(env.browser, { html: readFileSync(STRIP, "utf8"), width: 1200, height: 112, dir: path.join(env.work, "clip-1", "strip") });
    strip.stateAt = (t) => {
      const shown = lineAt.filter((at, i) => i === 0 || t >= at).length;
      const out = lines.slice(0, shown).map((text, i) => ({ text, you: i === 0 }));
      const n = keyAt.filter((at) => t >= at).length;
      out[0] = { text: "> " + prompt.slice(0, n), you: true };
      const caret = t < 2000 && (t >= 400 || Math.floor(t / 530) % 2 === 0);
      // the newest line scrolls in over four frames
      const age = shown > 1 ? t - lineAt[shown - 1] : Infinity;
      const u = clamp(age / 67, 0, 1);
      const ease = 1 - Math.pow(1 - u, 3);
      return { lines: out, caret, shift: u < 1 ? +(20 * (1 - ease)).toFixed(2) : 0, fresh: u < 1 ? +ease.toFixed(3) : null };
    };
    stage.side.push(strip);

    // the editor never has the focus here; no mouse in this clip
    await stage.page.evaluate(() => document.activeElement?.blur?.());
    for (let i = 0; i < 9; i++) {
      await stage.until(writes[i] - 17);
      await stage.agentWrite(file, states[i + 1], (n) => document.querySelectorAll("[data-card]").length === n, i + 1);
    }
    await stage.until(this.duration);
    return close();
  },
};
