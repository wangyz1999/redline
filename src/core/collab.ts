/**
 * Collaboration on one document, as pure logic the server, the CLI and the page share:
 *
 * - Roles: what an invited person or agent may do (view, comment, suggest, edit), and the
 *   check a write must pass: a commenter's write changes only comments, a suggester's only
 *   adds suggestions and comments, nobody but the owner changes the settings line, and
 *   everything new is signed by whoever wrote it.
 * - Refs: a short id for a suggestion or thread that survives edits elsewhere (ids from
 *   `parse` count from the top, so they shift whenever something above changes).
 * - Targets: where a quoted passage or a named section is now, or, when it changed, the
 *   closest wording, so an agent can reconsider instead of editing the wrong text.
 * - Events: what happened between two versions (suggested, accepted, rejected, replied,
 *   resolved), so an agent learns that someone answered it or decided.
 * - Colours: which of the page's person colours each name gets, the same everywhere a
 *   person shows (their cursor, their avatar, the text they wrote).
 */
import { addComment, isSuggestion, originalText, parse, reply, type Change, type Parsed } from "./critic.js";
import { readConfig, splitSections, splitTexSections, splitTypstSections } from "./count.js";
import type { Lang } from "./lang.js";
import { diffEdits, mapPos } from "./merge.js";

// ---------------------------------------------------------------- roles

export type Role = "view" | "comment" | "suggest" | "edit";

export const ROLES: readonly Role[] = ["view", "comment", "suggest", "edit"];

export const ROLE_LABELS: Record<Role, string> = {
  view: "Can view",
  comment: "Can comment",
  suggest: "Can suggest",
  edit: "Can edit",
};

export const isRole = (v: unknown): v is Role => typeof v === "string" && (ROLES as readonly string[]).includes(v);

/** What a role allows: `decide` is accepting or rejecting suggestions. */
export function can(role: Role, action: "comment" | "suggest" | "edit" | "decide"): boolean {
  const rank = ROLES.indexOf(role);
  return action === "comment" ? rank >= 1 : action === "suggest" ? rank >= 2 : rank >= 3;
}

export interface Actor {
  /** The name everything they write is signed with. */
  name: string;
  role: Role;
  owner: boolean;
}

/** Who wrote a suggestion: the author of its first note (`{>>@name:<<}` when it has no text). */
export function changeAuthor(c: Change): string | null {
  return c.notes[0]?.author ?? null;
}

/** The text with notes gone and highlights unwrapped: what a commenter may not change. */
function withoutNotes(src: string, parsed: Parsed): string {
  let out = "";
  let pos = 0;
  for (const c of parsed.changes) {
    out += src.slice(pos, c.start);
    if (c.kind === "highlight") out += c.oldText;
    else if (c.kind !== "comment") out += src.slice(c.start, c.bodyEnd);
    pos = c.end;
  }
  return out + src.slice(pos);
}

function counts(keys: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
  return m;
}

const noteKeys = (p: Parsed) => p.changes.flatMap((c) => c.notes.map((n) => `${n.author ?? ""}\u0000${n.text}`));
const suggestionKeys = (p: Parsed) => p.changes.filter(isSuggestion).map((c) => `${changeAuthor(c) ?? ""}\u0000${c.kind}\u0000${c.oldText}\u0000${c.newText}`);
const authorOf = (key: string) => key.slice(0, key.indexOf("\u0000"));
const settingsLine = (src: string) => {
  const r = readConfig(src).range;
  return r ? src.slice(r[0], r[1]).trim() : "";
};

/**
 * Why `actor` may not turn `before` into `after`, or null when they may. Others' notes and
 * suggestions stay as they were (only the editor and the owner decide on them), and what is
 * new is signed with the actor's name.
 */
export function writeRefusal(before: string, after: string, actor: Actor, lang: Lang = "markdown"): string | null {
  if (before === after) return null;
  if (actor.role === "view") return "You can view this document, not change it";
  if (!actor.owner && settingsLine(before) !== settingsLine(after)) return "Only the owner changes the document's settings line";
  if (actor.role === "edit") return null;
  const a = parse(before, lang);
  const b = parse(after, lang);
  if (actor.role === "comment" && withoutNotes(before, a) !== withoutNotes(after, b)) return "You can comment, not change the text or its suggestions";
  if (actor.role === "suggest" && originalText(before, lang) !== originalText(after, lang)) return "You can suggest changes, not edit the text directly";
  const mine = (key: string) => authorOf(key) === actor.name;
  for (const [keys, what] of [
    [noteKeys, "comments"],
    [suggestionKeys, "suggestions"],
  ] as const) {
    const was = counts(keys(a));
    const now = counts(keys(b));
    for (const key of new Set([...was.keys(), ...now.keys()])) {
      const d = (now.get(key) ?? 0) - (was.get(key) ?? 0);
      if (!d || mine(key)) continue;
      if (d < 0) return `Only an editor removes others' ${what}`;
      return `Sign what you add as @${actor.name}`;
    }
  }
  return null;
}

// ---------------------------------------------------------------- refs

/** 32-bit FNV-1a, as six base-36 digits. */
function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36).padStart(7, "0").slice(-6);
}

/** What makes a change itself: its kind, its text and its first note (replies come and go). */
function identity(c: Change): string {
  const n = c.notes[0];
  return `${c.kind}\u0000${c.oldText}\u0000${c.newText}\u0000${n?.author ?? ""}\u0000${n?.text ?? ""}`;
}

/** A ref per change, in order: the same change keeps its ref while the text around it changes. */
export function changeRefs(parsed: Parsed): string[] {
  const seen = new Map<string, number>();
  return parsed.changes.map((c) => {
    const h = shortHash(identity(c));
    const n = seen.get(h) ?? 0;
    seen.set(h, n + 1);
    return n ? `${h}-${n + 1}` : h;
  });
}

/** The change a ref (or a `#id` from `parse`) names. */
export function findRef(parsed: Parsed, ref: string): Change | undefined {
  const r = ref.trim().replace(/^@/, "");
  if (/^#?\d+$/.test(r)) return parsed.changes[Number(r.replace("#", ""))];
  const refs = changeRefs(parsed);
  const k = refs.indexOf(r);
  return k >= 0 ? parsed.changes[k] : undefined;
}

// ---------------------------------------------------------------- targets

export interface Located {
  from: number;
  to: number;
  section: string | null;
}

export interface Nearest {
  text: string;
  section: string | null;
  from: number;
  to: number;
  /** 0..1: how much of the quote's wording it shares. */
  score: number;
}

export type Locate = { ok: true; at: Located } | { ok: false; error: string; nearest: Nearest | null };

const words = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The sections of a document by title, whatever level the settings count. */
export function sectionsOf(src: string, lang: Lang = "markdown"): { title: string; start: number; end: number }[] {
  const config = { ...readConfig(src).config, sections: "h3" as const };
  // a paper's sections are its \section{}s (and the abstract), a Typst file's its = headings
  const all = lang === "latex" ? splitTexSections(src, config) : lang === "typst" ? splitTypstSections(src, config) : splitSections(src, config, lang);
  return all.map((s) => ({ title: s.title, start: s.start, end: s.end })).sort((a, b) => a.start - b.start);
}

/** The section named `name` (its title, case and spacing aside; a unique prefix will do). */
export function findSection(src: string, name: string, lang: Lang = "markdown"): { title: string; start: number; end: number } | { error: string } {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const want = norm(name);
  const all = sectionsOf(src, lang);
  const exact = all.filter((s) => norm(s.title) === want);
  const hits = exact.length ? exact : all.filter((s) => norm(s.title).startsWith(want));
  if (hits.length === 1) return hits[0];
  if (!hits.length) return { error: `no section "${name}"; sections: ${all.map((s) => s.title).join(", ")}` };
  return { error: `"${name}" names ${hits.length} sections: ${hits.map((s) => s.title).join(", ")}` };
}

function sectionAt(src: string, pos: number, lang: Lang): string | null {
  const s = sectionsOf(src, lang).filter((x) => x.start <= pos);
  return s.length ? s[s.length - 1].title : null;
}

/**
 * Where `quote` is in the text outside markup (spacing aside), inside `section` when given.
 * It must be there once; otherwise the closest passage comes back, so the caller can see
 * the current wording.
 */
export function locateQuote(src: string, quote: string, opts: { section?: string | null; lang?: Lang } = {}): Locate {
  const lang = opts.lang ?? "markdown";
  const q = quote.trim();
  if (!q) return { ok: false, error: "the quote is empty", nearest: null };
  let start = 0;
  let end = src.length;
  if (opts.section) {
    const s = findSection(src, opts.section, lang);
    if ("error" in s) return { ok: false, error: s.error, nearest: null };
    start = s.start;
    end = s.end;
  }
  const { changes } = parse(src, lang);
  const inMarkup = (a: number, b: number) => changes.some((c) => a < c.end && b > c.start);
  const re = new RegExp(q.split(/\s+/).map(escapeRe).join("\\s+"), "g");
  const scope = src.slice(start, end);
  const hits: Located[] = [];
  let touching = 0;
  for (const m of scope.matchAll(re)) {
    const from = start + m.index!;
    const to = from + m[0].length;
    if (inMarkup(from, to)) touching++;
    else hits.push({ from, to, section: sectionAt(src, from, lang) });
  }
  if (hits.length === 1) return { ok: true, at: hits[0] };
  if (hits.length > 1) return { ok: false, error: `the quote appears ${hits.length} times; quote more of it, or name the section`, nearest: null };
  if (touching) return { ok: false, error: "the quote is inside a suggestion or comment already; reply to that thread instead", nearest: null };
  return { ok: false, error: "the quote is not in the text (it may have changed)", nearest: nearestPassage(src, q, start, end, lang) };
}

/** The sentence or line in [start, end) that shares the most wording with `quote`. */
function nearestPassage(src: string, quote: string, start: number, end: number, lang: Lang): Nearest | null {
  const want = words(quote);
  if (!want.length) return null;
  const wantSet = counts(want);
  let best: Nearest | null = null;
  const span = Math.max(1, want.length);
  // windows of sentences around the quote's length
  const pieces: { from: number; to: number }[] = [];
  for (const m of src.slice(start, end).matchAll(/[^\n.!?]+[.!?]*/g)) {
    if (m[0].trim()) pieces.push({ from: start + m.index!, to: start + m.index! + m[0].length });
  }
  for (let i = 0; i < pieces.length; i++) {
    for (let j = i; j < Math.min(pieces.length, i + 3); j++) {
      const from = pieces[i].from;
      const to = pieces[j].to;
      const text = src.slice(from, to).trim();
      const got = words(text);
      if (!got.length || got.length > span * 3) break;
      let common = 0;
      const left = new Map(wantSet);
      for (const w of got) {
        const n = left.get(w) ?? 0;
        if (n) {
          common++;
          left.set(w, n - 1);
        }
      }
      const score = (2 * common) / (want.length + got.length);
      if (!best || score > best.score) {
        const lead = src.slice(from, to).length - src.slice(from, to).trimStart().length;
        best = { text, section: sectionAt(src, from, lang), from: from + lead, to: from + lead + text.length, score: Math.round(score * 100) / 100 };
      }
    }
  }
  return best && best.score >= 0.3 ? best : null;
}

function noteMarkup(author: string, text = ""): string {
  const body = text.replace(/<<}/g, "<< }").replace(/\s*\n\s*/g, " ").trim();
  return `{>>@${author}:${body ? ` ${body}` : ""}<<}`;
}

/** A suggestion over [from, to): replace it with `text` (delete it when empty), signed by `author`. */
export function proposeAt(src: string, from: number, to: number, text: string, author: string, note?: string): string {
  const old = src.slice(from, to);
  const body = from === to ? `{++${text}++}` : text ? `{~~${old}~>${text}~~}` : `{--${old}--}`;
  return src.slice(0, from) + body + noteMarkup(author, note) + src.slice(to);
}

/** An edit aimed at a passage, a section or a thread, as an agent asks for it. */
export type Aim =
  | { kind: "suggest"; quote?: string; section?: string; with: string; note?: string }
  | { kind: "comment"; quote: string; section?: string; text: string }
  | { kind: "reply"; to: string; text: string };

export interface Thread {
  ref: string;
  kind: Change["kind"];
  quote: string;
  first: { author: string | null; text: string } | null;
}

export type AimResult =
  | { ok: true; text: string; section: string | null }
  /** `changed`: the target is not there any more (else the request itself was wrong). */
  | { ok: false; error: string; changed: boolean; nearest?: Nearest | null; threads?: Thread[] };

/** The open suggestions and threads, by ref: what is there to reply to. */
export function threadsOf(parsed: Parsed): Thread[] {
  const refs = changeRefs(parsed);
  return parsed.changes.map((c, k) => ({
    ref: refs[k],
    kind: c.kind,
    quote: preview(c.oldText || c.newText, 80),
    first: c.notes[0] ? { author: c.notes[0].author ?? null, text: preview(c.notes[0].text) } : null,
  }));
}

/**
 * Apply an aimed edit for `author`. A quote must still be in the text once (inside `section`
 * when given); a suggestion with only a section adds to its end; a reply needs its thread.
 * When the target changed, the result says so and carries the current wording or threads.
 */
export function aimEdit(src: string, aim: Aim, author: string, lang: Lang = "markdown"): AimResult {
  const bad = (error: string): AimResult => ({ ok: false, error, changed: false });
  if (aim.kind === "reply") {
    const text = aim.text.trim();
    if (!text) return bad("the reply is empty");
    const parsed = parse(src, lang);
    const target = findRef(parsed, aim.to);
    if (!target) return { ok: false, error: `no thread ${aim.to} now: it may have been resolved or decided`, changed: true, threads: threadsOf(parsed) };
    return { ok: true, text: reply(src, target.id, text, author, parsed), section: sectionAt(src, target.start, lang) };
  }
  const quote = aim.quote?.trim() ?? "";
  if (quote) {
    const at = locateQuote(src, quote, { section: aim.section ?? null, lang });
    if (!at.ok) return { ok: false, error: at.error, changed: !!at.nearest || /not in the text/.test(at.error), nearest: at.nearest };
    const { from, to, section } = at.at;
    if (aim.kind === "comment") {
      const text = aim.text.trim();
      if (!text) return bad("the comment is empty");
      return { ok: true, text: addComment(src, from, to, text, author, lang), section };
    }
    return { ok: true, text: proposeAt(src, from, to, aim.with, author, aim.note), section };
  }
  if (aim.kind === "comment" || !aim.section) return bad("say where: a quote (and the section to look in), or a section to add to");
  const s = findSection(src, aim.section, lang);
  if ("error" in s) return { ok: false, error: s.error, changed: true };
  // only a section: the new text goes at its end
  let end = s.end;
  while (end > s.start && /\s/.test(src[end - 1])) end--;
  const add = /^[\s]/.test(aim.with) ? aim.with : ` ${aim.with}`;
  if (!aim.with.trim()) return bad("give the text to add");
  return { ok: true, text: proposeAt(src, end, end, add, author, aim.note), section: s.title };
}

// ---------------------------------------------------------------- events

export type ReviewEvent =
  | { type: "suggested" | "accepted" | "rejected" | "withdrawn"; ref: string; kind: Change["kind"]; oldText: string; newText: string; author: string | null }
  | { type: "commented" | "resolved"; ref: string; text: string; quote: string; author: string | null }
  | { type: "replied"; ref: string; text: string; author: string | null; thread: string | null };

const preview = (s: string, n = 120) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

/** What happened between two versions of a document: suggestions, decisions, comments and replies. */
export function reviewEvents(before: string, after: string, lang: Lang = "markdown"): ReviewEvent[] {
  if (before === after) return [];
  const a = parse(before, lang);
  const b = parse(after, lang);
  const ra = changeRefs(a);
  const rb = changeRefs(b);
  const inB = new Map(rb.map((r, k) => [r, b.changes[k]]));
  const inA = new Set(ra);
  const edits = diffEdits(before, after);
  const out: ReviewEvent[] = [];
  a.changes.forEach((c, k) => {
    const ref = ra[k];
    const now = inB.get(ref);
    if (now) {
      // replies added to a thread
      for (const n of now.notes.slice(c.notes.length)) out.push({ type: "replied", ref, text: preview(n.text), author: n.author ?? null, thread: c.notes[0]?.author ?? null });
      return;
    }
    if (!isSuggestion(c)) {
      out.push({ type: "resolved", ref, text: preview(c.notes[0]?.text ?? ""), quote: preview(c.oldText, 80), author: c.notes[0]?.author ?? null });
      return;
    }
    const at = mapPos(c.start, edits, -1);
    const accepted = c.kind === "delete" ? "" : c.newText;
    const rejected = c.kind === "insert" ? "" : c.oldText;
    const has = (s: string) => !!s && after.startsWith(s, at);
    // a new suggestion where this one was: its author changed it
    const madeAgain = b.changes.some((x, j) => !inA.has(rb[j]) && isSuggestion(x) && x.start <= at && x.end >= at);
    const type = madeAgain ? "withdrawn" : has(accepted) ? "accepted" : has(rejected) ? "rejected" : !accepted ? "accepted" : !rejected ? "rejected" : "withdrawn";
    out.push({ type, ref, kind: c.kind, oldText: preview(c.oldText), newText: preview(c.newText), author: changeAuthor(c) });
  });
  b.changes.forEach((c, k) => {
    const ref = rb[k];
    if (inA.has(ref)) return;
    if (isSuggestion(c)) out.push({ type: "suggested", ref, kind: c.kind, oldText: preview(c.oldText), newText: preview(c.newText), author: changeAuthor(c) });
    else {
      out.push({ type: "commented", ref, text: preview(c.notes[0]?.text ?? ""), quote: preview(c.oldText, 80), author: c.notes[0]?.author ?? null });
      for (const n of c.notes.slice(1)) out.push({ type: "replied", ref, text: preview(n.text), author: n.author ?? null, thread: c.notes[0]?.author ?? null });
    }
  });
  return out;
}

// ---------------------------------------------------------------- one colour per person

/** How many person colours the page has (`--person-0` ... in its stylesheet). */
export const PERSON_SLOTS = 8;

function nameHash(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * Which of `slots` colours a name gets (case does not matter). Everyone in `roster` (a shared
 * document's people, in a fixed order) gets a different one while there are enough, each
 * starting from the one its name picks; any other name keeps the one its name picks, moved
 * off the roster's while one is free. Without a roster a name's colour depends on it alone.
 */
export function personSlot(name: string, roster: readonly string[] = [], slots = PERSON_SLOTS): number {
  const given = new Map<string, number>();
  const used = new Set<number>();
  const pick = (key: string) => {
    let s = nameHash(key) % slots;
    if (used.size < slots) while (used.has(s)) s = (s + 1) % slots;
    return s;
  };
  for (const r of roster) {
    const key = r.toLowerCase();
    if (!key || given.has(key)) continue;
    const s = pick(key);
    given.set(key, s);
    used.add(s);
  }
  const key = name.toLowerCase();
  return given.get(key) ?? pick(key);
}
