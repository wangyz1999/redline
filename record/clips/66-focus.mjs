// VI, shot 6: from the terminal and its word cloud to nothing but the words: the final text,
// no panel, light, through `redline ui set` (its toast, which Wren dismisses), and user.css
// fades the bars away until the pointer comes near them.
import { take, cssLines, FOCUS } from "../looks/looks.mjs";
import { REST } from "./65-word-cloud.mjs";

const kv = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`);
const P = [1080, 668];

export default {
  n: 66,
  duration: 5600,
  width: 1200,
  height: 862,
  key: 5300,
  endStill: 600,
  strip: true,
  caption: "Focus",
  alt: "",
  async record(env) {
    const t = await take(env, 66, { from: "cloud", prompt: "now hide everything but the words", typed: [250, 1300] });
    const { stage, page } = t;
    // as shot 65 left it: the word cloud's tab open, the cursor at rest
    await page.evaluate(() => [...document.querySelectorAll("aside button")].find((b) => b.textContent.trim() === "Word cloud").click());
    for (let i = 0; i < 6; i++) await stage.tick();
    if (!(await page.evaluate(() => !!document.querySelector(".word-cloud span")))) throw new Error("plate 6: no word cloud at the start of shot 66");
    await stage.place(...REST);

    await t.command(1600, ["ui", "set", ...kv(FOCUS), "--file", "lichen.md"], () => !document.querySelector("aside[aria-label='Review and budget']") && !!document.querySelector(".rl-toast"));
    await t.restyle(2050, "focus", cssLines("focus", 1));
    t.strip.line(2700, "  The final text at 22 and nothing else; the bars come back when you point at them.");

    // Wren puts the note away, and the page is only the essay
    const x = await stage.box('.rl-toast button[aria-label="Dismiss"]');
    const at = [x.x + x.width / 2, x.y + x.height / 2];
    await stage.until(2950);
    await stage.moveTo(...at, { duration: 650 });
    await stage.expectAt(at, '.rl-toast button[aria-label="Dismiss"]');
    await stage.click({ dwell: 120 });
    await stage.framesUntil(() => !document.querySelector(".rl-toast"), 30);
    await stage.hold(100);
    await stage.moveTo(...P, { duration: 560 });
    if (stage.t > this.duration - this.endStill) throw new Error(`plate 6 runs late: the cursor rests at ${stage.t} ms`);
    await stage.until(this.duration);
    return t.close();
  },
};
