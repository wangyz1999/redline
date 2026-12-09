// III. Asked and answered (motion.md §2): Wren selects a phrase and comments; the agent's
// reply lands in the same thread. The clip ends on the answer.
import { readFileSync } from "node:fs";
import path from "node:path";
import { session, fixture, DOCS } from "../lib/session.mjs";
import { rng } from "../lib/motion.mjs";

const PHRASE = "they are in Africa, Gilbert";
const ASK = "Too cheeky for Ruth?";
const REPLY = "{>>@claude: Fond, not cheeky. It is the line she will remember; I would keep it.<<}";
// where the cursor starts and ends: blank paper under the letter (at motion's 1010, 700 the
// feed's last card has its Reject button by the end)
const P = [720, 590];
// the document's changes: crossing one opens its actions bar
const MARKS = ".cm-content [data-change-id]";

export default {
  n: 3,
  duration: 11000,
  width: 1200,
  height: 750,
  key: 8400,
  endStill: 1200,
  caption: "III. Asked and answered",
  alt: 'In a letter to a friend, the writer selects "they are in Africa, Gilbert" and comments "Too cheeky for Ruth?". A moment later the agent\'s reply appears beneath it in the same thread: "Fond, not cheeky. It is the line she will remember; I would keep it."',
  async record(env) {
    const file = path.join(DOCS, "letters/letter.md");
    const { stage, close } = await session(env, 3, { files: { [file]: fixture("letter.md") }, open: file, ready: () => document.querySelectorAll("[data-card]").length === 2 });
    const page = stage.page;
    await page.evaluate(() => document.activeElement?.blur?.());
    await stage.place(...P);

    // 0.5–1.8: to the phrase, then drag across it
    await stage.until(500);
    const r = await stage.textRect(PHRASE);
    const first = r.rects[0], last = r.rects.at(-1);
    const y0 = first.y + first.h / 2, y1 = last.y + last.h / 2;
    await stage.moveTo(first.x + 1, y0, { avoid: MARKS });
    await stage.hold(90);
    await stage.drag(last.x + last.w - 0.5, y1);

    // the bubble's Comment
    await stage.framesUntil(() => !!document.querySelector("[aria-label=Selection]"), 20);
    await stage.hold(160); // the bubble settles where the selection ended
    const btn = await stage.box("[aria-label=Selection] button:has-text('Comment')");
    const at = [btn.x + btn.width / 2 + 2, btn.y + btn.height / 2 + 1];
    await stage.moveTo(...at);
    await stage.expectAt(at, "[aria-label=Selection] button");
    await stage.click({ dwell: 200 });

    // the question, then Enter
    await stage.framesUntil(() => document.activeElement?.getAttribute("aria-label") === "Comment", 30);
    await stage.hold(160);
    await stage.type(ASK, rng(env.seed * 17 + 3), { within: 1800 });
    await stage.hold(160);
    await page.keyboard.press("Enter");
    await stage.framesUntil(() => document.querySelectorAll("[data-card]").length === 3, 30);
    if (stage.t > 5600) throw new Error(`plate 3 runs late: the comment landed at ${stage.t} ms`);
    // Esc: the selection collapses and its bubble goes
    await stage.hold(300);
    await stage.key("Escape", { cap: "Esc" });

    // 6.6: the agent's turn, a reply inside the same thread
    await stage.until(6600 - 17);
    const now = readFileSync(file, "utf8");
    const asked = `{==${PHRASE}==}{>>@wren: ${ASK}<<}`;
    if (!now.includes(asked)) throw new Error(`the page wrote the comment differently:\n${now}`);
    await stage.agentWrite(file, now.replace(asked, asked + REPLY), () => [...document.querySelectorAll("[data-card]")].some((c) => c.textContent.includes("Fond, not cheeky")));

    // 7.4: rest near the reply, around the phrase (the cursor waits just above it)
    await stage.until(7400);
    const reply = await stage.textRect("Fond, not cheeky.", { root: "[data-card]" });
    await stage.moveTo(reply.x + reply.w + 28, reply.y + reply.h + 14, { avoid: MARKS });
    // back to P, then the end still (the page fades the poster in over it)
    await stage.until(this.duration - this.endStill - 900);
    await stage.moveTo(...P, { duration: 900, avoid: MARKS });
    await stage.until(this.duration);
    return close();
  },
};
