// Montage V, Markdown: a blog post with the agent's suggestions in it (its front matter card
// just above the view). The document is the editor: under the table Wren types `/`, picks Math
// block and writes a formula; when the caret leaves for "map lichen" the formula draws and the
// bold's ** show.
import { session, fixture } from "../lib/session.mjs";
import { rng } from "../lib/motion.mjs";
import { at, P, MARKS, FRAME, docHas, expectClean, scrollToLine } from "../lib/formats.mjs";

const FORMULA = "d(t) = r\\,(t - t_0)";

export default {
  n: 52,
  ...FRAME,
  duration: 5200,
  key: 4800, // the formula drawn, ** around the bold, the pointer off the words
  endStill: 0,
  caption: "Markdown",
  alt: "A blog post in markdown with the agent's suggestions. Under its table the writer types a slash, picks Math block from the menu and types a formula; when she clicks back into the bold words \"map lichen\", the formula draws as an equation and the asterisks around the bold words appear.",
  async record(env) {
    const file = at("blog", "reading.md");
    const { stage, close } = await session(env, 52, {
      files: { [file]: fixture("formats-post.md") },
      open: file,
      ready: () => document.querySelectorAll("[data-card]").length === 2 && !!document.querySelector(".cm-content .cm-lp-table"),
    });
    const page = stage.page;
    await page.evaluate(() => document.activeElement?.blur?.());
    // before frame 0: the post's title at the top (the front matter card above it), so the
    // caret under the table stays clear of the editor's bottom scroll margin and nothing jumps
    await scrollToLine(stage, "^Reading a wall$", 30);
    await expectClean(stage);
    await stage.place(...P);

    // 0.4: to the empty line under the table (right of where the menu opens), click
    await stage.until(350);
    const table = await stage.box(".cm-content .cm-lp-table");
    const below = [Math.round(table.x + table.width * 0.5), Math.round(table.y + table.height + 26)];
    await stage.moveTo(...below, { duration: 720, avoid: MARKS });
    await stage.click({ dwell: 160 });
    await stage.hold(60);

    // `/`, then "ma": the menu narrows to Math block; Enter puts $$ … $$ in its place
    await stage.key("/");
    await stage.framesUntil(() => !!document.querySelector("[aria-label='Insert a block']"), 20);
    await stage.hold(360);
    await stage.type("ma", rng(env.seed * 13 + 52), { within: 160 });
    await stage.framesUntil(() => document.querySelector("[aria-label='Insert a block'] [aria-selected=true]")?.textContent.includes("Math block"), 10);
    await stage.hold(220);
    await stage.key("Enter");
    await stage.framesUntil(() => !document.querySelector("[aria-label='Insert a block']"), 10);
    await stage.hold(100);
    await stage.type(FORMULA, rng(env.seed * 17 + 52), { within: 900 });
    await stage.framesUntil(docHas, 10, FORMULA);
    await stage.hold(160);

    // to the bold words and click in: the formula draws, and ** shows around them
    const bold = await stage.textRect("map lichen");
    // at the end of the words, so the I-beam does not sit on them
    await stage.moveTo(bold.x + bold.w - 1.5, bold.y + bold.h * 0.55, { duration: 620, avoid: MARKS });
    await stage.click({ dwell: 160 });
    await stage.framesUntil(() => !!document.querySelector(".cm-content .katex-display, .cm-content .katex") && [...document.querySelectorAll(".cm-content")].some((c) => c.textContent.includes("**map lichen**")), 20);
    if (stage.t > 4600) throw new Error(`plate 52 runs late: the formula drew at ${stage.t} ms`);

    // back to rest
    await stage.hold(180);
    await stage.moveTo(...P, { duration: 560, overshoot: false, avoid: MARKS });
    await stage.until(this.duration);
    const saved = (await import("node:fs")).readFileSync(file, "utf8");
    if (!saved.includes(`$$\n${FORMULA}\n$$`)) throw new Error(`the formula was not saved as a math block:\n${saved}`);
    return close();
  },
};
