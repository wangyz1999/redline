// VI, shot 2: from the typewriter to a broadsheet front page (user.css).
import { take, cssLines } from "../looks/looks.mjs";

export default {
  n: 62,
  duration: 4000,
  width: 1200,
  height: 862,
  key: 3500,
  endStill: 0,
  strip: true,
  caption: "Broadsheet",
  alt: "",
  async record(env) {
    const t = await take(env, 62, { from: "typewriter", prompt: "now a newspaper front page", typed: [250, 1150] });
    await t.restyle(1450, "broadsheet", cssLines("broadsheet"));
    t.strip.line(2300, "  A broadsheet: a masthead, three justified columns and a drop cap.");
    await t.stage.until(this.duration);
    return t.close();
  },
};
