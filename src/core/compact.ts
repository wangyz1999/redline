/**
 * Compact export: the same document in fewer characters, rendering the same.
 *
 * For forms that count the markdown you paste (OpenReview counts every character, a line
 * break as two). The file stays as written; compaction happens on the way out (copy, export,
 * and the count of what will be pasted). Every rule below is lossless under CommonMark + GFM
 * (`test/compact.test.ts` renders before and after and compares the HTML):
 *
 *   tables       minimal pipes, no padding, one-dash delimiters (alignment kept)
 *   trailing     no trailing spaces; a two-space line break becomes a backslash
 *   blank-runs   runs of blank lines become one
 *   soft-breaks  a paragraph wrapped over several lines becomes one line (saves only with CRLF)
 *   headings     no closing `#`s, one space after the opening ones
 *   autolinks    `[url](url)` becomes `<url>`
 *   outer-pipes  (max) tables lose their outer pipes where a row allows it
 *   tight        (max) no blank line where a block can interrupt a paragraph: after a `#`
 *                heading, and before a heading, a bullet list, a list starting at 1, a
 *                quote, or a code fence
 *
 * `safe` applies the first six; `max` all eight. The two `max` rules rely on CommonMark's
 * block rules, which older markdown renderers do not all follow, so check the form's preview
 * once before relying on them.
 */
import { findTables, type Table } from "./table.js";

export type CompactRule =
  | "tables"
  | "trailing"
  | "blank-runs"
  | "soft-breaks"
  | "headings"
  | "autolinks"
  | "outer-pipes"
  | "tight";

export type CompactMode = "off" | "safe" | "max";

export const COMPACT_RULES: { rule: CompactRule; label: string; max?: true }[] = [
  { rule: "tables", label: "Minimal table pipes and delimiters" },
  { rule: "trailing", label: "Trailing spaces (hard breaks as \\)" },
  { rule: "blank-runs", label: "Repeated blank lines" },
  { rule: "soft-breaks", label: "Line breaks inside paragraphs" },
  { rule: "headings", label: "Closing # on headings" },
  { rule: "autolinks", label: "[url](url) as <url>" },
  { rule: "outer-pipes", label: "Outer table pipes", max: true },
  { rule: "tight", label: "Blank lines blocks don't need", max: true },
];

export function rulesFor(mode: CompactMode): CompactRule[] {
  if (mode === "off") return [];
  return COMPACT_RULES.filter((r) => mode === "max" || !r.max).map((r) => r.rule);
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ATX = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const BULLET = /^ {0,3}[-*+][ \t]+\S/;
const ORDERED_ONE = /^ {0,3}1[.)][ \t]+\S/;
const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;
const BLOCK_START = /^\s*(?:[-*+][ \t]|\d{1,9}[.)][ \t]|#{1,6}(?:[ \t]|$)|>|`{3,}|~{3,}|\$\$|\||<[A-Za-z/!?])/;
const blank = (s: string) => !s.trim();

/** Lines inside fenced code or $$ math blocks (fence lines included): never touched. */
function verbatimLines(lines: string[]): boolean[] {
  const out = lines.map(() => false);
  let fence: string | null = null;
  let math = false;
  lines.forEach((line, n) => {
    const f = FENCE.exec(line);
    if (fence) {
      out[n] = true;
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
    } else if (math) {
      out[n] = true;
      if (line.trim().endsWith("$$")) math = false;
    } else if (f) {
      out[n] = true;
      fence = f[1];
    } else if (line.trim().startsWith("$$")) {
      out[n] = true;
      math = !(line.trim().length > 2 && line.trim().endsWith("$$"));
    }
  });
  return out;
}

function tableLines(text: string): Set<number> {
  const set = new Set<number>();
  for (const t of findTables(text)) for (let n = t.startLine; n <= t.endLine; n++) set.add(n - 1);
  return set;
}

function writeTable(t: Table, outer: boolean): string {
  const cols = t.header.length;
  const row = (cells: string[]) => {
    const keep = !outer && cols >= 2 && cells[0] !== "" && cells[cols - 1] !== "";
    const body = cells.join("|");
    return keep ? body : `|${body}|`;
  };
  const delim = t.align.map((a) => (a === "center" ? ":-:" : a === "right" ? "-:" : a === "left" ? ":-" : "-"));
  return [row(t.header), cols >= 2 && !outer ? delim.join("|") : `|${delim.join("|")}|`, ...t.rows.map(row)].join("\n");
}

function compactTables(text: string, dropOuter: boolean): string {
  const found = findTables(text);
  let out = text;
  for (const t of [...found].reverse()) out = out.slice(0, t.start) + writeTable(t.table, !dropOuter) + out.slice(t.end);
  return out;
}

/** Apply one rule. Rules are independent; `compact` runs them in a fixed order. */
function applyRule(text: string, rule: CompactRule): string {
  if (rule === "tables") return compactTables(text, false);
  if (rule === "outer-pipes") return compactTables(text, true);

  const lines = text.split("\n");
  const verbatim = verbatimLines(lines);
  const table = tableLines(text);
  const plain = (n: number) => !verbatim[n] && !table.has(n);

  if (rule === "trailing") {
    return lines
      .map((line, n) => {
        if (!plain(n)) return line;
        const m = /[ \t]+$/.exec(line);
        if (!m) return line;
        const next = lines[n + 1];
        const code = /^( {4}|\t)/.test(line);
        const hardBreak = m[0].length >= 2 && !code && !blank(line) && next !== undefined && !blank(next) && !ATX.test(line);
        return line.slice(0, m.index) + (hardBreak ? "\\" : "");
      })
      .join("\n");
  }

  if (rule === "headings") {
    return lines
      .map((line, n) => {
        if (!plain(n) || !ATX.test(line)) return line;
        return line.replace(/^( {0,3}#{1,6})[ \t]+/, "$1 ").replace(/[ \t]+#+[ \t]*$/, "").replace(/^( {0,3}#{1,6}) #+[ \t]*$/, "$1");
      })
      .join("\n");
  }

  if (rule === "autolinks") {
    return lines
      .map((line, n) =>
        plain(n) ? line.replace(/\[(https?:\/\/[^\s\]()<>]+)\]\(\1\)/g, "<$1>") : line,
      )
      .join("\n");
  }

  if (rule === "blank-runs") {
    return lines.filter((line, n) => !(n > 0 && blank(line) && blank(lines[n - 1]) && plain(n) && plain(n - 1))).join("\n");
  }

  if (rule === "soft-breaks") {
    const out: string[] = [];
    lines.forEach((line, n) => {
      const prev = out[out.length - 1];
      const p = n - 1;
      const joinable =
        prev !== undefined &&
        plain(n) &&
        plain(p) &&
        !blank(prev) &&
        !blank(line) &&
        !ATX.test(prev) &&
        !HR.test(prev) &&
        !/(\\| {2,})$/.test(prev) &&
        !/^\s*</.test(prev) &&
        !/^( {4}|\t)/.test(prev) &&
        !BLOCK_START.test(line) &&
        !SETEXT.test(line) &&
        !HR.test(line);
      if (joinable) out[out.length - 1] = `${prev.replace(/[ \t]+$/, "")} ${line.trim()}`;
      else out.push(line);
    });
    return out.join("\n");
  }

  // tight: drop blank lines a CommonMark block does not need.
  const out: string[] = [];
  /** First line of the paragraph `n` belongs to. */
  const paragraphStart = (n: number) => {
    let k = n;
    while (k > 0 && !blank(lines[k - 1])) k--;
    return k;
  };
  for (let n = 0; n < lines.length; n++) {
    if (!blank(lines[n]) || !plain(n)) {
      out.push(lines[n]);
      continue;
    }
    let k = n;
    while (k < lines.length && blank(lines[k])) k++;
    const prevN = n - 1;
    const prev = lines[prevN];
    const next = lines[k];
    let drop = false;
    if (prev !== undefined && next !== undefined && plain(prevN) && plain(k)) {
      const afterHeading = ATX.test(prev);
      const prevIsParagraph =
        !ATX.test(prev) &&
        !HR.test(prev) &&
        !/^\s/.test(prev) &&
        !LIST_ITEM.test(lines[paragraphStart(prevN)]) &&
        !/^\s*>/.test(lines[paragraphStart(prevN)]);
      const interrupts =
        ATX.test(next) || BULLET.test(next) || ORDERED_ONE.test(next) || /^ {0,3}>/.test(next) || FENCE.test(next);
      drop = afterHeading ? !/^ {4}/.test(next) : prevIsParagraph && interrupts;
    }
    if (!drop) out.push(...lines.slice(n, k));
    n = k - 1;
  }
  return out.join("\n");
}

const ORDER: CompactRule[] = ["tables", "outer-pipes", "headings", "autolinks", "trailing", "soft-breaks", "blank-runs", "tight"];

/** The text with the given rules (or a mode's rules) applied. Expects text without markup. */
export function compact(text: string, rules: CompactRule[] | CompactMode = "safe", eol: "lf" | "crlf" = "crlf"): string {
  const set = new Set(typeof rules === "string" ? rulesFor(rules) : rules);
  if (eol === "lf") set.delete("soft-breaks"); // a space costs what a line break does
  if (set.has("outer-pipes")) set.delete("tables");
  let out = text;
  for (const r of ORDER) if (set.has(r)) out = applyRule(out, r);
  return out;
}

/** What each rule alone would save, in counted characters. */
export function compactReport(text: string, eol: "lf" | "crlf" = "crlf"): { rule: CompactRule; label: string; max: boolean; saved: number }[] {
  const size = (s: string) => s.length + (eol === "crlf" ? s.split("\n").length - 1 : 0);
  const base = size(text);
  return COMPACT_RULES.map(({ rule, label, max }) => ({
    rule,
    label,
    max: !!max,
    saved: base - size(compact(text, [rule], eol)),
  }));
}
