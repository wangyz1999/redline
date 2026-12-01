/**
 * Small HTML renderers for text shown outside the editor: comment notes in the review feed
 * (inline markdown, no HTML) and table cells in the document (inline markdown, KaTeX,
 * colored spans and CriticMarkup).
 */
import MarkdownIt from "markdown-it";
import katexPlugin from "@vscode/markdown-it-katex";
import katex from "katex";
import { parse } from "../../core/index.ts";

const notes = new MarkdownIt({ html: false, linkify: true });
const cells = new MarkdownIt({ html: true, linkify: true });
// The plugin is CommonJS with a `default` export; bundlers differ on unwrapping it.
const mathPlugin = ((katexPlugin as any).default ?? katexPlugin) as typeof katexPlugin;
cells.use(mathPlugin, { katex, throwOnError: false } as any);

for (const md of [notes, cells]) {
  const base = md.renderer.rules.link_open ?? ((t, i, o, _e, s) => s.renderToken(t, i, o));
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    tokens[idx].attrSet("target", "_blank");
    tokens[idx].attrSet("rel", "noopener noreferrer");
    return base(tokens, idx, options, env, self);
  };
}

const DANGEROUS = "script,iframe,object,embed,link,meta,base,form,style,frame,frameset,noscript,template,textarea,input,button,select";

export function sanitizeHtml(html: string): string {
  const t = document.createElement("template");
  t.innerHTML = html;
  t.content.querySelectorAll(DANGEROUS).forEach((e) => e.remove());
  t.content.querySelectorAll("*").forEach((el) => {
    for (const a of [...el.attributes]) {
      const name = a.name.toLowerCase();
      if (name.startsWith("on") || name === "srcdoc") el.removeAttribute(a.name);
      else if (["href", "src", "xlink:href", "action", "formaction"].includes(name) && /^\s*(javascript|vbscript|data:text\/html)/i.test(a.value)) {
        el.removeAttribute(a.name);
      }
    }
  });
  return t.innerHTML;
}

export function renderNote(text: string): string {
  return notes.renderInline(text);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * A table cell's raw source as HTML. `idAt(localOffset)` gives the document-wide id of the
 * change starting at that offset in the cell, so marks in a cell link to their cards.
 */
export function renderCell(raw: string, idAt: (local: number) => number | undefined): string {
  const { segments } = parse(raw);
  let html = "";
  for (const seg of segments) {
    if (seg.type === "text") {
      html += cells.renderInline(seg.text);
      continue;
    }
    const c = seg.change;
    const id = idAt(c.start);
    const attr = id === undefined ? "" : ` data-change-id="${id}"`;
    const part = (tag: string, cls: string, text: string) =>
      text ? `<${tag} class="${cls}"${attr}>${cells.renderInline(text)}</${tag}>` : "";
    if (c.kind === "insert") html += part("ins", "cm-lp-ins", c.newText);
    else if (c.kind === "delete") html += part("del", "cm-lp-del", c.oldText);
    else if (c.kind === "replace") html += part("del", "cm-lp-del", c.oldText) + part("ins", "cm-lp-ins", c.newText);
    else if (c.kind === "highlight") html += part("mark", "cm-lp-mark", c.oldText);
    const thread = c.notes.filter((n) => n.text.trim());
    if (thread.length) html += `<span class="cm-lp-chip mini"${attr} title="${esc(thread.map((n) => n.text).join("\n"))}">${thread.length}</span>`;
  }
  return sanitizeHtml(html);
}
