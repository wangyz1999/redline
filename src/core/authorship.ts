/**
 * Who wrote the text, and who approved it, kept after suggestions become part of the draft.
 *
 * Attribution is a list of runs over the document's text (markup included). Each save maps
 * the runs onto the new version: text that stayed keeps its attribution, removed text goes,
 * and new text belongs to the author of the suggestion it sits in, else to whoever saved.
 * Text that leaves a suggestion and stays as plain text was accepted: it keeps its author
 * and gains who approved it. A save nobody can name (an edit outside redline) leaves new
 * text unattributed; the text there before tracking started has no author either, and is
 * not marked as such.
 */
import { isSuggestion, parse } from "./critic.js";
import type { Lang } from "./lang.js";
import { diffEdits } from "./merge.js";

export interface Attribution {
  /** Who wrote it; null when nobody knows (an edit outside redline). */
  by: string | null;
  at?: string;
  approvedBy?: string;
  approvedAt?: string;
  /** Text that was there before attribution started. */
  base?: true;
}

export interface Authors {
  /** Distinct attributions; runs point into this. */
  table: Attribution[];
  /** [length, index into table], covering the whole text in order. */
  runs: [number, number][];
}

/** Attribution for a text nobody has changed yet. */
export function baseAuthors(text: string): Authors {
  return { table: [{ by: null, base: true }], runs: text.length ? [[text.length, 0]] : [] };
}

function expand(a: Authors, length: number): Int32Array {
  const out = new Int32Array(length);
  let pos = 0;
  for (const [len, idx] of a.runs) {
    out.fill(idx, pos, Math.min(length, pos + len));
    pos += len;
  }
  // a stale record shorter than the text: the rest is base text
  return out;
}

function compress(ids: Int32Array, table: Attribution[]): Authors {
  const used = new Map<number, number>();
  const nextTable: Attribution[] = [];
  const runs: [number, number][] = [];
  for (let i = 0; i < ids.length; i++) {
    let k = used.get(ids[i]);
    if (k === undefined) {
      k = nextTable.length;
      used.set(ids[i], k);
      nextTable.push(table[ids[i]]);
    }
    const last = runs[runs.length - 1];
    if (last && last[1] === k) last[0]++;
    else runs.push([1, k]);
  }
  return { table: nextTable, runs };
}

const key = (a: Attribution) => `${a.by}\u0000${a.at ?? ""}\u0000${a.approvedBy ?? ""}\u0000${a.approvedAt ?? ""}\u0000${a.base ? 1 : 0}`;

/**
 * The attribution of `after`, given `before`'s. `by` saved it (null: unknown), `at` is when.
 */
export function updateAuthors(before: string, after: string, prev: Authors | null, by: string | null, at: string, lang: Lang = "markdown"): Authors {
  const base = prev ?? baseAuthors(before);
  if (before === after) return base;
  const table = [...base.table];
  const index = new Map(table.map((t, k) => [key(t), k]));
  const id = (t: Attribution) => {
    const k = key(t);
    let n = index.get(k);
    if (n === undefined) {
      n = table.length;
      table.push(t);
      index.set(k, n);
    }
    return n;
  };
  const old = expand(base, before.length);
  const parsedBefore = parse(before, lang);
  const parsedAfter = parse(after, lang);
  // suggested text in `before` (what accepting keeps)
  const proposed = new Uint8Array(before.length);
  for (const c of parsedBefore.changes) {
    if (!isSuggestion(c) || c.kind === "delete") continue;
    const from = c.bodyEnd - 3 - c.newText.length;
    proposed.fill(1, from, from + c.newText.length);
  }
  // in `after`: markup, and who signed each suggestion's text
  const markup = new Uint8Array(after.length);
  const signed = new Map<number, string>();
  for (const c of parsedAfter.changes) {
    markup.fill(1, c.start, c.end);
    const author = c.notes[0]?.author;
    if (author && isSuggestion(c) && c.kind !== "delete") {
      const from = c.bodyEnd - 3 - c.newText.length;
      for (let i = from; i < from + c.newText.length; i++) signed.set(i, author);
    }
  }
  const writer = id({ by, at });
  const approvedCache = new Map<number, number>();
  const approve = (idx: number) => {
    let n = approvedCache.get(idx);
    if (n === undefined) {
      const t = table[idx];
      n = by ? id({ ...t, base: undefined, approvedBy: by, approvedAt: at }) : idx;
      approvedCache.set(idx, n);
    }
    return n;
  };
  const ids = new Int32Array(after.length);
  let pa = 0;
  let pb = 0;
  const keep = (n: number) => {
    for (let i = 0; i < n; i++, pa++, pb++) ids[pb] = proposed[pa] && !markup[pb] ? approve(old[pa]) : old[pa];
  };
  for (const e of diffEdits(before, after)) {
    keep(e.from - pa);
    pa = e.to;
    for (let i = 0; i < e.insert.length; i++, pb++) {
      const s = signed.get(pb);
      ids[pb] = s ? id({ by: s, at }) : writer;
    }
  }
  keep(before.length - pa);
  return compress(ids, table);
}

export interface AuthorSpan {
  from: number;
  to: number;
  attribution: Attribution;
}

/** The attributed stretches of the text (base text left out), for drawing. */
export function authorSpans(a: Authors): AuthorSpan[] {
  const out: AuthorSpan[] = [];
  let pos = 0;
  for (const [len, idx] of a.runs) {
    const t = a.table[idx];
    if (t && !t.base) out.push({ from: pos, to: pos + len, attribution: t });
    pos += len;
  }
  return out;
}

/** Every person or agent with text in the document, and how much. */
export function authorTotals(a: Authors): { by: string | null; chars: number; approved: number }[] {
  const m = new Map<string, { by: string | null; chars: number; approved: number }>();
  for (const [len, idx] of a.runs) {
    const t = a.table[idx];
    if (!t || t.base) continue;
    const k = t.by ?? "";
    const e = m.get(k) ?? { by: t.by, chars: 0, approved: 0 };
    e.chars += len;
    if (t.approvedBy) e.approved += len;
    m.set(k, e);
  }
  return [...m.values()].sort((x, y) => y.chars - x.chars);
}
