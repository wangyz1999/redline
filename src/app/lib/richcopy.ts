/**
 * Copy a markdown post as rich text, for pasting into an editor that takes formatted text
 * but not markdown (Medium, Substack, Google Docs). Suggestions are accepted, comments,
 * the settings line and the front matter dropped; images travel inside the HTML as data
 * URLs, so the editor receiving it does not need to reach this machine.
 */
import MarkdownIt from "markdown-it";
import { cleanText, frontMatterRange, readConfig } from "../../core/index.ts";
import { sanitizeHtml } from "./inline.ts";
import { assetUrl, loadImage } from "./pdfimage.ts";

const md = new MarkdownIt({ html: true, linkify: true, typographer: true });

export interface RichCopy {
  html: string;
  text: string;
  /** What the receiving editor may not keep. */
  warnings: string[];
  images: number;
  missing: string[];
}

/** The post's body (suggestions accepted) and its front-matter title. */
export function postBody(src: string): { body: string; title: string | null } {
  const { range } = readConfig(src);
  let text = range ? src.slice(0, range[0]) + src.slice(range[1]) : src;
  text = cleanText(text);
  let title: string | null = null;
  const fm = frontMatterRange(text);
  if (fm) {
    const t = /^title[ \t]*:[ \t]*(.+)$/m.exec(text.slice(0, fm[1]));
    if (t) title = t[1].trim().replace(/^["']|["']$/g, "");
    text = text.slice(fm[1]);
  }
  return { body: text.replace(/^\s+/, "").replace(/\s+$/, "\n"), title };
}

async function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export async function richCopy(src: string): Promise<RichCopy> {
  const { body, title } = postBody(src);
  const warnings: string[] = [];
  const tokens = md.parse(body, {});
  if (tokens.some((t) => t.type === "table_open")) warnings.push("Tables: Medium has none; they paste as plain paragraphs.");
  if (/(^|[^\\$])\$[^\s$][^$\n]*\$/.test(body) || /\$\$[^]+?\$\$/.test(body)) warnings.push("Math: pasted as its TeX source.");
  if (tokens.some((t) => t.type === "html_block" && !/^<!--/.test(t.content.trim()))) warnings.push("HTML blocks: most editors drop them.");
  let html = md.render(body);
  if (title && !/^#\s/m.test(body)) html = `<h1>${md.utils.escapeHtml(title)}</h1>\n${html}`;
  const t = document.createElement("template");
  t.innerHTML = sanitizeHtml(html);
  let images = 0;
  const missing: string[] = [];
  await Promise.all(
    [...t.content.querySelectorAll("img")].map(async (img) => {
      const ref = img.getAttribute("src") ?? "";
      if (!ref || /^(https?:|data:)/i.test(ref)) return;
      try {
        const loaded = await loadImage(assetUrl(decodeURI(ref)));
        const src = loaded.src.startsWith("data:") ? loaded.src : await dataUrl(await (await fetch(loaded.src)).blob());
        img.setAttribute("src", src);
        images++;
      } catch {
        missing.push(ref);
      }
    }),
  );
  const out = t.innerHTML;
  return { html: out, text: body, warnings, images, missing };
}

/** Put HTML (with a plain-text fallback) on the clipboard. */
export async function copyHtml(html: string, text: string): Promise<void> {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    await navigator.clipboard.write([
      new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) }),
    ]);
    return;
  }
  // older browsers: copy a selection of rendered HTML
  const el = document.createElement("div");
  el.contentEditable = "true";
  el.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
  el.innerHTML = html;
  document.body.append(el);
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  document.execCommand("copy");
  sel.removeAllRanges();
  el.remove();
}
