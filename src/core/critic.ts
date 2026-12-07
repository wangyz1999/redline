/**
 * CriticMarkup: the suggestion format redline reads and writes.
 *
 *   {++added++}   {--deleted--}   {~~old~>new~~}   {==highlighted==}   {>>comment<<}
 *
 * A comment written right after a change (spaces allowed between) is attached to it as a
 * note; several in a row form a thread. A comment that starts with `@name:` carries an
 * author. Markup inside fenced code blocks and inline code spans is left as literal text.
 *
 * Everything here is pure string work on UTF-16 offsets, so the browser, the CLI and the
 * tests share one implementation and CodeMirror positions line up with it directly.
 */

import type { Lang } from "./lang.js";

export type ChangeKind = "insert" | "delete" | "replace" | "highlight" | "comment";

export interface Note {
  /** Text of the comment without the `@author:` prefix. */
  text: string;
  author?: string;
  /** Range of the `{>>...<<}` markup itself. */
  start: number;
  end: number;
  /** Start including the spaces that separate it from what it is attached to. */
  gapStart: number;
}

export interface Change {
  /** Position among the changes of the current text, in document order. */
  id: number;
  kind: ChangeKind;
  /** Range of the whole markup, attached notes included. */
  start: number;
  end: number;
  /** End of the main markup, before any attached note. */
  bodyEnd: number;
  /** delete / replace: the text removed. highlight: the text highlighted. */
  oldText: string;
  /** insert / replace: the text added. */
  newText: string;
  notes: Note[];
  /** 1-based line of `start`. */
  line: number;
}

export type Segment =
  | { type: "text"; start: number; end: number; text: string }
  | { type: "change"; change: Change };

export interface Parsed {
  src: string;
  segments: Segment[];
  changes: Change[];
}

const OPENERS: Record<string, ChangeKind> = {
  "{++": "insert",
  "{--": "delete",
  "{~~": "replace",
  "{==": "highlight",
  "{>>": "comment",
};
const CLOSERS: Record<ChangeKind, string> = {
  insert: "++}",
  delete: "--}",
  replace: "~~}",
  highlight: "==}",
  comment: "<<}",
};
const AUTHOR = /^@([\w.-]+):[ \t]*/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** True for the three kinds a reviewer accepts or rejects. */
export function isSuggestion(c: Change): boolean {
  return c.kind === "insert" || c.kind === "delete" || c.kind === "replace";
}

function lineStarts(src: string): number[] {
  const out = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) out.push(i + 1);
  return out;
}

/** 1-based line number of an offset, given the line starts of the text. */
export function lineOf(starts: number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function readNote(src: string, at: number, gapStart: number): Note | null {
  if (!src.startsWith("{>>", at)) return null;
  const close = src.indexOf("<<}", at + 3);
  if (close < 0) return null;
  let text = src.slice(at + 3, close);
  let author: string | undefined;
  const m = AUTHOR.exec(text);
  if (m) {
    author = m[1];
    text = text.slice(m[0].length);
  }
  return { text: text.trim(), author, start: at, end: close + 3, gapStart };
}

/** Notes written right after `from`, separated from it by spaces or tabs only. */
function readThread(src: string, from: number): Note[] {
  const notes: Note[] = [];
  let pos = from;
  for (;;) {
    let k = pos;
    while (k < src.length && (src[k] === " " || src[k] === "\t")) k++;
    const note = readNote(src, k, pos);
    if (!note) return notes;
    notes.push(note);
    pos = note.end;
  }
}

/** Length of the run of `ch` starting at `i`. */
function runLength(src: string, i: number, ch: string): number {
  let n = 0;
  while (src[i + n] === ch) n++;
  return n;
}

/** End of the inline code span opening at `i`, or -1 when the backticks are unmatched. */
function codeSpanEnd(src: string, i: number): number {
  const n = runLength(src, i, "`");
  let k = i + n;
  for (;;) {
    const next = src.indexOf("`", k);
    if (next < 0) return -1;
    const para = src.indexOf("\n\n", k);
    if (para >= 0 && para < next) return -1;
    const m = runLength(src, next, "`");
    if (m === n) return next + m;
    k = next + m;
  }
}

const VERBATIM_BEGIN = /^\\begin\{(verbatim\*?|Verbatim\*?|lstlisting|minted|comment)\}/;

/** End of the LaTeX verbatim construct at `i` (`\verb|..|` or a verbatim environment), or -1. */
function texVerbatimEnd(src: string, i: number): number {
  if (src.startsWith("\\verb", i) && !/[a-zA-Z]/.test(src[i + 5] ?? "")) {
    let k = i + 5;
    if (src[k] === "*") k++;
    const delim = src[k];
    if (!delim || /\s/.test(delim)) return -1;
    const close = src.indexOf(delim, k + 1);
    const nl = src.indexOf("\n", k + 1);
    return close < 0 || (nl >= 0 && nl < close) ? -1 : close + 1;
  }
  const m = VERBATIM_BEGIN.exec(src.slice(i, i + 40));
  if (!m) return -1;
  const end = src.indexOf(`\\end{${m[1]}}`, i + m[0].length);
  return end < 0 ? src.length : end + m[1].length + 6;
}

/**
 * Find every change in a CriticMarkup source. In markdown, markup inside code spans and
 * fenced code is literal; in LaTeX, inside `\verb` and verbatim environments (a backtick
 * there opens a quotation mark, so it is ordinary text).
 */
export function parse(src: string, lang: Lang = "markdown"): Parsed {
  const starts = lineStarts(src);
  const segments: Segment[] = [];
  const changes: Change[] = [];
  const md = lang === "markdown" || lang === "typst";
  const tex = lang === "latex";
  let textStart = 0;
  let fence: string | null = null;
  let i = 0;

  const pushText = (end: number) => {
    if (end > textStart) segments.push({ type: "text", start: textStart, end, text: src.slice(textStart, end) });
  };

  while (i < src.length) {
    const atLineStart = i === 0 || src.charCodeAt(i - 1) === 10;
    if (tex && src[i] === "\\") {
      const end = texVerbatimEnd(src, i);
      if (end > i) {
        i = end;
        continue;
      }
    }
    if (md && atLineStart) {
      const lineEnd = src.indexOf("\n", i) < 0 ? src.length : src.indexOf("\n", i);
      const m = FENCE.exec(src.slice(i, lineEnd));
      if (fence) {
        if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
        i = lineEnd + 1;
        continue;
      }
      if (m) {
        fence = m[1];
        i = lineEnd + 1;
        continue;
      }
    }
    const ch = src[i];
    if (md && ch === "`") {
      const end = codeSpanEnd(src, i);
      i = end < 0 ? i + runLength(src, i, "`") : end;
      continue;
    }
    if (ch === "{") {
      const kind = OPENERS[src.slice(i, i + 3)];
      if (kind) {
        const close = src.indexOf(CLOSERS[kind], i + 3);
        const body = close < 0 ? "" : src.slice(i + 3, close);
        const sep = kind === "replace" ? body.indexOf("~>") : 0;
        if (close >= 0 && sep >= 0) {
          let notes: Note[];
          let bodyEnd: number;
          if (kind === "comment") {
            const first = readNote(src, i, i)!;
            notes = [first, ...readThread(src, first.end)];
            bodyEnd = first.end;
          } else {
            bodyEnd = close + 3;
            notes = readThread(src, bodyEnd);
          }
          const end = notes.length ? notes[notes.length - 1].end : bodyEnd;
          const change: Change = {
            id: changes.length,
            kind,
            start: i,
            end,
            bodyEnd,
            oldText: kind === "delete" || kind === "highlight" ? body : kind === "replace" ? body.slice(0, sep) : "",
            newText: kind === "insert" ? body : kind === "replace" ? body.slice(sep + 2) : "",
            notes,
            line: lineOf(starts, i),
          };
          pushText(i);
          segments.push({ type: "change", change });
          changes.push(change);
          i = end;
          textStart = end;
          continue;
        }
      }
    }
    i++;
  }
  pushText(src.length);
  return { src, segments, changes };
}

export type Decision = "accept" | "reject" | "keep";

const JOINS_LEFT = /^[.,;:!?)\]}]/;

/**
 * Rebuild the text with each change accepted, rejected, or kept as markup.
 *
 * Accepting or rejecting a highlight or comment removes its markup and keeps the
 * highlighted text. When a change leaves nothing behind, a doubled space or a space
 * before punctuation at the seam is closed up, so `the {--very--} big` accepts to
 * `the big`.
 */
export function resolve(src: string, decide: (c: Change) => Decision, parsed = parse(src)): string {
  let out = "";
  let seam = false;
  for (const seg of parsed.segments) {
    if (seg.type === "text") {
      let text = seg.text;
      if (seam && out.endsWith(" ")) {
        if (text.startsWith(" ")) text = text.slice(1);
        else if (JOINS_LEFT.test(text) || text.startsWith("\n")) out = out.slice(0, -1);
      }
      out += text;
      seam = false;
      continue;
    }
    const c = seg.change;
    const d = decide(c);
    if (d === "keep") {
      out += src.slice(c.start, c.end);
      seam = false;
      continue;
    }
    let piece: string;
    switch (c.kind) {
      case "insert":
        piece = d === "accept" ? c.newText : "";
        break;
      case "delete":
        piece = d === "accept" ? "" : c.oldText;
        break;
      case "replace":
        piece = d === "accept" ? c.newText : c.oldText;
        break;
      case "highlight":
        piece = c.oldText;
        break;
      default:
        piece = "";
    }
    out += piece;
    seam = piece === "";
  }
  return seam && out.endsWith(" ") ? out.slice(0, -1) : out;
}

/** Accept suggestions by id (all suggestions when `ids` is omitted); comments stay. */
export function accept(src: string, ids?: Iterable<number>, lang: Lang = "markdown"): string {
  const set = ids ? new Set(ids) : null;
  return resolve(src, (c) => (set ? (set.has(c.id) ? "accept" : "keep") : isSuggestion(c) ? "accept" : "keep"), parse(src, lang));
}

/** Reject suggestions by id (all suggestions when `ids` is omitted); comments stay. */
export function reject(src: string, ids?: Iterable<number>, lang: Lang = "markdown"): string {
  const set = ids ? new Set(ids) : null;
  return resolve(src, (c) => (set ? (set.has(c.id) ? "reject" : "keep") : isSuggestion(c) ? "reject" : "keep"), parse(src, lang));
}

/** The text with every suggestion accepted and every comment and highlight removed. */
export function cleanText(src: string, lang: Lang = "markdown"): string {
  return resolve(src, () => "accept", parse(src, lang));
}

/** The text with every suggestion rejected and every comment and highlight removed. */
export function originalText(src: string, lang: Lang = "markdown"): string {
  return resolve(src, () => "reject", parse(src, lang));
}

/** Characters a change adds when accepted (negative when it shortens the text). */
export function changeDelta(c: Change, eol: "lf" | "crlf" = "lf"): number {
  const len = (s: string) => s.length + (eol === "crlf" ? s.split("\n").length - 1 : 0);
  return isSuggestion(c) ? len(c.newText) - len(c.oldText) : 0;
}

function noteMarkup(text: string, author?: string): string {
  const body = text.replace(/<<}/g, "<< }").trim();
  return `{>>${author ? `@${author}: ` : ""}${body}<<}`;
}

/** The change whose markup overlaps [from, to), if any. */
export function changeAt(parsed: Parsed, from: number, to = from): Change | undefined {
  return parsed.changes.find((c) => (from === to ? from > c.start && from < c.end : from < c.end && to > c.start));
}

/**
 * Leave a comment on [from, to): the text is highlighted and the comment attached to it.
 * An empty range leaves a standalone comment. A range touching existing markup replies
 * to that change instead, since CriticMarkup cannot nest.
 */
export function addComment(src: string, from: number, to: number, text: string, author?: string, lang: Lang = "markdown"): string {
  const parsed = parse(src, lang);
  const hit = changeAt(parsed, from, to);
  if (hit) return reply(src, hit.id, text, author, parsed);
  while (from < to && /\s/.test(src[from])) from++;
  while (to > from && /\s/.test(src[to - 1])) to--;
  const note = noteMarkup(text, author);
  if (from === to) return src.slice(0, from) + note + src.slice(from);
  return `${src.slice(0, from)}{==${src.slice(from, to)}==}${note}${src.slice(to)}`;
}

/** Add a note to the end of a change's thread. */
export function reply(src: string, id: number, text: string, author?: string, parsed = parse(src)): string {
  const c = parsed.changes[id];
  if (!c) throw new Error(`no change ${id}`);
  return src.slice(0, c.end) + noteMarkup(text, author) + src.slice(c.end);
}

/** Remove one note from a change's thread; a highlight or comment left with no note goes too. */
export function removeNote(src: string, id: number, index: number, parsed = parse(src)): string {
  const c = parsed.changes[id];
  const n = c?.notes[index];
  if (!c || !n) throw new Error(`no note ${index} on change ${id}`);
  if (c.notes.length === 1 && (c.kind === "highlight" || c.kind === "comment")) {
    return resolve(src, (x) => (x.id === id ? "accept" : "keep"), parsed);
  }
  const from = c.kind === "comment" && index === 0 ? n.start : n.gapStart;
  const to = c.kind === "comment" && index === 0 && c.notes[1] ? c.notes[1].start : n.end;
  return src.slice(0, from) + src.slice(to);
}

/** Replace the text of one note, keeping its author. */
export function editNote(src: string, id: number, index: number, text: string, parsed = parse(src)): string {
  const n = parsed.changes[id]?.notes[index];
  if (!n) throw new Error(`no note ${index} on change ${id}`);
  return src.slice(0, n.start) + noteMarkup(text, n.author) + src.slice(n.end);
}
