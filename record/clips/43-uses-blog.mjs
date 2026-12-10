// Montage IV, shot 3. Blog post: markdown with YAML front matter (the chip reads Blog post),
// drawn as a card, and the post's photo by its relative path. File menu, Export, Copy as rich
// text: the post goes on the clipboard formatted, the photo inside it, ready for Medium.
import path from "node:path";
import { session, fixture, DOCS } from "../lib/session.mjs";
import { P, MARKS, svgToJpeg } from "../lib/uses.mjs";

export default {
  n: 43,
  duration: 6600,
  width: 1200,
  height: 750,
  key: 4600, // "Copied as rich text with 1 image"
  endStill: 1200,
  caption: "Blog post",
  alt: "A blog post with its front matter drawn as a card and a photo of a field wall. From the file menu the writer opens Export and copies the post as rich text, the photo with it.",
  async record(env) {
    const dir = path.join(DOCS, "uses/blog");
    const file = path.join(dir, "the-wall.md");
    await svgToJpeg(env.browser, "uses-wall.svg", path.join(dir, "images/wall.jpg"));
    const { stage, close } = await session(env, 43, {
      files: { [file]: fixture("uses-post.md") },
      open: file,
      // the card, both suggestions, and the photo drawn
      ready: () => !!document.querySelector(".cm-lp-frontmatter") && document.querySelectorAll("[data-card]").length === 2 && [...document.querySelectorAll(".cm-content img")].some((i) => i.complete && i.naturalWidth > 0),
    });
    const page = stage.page;
    await page.evaluate(() => document.activeElement?.blur?.());
    await stage.place(...P);

    // 0.6: the file menu
    const name = await stage.box("header button[aria-label^='File ']");
    // (past the name, by the chevron, so the arrow leaves it readable)
    const nameAt = [name.x + name.width * 0.8, name.y + name.height * 0.7];
    await stage.until(600);
    await stage.moveTo(...nameAt, { avoid: MARKS });
    await stage.expectAt(nameAt, "header button");
    await stage.click({ dwell: 140 });
    const ITEM = "[role=menu] [role=menuitem]:has-text('Export')";
    await stage.framesUntil(() => !!document.querySelector("[role=menu]"), 20);

    // Export…
    await stage.hold(120);
    const item = await stage.box(ITEM);
    // (right of the label, so the arrow leaves it readable)
    const itemAt = [item.x + item.width * 0.72, item.y + item.height * 0.6];
    await stage.moveTo(...itemAt, { duration: 380 });
    await stage.expectAt(itemAt, "[role=menuitem]");
    await stage.click({ dwell: 140 });
    await stage.framesUntil(() => !!document.querySelector("[role=dialog]"), 20);

    // Copy as rich text
    await stage.hold(160);
    const RICH = "[role=dialog] button:has-text('Copy as rich text')";
    const b = await stage.box(RICH);
    // (the tip past the label's end: the arrow hangs below and right of the words)
    const at = [b.x + b.width * 0.94, b.y + b.height * 0.74];
    // (no overshoot, a short dwell: the button's tooltip waits 450ms from the pointer's entry)
    await stage.moveTo(...at, { overshoot: false });
    await stage.expectAt(at, "[role=dialog] button");
    await stage.click({ dwell: 110 });
    await stage.framesUntil(() => [...document.querySelectorAll(".rl-toast")].some((t) => t.textContent.includes("Copied as rich text with 1 image")), 40);
    if (stage.t > 4600) throw new Error(`shot 43 runs late: copied at ${stage.t} ms`);
    // what went on the clipboard: the post as HTML, suggestions accepted, the photo inside
    const html = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      return (await item.getType("text/html")).text();
    });
    if (!/<h1>The slowest clock in the parish<\/h1>/.test(html) || !/<img [^>]*src="data:image\/jpeg;base64,/.test(html) || !html.includes("a faint line across") || html.includes("title:"))
      throw new Error(`the clipboard has: ${html.slice(0, 400)}`);

    // Esc: the dialog closes on the post, the toast stays (3.5 s)
    await stage.hold(380);
    await stage.key("Escape", { cap: "Esc" });
    await stage.framesUntil(() => !document.querySelector("[role=dialog]"), 20);
    await stage.until(this.duration - this.endStill - 800);
    await stage.moveTo(...P, { duration: 800, avoid: MARKS });
    await stage.until(this.duration);
    return close();
  },
};
