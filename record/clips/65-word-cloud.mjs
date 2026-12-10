// VI, shot 5: a panel the page did not have. claude writes an extension (`redline ext new`,
// then its code) and asks; it runs only once Wren turns it on, and its panel is a new tab.
import path from "node:path";
import { readFileSync } from "node:fs";
import { writeAtomic } from "../lib/app.mjs";
import { take, EXT, LOOKS } from "../looks/looks.mjs";

/** Where the cursor rests at the end (and shot 66 starts). */
export const REST = [1118, 600];
const TAB = () => [...document.querySelectorAll("aside button")].find((b) => b.textContent.trim() === "Word cloud");
const CHIP = ".rl-chip.is-ext";
const MARKS = ".cm-content [data-change-id]";

export default {
  n: 65,
  duration: 5800,
  width: 1200,
  height: 862,
  key: 5300,
  endStill: 0,
  strip: true,
  caption: "Word cloud",
  alt: "",
  async record(env) {
    const t = await take(env, 65, { from: "phosphor", prompt: "show me the words I lean on, as a cloud", typed: [250, 1400] });
    const { stage, page, strip } = t;
    const dir = path.join(t.home, "extensions", EXT);

    // the template, then the code over it: the page hears of both at once
    strip.line(1700, `  $ redline ext new ${EXT} --as claude`);
    await stage.until(1760);
    const made = await stage.external(
      () => {
        const out = t.agent(["ext", "new", EXT]);
        for (const f of ["extension.json", "index.js", "style.css"]) writeAtomic(path.join(dir, f), readFileSync(path.join(LOOKS, EXT, f), "utf8"));
        return out;
      },
      (sel) => !!document.querySelector(sel),
      { arg: CHIP, what: "ext new" },
    );
    if (!made.startsWith("wrote ~/.redline/extensions/")) throw new Error(`ext new printed ${made}`);
    strip.line(1900, `  edit ~/.redline/extensions/${EXT}/index.js  redline.panels.register({ id: "cloud", title: "Word cloud", render(el) { … } })`);
    await t.command(2250, ["ext", "enable", EXT], (sel) => !!document.querySelector(`${sel} .rl-chip-meta`), { arg: CHIP, out: (o) => o.trim().split("\n").slice(0, 1) });

    // Wren: Turn on (from below on the right, off the chip's text: its tooltip names the file), then the tab
    await stage.place(960, 800);
    const on = await stage.box(`${CHIP} button.is-primary`);
    const at = [on.x + on.width / 2, on.y + on.height / 2 + 2];
    await stage.until(2450);
    await stage.moveTo(...at, { duration: 680, overshoot: false, avoid: MARKS });
    await stage.expectAt(at, `${CHIP} button`);
    // the frame the chip goes is the frame the panel's tab comes: the extension loads in real time
    const settle = stage.settle.bind(stage);
    let armed = true;
    stage.settle = async () => {
      await settle();
      if (!armed || (await page.evaluate((sel) => !!document.querySelector(sel), CHIP))) return;
      await page.waitForFunction(TAB, null, { timeout: 8000, polling: 10 }).catch(() => {
        throw new Error("the extension's tab never came");
      });
      armed = false;
      await settle();
    };
    // the click's POST, then the server's news, with the clock stopped
    const sse = await page.evaluate(() => window.__rec.sse);
    await stage.click({ dwell: 120 });
    await page.waitForFunction((n) => window.__rec.sse > n, sse, { timeout: 8000, polling: 10 });
    await stage.quiet(200);
    await stage.framesUntil(TAB, 40);
    if (stage.t > 3700) throw new Error(`plate 6: the extension came at ${stage.t} ms`);
    stage.settle = settle;

    const tab = await page.evaluate(() => {
      const r = [...document.querySelectorAll("aside button")].find((b) => b.textContent.trim() === "Word cloud").getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    });
    await stage.hold(120);
    await stage.moveTo(...tab, { duration: 520, avoid: MARKS });
    await stage.click({ dwell: 110 });
    await stage.framesUntil(() => !!document.querySelector(".word-cloud span"), 6);
    await stage.hold(120);
    await stage.moveTo(...REST, { duration: 600, avoid: MARKS });
    if (stage.t > 5300) throw new Error(`plate 6: the cursor came to rest at ${stage.t} ms`);
    await stage.until(this.duration);
    return t.close();
  },
};
