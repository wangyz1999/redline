/**
 * LaTeX formatting as plain edits on the source, the counterpart of format.ts for `.tex`
 * files: wrap a selection in a command or unwrap it, make lines a section or plain text,
 * wrap lines in a list or an environment, insert blocks. Same result shape, so edits go
 * through an editor transaction (and so through suggesting mode).
 */
import type { FormatResult } from "./format.ts";

export type TexInline = "bold" | "italic" | "strike" | "code" | "math";
export const TEX_INLINE: Record<TexInline, [string, string, string]> = {
  bold: ["\\textbf{", "}", "bold text"],
  italic: ["\\emph{", "}", "emphasized text"],
  strike: ["\\sout{", "}", "struck text"],
  code: ["\\texttt{", "}", "code"],
  math: ["$", "$", "x^2"],
};
const SAME: Record<TexInline, RegExp> = {
  bold: /\\textbf\{$/,
  italic: /\\(emph|textit)\{$/,
  strike: /\\sout\{$/,
  code: /\\texttt\{$/,
  math: /\$$/,
};

/** Wrap [from, to) in a command, or unwrap it when it is that command's argument already. */
export function texToggleInline(src: string, from: number, to: number, kind: TexInline): FormatResult {
  const [open, close, placeholder] = TEX_INLINE[kind];
  const sel = src.slice(from, to);
  const before = SAME[kind].exec(src.slice(Math.max(0, from - 10), from));
  if (from !== to && before && src.slice(to, to + close.length) === close) {
    const start = from - before[0].length;
    return { edits: [{ from: start, to: to + close.length, insert: sel }], anchor: start, head: start + sel.length };
  }
  const inner = new RegExp(`^${SAME[kind].source.replace(/\$$/, "")}([^]*)${close === "}" ? "\\}" : "\\$"}$`).exec(sel);
  if (inner && balanced(inner[inner.length - 1])) {
    const body = inner[inner.length - 1];
    return { edits: [{ from, to, insert: body }], anchor: from, head: from + body.length };
  }
  const body = sel || placeholder;
  return { edits: [{ from, to, insert: open + body + close }], anchor: from + open.length, head: from + open.length + body.length };
}

function balanced(s: string): boolean {
  let d = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === "{") d++;
    else if (s[i] === "}" && --d < 0) return false;
  }
  return d === 0;
}

export function texWrapLink(src: string, from: number, to: number, url: string): FormatResult {
  const text = src.slice(from, to) || "link text";
  const open = `\\href{${url}}{`;
  return { edits: [{ from, to, insert: `${open}${text}}` }], anchor: from + open.length, head: from + open.length + text.length };
}

/** `\textcolor[HTML]{..}{..}` around the selection; null removes a color it sits in. */
export function texSetColor(src: string, from: number, to: number, color: string | null): FormatResult {
  const before = /\\textcolor\s*(?:\[[^\]]*\])?\s*\{[^}]*\}\s*\{$/.exec(src.slice(Math.max(0, from - 48), from));
  const sel = src.slice(from, to);
  if (before && src[to] === "}") {
    const start = from - before[0].length;
    if (color === null) return { edits: [{ from: start, to: to + 1, insert: sel }], anchor: start, head: start + sel.length };
    const open = colorOpen(color);
    return { edits: [{ from: start, to: from, insert: open }], anchor: start + open.length, head: start + open.length + sel.length };
  }
  if (color === null) return { edits: [], anchor: from, head: to };
  const open = colorOpen(color);
  const body = sel || "colored text";
  return { edits: [{ from, to, insert: `${open}${body}}` }], anchor: from + open.length, head: from + open.length + body.length };
}

function colorOpen(color: string): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  return hex ? `\\textcolor[HTML]{${hex[1].toUpperCase()}}{` : `\\textcolor{${color}}{`;
}

export type TexLine = "h1" | "h2" | "h3" | "h4" | "p" | "ul" | "ol" | "quote" | "task";
const SECTION: Record<string, string> = { h1: "section", h2: "subsection", h3: "subsubsection", h4: "paragraph" };
const HEADING = /^(\s*)\\(section|subsection|subsubsection|paragraph)(\*?)\s*\{([^]*)\}(\s*(?:\\label\{[^}]*\})?\s*)$/;

/** Make the lines of [from, to) a heading or plain text, or wrap them in a list or quote. */
export function texToggleLines(src: string, from: number, to: number, kind: TexLine): FormatResult {
  const a = src.lastIndexOf("\n", from - 1) + 1;
  let b = src.indexOf("\n", Math.max(from, to - (to > from && src[to - 1] === "\n" ? 1 : 0)));
  if (b < 0) b = src.length;
  const text = src.slice(a, b);
  if (kind === "h1" || kind === "h2" || kind === "h3" || kind === "h4" || kind === "p") {
    const out = text
      .split("\n")
      .map((line) => {
        const h = HEADING.exec(line);
        const body = h ? h[4] : line.trim();
        if (!body) return line;
        if (kind === "p") return h ? `${h[1]}${h[4]}` : line;
        if (h && h[2] === SECTION[kind]) return `${h[1]}${h[4]}`; // the same heading again: back to text
        return `${h ? h[1] : line.match(/^\s*/)![0]}\\${SECTION[kind]}${h ? h[3] : ""}{${body}}${h ? h[5] : ""}`;
      })
      .join("\n");
    return { edits: out === text ? [] : [{ from: a, to: b, insert: out }], anchor: a, head: a + out.length };
  }
  if (kind === "ul" || kind === "ol") {
    const env = kind === "ul" ? "itemize" : "enumerate";
    const other = kind === "ul" ? "enumerate" : "itemize";
    const wrapped = new RegExp(`^\\s*\\\\begin\\{(${env}|${other})\\}\\n([^]*)\\n\\s*\\\\end\\{\\1\\}\\s*$`).exec(text);
    if (wrapped) {
      // the same list again unwraps it; the other kind of list switches
      const out = wrapped[1] === env ? wrapped[2].replace(/^(\s*)\\item\s?/gm, "$1") : text.replace(new RegExp(`\\\\(begin|end)\\{${other}\\}`, "g"), `\\$1{${env}}`);
      return { edits: [{ from: a, to: b, insert: out }], anchor: a, head: a + out.length };
    }
    const items = text
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => `  \\item ${l.trim().replace(/^\\item\s*/, "")}`);
    const out = `\\begin{${env}}\n${items.length ? items.join("\n") : "  \\item "}\n\\end{${env}}`;
    const caret = a + `\\begin{${env}}\n  \\item `.length;
    return { edits: [{ from: a, to: b, insert: out }], anchor: caret, head: items.length ? a + out.length - `\n\\end{${env}}`.length : caret };
  }
  if (kind === "quote") {
    const wrapped = /^\s*\\begin\{quote\}\n([^]*)\n\s*\\end\{quote\}\s*$/.exec(text);
    const out = wrapped ? wrapped[1] : `\\begin{quote}\n${text || "Quoted text."}\n\\end{quote}`;
    return { edits: [{ from: a, to: b, insert: out }], anchor: a, head: a + out.length };
  }
  return { edits: [], anchor: from, head: to };
}

/** Insert an environment around the selection (or a placeholder) on lines of its own. */
export function texInsertEnv(src: string, from: number, to: number, env: string, placeholder: string, extra = ""): FormatResult {
  const body = src.slice(from, to) || placeholder;
  const lead = from === 0 ? "" : src[from - 1] !== "\n" ? "\n\n" : from > 1 && src[from - 2] !== "\n" ? "\n" : "";
  const after = to >= src.length ? "" : src[to] !== "\n" ? "\n\n" : to + 1 < src.length && src[to + 1] !== "\n" ? "\n" : "";
  const open = `\\begin{${env}}${extra}\n`;
  const insert = `${lead}${open}${body}\n\\end{${env}}${after}`;
  const start = from + lead.length + open.length;
  return { edits: [{ from, to, insert }], anchor: start, head: start + body.length };
}

/** A tabular with a header row, booktabs style, inside a table float. */
export function texTable(rows: number, cols: number): { text: string; select: [number, number] } {
  const head = Array.from({ length: cols }, (_, i) => `Column ${i + 1}`).join(" & ");
  const body = Array.from({ length: Math.max(1, rows - 1) }, () => Array.from({ length: cols }, () => "  ").join(" & ").trim() || " ").map((r) => `    ${r} \\\\`);
  const text = [
    "\\begin{table}[t]",
    "  \\centering",
    `  \\begin{tabular}{${"l".repeat(cols)}}`,
    "    \\toprule",
    `    ${head} \\\\`,
    "    \\midrule",
    ...body,
    "    \\bottomrule",
    "  \\end{tabular}",
    "  \\caption{Caption.}",
    "  \\label{tab:new}",
    "\\end{table}",
  ].join("\n");
  const at = text.indexOf("Column 1");
  return { text, select: [at, at + "Column 1".length] };
}

/** A figure float around an image reference. */
export function texFigure(ref: string, caption = "Caption."): string {
  return ["\\begin{figure}[t]", "  \\centering", `  \\includegraphics[width=\\linewidth]{${ref}}`, `  \\caption{${caption}}`, "\\end{figure}"].join("\n");
}
