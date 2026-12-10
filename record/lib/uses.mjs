// What the shots of montage IV (record/montages/4-uses.mjs) share.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fixture } from "./session.mjs";

/** Where the cursor rests at both ends of every shot: the right panel's empty foot. */
export const P = [1010, 700];

/** The document's changes: crossing one opens its actions bar. */
export const MARKS = ".cm-content [data-change-id]";

/**
 * A fixture SVG drawn as a JPEG at `file` (a blog post's photo): rendered by the take's own
 * browser, so the bytes are the same on every machine with the same Chromium.
 */
export async function svgToJpeg(browser, name, file, { width = 1200, height = 675, quality = 86 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  try {
    const page = await ctx.newPage();
    await page.setContent(`<style>html,body{margin:0}svg{display:block}</style>${fixture(name)}`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, await page.screenshot({ type: "jpeg", quality }));
  } finally {
    await ctx.close();
  }
}

/** In the page: the text of every review card, in order. */
export function cardTexts() {
  return [...document.querySelectorAll("[data-card]")].map((c) => c.textContent);
}
