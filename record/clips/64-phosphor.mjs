// VI, shot 4: from night reading to a green-screen terminal (user.css).
import { take, cssLines } from "../looks/looks.mjs";

export default {
  n: 64,
  duration: 4000,
  width: 1200,
  height: 862,
  key: 3400,
  endStill: 0,
  strip: true,
  caption: "Phosphor",
  alt: "",
  async record(env) {
    const t = await take(env, 64, { from: "night", prompt: "now a green-screen terminal, about 1982", typed: [250, 1400] });
    await t.restyle(1700, "phosphor", cssLines("phosphor"));
    t.strip.line(2550, "  Green phosphor, upper case, scan lines.");
    await t.stage.until(this.duration);
    return t.close();
  },
};
