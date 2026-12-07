/**
 * LaTeX tables (`tabular` and its relatives) as a grid of cells with source ranges, and the
 * edits a table editor makes: set a cell, insert, delete or move a row, insert, delete or
 * move a column. Every edit touches only the text it has to: rules (`\hline`, `\midrule`, ...),
 * row colors, comments and the layout of the source stay as they were.
 *
 * A cell is the text between `&` separators at the top level of a row (outside braces, math
 * and comments); a row ends at `\\` (or `\tabularnewline`). `\multicolumn{n}{spec}{text}`
 * is one cell spanning n columns whose editable text is its last argument. CriticMarkup
 * inside a cell is kept: its braces balance, so it never splits a cell.
 */
import type { TexEnv } from "./tex.js";

export type ColAlign = "left" | "center" | "right";

export interface TexCell {
  /** The editable text (trimmed; inside `\multicolumn`, its last argument). */
  from: number;
  to: number;
  text: string;
  /** The whole cell between its separators, untrimmed. */
  segFrom: number;
  segTo: number;
  span: number;
  /** For `\multicolumn`: the range of the span count. */
  spanArg: { from: number; to: number } | null;
}

export interface TexRow {
  /** The row's content, after the rules and colors that open it and before `\\`. */
  from: number;
  to: number;
  /** Just past `\\` (and its `*` and `[..]`), or `to` for a last row without one. */
  end: number;
  /** Rules (`\hline`, `\midrule`, ...) between the previous row and this one. */
  rulesBefore: string[];
  cells: TexCell[];
}

export interface TexTable {
  env: string;
  start: number;
  end: number;
  bodyFrom: number;
  bodyTo: number;
  /** The column spec argument (`{l|cc}`), content range. */
  spec: { from: number; to: number; text: string } | null;
  aligns: ColAlign[];
  cols: number;
  rows: TexRow[];
  /** Rows above the first `\midrule` (or the first `\hline` under a first row). */
  headerRows: number;
}

export const TABULAR_ENVS = new Set(["tabular", "tabular*", "tabularx", "tabulary", "longtable", "array"]);

const RULE = /^\\(hline|toprule|midrule|bottomrule|cmidrule|cline|addlinespace|specialrule|morecmidrules|endhead|endfirsthead|endfoot|endlastfoot|hdashline|Xhline|rowcolor|rowcolors)\b\*?/;

/** Index of the column-spec argument for each table environment. */
export function specIndex(env: string): number {
  return env === "tabular" || env === "longtable" || env === "array" ? 1 : 2;
}

/** Past a group `{...}` starting at i (balanced, escapes skipped); -1 when unclosed. */
function groupEnd(src: string, i: number, limit: number): number {
  let depth = 0;
  for (let p = i; p < limit; p++) {
    const ch = src[p];
    if (ch === "\\") {
      p++;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return p + 1;
    }
  }
  return -1;
}

/** Past optional `(..)`, `[..]` and `{..}` arguments of a rule command at i. */
function ruleEnd(src: string, i: number, limit: number): number {
  let p = i;
  for (;;) {
    let q = p;
    while (q < limit && (src[q] === " " || src[q] === "\t")) q++;
    const ch = src[q];
    if (ch === "(") {
      const c = src.indexOf(")", q);
      if (c < 0 || c >= limit) return p;
      p = c + 1;
    } else if (ch === "[") {
      const c = src.indexOf("]", q);
      if (c < 0 || c >= limit) return p;
      p = c + 1;
    } else if (ch === "{") {
      const c = groupEnd(src, q, limit);
      if (c < 0) return p;
      p = c;
    } else return p;
  }
}

/** Column alignments of a column spec (`l|c|r`, `p{3cm}`, `*{3}{c}`, `@{}`, `>{..}`, `X`). */
export function specAligns(spec: string): ColAlign[] {
  const out: ColAlign[] = [];
  for (const t of specColumns(spec)) out.push(t.align);
  return out;
}

/** The column tokens of a spec with their offsets in it (`*{n}{..}` expands; its offsets are the whole repeat). */
export function specColumns(spec: string): { from: number; to: number; align: ColAlign; repeat: boolean }[] {
  const out: { from: number; to: number; align: ColAlign; repeat: boolean }[] = [];
  for (let i = 0; i < spec.length; i++) {
    const ch = spec[i];
    if (ch === "*" && spec[i + 1] === "{") {
      const a = groupEnd(spec, i + 1, spec.length);
      const b = a > 0 && spec[a] === "{" ? groupEnd(spec, a, spec.length) : -1;
      if (b < 0) break;
      const n = Number(spec.slice(i + 2, a - 1).trim()) || 0;
      for (const t of specColumns(spec.slice(a + 1, b - 1))) for (let k = 0; k < n; k++) out.push({ from: i, to: b, align: t.align, repeat: true });
      i = b - 1;
    } else if (ch === "@" || ch === "!" || ch === ">" || ch === "<") {
      if (spec[i + 1] === "{") {
        const e = groupEnd(spec, i + 1, spec.length);
        if (e > 0) i = e - 1;
      }
    } else if ("lcrLCRSX".includes(ch)) {
      out.push({ from: i, to: i + 1, align: ch === "c" || ch === "C" || ch === "S" ? "center" : ch === "r" || ch === "R" ? "right" : "left", repeat: false });
    } else if (ch === "p" || ch === "m" || ch === "b") {
      let to = i + 1;
      if (spec[i + 1] === "{") {
        const e = groupEnd(spec, i + 1, spec.length);
        if (e > 0) to = e;
      }
      out.push({ from: i, to, align: "left", repeat: false });
      i = to - 1;
    }
  }
  return out;
}

/** Split [from, to) of src at top-level separators: `&` (cells) or `\\` (rows). */
function topLevel(src: string, from: number, to: number, sep: "&" | "row"): { from: number; to: number; sepEnd: number }[] {
  const out: { from: number; to: number; sepEnd: number }[] = [];
  let depth = 0;
  let math = false;
  let last = from;
  for (let i = from; i < to; i++) {
    const ch = src[i];
    if (ch === "%") {
      const nl = src.indexOf("\n", i);
      i = nl < 0 || nl >= to ? to : nl;
      continue;
    }
    if (ch === "\\") {
      if (sep === "row" && depth === 0 && !math) {
        let j = -1;
        if (src[i + 1] === "\\") j = i + 2;
        else if (src.startsWith("\\tabularnewline", i)) j = i + 15;
        if (j > 0) {
          if (src[j] === "*") j++;
          const opt = /^[ \t]*\[[^\]\n]*\]/.exec(src.slice(j, Math.min(to, j + 40)));
          if (opt) j += opt[0].length;
          out.push({ from: last, to: i, sepEnd: j });
          last = j;
          i = j - 1;
          continue;
        }
      }
      i++;
      continue;
    }
    if (ch === "$") math = !math;
    else if (ch === "{") depth++;
    else if (ch === "}") depth = Math.max(0, depth - 1);
    else if (ch === "&" && sep === "&" && depth === 0 && !math) {
      out.push({ from: last, to: i, sepEnd: i + 1 });
      last = i + 1;
    }
  }
  out.push({ from: last, to, sepEnd: to });
  return out;
}

/** Skip whitespace and comments forward from i (not past limit). */
function skipSpace(src: string, i: number, limit: number): number {
  while (i < limit) {
    const ch = src[i];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") i++;
    else if (ch === "%") {
      const nl = src.indexOf("\n", i);
      i = nl < 0 || nl >= limit ? limit : nl + 1;
    } else break;
  }
  return i;
}

function trimRange(src: string, a: number, b: number): [number, number] {
  while (a < b && /\s/.test(src[a])) a++;
  while (b > a && /\s/.test(src[b - 1])) b--;
  return [a, b];
}

function parseCell(src: string, segFrom: number, segTo: number): TexCell {
  const [a, b] = trimRange(src, segFrom, segTo);
  const m = /^\\multicolumn\s*\{\s*(\d+)\s*\}\s*\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}\s*\{/.exec(src.slice(a, b));
  if (m) {
    const open = a + m[0].length - 1;
    const close = groupEnd(src, open, b);
    if (close > 0) {
      const numAt = a + m[0].indexOf(m[1]);
      const [ia, ib] = trimRange(src, open + 1, close - 1);
      return { from: ia, to: ib, text: src.slice(ia, ib), segFrom, segTo, span: Number(m[1]), spanArg: { from: numAt, to: numAt + m[1].length } };
    }
  }
  return { from: a, to: b, text: src.slice(a, b), segFrom, segTo, span: 1, spanArg: null };
}

/** The table an environment holds, or null when it is not a tabular. */
export function parseTabular(src: string, env: TexEnv): TexTable | null {
  if (!TABULAR_ENVS.has(env.name)) return null;
  const specArg = env.args[specIndex(env.name)] ?? null;
  const spec = specArg ? { from: specArg.start, to: specArg.end, text: specArg.text } : null;
  const aligns = specAligns(spec?.text ?? "");
  const bodyFrom = env.beginEnd;
  const bodyTo = env.endStart;
  const rows: TexRow[] = [];
  let pendingRules: string[] = [];
  for (const seg of topLevel(src, bodyFrom, bodyTo, "row")) {
    // rules and colors that open the row
    let p = skipSpace(src, seg.from, seg.to);
    for (;;) {
      const m = RULE.exec(src.slice(p, Math.min(seg.to, p + 30)));
      if (!m) break;
      const e = ruleEnd(src, p + m[0].length, seg.to);
      pendingRules.push(src.slice(p, e).trim());
      p = skipSpace(src, e, seg.to);
    }
    const [from, to] = trimRange(src, p, seg.to);
    // a row that ends the table with only rules (`\bottomrule`) or nothing
    if (from >= to && seg.sepEnd === seg.to) break;
    const cells = topLevel(src, from, to, "&").map((c) => parseCell(src, c.from, c.to));
    rows.push({ from, to, end: seg.sepEnd, rulesBefore: pendingRules, cells });
    pendingRules = [];
  }
  const widths = rows.map((r) => r.cells.reduce((n, c) => n + c.span, 0));
  const cols = Math.max(aligns.length, ...widths, 1);
  let headerRows = rows.findIndex((r, k) => k > 0 && r.rulesBefore.some((x) => x.startsWith("\\midrule")));
  if (headerRows < 0 && rows.length > 2 && rows[1].rulesBefore.some((x) => x.startsWith("\\hline")) && !rows.slice(2).some((r) => r.rulesBefore.length)) headerRows = 1;
  return { env: env.name, start: env.start, end: env.end, bodyFrom, bodyTo, spec, aligns, cols, rows, headerRows: Math.max(0, headerRows) };
}

export interface TexEdit {
  from: number;
  to: number;
  insert: string;
}

/** The cell at a column, counting spans: the cell and whether `col` is its first column. */
export function cellAt(row: TexRow, col: number): { cell: TexCell; index: number; first: boolean } | null {
  let c = 0;
  for (let k = 0; k < row.cells.length; k++) {
    const cell = row.cells[k];
    if (col >= c && col < c + cell.span) return { cell, index: k, first: col === c };
    c += cell.span;
  }
  return null;
}

/** Set a cell's text (the edit; null when unchanged or out of the table). */
export function setCellEdit(src: string, t: TexTable, row: number, col: number, text: string): TexEdit | null {
  const r = t.rows[row];
  const hit = r && cellAt(r, col);
  if (!hit) {
    // a short row: pad it with empty cells up to the column
    if (!r) return null;
    const have = r.cells.reduce((n, c) => n + c.span, 0);
    const pad = " &".repeat(col - have + 1);
    return { from: r.to, to: r.to, insert: `${pad} ${text}` };
  }
  const { cell } = hit;
  if (cell.text === text) return null;
  if (cell.from === cell.to) {
    const before = src[cell.from - 1];
    const after = src[cell.to];
    const lead = before && before !== " " && before !== "\n" ? " " : "";
    const trail = after === "&" || after === "\\" ? " " : "";
    return { from: cell.from, to: cell.to, insert: `${lead}${text}${trail}` };
  }
  return { from: cell.from, to: cell.to, insert: text };
}

/** Leading whitespace of the line holding pos, and the line's start. */
function lineOf(src: string, pos: number): { start: number; indent: string; onlySpaceBefore: boolean } {
  const start = src.lastIndexOf("\n", pos - 1) + 1;
  const indent = /^[ \t]*/.exec(src.slice(start))![0];
  return { start, indent, onlySpaceBefore: !src.slice(start, pos).trim() };
}

function emptyRow(cols: number): string {
  return `${Array.from({ length: Math.max(0, cols - 1) }, () => "&").join(" ")} \\\\`.trimStart();
}

export type TexTableOp =
  | { op: "insertRow"; at: number }
  | { op: "deleteRow"; at: number }
  | { op: "moveRow"; from: number; to: number }
  | { op: "insertCol"; at: number }
  | { op: "deleteCol"; at: number }
  | { op: "moveCol"; from: number; to: number };

/** The edits for one structural change, or an error saying why it cannot be made. */
export function tableOpEdits(src: string, t: TexTable, o: TexTableOp): TexEdit[] | { error: string } {
  switch (o.op) {
    case "insertRow": {
      const text = emptyRow(t.cols);
      if (!t.rows.length) return [{ from: t.bodyFrom, to: t.bodyFrom, insert: `\n  ${text}` }];
      if (o.at < t.rows.length) {
        const r = t.rows[o.at];
        const line = lineOf(src, r.from);
        // rules on the row's own line stay above the new row only when they open the line
        if (line.onlySpaceBefore) return [{ from: line.start, to: line.start, insert: `${line.indent}${text}\n` }];
        return [{ from: r.from, to: r.from, insert: `${text}\n${line.indent}` }];
      }
      const last = t.rows[t.rows.length - 1];
      const line = lineOf(src, last.from);
      if (last.end === last.to) return [{ from: last.to, to: last.to, insert: ` \\\\\n${line.indent}${text}` }];
      // after a comment that ends the last row's line, not before it
      const nl = src.indexOf("\n", last.end);
      const lineEnd = nl < 0 ? src.length : nl;
      const rest = src.slice(last.end, lineEnd).trim();
      const at = !rest || rest.startsWith("%") ? lineEnd : last.end;
      return [{ from: at, to: at, insert: `\n${line.indent}${text}` }];
    }
    case "deleteRow": {
      const r = t.rows[o.at];
      if (!r) return { error: "No such row" };
      const line = lineOf(src, r.from);
      let to = r.end;
      const rest = /^[ \t]*(%[^\n]*)?\n/.exec(src.slice(to));
      if (line.onlySpaceBefore && rest) return [{ from: line.start, to: to + rest[0].length, insert: "" }];
      while (to < src.length && (src[to] === " " || src[to] === "\t")) to++;
      return [{ from: r.from, to, insert: "" }];
    }
    case "moveRow": {
      const a = t.rows[o.from];
      const b = t.rows[o.to];
      if (!a || !b || o.from === o.to) return { error: "No such row" };
      const [x, y] = a.from < b.from ? [a, b] : [b, a];
      return [
        { from: x.from, to: x.to, insert: src.slice(y.from, y.to) },
        { from: y.from, to: y.to, insert: src.slice(x.from, x.to) },
      ];
    }
    case "insertCol": {
      const edits: TexEdit[] = [];
      for (const r of t.rows) {
        if (!r.cells.length) continue;
        const width = r.cells.reduce((n, c) => n + c.span, 0);
        if (o.at >= width) {
          if (o.at === width) edits.push({ from: r.to, to: r.to, insert: " &" });
          continue;
        }
        const hit = cellAt(r, o.at)!;
        if (!hit.first && hit.cell.spanArg) {
          // inside a multicolumn: it spans one more column
          edits.push({ from: hit.cell.spanArg.from, to: hit.cell.spanArg.to, insert: String(hit.cell.span + 1) });
        } else if (hit.index === 0) {
          const [a] = trimRange(src, hit.cell.segFrom, hit.cell.segTo);
          edits.push({ from: a, to: a, insert: "& " });
        } else edits.push({ from: hit.cell.segFrom, to: hit.cell.segFrom, insert: " &" });
      }
      const specEdit = specInsert(t, o.at);
      if ("error" in specEdit) return specEdit;
      if (specEdit.edit) edits.push(specEdit.edit);
      return edits;
    }
    case "deleteCol": {
      if (t.cols <= 1) return { error: "A table needs one column" };
      const edits: TexEdit[] = [];
      for (const r of t.rows) {
        const hit = cellAt(r, o.at);
        if (!hit) continue;
        const { cell, index } = hit;
        if (cell.span > 1 && cell.spanArg) {
          edits.push({ from: cell.spanArg.from, to: cell.spanArg.to, insert: String(cell.span - 1) });
          continue;
        }
        if (r.cells.length === 1) {
          edits.push({ from: cell.from, to: cell.to, insert: "" });
        } else if (index === 0) {
          // the first cell and the separator after it, up to the next cell's text
          const next = r.cells[1];
          edits.push({ from: trimRange(src, cell.segFrom, cell.segTo)[0], to: trimRange(src, next.segFrom, next.segTo)[0], insert: "" });
        } else if (index < r.cells.length - 1) {
          // the cell and the separator after it
          edits.push({ from: cell.segFrom, to: cell.segTo + 1, insert: "" });
        } else {
          // the last cell and the separator before it
          const prev = r.cells[index - 1];
          edits.push({ from: trimRange(src, prev.segFrom, prev.segTo)[1], to: cell.segTo, insert: "" });
        }
      }
      const specEdit = specDelete(t, o.at);
      if ("error" in specEdit) return specEdit;
      if (specEdit.edit) edits.push(specEdit.edit);
      return edits;
    }
    case "moveCol": {
      // two neighbouring columns trade places, cell by cell and in the spec
      const lo = Math.min(o.from, o.to);
      const hi = lo + 1;
      if (Math.max(o.from, o.to) !== hi || lo < 0 || hi >= t.cols) return { error: "No such column" };
      const edits: TexEdit[] = [];
      for (const r of t.rows) {
        const a = cellAt(r, lo);
        const b = cellAt(r, hi);
        if (!a) continue;
        if (a.cell === b?.cell) continue;
        if (a.cell.span > 1 || (b && b.cell.span > 1)) return { error: "A merged cell spans the column: move it in the LaTeX" };
        if (!b) {
          // a short row: the empty cell past its end comes first
          const [from] = trimRange(src, a.cell.segFrom, a.cell.segTo);
          edits.push(a.index === 0 ? { from, to: from, insert: "& " } : { from: a.cell.segFrom, to: a.cell.segFrom, insert: " &" });
          continue;
        }
        const [af, at] = trimRange(src, a.cell.segFrom, a.cell.segTo);
        const [bf, bt] = trimRange(src, b.cell.segFrom, b.cell.segTo);
        const x = src.slice(af, at);
        const y = src.slice(bf, bt);
        if (endsInComment(x) || endsInComment(y)) return { error: "A cell that moves ends in a comment: move it in the LaTeX" };
        edits.push(putCell(src, af, at, y), putCell(src, bf, bt, x));
      }
      const specEdit = specSwap(t, lo);
      if ("error" in specEdit) return specEdit;
      edits.push(...specEdit.edits);
      return edits;
    }
  }
}

/** A comment on the last line of a cell's text would swallow what follows it. */
function endsInComment(text: string): boolean {
  return /(^|[^\\])%/.test(text.slice(text.lastIndexOf("\n") + 1));
}

/** Replace a cell's text, with a space around text put into an empty cell. */
function putCell(src: string, from: number, to: number, text: string): TexEdit {
  if (from < to || !text) return { from, to, insert: text };
  const before = src[from - 1];
  const after = src[to];
  const lead = before && before !== " " && before !== "\n" ? " " : "";
  const trail = after === "&" || after === "\\" ? " " : "";
  return { from, to, insert: `${lead}${text}${trail}` };
}

/** A spec column with what belongs to it: `>{..}` before, `[..]` and `<{..}` after. */
function specExtent(spec: string, c: { from: number; to: number }): { from: number; to: number } {
  let from = c.from;
  while (spec[from - 1] === "}") {
    let depth = 0;
    let p = from - 1;
    for (; p >= 0; p--) {
      if (spec[p] === "}") depth++;
      else if (spec[p] === "{" && --depth === 0) break;
    }
    if (p > 0 && spec[p - 1] === ">") from = p - 1;
    else break;
  }
  let to = c.to;
  for (;;) {
    if (spec[to] === "[") {
      const e = spec.indexOf("]", to);
      if (e < 0) break;
      to = e + 1;
    } else if (spec[to] === "<" && spec[to + 1] === "{") {
      const e = groupEnd(spec, to + 1, spec.length);
      if (e < 0) break;
      to = e;
    } else break;
  }
  return { from, to };
}

function specSwap(t: TexTable, lo: number): { edits: TexEdit[] } | { error: string } {
  if (!t.spec) return { edits: [] };
  const cols = specColumns(t.spec.text);
  if (cols.some((c) => c.repeat)) return { error: "The column spec repeats columns (*{n}{..}): change it in the LaTeX" };
  if (!cols[lo] || !cols[lo + 1]) return { edits: [] };
  const a = specExtent(t.spec.text, cols[lo]);
  const b = specExtent(t.spec.text, cols[lo + 1]);
  const s = t.spec.from;
  return {
    edits: [
      { from: s + a.from, to: s + a.to, insert: t.spec.text.slice(b.from, b.to) },
      { from: s + b.from, to: s + b.to, insert: t.spec.text.slice(a.from, a.to) },
    ],
  };
}

function specInsert(t: TexTable, at: number): { edit: TexEdit | null } | { error: string } {
  if (!t.spec) return { edit: null };
  const cols = specColumns(t.spec.text);
  if (cols.some((c) => c.repeat)) return { error: "The column spec repeats columns (*{n}{..}): change it in the LaTeX" };
  const near = cols[Math.min(at, cols.length - 1)];
  const letter = near && near.to - near.from === 1 ? t.spec.text.slice(near.from, near.to) : "l";
  const pos = at < cols.length ? cols[at].from : cols.length ? cols[cols.length - 1].to : t.spec.text.length;
  return { edit: { from: t.spec.from + pos, to: t.spec.from + pos, insert: letter } };
}

function specDelete(t: TexTable, at: number): { edit: TexEdit | null } | { error: string } {
  if (!t.spec) return { edit: null };
  const cols = specColumns(t.spec.text);
  if (cols.some((c) => c.repeat)) return { error: "The column spec repeats columns (*{n}{..}): change it in the LaTeX" };
  const c = cols[at];
  if (!c) return { edit: null };
  return { edit: { from: t.spec.from + c.from, to: t.spec.from + c.to, insert: "" } };
}

/** Apply non-overlapping edits to src (any order). */
export function applyEdits(src: string, edits: TexEdit[]): string {
  const sorted = [...edits].sort((a, b) => b.from - a.from || b.to - a.to);
  let out = src;
  for (const e of sorted) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}
