/**
 * Edits between two versions of a text, and a three-way merge: when two people save from
 * the same version, both sets of edits land as long as they touch different text. That is
 * what lets reviewers comment and suggest at the same time without one save undoing the
 * other.
 *
 * Diffs are by words (the tokens of diff.ts), so an edit is a run of whole tokens; offsets
 * are UTF-16 indices like everywhere else.
 */
import { diffSeq, tokenize } from "./diff.js";

export interface TextEdit {
  /** Range in the older text. */
  from: number;
  to: number;
  insert: string;
}

/** The edits that turn `a` into `b`, in `a`'s offsets, in order and never overlapping. */
export function diffEdits(a: string, b: string): TextEdit[] {
  if (a === b) return [];
  // the common start and end need no diff
  let pre = 0;
  const max = Math.min(a.length, b.length);
  while (pre < max && a.charCodeAt(pre) === b.charCodeAt(pre)) pre++;
  let suf = 0;
  while (suf < max - pre && a.charCodeAt(a.length - 1 - suf) === b.charCodeAt(b.length - 1 - suf)) suf++;
  // widen to whole tokens so the word diff sees words, not halves of them
  while (pre > 0 && /[\p{L}\p{N}_]/u.test(a[pre - 1])) pre--;
  while (suf > 0 && /[\p{L}\p{N}_]/u.test(a[a.length - suf])) suf--;
  const midA = a.slice(pre, a.length - suf);
  const midB = b.slice(pre, b.length - suf);
  const out: TextEdit[] = [];
  let at = pre;
  for (const op of diffSeq(tokenize(midA), tokenize(midB))) {
    const len = op.a.join("").length;
    if (op.tag === "equal") {
      at += len;
      continue;
    }
    const insert = op.b.join("");
    const last = out[out.length - 1];
    if (last && last.to === at) {
      last.to = at + len;
      last.insert += insert;
    } else out.push({ from: at, to: at + len, insert });
    at += len;
  }
  return out;
}

/** Apply edits given in one text's offsets (any order, never overlapping). */
export function applyTextEdits(src: string, edits: readonly TextEdit[]): string {
  const sorted = [...edits].sort((x, y) => x.from - y.from);
  let out = "";
  let pos = 0;
  for (const e of sorted) {
    out += src.slice(pos, e.from) + e.insert;
    pos = e.to;
  }
  return out + src.slice(pos);
}

/** Where `pos` of the older text lands after `edits` (`assoc` < 0 keeps it before an insertion there). */
export function mapPos(pos: number, edits: readonly TextEdit[], assoc = 1): number {
  let delta = 0;
  for (const e of edits) {
    if (e.from > pos || (e.from === pos && e.to === pos && assoc < 0)) break;
    if (e.to <= pos) delta += e.insert.length - (e.to - e.from);
    else return e.from + delta + (assoc < 0 ? 0 : e.insert.length);
  }
  return pos + delta;
}

const touches = (x: TextEdit, y: TextEdit) => x.from < y.to && y.from < x.to || (x.from === y.from && (x.from === x.to || y.from === y.to));

/**
 * Both `mine` and `theirs` started from `base`: the text with both sets of edits, or null
 * when they change the same text (the same edit made twice is not a conflict).
 */
export function merge3(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const a = diffEdits(base, mine);
  const b = diffEdits(base, theirs);
  const keep: TextEdit[] = [...b];
  for (const e of a) {
    const hit = b.filter((x) => touches(e, x));
    if (!hit.length) keep.push(e);
    else if (!(hit.length === 1 && hit[0].from === e.from && hit[0].to === e.to && hit[0].insert === e.insert)) return null;
  }
  return applyTextEdits(base, keep);
}
