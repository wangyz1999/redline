// VI, shot 3: from the broadsheet to night reading: warm colours in user.css, then the dark
// theme and a larger Literata through `redline ui set` (the page's one toast, with Undo).
import { take, cssLines, NIGHT } from "../looks/looks.mjs";

const kv = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`);

export default {
  n: 63,
  duration: 4400,
  width: 1200,
  height: 862,
  key: 3800,
  endStill: 0,
  strip: true,
  caption: "Night",
  alt: "",
  async record(env) {
    const t = await take(env, 63, { from: "broadsheet", prompt: "too bright for bed. warm and dark, please", typed: [250, 1450] });
    await t.restyle(1750, "night", cssLines("night", 1));
    await t.command(2150, ["ui", "set", ...kv(NIGHT)], () => !!document.querySelector(".rl-toast") && document.documentElement.dataset.theme === "dark");
    t.strip.line(2800, "  The dark theme, Literata at 20, lit like a lamp. Undo is on the note.");
    await t.stage.until(this.duration);
    return t.close();
  },
};
