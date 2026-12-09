// II. Three kept, one refused (motion.md §2): the review keys, with keycaps. The editor has
// no focus and there is no mouse.
import path from "node:path";
import { session, fixture, DOCS } from "../lib/session.mjs";

export default {
  n: 2,
  duration: 9000,
  width: 1200,
  height: 750,
  key: 8000,
  endStill: 1200,
  caption: "II. Three kept, one refused",
  alt: 'The cursor steps through the agent\'s suggestions with the keyboard. Three are accepted: the struck words vanish and the green text becomes ordinary text. A fourth, which would cut "and it is not waiting for anything", is rejected, and the sentence stays as written.',
  async record(env) {
    const file = path.join(DOCS, "essays/lichen.md");
    const { stage, close } = await session(env, 2, { files: { [file]: fixture("lichen-after.md") }, open: file, ready: () => document.querySelectorAll("[data-card]").length === 9 });
    await stage.page.evaluate(() => document.activeElement?.blur?.());
    const keys = [
      [800, "j"],
      [1600, "a"],
      [2300, "a"],
      [3000, "a"],
      [3900, "j"],
      [4400, "j"],
      [4900, "j"],
      [5400, "j"],
      [6600, "r"],
    ];
    for (const [at, k] of keys) {
      await stage.until(at - 60);
      await stage.key(k, { cap: k });
    }
    await stage.until(this.duration);
    return close();
  },
};
