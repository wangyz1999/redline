// The terminal strip under the app (plates I, VI and VII): lines that appear at given times,
// a prompt typed key by key, the newest line scrolling in over four frames.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SidePage } from "./stage.mjs";
import { typingTimes, clamp } from "./motion.mjs";

const HTML = path.join(path.dirname(fileURLToPath(import.meta.url)), "../strip.html");

/**
 * A strip stepped with `stage`'s frames. Returns { prompt(text, from, to, rand), line(at, text) }:
 * lines are added as the take goes (a command's real output once it has run), in time order.
 */
export async function terminal(env, stage, n, { label = "" } = {}) {
  const side = await SidePage.open(env.browser, { html: readFileSync(HTML, "utf8"), width: 1200, height: 112, dir: path.join(env.work, `clip-${n}`, "strip") });
  const lines = []; // { at, text, you }
  let typed = null; // { text, keyAt, enterAt }
  side.stateAt = (t) => {
    const shown = lines.filter((l) => l.at <= t);
    const out = shown.map((l) => ({ text: l.text, you: l.you }));
    let caret = false;
    if (typed) {
      const k = typed.keyAt.filter((at) => t >= at).length;
      const first = lines.indexOf(typed.line);
      if (first >= 0 && out[first]) out[first] = { text: "> " + typed.text.slice(0, k), you: true };
      // blinking while it waits, steady while typed, gone at Enter
      caret = t < typed.enterAt && (t >= typed.keyAt[0] || Math.floor(t / 530) % 2 === 0) && shown.length === first + 1;
    }
    const last = shown.at(-1);
    const age = shown.length > 1 && last ? t - last.at : Infinity;
    const u = clamp(age / 67, 0, 1);
    const ease = 1 - Math.pow(1 - u, 3);
    return { lines: out, caret, shift: u < 1 ? +(20 * (1 - ease)).toFixed(2) : 0, fresh: u < 1 ? +ease.toFixed(3) : null, label };
  };
  stage.side.push(side);
  return {
    /** The writer's prompt, typed between `from` and `to` (ms), Enter at `enter`. */
    prompt(text, from, to, enter, rand) {
      const times = typingTimes(text, rand);
      const scale = (to - from) / times.at(-1);
      const line = { at: 0, text: "> ", you: true };
      lines.unshift(line);
      typed = { text, line, keyAt: times.map((x) => from + Math.round(x * scale)), enterAt: enter };
    },
    line(at, text) {
      if (lines.length && at < lines.at(-1).at) throw new Error(`strip line at ${at} ms lands before the one at ${lines.at(-1).at} ms`);
      lines.push({ at, text, you: false });
    },
  };
}
