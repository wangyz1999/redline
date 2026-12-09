/** What the page needs to know about changes beyond the core parse: kinds, authors, references. */
import { cleanText, isSuggestion, parse, type Change, type Lang, type Note } from "../../core/index.ts";
import { isPersonInShare } from "./collab.ts";

export const KIND_LABEL: Record<Change["kind"], string> = {
  insert: "Insertion",
  delete: "Deletion",
  replace: "Replacement",
  highlight: "Comment",
  comment: "Comment",
};

/** Notes that carry text; a note with no text only says who suggested the change. */
export function threadOf(c: Change): { note: Note; index: number }[] {
  return c.notes.map((note, index) => ({ note, index })).filter((x) => x.note.text.trim() !== "");
}

/** Who made the change: the author of its first note (an attribution or a remark). */
export function authorOf(c: Change): string | undefined {
  return c.notes.find((n) => n.author)?.author;
}

/** The author named by an attribution note (`{>>@name:<<}`), if any. */
export function attributionOf(c: Change): string | undefined {
  return c.notes.find((n) => !n.text.trim() && n.author)?.author;
}

/** An item in the review feed: every suggestion and every comment thread. */
export function isFeedItem(c: Change): boolean {
  return isSuggestion(c) || c.kind === "highlight" || (c.kind === "comment" && threadOf(c).length > 0);
}

export function isCommentItem(c: Change): boolean {
  return c.kind === "highlight" || c.kind === "comment";
}

/** The human is whoever the settings name, plus the generic "human" the agent rules use. */
export function isHumanAuthor(author: string | undefined, me: string): boolean {
  if (!author) return false;
  const a = author.toLowerCase();
  return a === me.toLowerCase() || a === "human" || a === "me" || a === "you" || isPersonInShare(a);
}

export function authorTone(author: string | undefined, me: string): "human" | "agent" | "anon" {
  return !author ? "anon" : isHumanAuthor(author, me) ? "human" : "agent";
}

/** For a standalone comment: the sentence around it, split where the comment sits. */
export function commentContext(src: string, c: Change, lang: Lang = "markdown"): { before: string; after: string } {
  const paraStart = Math.max(0, src.lastIndexOf("\n\n", c.start) + 2);
  let paraEnd = src.indexOf("\n\n", c.end);
  if (paraEnd < 0) paraEnd = src.length;
  const before = cleanText(src.slice(paraStart, c.start), lang).replace(/\s+/g, " ");
  const after = cleanText(src.slice(c.end, paraEnd), lang).replace(/\s+/g, " ");
  const b = before.split(/(?<=[.!?])\s+/).pop() ?? "";
  const a = after.split(/(?<=[.!?])\s+/)[0] ?? "";
  const clip = (s: string, n: number, end: boolean) =>
    s.length <= n ? s : end ? `…${s.slice(s.length - n).replace(/^\S*\s/, "")}` : `${s.slice(0, n).replace(/\s\S*$/, "")}…`;
  return { before: clip(b.replace(/^#+\s*/, ""), 90, true), after: clip(a, 90, false) };
}

/** Plain readable text for a reference (markdown kept as written, whitespace collapsed). */
export function refText(s: string): string {
  return s.replace(/\s*\n\s*/g, " ⏎ ").trim();
}

const sig = (c: Change) => `${c.kind}\u0000${c.oldText}\u0000${c.newText}`;
const noteSig = (n: Note) => `${n.author ?? ""}\u0000${n.text}`;

export interface RemoteSummary {
  newSuggestions: number;
  goneSuggestions: number;
  newComments: number;
  newReplies: number;
  /** Ids (in the new text) of changes that are new or got new notes. */
  fresh: number[];
  authors: string[];
}

function bag(keys: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
  return m;
}

/** What an outside edit did to the review state, for a toast and for pulsing new marks. */
export function summarizeRemote(prev: string, next: string, lang: Lang = "markdown"): RemoteSummary {
  const a = parse(prev, lang).changes;
  const b = parse(next, lang).changes;
  const seen = bag(a.map(sig));
  const notesBefore = bag(a.flatMap((c) => c.notes.filter((n) => n.text.trim()).map(noteSig)));
  const out: RemoteSummary = { newSuggestions: 0, goneSuggestions: 0, newComments: 0, newReplies: 0, fresh: [], authors: [] };
  const authors = new Set<string>();
  let matchedSuggestions = 0;
  for (const c of b) {
    const k = sig(c);
    const isNew = (seen.get(k) ?? 0) === 0;
    if (!isNew) seen.set(k, seen.get(k)! - 1);
    let gotNote = false;
    for (const n of c.notes) {
      if (!n.text.trim()) continue;
      const nk = noteSig(n);
      if ((notesBefore.get(nk) ?? 0) > 0) notesBefore.set(nk, notesBefore.get(nk)! - 1);
      else {
        gotNote = true;
        if (n.author) authors.add(n.author);
        if (!isNew) out.newReplies++;
      }
    }
    if (isNew) {
      if (isSuggestion(c)) out.newSuggestions++;
      else out.newComments++;
      const who = authorOf(c);
      if (who) authors.add(who);
    } else if (isSuggestion(c)) matchedSuggestions++;
    if (isNew || gotNote) out.fresh.push(c.id);
  }
  out.goneSuggestions = a.filter(isSuggestion).length - matchedSuggestions;
  out.authors = [...authors];
  return out;
}

/** Two updates as one: what a single toast says about a run of agent writes. */
export function addSummaries(a: RemoteSummary, b: RemoteSummary): RemoteSummary {
  return {
    newSuggestions: a.newSuggestions + b.newSuggestions,
    goneSuggestions: a.goneSuggestions + b.goneSuggestions,
    newComments: a.newComments + b.newComments,
    newReplies: a.newReplies + b.newReplies,
    fresh: [...new Set([...a.fresh, ...b.fresh])],
    authors: [...new Set([...a.authors, ...b.authors])],
  };
}

export function describeSummary(s: RemoteSummary): string {
  const parts: string[] = [];
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  if (s.newSuggestions) parts.push(n(s.newSuggestions, "new suggestion", "new suggestions"));
  if (s.newComments) parts.push(n(s.newComments, "new comment", "new comments"));
  if (s.newReplies) parts.push(n(s.newReplies, "reply", "replies"));
  if (s.goneSuggestions) parts.push(n(s.goneSuggestions, "suggestion resolved", "suggestions resolved"));
  return parts.join(" · ");
}
