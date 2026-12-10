// VI, shot 1: the stock page, typed on a typewriter (user.css).
import { take, cssLines } from "../looks/looks.mjs";

export default {
  n: 61,
  duration: 4000,
  width: 1200,
  height: 862,
  key: 3400,
  endStill: 0,
  strip: true,
  caption: "Typewriter",
  alt: "",
  async record(env) {
    const t = await take(env, 61, { from: "stock", prompt: "make it look typed on a typewriter", typed: [250, 1350] });
    await t.restyle(1650, "typewriter", cssLines("typewriter"));
    t.strip.line(2500, "  One face, double spaced, the changes in the red half of the ribbon.");
    await t.stage.until(this.duration);
    return t.close();
  },
};
