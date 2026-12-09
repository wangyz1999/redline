// V. A citation, unfolded (motion.md §2): the paper as it prints, with both panels closed. A
// peek on a citation, a peek on an equation reference, then Alt+2 puts the .tex beside it.
import path from "node:path";
import { session, fixture, DOCS } from "../lib/session.mjs";
import { rewrite } from "../lib/critic.mjs";

const P = [1010, 700];
// the Introduction's two open deletions: crossing one opens its actions bar
const MARKS = ".cm-content [data-change-id]";

/** The paper after clip IV: the cuts accepted, Wren's thread resolved, the Introduction's two deletions still open. */
export function wallsAccepted() {
  const text = rewrite(fixture("walls.tex"), (u, i) => (i === 0 ? "" : i <= 5 ? u.accepted : u.source));
  return text.replace("\\begin{abstract}\n\n", "\\begin{abstract}\n");
}

export default {
  n: 5,
  duration: 11000,
  width: 1200,
  height: 750,
  key: 4400,
  endStill: 1200,
  caption: "V. A citation, unfolded",
  alt: 'The same paper drawn as it prints: a numbered introduction, author-year citations and a numbered equation. The cursor rests on "Orme et al. (2021)" and a card opens with the bibliography entry, then on "Eq. (1)" and the equation appears in a card. Last, the view splits to show the .tex source beside the page.',
  async record(env) {
    const dir = path.join(DOCS, "papers");
    const file = path.join(dir, "walls.tex");
    const { stage, close } = await session(env, 5, {
      files: { [file]: wallsAccepted(), [path.join(dir, "refs.bib")]: fixture("refs.bib") },
      open: file,
      global: { "panel.right.open": false },
      ready: () => [...document.querySelectorAll(".cm-content")].some((c) => c.textContent.includes("Orme et al. (2021)")),
    });
    const page = stage.page;
    await page.evaluate(() => document.activeElement?.blur?.());

    // before frame 0: the Introduction at the top of the page
    await page.evaluate(() => {
      const h = [...document.querySelectorAll(".cm-content .cm-line")].find((l) => /Introduction/.test(l.textContent));
      const sc = h.closest(".cm-scroller");
      sc.scrollTop += h.getBoundingClientRect().top - sc.getBoundingClientRect().top - 36;
    });
    for (let i = 0; i < 30; i++) await stage.tick();
    await stage.place(...P);

    // 0.6: rest on the citation; its card shows the refs.bib entry
    const cite = await stage.textRect("Orme et al. (2021)");
    await stage.until(150);
    await stage.moveTo(cite.x + cite.w * 0.36, cite.y + cite.h * 0.55, { avoid: MARKS });
    await stage.framesUntil(() => !!document.querySelector(".rl-peek"), 60);

    // 3.2: rest on Eq. (1); the card shows the equation. The citation's card hangs over it, so
    // step out to the margin above the card first (it closes), then come down to the ref.
    const eq = await stage.textRect("(1)");
    const card = await stage.box(".rl-peek");
    await stage.until(2350);
    await stage.moveTo(Math.min(1150, cite.x + cite.w + 120), Math.min(card.y - 14, cite.y + cite.h * 0.4), { duration: 420, avoid: MARKS });
    await stage.framesUntil(() => !document.querySelector(".rl-peek"), 30);
    await stage.until(2850);
    await stage.moveTo(eq.x + eq.w * 0.55, eq.y + eq.h * 0.55, { duration: 400, avoid: MARKS });
    await stage.framesUntil(() => [...document.querySelectorAll(".rl-peek")].some((p) => p.querySelector(".katex")), 60);

    // 5.6: Alt+2, the .tex beside the page
    await stage.until(5000);
    await stage.moveTo(P[0] - 40, P[1] - 30, { duration: 520, avoid: MARKS });
    await stage.until(5600 - 60);
    await stage.key("Alt+2", { cap: ["Alt", "2"] });
    await stage.until(this.duration - this.endStill - 500);
    await stage.moveTo(...P, { duration: 500 });
    await stage.until(this.duration);
    return close();
  },
};
