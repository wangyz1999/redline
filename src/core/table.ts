/**
 * Pipe tables: find them in the source, edit them structurally, write them back aligned.
 *
 * Cells are raw source text and may hold markup. A row suggested in Suggesting mode is
 * written with its line break inside the markup, opened at the end of the line above:
 *
 *   | a | b |{++
 *   | new | row |++}
 *
 * so rejecting it removes the whole line and accepting it leaves a clean row. Such
 * fragments at the end of a line are not cells; a table that holds them is `locked` for
 * structural edits until they are accepted or rejected.
 */
import { parse } from "./critic.js";
import { suggestEdit } from "./suggest.js";

export type Align = "left" | "center" | "right" | null;

export interface Table {
  align: Align[];
  header: string[];
  rows: string[][];
}

export interface FoundTable {
  /** Source range of the block, from the header line to the end of the last row. */
  start: number;
  end: number;
  /** 1-based lines. */
  startLine: number;
  endLine: number;
  /** Source range of every line of the block: header, delimiter, then the rows. */
  lines: { from: number; to: number }[];
  table: Table;
  /** True when rows carry suggestion markup across lines; resolve it before restructuring. */
  locked: boolean;
}

const DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const LINE_END_MARKUP = /(\{\+\+|\+\+\}|\{--|--\}|\{~~|~~\})(\{>>[^]*?<<\})*\s*$/;
const LINE_START_MARKUP = /^(\+\+\}|--\}|~~\})/;

/** Offsets of the pipes that separate cells in one row line. */
function pipeOffsets(line: string): number[] {
  const { changes } = parse(line);
  const inMarkup = (i: number) => changes.some((c) => i > c.start && i < c.end);
  const out: number[] = [];
  let code = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "`") {
      let n = 1;
      while (line[i + n] === "`") n++;
      code = code === n ? 0 : code || n;
      i += n - 1;
      continue;
    }
    if (ch === "|" && !code && !inMarkup(i)) out.push(i);
  }
  return out;
}

/** The cell spans of a row line: [from, to) of each cell's trimmed text. */
function cellSpans(line: string): { from: number; to: number }[] {
  let end = line.length;
  const tail = LINE_END_MARKUP.exec(line);
  if (tail) end = tail.index;
  let begin = 0;
  const head = LINE_START_MARKUP.exec(line);
  if (head) begin = head[0].length;
  const body = line.slice(0, end);
  const pipes = pipeOffsets(body).filter((p) => p >= begin);
  const bounds = [...pipes];
  const firstText = body.slice(begin, pipes[0] ?? end).trim();
  if (!pipes.length || firstText) bounds.unshift(begin - 1);
  const lastText = body.slice((pipes[pipes.length - 1] ?? begin - 1) + 1, end).trim();
  if (!pipes.length || lastText) bounds.push(end);
  const spans: { from: number; to: number }[] = [];
  for (let k = 0; k + 1 < bounds.length; k++) {
    let a = bounds[k] + 1;
    let b = bounds[k + 1];
    while (a < b && /\s/.test(body[a])) a++;
    while (b > a && /\s/.test(body[b - 1])) b--;
    if (a === b) a = b = Math.min(bounds[k] + 2, bounds[k + 1]);
    spans.push({ from: a, to: b });
  }
  return spans;
}

function splitRow(line: string): string[] {
  return cellSpans(line).map((s) => line.slice(s.from, s.to));
}

function parseAlign(cell: string): Align {
  const c = cell.trim();
  const left = c.startsWith(":");
  const right = c.endsWith(":");
  return left && right ? "center" : right ? "right" : left ? "left" : null;
}

export function parseTable(block: string): Table | null {
  const lines = block.split("\n");
  if (lines.length < 2 || !DELIMITER.test(lines[1].replace(LINE_END_MARKUP, ""))) return null;
  const header = splitRow(lines[0]);
  const align = splitRow(lines[1]).map(parseAlign);
  const n = header.length;
  const fit = (cells: string[]) => Array.from({ length: n }, (_, k) => cells[k] ?? "");
  return {
    header,
    align: fit(align as string[]).map((a) => (a === "" ? null : (a as unknown as Align))),
    rows: lines.slice(2).map((l) => fit(splitRow(l))),
  };
}

export function findTables(src: string): FoundTable[] {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
  const lineAt = (n: number) => ({ from: starts[n], to: n + 1 < starts.length ? starts[n + 1] - 1 : src.length });
  const text = (n: number) => src.slice(lineAt(n).from, lineAt(n).to);
  const out: FoundTable[] = [];
  let fence: string | null = null;
  for (let n = 0; n < starts.length; n++) {
    const line = text(n);
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    if (!line.includes("|") || n + 1 >= starts.length) continue;
    if (!DELIMITER.test(text(n + 1).replace(LINE_END_MARKUP, ""))) continue;
    let last = n + 1;
    while (last + 1 < starts.length && text(last + 1).trim() && text(last + 1).includes("|")) last++;
    const lines = Array.from({ length: last - n + 1 }, (_, k) => lineAt(n + k));
    const block = src.slice(lines[0].from, lines[lines.length - 1].to);
    const table = parseTable(block);
    if (table) {
      out.push({
        start: lines[0].from,
        end: lines[lines.length - 1].to,
        startLine: n + 1,
        endLine: last + 1,
        lines,
        table,
        locked: lines.some((l) => {
          const t = src.slice(l.from, l.to);
          return LINE_END_MARKUP.test(t) || LINE_START_MARKUP.test(t);
        }),
      });
    }
    n = last;
  }
  return out;
}

/** Source range of one cell's text (`row` -1 is the header). Empty cells give an empty range. */
export function cellRange(found: FoundTable, src: string, row: number, col: number): { from: number; to: number } | null {
  const line = found.lines[row < 0 ? 0 : row + 2];
  if (!line) return null;
  const span = cellSpans(src.slice(line.from, line.to))[col];
  return span ? { from: line.from + span.from, to: line.from + span.to } : null;
}

const width = (s: string) => [...s].length;

export function formatTable(t: Table): string {
  const cols = t.header.length;
  const w = Array.from({ length: cols }, (_, k) =>
    Math.max(3, width(t.header[k] ?? ""), ...t.rows.map((r) => width(r[k] ?? ""))),
  );
  const pad = (s: string, k: number) => {
    const gap = w[k] - width(s);
    if (t.align[k] === "right") return " ".repeat(gap) + s;
    if (t.align[k] === "center") return " ".repeat(gap >> 1) + s + " ".repeat(gap - (gap >> 1));
    return s + " ".repeat(gap);
  };
  const row = (cells: string[]) => `| ${cells.map((c, k) => pad(c ?? "", k)).join(" | ")} |`;
  const delim = w.map((n, k) => {
    const a = t.align[k];
    const dashes = "-".repeat(Math.max(1, n - (a === "center" ? 2 : a ? 1 : 0)));
    return a === "center" ? `:${dashes}:` : a === "right" ? `${dashes}:` : a === "left" ? `:${dashes}` : dashes;
  });
  return [row(t.header), `| ${delim.join(" | ")} |`, ...t.rows.map(row)].join("\n");
}

export function emptyTable(rows: number, cols: number): Table {
  return {
    header: Array.from({ length: cols }, (_, k) => `Column ${k + 1}`),
    align: Array.from({ length: cols }, () => null),
    rows: Array.from({ length: rows }, () => Array.from({ length: cols }, () => "")),
  };
}

export type TableOp =
  | { op: "insertRow"; at: number }
  | { op: "deleteRow"; at: number }
  | { op: "moveRow"; from: number; to: number }
  | { op: "insertCol"; at: number }
  | { op: "deleteCol"; at: number }
  | { op: "moveCol"; from: number; to: number }
  | { op: "setCell"; row: number; col: number; text: string }
  | { op: "align"; col: number; align: Align };

const move = <T>(xs: T[], from: number, to: number) => {
  const out = [...xs];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
};

/** Escape the pipes a cell's text would otherwise split on. */
export function escapeCell(text: string): string {
  return text.replace(/\n+/g, " ").replace(/(?<!\\)\|/g, "\\|");
}

export function applyTableOp(t: Table, o: TableOp): Table {
  const cols = t.header.length;
  switch (o.op) {
    case "insertRow":
      return { ...t, rows: [...t.rows.slice(0, o.at), Array(cols).fill(""), ...t.rows.slice(o.at)] };
    case "deleteRow":
      return { ...t, rows: t.rows.filter((_, k) => k !== o.at) };
    case "moveRow":
      return { ...t, rows: move(t.rows, o.from, o.to) };
    case "insertCol":
      return {
        header: [...t.header.slice(0, o.at), "", ...t.header.slice(o.at)],
        align: [...t.align.slice(0, o.at), null, ...t.align.slice(o.at)],
        rows: t.rows.map((r) => [...r.slice(0, o.at), "", ...r.slice(o.at)]),
      };
    case "deleteCol":
      if (cols <= 1) return t;
      return {
        header: t.header.filter((_, k) => k !== o.at),
        align: t.align.filter((_, k) => k !== o.at),
        rows: t.rows.map((r) => r.filter((_, k) => k !== o.at)),
      };
    case "moveCol":
      return {
        header: move(t.header, o.from, o.to),
        align: move(t.align, o.from, o.to),
        rows: t.rows.map((r) => move(r, o.from, o.to)),
      };
    case "setCell": {
      const text = escapeCell(o.text);
      if (o.row < 0) return { ...t, header: t.header.map((c, k) => (k === o.col ? text : c)) };
      return { ...t, rows: t.rows.map((r, i) => (i === o.row ? r.map((c, k) => (k === o.col ? text : c)) : r)) };
    }
    case "align":
      return { ...t, align: t.align.map((a, k) => (k === o.col ? o.align : a)) };
  }
}

/** Replace a table in the source with the result of an operation, aligned. */
export function applyToSource(src: string, found: FoundTable, op: TableOp): string {
  return src.slice(0, found.start) + formatTable(applyTableOp(found.table, op)) + src.slice(found.end);
}

const attribution = (author?: string) => (author ? `{>>@${author}:<<}` : "");

/** Suggest a new empty row before body row `at` (at = rows.length appends). */
export function suggestRowInsert(src: string, found: FoundTable, at: number, author?: string): string {
  const cols = found.table.header.length;
  const row = `| ${Array(cols).fill("   ").join(" | ")} |`;
  const after = found.lines[Math.min(at, found.table.rows.length) + 1];
  return src.slice(0, after.to) + `{++\n${row}++}${attribution(author)}` + src.slice(after.to);
}

/** Suggest deleting body row `at`. */
export function suggestRowDelete(src: string, found: FoundTable, at: number, author?: string): string {
  const prev = found.lines[at + 1];
  const line = found.lines[at + 2];
  if (!prev || !line) return src;
  const removed = src.slice(prev.to, line.to);
  // A row that already holds suggestions cannot be wrapped again (markup does not nest).
  if (parse(removed).changes.length) return suggestEdit(src, prev.to, line.to, "", { author }).text;
  return src.slice(0, prev.to) + `{--${removed}--}${attribution(author)}` + src.slice(line.to);
}
