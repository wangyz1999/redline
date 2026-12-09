// Other people in a shared document (plate VII): browsers that joined through an invitation
// link. They are not recorded. Their clocks are faked: a clip's action runs a burst of their
// time at once (`run`: a page's saves wait 400ms after the last key, its presence 300ms), and
// between actions their time follows the recording frame by frame (`step`, see Stage.followers).
import { pauseClock } from "./stage.mjs";

/** Counts the page's requests, so the recorder knows when one may reach the others. */
function countFetches() {
  const f = window.fetch;
  window.__fetches = 0;
  window.fetch = (...a) => {
    window.__fetches++;
    return f(...a);
  };
}

export async function guest(browser, link, { ready }) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 750 }, deviceScaleFactor: 1, colorScheme: "light", reducedMotion: "reduce", timezoneId: "UTC", locale: "en-US" });
  const page = await ctx.newPage();
  await page.addInitScript(countFetches);
  await page.clock.install();
  await page.goto(link);
  await page.waitForFunction(ready, null, { timeout: 15000, polling: 50 });
  await page.evaluate(() => document.fonts.ready);
  await pauseClock(page);
  return {
    page,
    /** Let the page's timers run for `ms`. */
    run: (ms) => page.clock.runFor(ms),
    /** One frame's time; true if the page sent a request meanwhile. */
    async step(ms) {
      const before = await page.evaluate(() => window.__fetches);
      await page.clock.runFor(ms);
      return (await page.evaluate(() => window.__fetches)) !== before;
    },
    /**
     * Scroll the document so the line matching `re` has its middle at `y` (from the end if it is
     * not drawn yet: the editor draws what is near the viewport, after a frame).
     */
    async scroll(re, y, { fromEnd = false } = {}) {
      // (the scroll event comes with the browser's next frame, then the editor measures on the faked clock)
      const settle = async () => {
        await new Promise((r) => setTimeout(r, 60));
        await page.clock.runFor(100);
      };
      if (fromEnd) {
        await page.evaluate(() => document.querySelectorAll(".cm-scroller").forEach((sc) => (sc.scrollTop = sc.scrollHeight)));
        await settle();
      }
      await page.evaluate(([re, y]) => {
        const line = [...document.querySelectorAll(".cm-content .cm-line")].find((l) => new RegExp(re).test(l.textContent) && l.getClientRects().length);
        if (!line) throw new Error(`no line matching ${re} on the guest's page`);
        const sc = line.closest(".cm-scroller");
        const r = line.getBoundingClientRect();
        sc.scrollTop += r.top + r.height / 2 - y;
      }, [re, y]);
      await settle();
    },
    /** Where `text` is drawn: its box and the x of every character boundary (CSS px). */
    text: (text) =>
      page.evaluate((text) => {
        const w = document.createTreeWalker(document.querySelector(".cm-content"), NodeFilter.SHOW_TEXT);
        for (let n; (n = w.nextNode()); ) {
          const i = n.data.indexOf(text);
          if (i < 0) continue;
          const range = document.createRange();
          range.setStart(n, i);
          range.setEnd(n, i + text.length);
          const b = range.getBoundingClientRect();
          // (a collapsed range at a wrapped line's start sits at the end of the line before)
          const xs = [range.getClientRects()[0].left];
          for (let k = 1; k <= text.length; k++) {
            range.setEnd(n, i + k);
            const rects = range.getClientRects();
            xs.push(rects[rects.length - 1].right);
          }
          return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right, xs };
        }
        throw new Error(`no "${text}" on the guest's page`);
      }, text),
    /** The page's selection as text. */
    selection: () => page.evaluate(() => document.getSelection().toString()),
    close: () => ctx.close(),
  };
}
