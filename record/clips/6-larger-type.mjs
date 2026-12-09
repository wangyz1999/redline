// VI. Larger type, on request (motion-2.md §1): Wren asks claude for a calmer page; it reads
// `context`, sets the type and the panels through `redline ui set`, leaves the theme (hers) and
// asks about it instead. The commands run for real against the take's server; the strip shows
// what they print.
import path from "node:path";
import { session, fixture, DOCS } from "../lib/session.mjs";
import { terminal } from "../lib/strip.mjs";
import { rewrite } from "../lib/critic.mjs";
import { rng } from "../lib/motion.mjs";

const PROMPT = "make lichen.md calmer to read: larger type, no panels";
const SET = ["reading.font=eb-garamond", "reading.size=20", "panel.left.open=false", "panel.right.open=false"];
const ASK = ["Dark theme for evening reading?", "--choice", "Dark=set theme=dark", "--choice", "Keep light", "--default", "Keep light"];
const CLOSING = "EB Garamond at 20, both panels closed. The theme is yours, so I asked.";
const P = [1010, 700];
// the document's changes: crossing one opens its actions bar
const MARKS = ".cm-content [data-change-id]";

/** lichen.md as clip II leaves it: #0–#2 accepted, #7 rejected, the other five open. */
export function lichenAfterII() {
  return rewrite(fixture("lichen-after.md"), (u, i) => (i <= 2 ? u.accepted : i === 7 ? u.original : u.source));
}

const indent = (out) => out.replace(/\n+$/, "").split("\n").map((l) => "    " + l);

export default {
  n: 6,
  duration: 12000,
  width: 1200,
  height: 862,
  key: 8600, // the calm page, the toast, the closing line
  endStill: 600,
  strip: true,
  caption: "VI. Larger type, on request",
  alt: 'The lichen essay in redline. In a terminal strip below, the writer asks: "make lichen.md calmer to read: larger type, no panels". The agent\'s commands appear. Both side panels close and the essay resets in larger EB Garamond, with a note naming the agent\'s changes and an Undo button. A question follows in the corner, "Dark theme for evening reading?", with buttons Dark and Keep light; the writer chooses Keep light.',
  async record(env) {
    const file = path.join(DOCS, "essays/lichen.md");
    // the person chose the theme and the name a while ago; the panels and the font are defaults,
    // so the agent may change them (a value the person set is refused unless they ask)
    const s = await session(env, 6, {
      files: { [file]: lichenAfterII() },
      open: file,
      person: { theme: "light", author: "wren" },
      fileValues: false,
      backdate: 8,
      init: () => sessionStorage.setItem("redline.tip.shown", "recording"),
      ready: () => document.querySelectorAll("[data-card]").length === 5,
    });
    const { stage, close } = s;
    const page = stage.page;
    await page.evaluate(() => document.activeElement?.blur?.());
    const strip = await terminal(env, stage, 6);
    strip.prompt(PROMPT, 400, 2200, 2300, rng(env.seed * 31 + 6));

    // 2.6: context, the settings line only
    await stage.until(2600 - 17);
    strip.line(2600, "  $ redline context lichen.md --as claude");
    const settings = s.agent("claude", ["context", "lichen.md"]).split("\n").filter((l) => l.startsWith("settings"));
    if (!settings.length) throw new Error("redline context printed no settings line");
    strip.line(2780, "    " + settings[0]);

    // 3.4: ui set; 150ms later the page cuts to the new type, both panels gone, and the toast
    await stage.until(3400 - 17);
    strip.line(3400, `  $ redline ui set ${SET.join(" ")}`);
    await stage.until(3450 - 17);
    const set = indent(await stage.external(() => s.agent("claude", ["ui", "set", ...SET]), () => !document.querySelector("[data-card]"), { what: "ui set" }));
    if (stage.t > 3700) throw new Error(`plate 6: the page took until ${stage.t} ms to follow ui set`);
    set.forEach((l, i) => strip.line(3700 + 120 * i, l));
    // the cursor comes in with the cut (before it, P is on a review card)
    await stage.place(...P);

    // 5.4: the question; its chip pops in at the document's corner
    await stage.until(5400 - 17);
    strip.line(5400, `  $ redline ask "${ASK[0]}" --choice "${ASK[2]}" --choice "${ASK[4]}" --default "${ASK[6]}"`);
    await stage.until(5450 - 17);
    const asked = (await stage.external(() => s.agent("claude", ["ask", ...ASK]), () => !!document.querySelector(".rl-chip.rl-pop button"), { what: "ask" }))
      .replace(/^question \S+: unanswered by .+?, (?=")/m, "question …: unanswered by …, "); // its id and deadline change every take
    indent(asked).forEach((l, i) => strip.line(5650 + 120 * i, l));

    // 6.0–7.4: Keep light
    const keep = await stage.box(".rl-chip.rl-pop button:has-text('Keep light')");
    const at = [keep.x + keep.width / 2, keep.y + keep.height / 2];
    await stage.until(6000);
    // under 450ms on the button from entry to release, or its tooltip opens
    await stage.moveTo(...at, { duration: 820, overshoot: false, avoid: MARKS });
    await stage.expectAt(at, ".rl-chip.rl-pop button");
    await stage.click({ dwell: 150 });
    await stage.framesUntil(() => !document.querySelector(".rl-chip.rl-pop"), 40);
    if (stage.t > 7800) throw new Error(`plate 6 runs late: the chip went at ${stage.t} ms`);

    // 8.0: claude's closing line
    await stage.until(8000 - 17);
    strip.line(8000, "  " + CLOSING);

    // 9.0–10.4: just short of Undo, then back to P for the last 0.6s
    const undo = await stage.box(".rl-toast button:has-text('Undo')");
    await stage.until(9000);
    await stage.moveTo(undo.x + undo.width + 18, undo.y + undo.height / 2 + 2, { avoid: MARKS });
    await stage.until(10400);
    await stage.moveTo(...P, { duration: this.duration - this.endStill - 10400, avoid: MARKS });
    await stage.until(this.duration);
    return close();
  },
};
