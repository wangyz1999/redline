// VII. One file, four hands (motion-2.md §1): Wren's window on the shared paper. Ruth (comment)
// and Tomas (edit) are two more browsers that joined through their invitation links, unrecorded,
// their clocks stepped by the clip; codex (suggest, agent) runs the CLI with its invitation's URL
// and token from a home of its own, its terminal in the strip. Every write goes through the
// guest port, as it would from their machines.
import path from "node:path";
import { mkdirSync } from "node:fs";
import { session, fixture, DOCS } from "../lib/session.mjs";
import { guest } from "../lib/guest.mjs";
import { terminal } from "../lib/strip.mjs";
import { rng } from "../lib/motion.mjs";
import { wallsAccepted } from "../lib/walls.mjs";

// where the cursor rests, at the start and for the end still: the document's right margin (the
// usual P lands on codex's card once it arrives, over its note)
const P = [808, 612];
const MARKS = ".cm-content [data-change-id]";
const QUOTE = "each carries its date";
const NOTE = "Which date, when a stone names several burials?";
const TAIL = "first lichen arrived.";
const SENTENCE = " Where a stone names several burials, we took the earliest date.";
const REPLY = "The earliest. Added to the Method.";
const SUGGEST = ["--quote", "every legible headstone", "--with", "every legible sandstone or granite headstone", "--note", "R. geographicum grows on acid stone, not limestone; say which."];
const PROMPT = "Wren invited you to walls.tex; suggest one fix to the Method";
const WORD_AT = (i) => 3000 + 400 * i; // Tomas's words, 3.0–7.0

/** In Wren's page: `name`'s caret is drawn right after `text` (in its line). */
function caretAfter([name, text]) {
  const c = [...document.querySelectorAll(".cm-content .cm-peer-caret")].find((e) => e.dataset.tip === name && e.getClientRects().length);
  const line = c?.closest(".cm-line");
  if (!line) return false;
  const r = document.createRange();
  r.setStart(line, 0);
  r.setEndBefore(c);
  return r.toString().endsWith(text);
}
/** In Wren's page: the document reads `text` somewhere (the others' caret names left out). */
function textHas(text) {
  for (const c of document.querySelectorAll(".cm-content")) {
    const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest(".cm-peer-caret") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    let all = "";
    for (let n; (n = w.nextNode()); ) all += n.data;
    if (all.includes(text)) return true;
  }
  return false;
}
/** In Wren's page: someone's selection covers exactly `text`. */
function selectionIs(text) {
  return [...document.querySelectorAll(".cm-content .cm-peer-sel")].filter((e) => e.getClientRects().length).map((e) => e.textContent).join("") === text;
}
const cards = () => document.querySelectorAll("[data-card]").length;

export default {
  n: 7,
  duration: 14000,
  width: 1200,
  height: 862,
  key: 11000, // three avatars, the answered thread, both hands in the Method
  endStill: 600,
  strip: true,
  gif: { width: 720, file: "readme-hands.gif" },
  caption: "VII. One file, four hands",
  alt: 'The lichen paper, shared. Avatars for Tomas, Ruth and the agent codex sit in the top bar. Ruth highlights "each carries its date" and asks which date counts when a stone names several burials. Meanwhile Tomas, on his own machine, types the answer into the Method, and both edits land. From elsewhere, codex suggests naming the stone: sandstone or granite.',
  async record(env) {
    const dir = path.join(DOCS, "papers");
    const file = path.join(dir, "walls.tex");
    const s = await session(env, 7, {
      files: { [file]: wallsAccepted(), [path.join(dir, "refs.bib")]: fixture("refs.bib") },
      open: file,
      global: { "review.authors": true },
      init: () => sessionStorage.setItem("redline.tip.shown", "recording"),
      ready: () => document.querySelectorAll("[data-card]").length === 2 && [...document.querySelectorAll(".cm-content")].some((c) => c.textContent.includes("Orme et al. (2021)")),
    });
    const { stage } = s;
    const page = stage.page;
    const guests = [];
    try {
      // Wren shares the paper and invites the three (her setup, before the take)
      s.run(["share", file, "--host", "127.0.0.1", "--port", String(env.port + 10)]);
      const invite = (name, role, agent) => JSON.parse(s.run(["invite", file, name, "--role", role, ...(agent ? ["--agent"] : []), "--json"]));
      const tomasInv = invite("tomas", "edit");
      const ruthInv = invite("ruth", "comment");
      const codexInv = invite("codex", "suggest", true);
      const codexHome = path.join(env.work, "home-7-codex");
      mkdirSync(codexHome, { recursive: true });
      const codex = (args) => s.agent("codex", args, { REDLINE_HOME: codexHome, REDLINE_URL: codexInv.url, REDLINE_TOKEN: codexInv.token });

      const ready = () => document.querySelectorAll("[data-card]").length === 2 && !!document.querySelector(".cm-content .cm-line");
      const ruth = await guest(env.browser, ruthInv.link, { ready });
      guests.push(ruth);
      const tomas = await guest(env.browser, tomasInv.link, { ready });
      guests.push(tomas);
      await ruth.scroll("^\\d*\\s*Introduction$", 120);
      await tomas.scroll("first lichen arrived", 400, { fromEnd: true });
      // where they are reading when the take starts (a page tells the others where its caret
      // is, 300ms after it moves): Ruth at "Headstones", Tomas at the Method's first words
      for (const [g, text] of [[ruth, "Headstones suit"], [tomas, "In each churchyard"]]) {
        const r = await g.text(text);
        await g.page.mouse.click(r.xs[0], r.y + r.h / 2);
        await g.run(320);
      }

      // Wren's page: the two avatars in the bar, the Introduction's heading at y≈112
      for (let i = 0; ; i++) {
        const here = await page.evaluate(() => ["ruth", "tomas"].every((n) => document.querySelector(`[aria-label='Share and people'] [data-tip^='@${n} ']`)));
        if (here) break;
        if (i > 300) throw new Error("ruth and tomas never showed in Wren's bar");
        await stage.tick();
      }
      await page.evaluate(() => document.activeElement?.blur?.());
      await page.evaluate(() => {
        const h = [...document.querySelectorAll(".cm-content .cm-line")].find((l) => /^\d*\s*Introduction$/.test(l.textContent.trim()));
        const sc = h.closest(".cm-scroller");
        const r = h.getBoundingClientRect();
        sc.scrollTop += r.top + r.height / 2 - 112;
      });
      await stage.quiet();
      // long enough for their names to fade back to hover-only (they show 2s after a move)
      for (let i = 0; i < 140; i++) await stage.tick();
      await stage.place(...P);

      // from here their clocks follow the take between their actions (their pages answer the
      // others' changes, e.g. say again where their caret is, on their own timers)
      stage.followers.push(ruth, tomas);

      const strip = await terminal(env, stage, 7, { label: "elsewhere" });
      strip.prompt(PROMPT, -1200, -300, -200, rng(env.seed * 31 + 7));

      // 0.6–1.8: Ruth drags over "each carries its date"; Wren sees the selection grow
      let q = null; // where the words are on her page, read as she starts (her click above may have moved things)
      const steps = 10;
      let shown = -1;
      for (let k = 0; k <= steps; k++) {
        const u = k / steps;
        const c = Math.round(QUOTE.length * (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2));
        if (c === shown) continue;
        shown = c;
        stage.at(600 + (1200 * k) / steps, async () => {
          if (k === 0) q = await ruth.text(QUOTE);
          await ruth.page.mouse.move(q.xs[c], q.y + q.h / 2);
          if (k === 0) await ruth.page.mouse.down();
          await ruth.run(320);
          if (c === 0) await stage.waitFor(caretAfter, ["ruth", "Headstones suit the purpose: "], { what: "Ruth's caret" });
          else await stage.waitFor(selectionIs, QUOTE.slice(0, c), { what: `Ruth's selection of ${c}` });
          await stage.quiet();
        });
      }
      // 1.9: she asks; 2.3: her note lands in Wren's file
      stage.at(1850, async () => {
        await ruth.page.mouse.up();
        await ruth.run(50);
        await ruth.page.keyboard.press("Control+Alt+m");
        await ruth.run(50);
        await ruth.page.keyboard.type(NOTE);
        await ruth.run(50);
        await stage.quiet();
      });
      stage.at(2300, async () => {
        await ruth.page.keyboard.press("Enter");
        await ruth.run(450);
        await stage.waitFor((note) => [...document.querySelectorAll("[data-card]")].some((c) => c.textContent.includes(note)), NOTE, { what: "Ruth's note" });
        await stage.quiet();
      });

      // 2.7: Tomas clicks at the end of the Method; 3.0–7.0 his sentence, word by word
      stage.at(2700, async () => {
        await sync(stage, [tomas]);
        const m = await tomas.text(TAIL);
        await tomas.page.mouse.click(m.right + 2, m.y + m.h / 2);
        await tomas.page.keyboard.press("End");
        await tomas.run(320);
        await stage.waitFor(caretAfter, ["tomas", TAIL], { what: "Tomas's caret" });
        await stage.quiet();
      });
      const words = SENTENCE.split(/(?= )/);
      words.forEach((w, i) => {
        stage.at(WORD_AT(i), async () => {
          await sync(stage, [tomas]);
          await tomas.page.keyboard.type(w);
          await tomas.run(420);
          await stage.waitFor(textHas, TAIL + words.slice(0, i + 1).join(""), { what: `Tomas's "${w.trim()}"` });
          await stage.quiet();
        });
      });

      // 7.1: Tomas opens a reply under Ruth's note; 7.6: it lands
      stage.at(7100, async () => {
        await sync(stage, [tomas]);
        const b = await tomas.page.evaluate((note) => {
          const card = [...document.querySelectorAll("[data-card]")].find((c) => c.textContent.includes(note));
          const r = [...card.querySelectorAll("button")].find((x) => x.textContent.trim() === "Reply").getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        }, NOTE);
        await tomas.page.mouse.click(b.x, b.y);
        await tomas.run(50);
        await tomas.page.keyboard.type(REPLY);
        await tomas.run(50);
        await stage.quiet();
      });
      stage.at(7600, async () => {
        await tomas.page.keyboard.press("Enter");
        await tomas.run(450);
        await stage.waitFor((t) => [...document.querySelectorAll("[data-card]")].some((c) => c.textContent.includes(t)), REPLY, { what: "Tomas's reply" });
        await stage.quiet();
      });

      // 8.2–9.6: codex, elsewhere
      strip.line(8200, "  $ redline context -");
      stage.at(8200, async () => {
        codex(["context", "-"]);
        await stage.quiet();
      });
      strip.line(8800, `  $ redline suggest - ${SUGGEST.slice(0, 4).map(arg).join(" ")} \\`);
      strip.line(8800, `      ${SUGGEST.slice(4).map(arg).join(" ")}`);
      let suggested = null;
      stage.at(9600, async () => {
        suggested = codex(["suggest", "-", ...SUGGEST]);
        await stage.waitFor(() => [...document.querySelectorAll("[data-card]")].some((c) => c.textContent.includes("sandstone or granite")), null, { what: "codex's suggestion" });
        await stage.quiet();
      });

      // the cursor: 4.4–5.2 Accept on the "very" card, mid-sentence, then off the cards
      await stage.until(4400);
      const accept = await page.evaluate(() => {
        const card = [...document.querySelectorAll("[data-card]")].find((c) => c.textContent.includes("Delete") && c.textContent.includes("very") && !c.textContent.includes("exactly"));
        const r = [...card.querySelectorAll("button")].find((x) => x.textContent.trim() === "Accept").getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      });
      await stage.moveTo(...accept, { duration: 560, avoid: MARKS });
      await stage.expectAt(accept, "[data-card] button");
      await stage.click({ dwell: 120 });
      const before = await page.evaluate(cards);
      await stage.framesUntil((n) => document.querySelectorAll("[data-card]").length < n, 30, before);
      await stage.until(5400);
      await stage.moveTo(...P, { duration: 700, avoid: MARKS });

      // the strip's last lines, from what suggest printed
      await stage.until(9600 + 34);
      if (!suggested) throw new Error("codex's suggest never ran");
      const first = suggested.trim().split("\n")[0];
      if (!/ in Method\b/.test(first)) throw new Error(`suggest should name the Method: ${suggested}`);
      strip.line(9700, "    " + first);
      strip.line(10300, "  1 suggestion in the Method, signed @codex.");
      await stage.until(this.duration);
      if (!(await page.evaluate(caretAfter, ["tomas", "took the earliest date."]))) throw new Error("Tomas's caret is not where he left it");
      return await s.close();
    } catch (e) {
      await s.close().catch(() => {});
      throw e;
    } finally {
      for (const g of guests) await g.close().catch(() => {});
    }
  },
};

const arg = (a) => (a.startsWith("--") ? a : JSON.stringify(a));

/** Before a guest acts: their page has every change Wren's has (the same cards). */
async function sync(stage, gs) {
  const n = await stage.page.evaluate(cards);
  for (const g of gs) await g.page.waitForFunction((n) => document.querySelectorAll("[data-card]").length === n, n, { timeout: 8000, polling: 10 });
}
