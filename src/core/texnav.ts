/**
 * Navigating a LaTeX document: what a `\label` points at (a figure, an equation, a section),
 * where labels are referenced and macros defined, close matches for a key that does not
 * exist, and the line of the clean text (what the PDF is built from) for a source position.
 */
import { cleanText, parse } from "./critic.js";
import type { Lang } from "./lang.js";
import { texHeadings, type LabelKind, type TexCmd, type TexEnv, type TexScan } from "./tex.js";
import { texToPlain } from "./texrender.js";
import type { MacroTable } from "./tex.js";

export const CITE_CMDS = /^(cite|citep|citet|citealp|citealt|citeauthor|citeyear|citeyearpar|citenum|parencite|textcite|autocite|footcite|nocite)$/;
export const REF_CMDS = /^(ref|eqref|autoref|cref|Cref|cpageref|pageref|nameref|vref|labelcref|subref)$/;

const FLOATS = new Set(["figure", "figure*", "table", "table*", "algorithm", "algorithm*", "wrapfigure", "wraptable", "subfigure", "subtable"]);
const TABULARS = new Set(["tabular", "tabular*", "tabularx", "tabulary", "longtable"]);

/** The last argument a command was given (the key of `\cite[p.~3]{key}`). */
export function lastArg(c: TexCmd) {
  for (let k = c.args.length - 1; k >= 0; k--) if (c.args[k]) return c.args[k];
  return null;
}

/** The keys of a `\cite` or `\ref`, with their offsets. */
export function argKeys(c: TexCmd): { key: string; start: number; end: number }[] {
  const arg = lastArg(c);
  if (!arg) return [];
  const out: { key: string; start: number; end: number }[] = [];
  let p = 0;
  for (const part of arg.text.split(",")) {
    const lead = part.length - part.trimStart().length;
    const key = part.trim();
    if (key) out.push({ key, start: arg.start + p + lead, end: arg.start + p + lead + key.length });
    p += part.length + 1;
  }
  return out;
}

export type LabelTarget =
  | { kind: "math"; env: string | null; tex: string; from: number; to: number }
  | {
      kind: "float";
      env: string;
      /** The caption's source (LaTeX), or null. */
      caption: string | null;
      /** What `\includegraphics` loads, as written. */
      images: string[];
      /** The first `tabular` in it: its column spec and body. */
      table: { spec: string; body: string } | null;
      from: number;
      to: number;
    }
  | {
      kind: "section";
      level: number;
      title: string;
      /** The start of its text, plain. */
      text: string;
      /** Its first paragraph, as a source range (empty when a subsection comes first). */
      lead: { from: number; to: number };
      from: number;
      to: number;
    }
  | { kind: "text"; text: string; from: number; to: number };

/** Plain text from `from`, cut at a word boundary near `max` characters. */
function snippet(src: string, from: number, to: number, macros?: MacroTable, max = 320): string {
  const plain = texToPlain(src.slice(from, Math.min(to, from + max * 4)), macros).replace(/\s+/g, " ").trim();
  if (plain.length <= max) return plain;
  const cut = plain.lastIndexOf(" ", max);
  return `${plain.slice(0, cut > max * 0.6 ? cut : max)}…`;
}

function innermost(envs: TexEnv[], at: number, pred: (e: TexEnv) => boolean): TexEnv | null {
  let best: TexEnv | null = null;
  for (const e of envs) if (e.start <= at && at < e.end && pred(e) && (!best || e.start > best.start)) best = e;
  return best;
}

/**
 * What the `\label` at `at` points at: the equation it sits in, the float (with its
 * caption, images and table), the section it follows, or the text around it.
 */
export function labelTarget(src: string, scan: TexScan, at: number, kind?: LabelKind, macros?: MacroTable): LabelTarget {
  const m = scan.math.find((x) => x.env && x.open <= at && at < x.close);
  if (m) return { kind: "math", env: m.env, tex: src.slice(m.open, m.close), from: m.start, to: m.end };

  const float = kind === "section" ? null : innermost(scan.envs, at, (e) => FLOATS.has(e.name));
  if (float) {
    const inside = scan.commands.filter((c) => c.start >= float.beginEnd && c.end <= float.endStart);
    const cap = inside.find((c) => c.name === "caption" || c.name === "subcaption" || c.name === "captionof");
    const tab = scan.envs.find((e) => TABULARS.has(e.name) && e.start >= float.start && e.end <= float.end);
    const spec = tab ? (tab.name === "tabular" || tab.name === "longtable" ? tab.args[1] : tab.args[2]) : null;
    return {
      kind: "float",
      env: float.name,
      caption: cap ? (lastArg(cap)?.text ?? null) : null,
      images: inside.filter((c) => c.name === "includegraphics").map((c) => lastArg(c)?.text.trim() ?? "").filter(Boolean),
      table: tab ? { spec: spec?.text ?? "", body: src.slice(tab.beginEnd, tab.endStart) } : null,
      from: float.start,
      to: float.end,
    };
  }

  const heads = texHeadings(scan, { paragraphs: true });
  const before = heads.filter((h) => h.start <= at);
  const head = before[before.length - 1];
  // a section label follows its heading with nothing but blanks and other labels between
  if (head && (kind === "section" || /^(\s|\\label\s*\{[^}]*\})*$/.test(src.slice(head.end, at)))) {
    const next = heads.find((h) => h.start > head.start && h.level <= head.level);
    const textFrom = src.slice(head.end).search(/\S/) + head.end;
    const body = src.slice(textFrom, next?.start ?? src.length).replace(/^(\s*\\label\s*\{[^}]*\})+/, "");
    const offset = textFrom + (src.slice(textFrom, next?.start ?? src.length).length - body.length);
    // the first paragraph: to a blank line or the next heading of any level
    const sub = heads.find((h) => h.start > head.start)?.start ?? src.length;
    const lead = Math.max(0, src.slice(offset, sub).search(/\S/)) + offset;
    const blank = src.slice(lead, sub).search(/\n[ \t]*\n/);
    const leadTo = Math.max(lead, Math.min(sub, next?.start ?? src.length, blank < 0 ? src.length : lead + blank));
    return {
      kind: "section",
      level: head.level,
      title: head.title.text,
      text: snippet(src, offset, next?.start ?? src.length, macros),
      lead: { from: Math.min(lead, leadTo), to: leadTo },
      from: head.start,
      to: next?.start ?? src.length,
    };
  }

  // the paragraph around it
  const para = Math.max(0, src.lastIndexOf("\n\n", at));
  const end = src.indexOf("\n\n", at);
  return { kind: "text", text: snippet(src, para, end < 0 ? src.length : end, macros), from: para, to: end < 0 ? src.length : end };
}

/** Where each label is referenced (`\ref` and friends): key to the offsets of the commands. */
export function refUses(scan: TexScan): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const c of scan.commands) {
    if (!REF_CMDS.test(c.name)) continue;
    for (const { key } of argKeys(c)) (out[key] ??= []).push(c.start);
  }
  return out;
}

/** Where each macro is defined (`\newcommand` and friends, `\def`): name to the offset of the definition. Later definitions win. */
export function macroDefs(src: string): Record<string, number> {
  const out: Record<string, number> = {};
  const re = /\\(newcommand|renewcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|def)\*?\s*\{?\s*\\([a-zA-Z@]+)/g;
  for (const m of src.matchAll(re)) {
    const lineStart = src.lastIndexOf("\n", m.index!) + 1;
    if (/(^|[^\\])%/.test(src.slice(lineStart, m.index!))) continue;
    if (m[1] === "providecommand" && out[m[2]] !== undefined) continue;
    out[m[2]] = m.index!;
  }
  return out;
}

function distance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, k) => k);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

/** Keys close to `key` (a typo, a missing suffix): the best `n`, nearest first. */
export function closestKeys(key: string, keys: Iterable<string>, n = 3): string[] {
  const k = key.toLowerCase();
  const scored: { key: string; d: number }[] = [];
  for (const cand of keys) {
    const c = cand.toLowerCase();
    if (c === k) continue;
    // a key the cited one starts (zhai2023 for zhai2023investigating) counts as close
    const d = c.startsWith(k) || k.startsWith(c) ? 0.5 + Math.abs(c.length - k.length) / 100 : distance(k, c);
    if (d <= Math.max(2, Math.floor(k.length * 0.35))) scored.push({ key: cand, d });
  }
  return scored.sort((a, b) => a.d - b.d || a.key.localeCompare(b.key)).slice(0, n).map((s) => s.key);
}

/**
 * The line (1-based) that the source position `pos` lands on in the clean text, where every
 * suggestion is accepted and comments are gone: what the PDF is built from.
 */
export function cleanLine(src: string, pos: number, lang: Lang = "latex"): number {
  let cut = Math.max(0, Math.min(pos, src.length));
  for (const c of parse(src, lang).changes) {
    if (c.start < cut && cut < c.end) {
      cut = c.start;
      break;
    }
  }
  return cleanText(src.slice(0, cut), lang).split("\n").length;
}
