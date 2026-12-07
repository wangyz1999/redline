/**
 * CriticMarkup in a LaTeX file, turned into commands of the `changes` package, so the file
 * compiles to a PDF that shows the open suggestions as tracked changes:
 *
 *   {++new++}        \added{new}
 *   {--old--}        \deleted{old}
 *   {~~old~>new~~}   \replaced{new}{old}
 *   {==text==}       \highlight{text}
 *   {>>@who: note<<} \comment{who: note}
 *
 * A change LaTeX cannot carry inside a command argument (one that crosses a table cell, an
 * environment boundary or unbalanced braces, or sits inside math) is written accepted.
 */
import { parse, type Change } from "./critic.js";
import { scanTex } from "./tex.js";

/** Escape plain text (a reviewer's note) for LaTeX. */
export function escapeTex(text: string): string {
  return text.replace(/[\\{}%#&_^~$]/g, (c) =>
    c === "\\" ? "\\textbackslash{}" : c === "^" ? "\\^{}" : c === "~" ? "\\~{}" : `\\${c}`,
  );
}

/** Whether `s` can sit inside one argument: balanced braces, no cell or row breaks, no environment edges. */
function argSafe(s: string): boolean {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\") {
      if (s[i + 1] === "\\") return false;
      i++;
      continue;
    }
    if (ch === "%") return false;
    if (ch === "&") return false;
    if (ch === "{") depth++;
    else if (ch === "}" && --depth < 0) return false;
  }
  return depth === 0 && !/\\(begin|end)\s*\{/.test(s) && !/\n[ \t]*\n/.test(s);
}

export function toChangesLatex(src: string): string {
  const parsed = parse(src, "latex");
  const scan = scanTex(src, parsed);
  const inMath = (c: Change) => scan.math.some((m) => c.start > m.start && c.end < m.end);
  let out = "";
  let last = 0;
  for (const c of parsed.changes) {
    out += src.slice(last, c.start);
    last = c.end;
    const notes = c.notes
      .filter((n) => n.text.trim())
      .map((n) => `\\comment{${escapeTex(`${n.author ? `${n.author}: ` : ""}${n.text}`)}}`)
      .join("");
    const math = inMath(c);
    const safe = (s: string) => !math && argSafe(s);
    switch (c.kind) {
      case "insert":
        out += safe(c.newText) ? `\\added{${c.newText}}` : c.newText;
        break;
      case "delete":
        out += safe(c.oldText) ? `\\deleted{${c.oldText}}` : "";
        break;
      case "replace":
        out += safe(c.newText) && safe(c.oldText) ? `\\replaced{${c.newText}}{${c.oldText}}` : c.newText;
        break;
      case "highlight":
        out += safe(c.oldText) ? `\\highlight{${c.oldText}}` : c.oldText;
        break;
      case "comment":
        break;
    }
    if (!math) out += notes;
  }
  out += src.slice(last);
  return out;
}

/** Load the `changes` package in a root file (before `\begin{document}`), unless it already does. */
export function withChangesPackage(src: string, final = false): string {
  if (/\\usepackage\s*(\[[^\]]*\])?\s*\{[^}]*\bchanges\b[^}]*\}/.test(src)) return src;
  const at = src.search(/\\begin\s*\{document\}/);
  if (at < 0) return src;
  // on the same line, so line numbers in LaTeX's errors still match the file
  return `${src.slice(0, at)}\\usepackage${final ? "[final]" : ""}{changes}${src.slice(at)}`;
}
