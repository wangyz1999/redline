/**
 * Suggesting mode: turn one plain edit into CriticMarkup, the way a docs editor tracks
 * changes. The editor calls `suggestEdit` for every edit the person makes (replace
 * [from, to) with `insert`) and places the cursor where it says.
 *
 * - Typing in plain text starts an insertion; typing on inside it, or right after it,
 *   extends it, so a word typed key by key is one suggestion.
 * - Deleting plain text marks it deleted; deleting again next to that deletion grows it.
 *   `direction` tells which side the cursor goes to, so Backspace keeps eating leftwards
 *   and Delete rightwards.
 * - Typing over a selection makes a replacement; typing right after a deletion turns the
 *   deletion into a replacement.
 * - Text inside a suggested insertion (or the new side of a replacement) is a proposal,
 *   not the document, so editing it edits the proposal directly: removing all of it
 *   withdraws the suggestion. Comment text is edited directly too.
 * - Deleting across existing markup withdraws the insertions it covers, leaves deletions
 *   and comments alone, and marks the plain text deleted.
 *
 * With an `author`, each new suggestion carries an attribution note `{>>@author:<<}` (a
 * note with no text), so a reader can tell the person's suggestions from an agent's.
 */
import { parse, type Change, type Parsed } from "./critic.js";
import type { Lang } from "./lang.js";

export interface SuggestResult {
  text: string;
  cursor: number;
}

export interface SuggestOptions {
  author?: string;
  /** Which way a deletion moved: Backspace is backward (the default), Delete forward. */
  direction?: "backward" | "forward";
  /** The document's language (how code spans and verbatim are read); markdown by default. */
  lang?: Lang;
}

type RegionKind = "ins" | "old" | "del" | "mark" | "note";
interface Region {
  from: number;
  to: number;
  kind: RegionKind;
  change: Change;
}

function regions(c: Change): Region[] {
  const a = c.start + 3;
  const b = c.bodyEnd - 3;
  const out: Region[] = [];
  if (c.kind === "insert") out.push({ from: a, to: b, kind: "ins", change: c });
  else if (c.kind === "delete") out.push({ from: a, to: b, kind: "del", change: c });
  else if (c.kind === "highlight") out.push({ from: a, to: b, kind: "mark", change: c });
  else if (c.kind === "replace") {
    const sep = a + c.oldText.length;
    out.push({ from: a, to: sep, kind: "old", change: c }, { from: sep + 2, to: b, kind: "ins", change: c });
  }
  for (const n of c.notes) out.push({ from: n.start + 3, to: n.end - 3, kind: "note", change: c });
  return out;
}

const editable = (r: Region) => r.kind === "ins" || r.kind === "note";

/** The editable region holding all of [from, to], ends inclusive. */
function editableAt(p: Parsed, from: number, to: number): Region | undefined {
  for (const c of p.changes) {
    if (to < c.start || from > c.end) continue;
    const r = regions(c).find((x) => editable(x) && from >= x.from && to <= x.to);
    if (r) return r;
  }
  return undefined;
}

const tagOf = (author?: string) => (author ? `{>>@${author}:<<}` : "");

/** The notes of a change, as written after its main markup. */
const notesOf = (src: string, c: Change) => src.slice(c.bodyEnd, c.end);

function splice(src: string, from: number, to: number, insert: string): string {
  return src.slice(0, from) + insert + src.slice(to);
}

function insertAt(src: string, p: Parsed, pos: number, insert: string, author?: string): SuggestResult {
  if (editableAt(p, pos, pos)) return { text: splice(src, pos, pos, insert), cursor: pos + insert.length };

  const toReplace = (c: Change): SuggestResult => {
    const head = `{~~${c.oldText}~>`;
    const text = src.slice(0, c.start) + head + insert + "~~}" + src.slice(c.bodyEnd);
    return { text, cursor: c.start + head.length + insert.length };
  };
  const extend = (c: Change): SuggestResult => {
    const at = c.bodyEnd - 3;
    return { text: splice(src, at, at, insert), cursor: at + insert.length };
  };

  const inside = p.changes.find((c) => pos > c.start && pos < c.end);
  if (inside) {
    if (inside.kind === "delete") return toReplace(inside);
    if (inside.kind === "replace") return extend(inside);
    pos = inside.end; // a highlight, a comment, or a delimiter: suggest after it
  } else {
    const ending = p.changes.find((c) => c.end === pos || c.bodyEnd === pos);
    if (ending?.kind === "insert" || ending?.kind === "replace") return extend(ending);
    if (ending?.kind === "delete") return toReplace(ending);
    const starting = p.changes.find((c) => c.start === pos && c.kind === "insert");
    if (starting) return { text: splice(src, pos + 3, pos + 3, insert), cursor: pos + 3 + insert.length };
  }
  const markup = `{++${insert}++}${tagOf(author)}`;
  return { text: splice(src, pos, pos, markup), cursor: pos + 3 + insert.length };
}

function deleteRange(src: string, p: Parsed, from: number, to: number, opts: SuggestOptions): SuggestResult {
  const forward = opts.direction === "forward";
  const region = editableAt(p, from, to);
  if (region) {
    const c = region.change;
    if (region.kind === "ins" && from === region.from && to === region.to) {
      // The whole proposal is gone: withdraw the insertion, or keep the deletion side of a replacement.
      if (c.kind === "insert") return { text: splice(src, c.start, c.end, ""), cursor: c.start };
      const del = `{--${c.oldText}--}`;
      return { text: src.slice(0, c.start) + del + notesOf(src, c) + src.slice(c.end), cursor: c.start + (forward ? del.length : 0) };
    }
    return { text: splice(src, from, to, ""), cursor: from };
  }

  const overlapping = p.changes.filter((c) => from < c.end && to > c.start);
  if (!overlapping.length) {
    const text = src.slice(from, to);
    const after = p.changes.find((c) => c.kind === "delete" && c.start === to);
    if (after) {
      const out = src.slice(0, from) + "{--" + text + src.slice(to + 3);
      return { text: out, cursor: forward ? after.end : from };
    }
    const before = p.changes.find((c) => c.kind === "delete" && c.end === from);
    if (before) {
      const at = before.bodyEnd - 3;
      const out = src.slice(0, at) + text + src.slice(at, from) + src.slice(to);
      return { text: out, cursor: forward ? to : before.start };
    }
    const markup = `{--${text}--}${tagOf(opts.author)}`;
    return { text: splice(src, from, to, markup), cursor: forward ? from + markup.length : from };
  }

  // The range crosses markup: work piece by piece, right to left so offsets stay valid.
  const edits: { from: number; to: number; insert: string }[] = [];
  let pos = from;
  for (const c of [...overlapping].sort((a, b) => a.start - b.start)) {
    if (pos < c.start) edits.push({ from: pos, to: c.start, insert: `{--${src.slice(pos, c.start)}--}${tagOf(opts.author)}` });
    pos = Math.max(pos, c.end);
    const covered = from <= c.start && to >= c.end;
    if (covered) {
      if (c.kind === "insert") edits.push({ from: c.start, to: c.end, insert: "" });
      else if (c.kind === "replace" || c.kind === "highlight") {
        edits.push({ from: c.start, to: c.bodyEnd, insert: `{--${c.oldText}--}` });
      }
      continue;
    }
    for (const r of regions(c)) {
      if (r.kind !== "ins") continue;
      const a = Math.max(from, r.from);
      const b = Math.min(to, r.to);
      if (a >= b) continue;
      if (c.kind === "insert" && a === r.from && b === r.to) edits.push({ from: c.start, to: c.end, insert: "" });
      else edits.push({ from: a, to: b, insert: "" });
    }
  }
  if (pos < to) edits.push({ from: pos, to, insert: `{--${src.slice(pos, to)}--}${tagOf(opts.author)}` });
  let text = src;
  for (const e of edits.sort((a, b) => b.from - a.from)) text = splice(text, e.from, e.to, e.insert);
  return { text, cursor: from };
}

/** Write the edit "replace [from, to) with `insert`" as suggestions. */
export function suggestEdit(
  src: string,
  from: number,
  to: number,
  insert: string,
  options: SuggestOptions | string = {},
): SuggestResult {
  const opts: SuggestOptions = typeof options === "string" ? { author: options } : options;
  if (from > to) [from, to] = [to, from];
  const p = parse(src, opts.lang);
  if (from === to) return insert ? insertAt(src, p, from, insert, opts.author) : { text: src, cursor: from };
  if (!insert) return deleteRange(src, p, from, to, opts);

  const region = editableAt(p, from, to);
  if (region) return { text: splice(src, from, to, insert), cursor: from + insert.length };
  if (!p.changes.some((c) => from < c.end && to > c.start)) {
    const head = `{~~${src.slice(from, to)}~>`;
    const markup = `${head}${insert}~~}${tagOf(opts.author)}`;
    return { text: splice(src, from, to, markup), cursor: from + head.length + insert.length };
  }
  const removed = deleteRange(src, p, from, to, opts);
  return insertAt(removed.text, parse(removed.text, opts.lang), removed.cursor, insert, opts.author);
}
