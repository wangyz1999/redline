/**
 * Typst formatting as plain edits on the source, the counterpart of format.ts (markdown) and
 * texformat.ts (LaTeX) for `.typ` files. Same result shape, so edits go through an editor
 * transaction (and so through suggesting mode).
 */
import { insertBlock, type FormatResult } from "./format.ts";
import type { Edit } from "./textdiff.ts";

export type TypstInline = "bold" | "italic" | "strike" | "code" | "math";
const INLINE: Record<TypstInline, [string, string, string]> = {
  bold: ["*", "*", "strong text"],
  italic: ["_", "_", "emphasized text"],
  strike: ["#strike[", "]", "struck text"],
  code: ["`", "`", "code"],
  math: ["$", "$", "x^2"],
};

function wrapToggle(src: string, from: number, to: number, open: string, close: string, placeholder: string): FormatResult {
  const sel = src.slice(from, to);
  if (from !== to && src.slice(from - open.length, from) === open && src.slice(to, to + close.length) === close) {
    const start = from - open.length;
    return { edits: [{ from: start, to: to + close.length, insert: sel }], anchor: start, head: start + sel.length };
  }
  if (sel.length >= open.length + close.length && sel.startsWith(open) && sel.endsWith(close)) {
    const body = sel.slice(open.length, sel.length - close.length);
    return { edits: [{ from, to, insert: body }], anchor: from, head: from + body.length };
  }
  const body = sel || placeholder;
  return { edits: [{ from, to, insert: open + body + close }], anchor: from + open.length, head: from + open.length + body.length };
}

export function typstToggleInline(src: string, from: number, to: number, kind: TypstInline): FormatResult {
  const [open, close, placeholder] = INLINE[kind];
  return wrapToggle(src, from, to, open, close, placeholder);
}

export function typstWrapLink(src: string, from: number, to: number, url: string): FormatResult {
  return wrapToggle(src, from, to, `#link("${url.replace(/"/g, '\\"')}")[`, "]", "link text");
}

/** Color a selection with `#text(fill: ...)`, or take the color off when it has one. */
export function typstSetColor(src: string, from: number, to: number, color: string | null): FormatResult {
  const before = /#text\(fill: [^)\n]*\)\[$/.exec(src.slice(Math.max(0, from - 60), from));
  if (before && src[to] === "]") {
    const start = from - before[0].length;
    const sel = src.slice(from, to);
    const insert = color ? `#text(fill: rgb("${color}"))[${sel}]` : sel;
    const at = color ? start + insert.length - 1 - sel.length : start;
    return { edits: [{ from: start, to: to + 1, insert }], anchor: at, head: at + sel.length };
  }
  if (!color) return { edits: [], anchor: from, head: to };
  return wrapToggle(src, from, to, `#text(fill: rgb("${color}"))[`, "]", "text");
}

const HEADING = /^(=+)[ \t]+/;
const BULLET = /^([ \t]*)[-+][ \t]+/;

export type TypstLine = "h1" | "h2" | "h3" | "h4" | "p" | "ul" | "ol" | "quote" | "task";

/** Make every line the selection touches a heading, a list item or plain text (or undo it). */
export function typstToggleLines(src: string, from: number, to: number, kind: TypstLine): FormatResult {
  const start = src.lastIndexOf("\n", from - 1) + 1;
  const e = src.indexOf("\n", to);
  const end = e < 0 ? src.length : e;
  if (kind === "quote") {
    const body = src.slice(start, end);
    const insert = `#quote(block: true)[\n${body}\n]`;
    return { edits: [{ from: start, to: end, insert }], anchor: start + 20, head: start + 20 + body.length };
  }
  if (kind === "task") return { edits: [], anchor: from, head: to };
  const lines = src.slice(start, end).split("\n");
  const prefix = kind === "ul" ? "- " : kind === "ol" ? "+ " : kind === "p" ? "" : `${"=".repeat(Number(kind[1]))} `;
  const has = (l: string) =>
    kind === "ul" ? /^[ \t]*-[ \t]+/.test(l) : kind === "ol" ? /^[ \t]*\+[ \t]+/.test(l) : kind === "p" ? false : HEADING.exec(l)?.[1].length === Number(kind[1]);
  const nonEmpty = lines.filter((l) => l.trim());
  const removing = kind !== "p" && nonEmpty.length > 0 && nonEmpty.every(has);
  const edits: Edit[] = [];
  let pos = start;
  let delta = 0;
  let firstDelta = 0;
  lines.forEach((line, k) => {
    let next = line;
    if (line.trim()) {
      const bare = line.replace(HEADING, "").replace(BULLET, "$1");
      if (removing) next = bare;
      else {
        const indent = /^[ \t]*/.exec(bare)![0];
        next = kind.startsWith("h") ? `${prefix}${bare.trimStart()}` : `${indent}${prefix}${bare.slice(indent.length)}`;
      }
    }
    if (next !== line) {
      edits.push({ from: pos, to: pos + line.length, insert: next });
      delta += next.length - line.length;
      if (k === 0) firstDelta = next.length - line.length;
    }
    pos += line.length + 1;
  });
  const anchor = Math.max(start, from + firstDelta);
  return { edits, anchor, head: Math.max(anchor, to + delta) };
}

export function typstCodeBlock(src: string, from: number, to: number): FormatResult {
  return insertBlock(src, from, to, "```", "```", "code");
}

/** Display math: spaces inside the dollars make it a block. */
export function typstMathBlock(src: string, from: number, to: number): FormatResult {
  return insertBlock(src, from, to, "$", "$", "x^2");
}

export function typstTable(rows: number, cols: number): { text: string; select: [number, number] } {
  const head = Array.from({ length: cols }, (_, k) => `[*Column ${k + 1}*]`).join(", ");
  const body = Array.from({ length: Math.max(1, rows - 1) }, () => `  ${Array.from({ length: cols }, () => "[]").join(", ")},`).join("\n");
  const text = `#table(\n  columns: ${cols},\n  ${head},\n${body}\n)`;
  const at = text.indexOf("Column 1");
  return { text, select: [at, at + "Column 1".length] };
}

export function typstFigure(ref: string, caption = "Caption."): string {
  return `#figure(\n  image("${ref.replace(/"/g, '\\"')}"),\n  caption: [${caption}],\n)`;
}
