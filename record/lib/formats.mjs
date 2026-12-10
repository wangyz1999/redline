// Shared by the shots of montage 5 (one file format each, record/clips/51-56): where the
// documents live, the cursor's rest point and a few page helpers.
import path from "node:path";

/** The writer's folder for this montage (the page may show the path). */
export const DIR = "/tmp/wren/formats";
export const at = (...p) => path.join(DIR, ...p);

/**
 * Where the cursor rests at the start and end of every shot, so it holds still across the
 * fades: blank panel under the review cards (they end above y≈560 in every shot).
 */
export const P = [1010, 700];

/** The document's changes: a pointer crossing one opens its actions bar. */
export const MARKS = ".cm-content [data-change-id]";

/** Every shot's frame. */
export const FRAME = { width: 1200, height: 750, strip: false };

/** Before frame 0: scroll the document so the line matching `re` sits `top` px under the scroller's top. */
export async function scrollToLine(stage, re, top) {
  await stage.page.evaluate(
    ([re, top]) => {
      const line = [...document.querySelectorAll(".cm-content .cm-line")].find((l) => new RegExp(re).test(l.textContent));
      if (!line) throw new Error(`no line matching ${re}`);
      const sc = line.closest(".cm-scroller");
      sc.scrollTop += line.getBoundingClientRect().top - sc.getBoundingClientRect().top - top;
    },
    [re, top],
  );
  for (let i = 0; i < 30; i++) await stage.tick();
}

/** The centre of a card's button (`label`), on the card whose text includes `text`. */
export async function cardButton(stage, text, label) {
  const p = await stage.page.evaluate(
    ([text, label]) => {
      const card = [...document.querySelectorAll("[data-card]")].find((c) => c.textContent.includes(text));
      const b = card && [...card.querySelectorAll("button")].find((x) => x.textContent.trim() === label);
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)];
    },
    [text, label],
  );
  if (!p) throw new Error(`no ${label} on the card with "${text}"`);
  return p;
}

/** In the page: the document's text (widgets' text included) contains `text`. */
export function docHas(text) {
  return [...document.querySelectorAll(".cm-content")].some((c) => c.textContent.includes(text));
}

/** Fail if a toast, tooltip or popover is on screen before frame 0 (a shot starts clean). */
export async function expectClean(stage) {
  const left = await stage.page.evaluate(() => [".rl-toast", ".rl-tip", ".rl-peek", "[role=alert]"].filter((s) => [...document.querySelectorAll(s)].some((e) => e.getClientRects().length)));
  if (left.length) throw new Error(`the shot would start with ${left.join(", ")} on screen`);
}
