/**
 * Markdown formatting as plain edits on the source: wrap or unwrap inline markers, toggle
 * line prefixes, insert blocks. Each returns the edits to make (in source positions) and
 * the selection after them, so the caller can route the edit through an editor
 * transaction (and so through suggesting mode).
 */
import type { Edit } from "./textdiff.ts";

export interface FormatResult {
  edits: Edit[];
  /** Selection in the text after the edits. */
  anchor: number;
  head: number;
}

export type InlineFormat = "bold" | "italic" | "strike" | "code" | "math";
export const MARKERS: Record<InlineFormat, [string, string, string]> = {
  bold: ["**", "**", "bold text"],
  italic: ["*", "*", "italic text"],
  strike: ["~~", "~~", "struck text"],
  code: ["`", "`", "code"],
  math: ["$", "$", "x^2"],
};

/** Wrap [from, to) in markers, or unwrap it when it is wrapped already. */
export function toggleInline(src: string, from: number, to: number, kind: InlineFormat): FormatResult {
  const [open, close, placeholder] = MARKERS[kind];
  const sel = src.slice(from, to);
  const before = src.slice(from - open.length, from);
  const after = src.slice(to, to + close.length);
  // `*` must not match inside `**`
  const exact = kind !== "italic" || src[from - 2] !== "*" || src.slice(from - 3, from) === "***";
  if (from !== to && before === open && after === close && exact) {
    return {
      edits: [{ from: from - open.length, to: to + close.length, insert: sel }],
      anchor: from - open.length,
      head: to - open.length,
    };
  }
  if (sel.length > open.length + close.length && sel.startsWith(open) && sel.endsWith(close)) {
    const inner = sel.slice(open.length, sel.length - close.length);
    return { edits: [{ from, to, insert: inner }], anchor: from, head: from + inner.length };
  }
  // keep surrounding spaces outside the markers
  let a = from;
  let b = to;
  while (a < b && /\s/.test(src[a])) a++;
  while (b > a && /\s/.test(src[b - 1])) b--;
  const body = a === b ? placeholder : src.slice(a, b);
  return {
    edits: [{ from: a, to: b, insert: open + body + close }],
    anchor: a + open.length,
    head: a + open.length + body.length,
  };
}

export function wrapLink(src: string, from: number, to: number, url: string): FormatResult {
  const label = src.slice(from, to) || "link text";
  const insert = `[${label}](${url})`;
  return { edits: [{ from, to, insert }], anchor: from + 1, head: from + 1 + label.length };
}

const COLOR_SPAN = /^<span style="color:\s*([^";]+);?">([^]*)<\/span>$/;

/** Color the selection with an HTML span, or change / remove the color of a colored span. */
export function setColor(src: string, from: number, to: number, color: string | null): FormatResult {
  const sel = src.slice(from, to);
  const m = COLOR_SPAN.exec(sel);
  if (m) {
    const insert = color ? `<span style="color:${color}">${m[2]}</span>` : m[2];
    return { edits: [{ from, to, insert }], anchor: from, head: from + insert.length };
  }
  // the selection is the text inside a colored span: act on the span
  const open = src.lastIndexOf("<span style=\"color:", from);
  if (open >= 0) {
    const openEnd = src.indexOf(">", open) + 1;
    const close = src.indexOf("</span>", to);
    if (openEnd === from && close === to) {
      const insert = color ? `<span style="color:${color}">${sel}</span>` : sel;
      return { edits: [{ from: open, to: close + 7, insert }], anchor: open, head: open + insert.length };
    }
  }
  if (!color) return { edits: [], anchor: from, head: to };
  const body = sel || "colored text";
  const insert = `<span style="color:${color}">${body}</span>`;
  const start = from + insert.indexOf(">") + 1;
  return { edits: [{ from, to, insert }], anchor: start, head: start + body.length };
}

function lineRange(src: string, from: number, to: number): { start: number; end: number } {
  const start = src.lastIndexOf("\n", from - 1) + 1;
  let end = src.indexOf("\n", to > from && src[to - 1] === "\n" ? to - 1 : to);
  if (end < 0) end = src.length;
  return { start, end };
}

const HEADING = /^(#{1,6})[ \t]+/;
const BULLET = /^([ \t]*)[-*+][ \t]+(\[[ xX]\][ \t]+)?/;
const ORDERED = /^([ \t]*)\d{1,9}[.)][ \t]+/;
const QUOTE = /^>[ \t]?/;

export type LineFormat = "h1" | "h2" | "h3" | "h4" | "p" | "ul" | "ol" | "quote" | "task";

/** Toggle a line prefix on every line the selection touches, one minimal edit per line. */
export function toggleLines(src: string, from: number, to: number, kind: LineFormat): FormatResult {
  const { start, end } = lineRange(src, from, to);
  const lines = src.slice(start, end).split("\n");
  const has = (l: string) =>
    kind === "ul"
      ? BULLET.test(l) && !/\[[ xX]\]/.test(BULLET.exec(l)![0])
      : kind === "task"
        ? /^[ \t]*[-*+][ \t]+\[[ xX]\]/.test(l)
        : kind === "ol"
          ? ORDERED.test(l)
          : kind === "quote"
            ? QUOTE.test(l)
            : kind === "p"
              ? false
              : HEADING.exec(l)?.[1].length === Number(kind[1]);
  const nonEmpty = lines.filter((l) => l.trim());
  const removing = kind !== "p" && nonEmpty.length > 0 && nonEmpty.every(has);
  const edits: Edit[] = [];
  let pos = start;
  let n = 0;
  let delta = 0;
  let firstDelta = 0;
  lines.forEach((line, k) => {
    const strip = (l: string) =>
      l.replace(HEADING, "").replace(QUOTE, "").replace(BULLET, "$1").replace(ORDERED, "$1");
    let next = line;
    if (line.trim()) {
      if (removing) next = kind.startsWith("h") ? line.replace(HEADING, "") : strip(line);
      else {
        const bare = strip(line);
        const indent = /^[ \t]*/.exec(bare)![0];
        const rest = bare.slice(indent.length);
        n++;
        next =
          kind === "ul"
            ? `${indent}- ${rest}`
            : kind === "task"
              ? `${indent}- [ ] ${rest}`
              : kind === "ol"
                ? `${indent}${n}. ${rest}`
                : kind === "quote"
                  ? `> ${bare}`
                  : kind === "p"
                    ? bare
                    : `${"#".repeat(Number(kind[1]))} ${rest}`;
      }
    }
    if (next !== line) {
      // minimal edit: common prefix / suffix of the line
      let p = 0;
      while (p < line.length && p < next.length && line[p] === next[p]) p++;
      let s = 0;
      while (s < line.length - p && s < next.length - p && line[line.length - 1 - s] === next[next.length - 1 - s]) s++;
      edits.push({ from: pos + p, to: pos + line.length - s, insert: next.slice(p, next.length - s) });
      delta += next.length - line.length;
      if (k === 0) firstDelta = next.length - line.length;
    }
    pos += line.length + 1;
  });
  const anchor = Math.max(start, from + firstDelta);
  return { edits, anchor, head: Math.max(anchor, to + delta) };
}

/** Insert a block (code fence, display math, table) on lines of its own around the selection. */
export function insertBlock(src: string, from: number, to: number, open: string, close: string, placeholder: string): FormatResult {
  const body = src.slice(from, to) || placeholder;
  const lead = from === 0 ? "" : src[from - 1] !== "\n" ? "\n\n" : from > 1 && src[from - 2] !== "\n" ? "\n" : "";
  const after = to >= src.length ? "" : src[to] !== "\n" ? "\n\n" : to + 1 < src.length && src[to + 1] !== "\n" ? "\n" : "";
  const insert = `${lead}${open}${open ? "\n" : ""}${body}${close ? "\n" : ""}${close}${after}`;
  const start = from + lead.length + open.length + (open ? 1 : 0);
  return { edits: [{ from, to, insert }], anchor: start, head: start + body.length };
}

export const PALETTE: { name: string; value: string }[] = [
  { name: "Red", value: "#d1383d" },
  { name: "Orange", value: "#d9711c" },
  { name: "Gold", value: "#b8860b" },
  { name: "Forest", value: "#2b8a3e" },
  { name: "Teal", value: "#0f8b8d" },
  { name: "Blue", value: "#2f6fde" },
  { name: "Purple", value: "#8250df" },
  { name: "Pink", value: "#c2367f" },
  { name: "Gray", value: "#6e7781" },
];
