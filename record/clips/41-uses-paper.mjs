// Montage IV, shot 1. Paper: the lichen paper as it prints (the chip reads Paper). The agent
// suggests a clause with a citation whose key is not in refs.bib; the page draws it as
// "(?orme2019)" and its card flags the key. Hovered, the flag names the closest key there is
// (orme2021); the writer rejects the suggestion.
import path from "node:path";
import { session, fixture, DOCS } from "../lib/session.mjs";
import { wallsAccepted } from "../lib/walls.mjs";
import { P, MARKS } from "../lib/uses.mjs";

const AT = "A lichen on a stone is a slow clock.";
const SUGGESTION = "A lichen on a stone is a slow clock{++, and a well-studied one \\citep{orme2019}++}{>>@claude: A source for the claim.<<}.";
const KEY = ".rl-keychip.is-missing";

export default {
  n: 41,
  duration: 5800,
  width: 1200,
  height: 750,
  key: 3000, // the flag's tooltip: not in the bibliography, the closest key
  endStill: 600,
  caption: "Paper",
  alt: 'A LaTeX paper drawn as it prints. The agent suggests "and a well-studied one" with a citation; the key is not in the bibliography, so the page draws it as "?orme2019" and the card flags it, naming the closest key, orme2021. The writer rejects it.',
  async record(env) {
    const dir = path.join(DOCS, "uses/paper");
    const file = path.join(dir, "walls.tex");
    const before = wallsAccepted();
    if (!before.includes(AT)) throw new Error(`walls.tex lost "${AT}"`);
    const { stage, close } = await session(env, 41, {
      files: { [file]: before, [path.join(dir, "refs.bib")]: fixture("refs.bib") },
      open: file,
      ready: () => [...document.querySelectorAll(".cm-content")].some((c) => c.textContent.includes("Orme et al. (2021)")) && document.querySelectorAll("[data-card]").length === 2,
    });
    const page = stage.page;
    await page.evaluate(() => document.activeElement?.blur?.());
    // before frame 0: the end of the abstract at the top, the Introduction below it
    await page.evaluate(() => {
      const h = [...document.querySelectorAll(".cm-content .cm-line")].find((l) => /^\d*\s*Introduction$/.test(l.textContent.trim()));
      const sc = h.closest(".cm-scroller");
      sc.scrollTop += h.getBoundingClientRect().top - 400;
    });
    for (let i = 0; i < 30; i++) await stage.tick();
    await stage.place(...P);

    // 0.5: the agent's suggestion (the review is showing: its card arrives, no toast)
    await stage.until(500 - 17);
    await stage.agentWrite(file, before.replace(AT, SUGGESTION), (sel) => !!document.querySelector(sel), KEY);
    if (!(await page.evaluate(() => [...document.querySelectorAll(".cm-content")].some((c) => c.textContent.includes("?orme2019")))))
      throw new Error("the document does not flag the citation");

    // 1.1: to the flagged key in the card; its tooltip after the hover delay
    await stage.until(1100);
    const k = await stage.box(KEY);
    const kAt = [k.x + k.width * 0.62, k.y + k.height * 0.78];
    await stage.moveTo(...kAt, { avoid: MARKS });
    await stage.expectAt(kAt, KEY);
    await stage.framesUntil(() => [...document.querySelectorAll("[role=tooltip]")].some((t) => /Closest: orme2021/.test(t.textContent)), 60);
    if (stage.t > 2800) throw new Error(`shot 41 runs late: the tooltip opened at ${stage.t} ms`);

    // 3.3: Reject on its card
    await stage.until(3300);
    const reject = await page.evaluate((sel) => {
      const card = document.querySelector(sel).closest("[data-card]");
      const r = [...card.querySelectorAll("button")].find((b) => b.textContent.trim() === "Reject").getBoundingClientRect();
      return [r.x + r.width * 0.24, r.y + r.height * 0.76, r.right];
    }, KEY);
    const gap = reject.pop() + 34; // between Reject and Reply
    await stage.moveTo(...reject, { duration: 420 });
    await stage.expectAt(reject, "[data-card] button");
    await stage.click({ dwell: 150 });
    await stage.framesUntil((sel) => !document.querySelector(sel) && document.querySelectorAll("[data-card]").length === 2, 30, KEY);

    // back to rest: the next card's buttons have moved up under the pointer, so off them
    // sideways first, then down between them
    await stage.hold(100);
    await stage.moveTo(gap, stage.cursor.y + 4, { duration: 240 });
    await stage.moveTo(...P, { duration: 700, avoid: `${MARKS}, [data-card] button` });
    if (stage.t > this.duration - 500) throw new Error(`shot 41 runs late: at rest at ${stage.t} ms`);
    await stage.until(this.duration);
    return close();
  },
};
