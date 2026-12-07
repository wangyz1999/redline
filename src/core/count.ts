/**
 * Character budgets: counts of the text as it would be submitted.
 *
 * Counts are taken on the *clean* text (every suggestion accepted, comments and highlights
 * removed) and on the *original* text (every suggestion rejected), so a reviewer sees both
 * where the draft stands and where it came from. A form that counts a line break as two
 * characters (OpenReview does: CRLF) is matched with `eol: "crlf"`.
 *
 * A document can carry its own settings in one HTML comment, invisible when rendered:
 *
 *   <!-- redline: limit=5000 eol=crlf sections=h1 -->
 *
 * With `sections=h1` every `# ` heading starts a section that is counted on its own, the
 * heading line excluded (it is the title of the form field, not part of the answer).
 *
 * A LaTeX file keeps the same settings in a comment line, `% redline: limit=250 unit=words`,
 * a Typst file in `// redline: ...`, and an MDX file in a JSX comment block, `{` slash star
 * `redline: ...` star slash `}` (MDX has no HTML comments).
 * There `h1` is the top sectioning level (`\section`, or `\chapter` in a book), the
 * abstract is a section of its own, and what is counted is the prose LaTeX prints: the
 * body without its preamble, commands reduced to their text, floats to their captions.
 */
import { compact, type CompactMode } from "./compact.js";
import { changeDelta, cleanText, isSuggestion, lineOf, originalText, parse, type Change } from "./critic.js";
import type { Format, Lang } from "./lang.js";
import { harvestMacros, scanTex, texHeadings, type MacroTable } from "./tex.js";
import { texTitle, texToPlain } from "./texrender.js";
import { typstHeadings, typstToPlain } from "./typst.js";

export type Eol = "lf" | "crlf";
export type SectionMode = "h1" | "h2" | "h3" | "none";
export type Unit = "chars" | "words";

export interface Config {
  limit: number | null;
  eol: Eol;
  sections: SectionMode;
  /** Count (and copy) the compact export instead of the text as written. */
  compact: CompactMode;
  /** What the limit counts. */
  unit: Unit;
  /** The page's profile for this file (core/profiles.ts), when the file names one. */
  profile?: string;
}

export const DEFAULT_CONFIG: Config = { limit: null, eol: "lf", sections: "h1", compact: "off", unit: "chars" };

const CONFIG_RE = /<!--\s*redline:([^]*?)-->[ \t]*\n?/;
const TEX_CONFIG_RE = /^[ \t]*%[ \t]*redline:([^\n]*)(?:\n|$)/m;
const TYPST_CONFIG_RE = /^[ \t]*\/\/[ \t]*redline:([^\n]*)(?:\n|$)/m;
const MDX_CONFIG_RE = /\{\/\*\s*redline:([^]*?)\*\/\}[ \t]*\n?/;

export type ConfigSyntax = "html" | "tex" | "typst" | "mdx";
const SYNTAX_RE: [ConfigSyntax, RegExp][] = [
  ["html", CONFIG_RE],
  ["tex", TEX_CONFIG_RE],
  ["typst", TYPST_CONFIG_RE],
  ["mdx", MDX_CONFIG_RE],
];

/** How a file of this language or format writes its settings comment. */
export function configSyntax(kind: Lang | Format): ConfigSyntax {
  return kind === "latex" ? "tex" : kind === "typst" ? "typst" : kind === "mdx" ? "mdx" : "html";
}

function findConfig(src: string): { m: RegExpExecArray | null; syntax: ConfigSyntax | null } {
  let m: RegExpExecArray | null = null;
  let syntax: ConfigSyntax | null = null;
  for (const [kind, re] of SYNTAX_RE) {
    const hit = re.exec(src);
    if (hit && (!m || hit.index < m.index)) {
      m = hit;
      syntax = kind;
    }
  }
  return { m, syntax };
}

/** Every key=value pair of the settings comment, as written. */
export function configKeys(src: string): Record<string, string> {
  const { m } = findConfig(src);
  const out: Record<string, string> = {};
  if (m) for (const [, key, value] of m[1].matchAll(/(\w+)\s*=\s*([^\s]+)/g)) out[key] = value;
  return out;
}

export function readConfig(src: string): { config: Config; range: [number, number] | null; syntax: ConfigSyntax | null } {
  const { m, syntax } = findConfig(src);
  const config: Config = { ...DEFAULT_CONFIG };
  if (!m) return { config, range: null, syntax: null };
  for (const [, key, value] of m[1].matchAll(/(\w+)\s*=\s*([^\s]+)/g)) {
    if (key === "limit") config.limit = /^\d+$/.test(value) ? Number(value) : null;
    else if (key === "eol" && (value === "lf" || value === "crlf")) config.eol = value;
    else if (key === "sections" && ["h1", "h2", "h3", "none"].includes(value)) config.sections = value as SectionMode;
    else if (key === "compact" && ["off", "safe", "max"].includes(value)) config.compact = value as CompactMode;
    else if (key === "unit" && (value === "chars" || value === "words")) config.unit = value;
    else if (key === "profile" && /^[\w-]+$/.test(value)) config.profile = value;
  }
  return { config, range: [m.index, m.index + m[0].length], syntax };
}

/**
 * Write the settings comment, replacing the existing one (in its own syntax) or adding it as
 * the first line in the syntax of `kind`, a language or a format.
 */
export function writeConfig(src: string, config: Config, kind: Lang | Format = "markdown"): string {
  const md = kind !== "latex" && kind !== "typst";
  const parts = [`sections=${config.sections}`];
  if (md || config.eol !== "lf") parts.push(`eol=${config.eol}`);
  if (config.limit) parts.unshift(`limit=${config.limit}`);
  if (config.unit === "words") parts.splice(config.limit ? 1 : 0, 0, "unit=words");
  if (config.compact !== "off" && md && kind !== "plain" && kind !== "text") parts.push(`compact=${config.compact}`);
  if (config.profile) parts.push(`profile=${config.profile}`);
  const { range, syntax } = readConfig(src);
  const body = parts.join(" ");
  const line = { tex: `% redline: ${body}\n`, typst: `// redline: ${body}\n`, mdx: `{/* redline: ${body} */}\n`, html: `<!-- redline: ${body} -->\n` }[syntax ?? configSyntax(kind)];
  return range ? src.slice(0, range[0]) + line + src.slice(range[1]) : line + src;
}

export const CONFIG_KEYS = ["limit", "unit", "eol", "sections", "compact", "profile"] as const;

/**
 * Set keys of the settings comment from strings (`limit=5000`, `limit=none`), checking each:
 * what `redline config FILE KEY=VALUE` does.
 */
export function updateConfig(src: string, kind: Lang | Format, set: Record<string, string>): { ok: true; text: string; config: Config } | { ok: false; error: string } {
  const config: Config = { ...readConfig(src).config };
  for (const [key, raw] of Object.entries(set)) {
    const v = raw.trim().toLowerCase();
    const none = v === "" || v === "none" || v === "off" || v === "null";
    switch (key) {
      case "limit":
        if (none) config.limit = null;
        else if (/^\d+$/.test(v)) config.limit = Number(v);
        else return { ok: false, error: "limit is a whole number, or none" };
        break;
      case "unit":
        if (v !== "chars" && v !== "words") return { ok: false, error: "unit is chars or words" };
        config.unit = v;
        break;
      case "eol":
        if (v !== "lf" && v !== "crlf") return { ok: false, error: "eol is lf or crlf" };
        config.eol = v;
        break;
      case "sections":
        if (!["h1", "h2", "h3", "none"].includes(v)) return { ok: false, error: "sections is h1, h2, h3 or none" };
        config.sections = v as SectionMode;
        break;
      case "compact":
        if (!["off", "safe", "max"].includes(v)) return { ok: false, error: "compact is off, safe or max" };
        config.compact = v as CompactMode;
        break;
      case "profile":
        if (none) delete config.profile;
        else if (/^[\w-]+$/.test(raw.trim())) config.profile = raw.trim();
        else return { ok: false, error: "profile is a profile id (redline ui profiles)" };
        break;
      default:
        return { ok: false, error: `no setting ${key} in the settings comment; keys: ${CONFIG_KEYS.join(", ")}` };
    }
  }
  return { ok: true, text: writeConfig(src, config, kind), config };
}

/** YAML front matter at the top of a markdown file (blog posts): `---` lines around `key: value` lines. */
export function frontMatterRange(src: string): [number, number] | null {
  const m = /^---[ \t]*\n((?:[^\n]*\n)*?)(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(src);
  if (!m || !/^[\w-]+[ \t]*:/m.test(m[1])) return null;
  return [0, m[0].length];
}

function stripConfig(src: string, lang: Lang = "markdown"): string {
  const { range } = readConfig(src);
  let out = range ? src.slice(0, range[0]) + src.slice(range[1]) : src;
  if (lang === "markdown") {
    const fm = frontMatterRange(out);
    if (fm) out = out.slice(fm[1]);
  }
  return out;
}

/** The measure a limit is compared with. */
export function amount(m: Measure, unit: Unit): number {
  return unit === "words" ? m.words : m.chars;
}

/**
 * What a change adds to the count when accepted, in the budget's unit: characters as typed
 * for markdown, and for LaTeX the characters or words of the text as it prints.
 */
export function changeAmount(c: Change, unit: Unit, eol: Eol = "lf", lang: Lang = "markdown"): number {
  if (!isSuggestion(c)) return 0;
  if ((lang === "markdown" || lang === "plain") && unit === "chars") return changeDelta(c, eol);
  const m = (s: string) => amount(measure(lang === "latex" ? texToPlain(s) : lang === "typst" ? typstToPlain(s) : s, eol), unit);
  return m(c.newText) - m(c.oldText);
}

export interface Measure {
  chars: number;
  words: number;
}

export function measure(text: string, eol: Eol = "lf"): Measure {
  const breaks = eol === "crlf" ? text.split("\n").length - 1 : 0;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return { chars: text.length + breaks, words };
}

/** Drop blank lines at both ends and a closing thematic break (`---`) with them. */
export function trimBody(text: string): string {
  let t = text.replace(/^\s*\n/, "").replace(/\s+$/, "");
  while (/(^|\n)[ \t]*([-*_])[ \t]*\2[ \t]*\2[ \t\-*_]*$/.test(t)) {
    t = t.replace(/(^|\n)[ \t]*([-*_])[ \t]*\2[ \t]*\2[ \t\-*_]*$/, "").replace(/\s+$/, "");
  }
  return t.replace(/^(\s*\n)+/, "");
}

export interface Section {
  title: string;
  /** 1-based line of the heading in the source; the first line for a preamble. */
  line: number;
  /** Source range of the body (heading line excluded). */
  start: number;
  end: number;
  clean: Measure;
  original: Measure;
  /** The clean text as it will be pasted: compacted when the file asks for it, else = clean. */
  counted: Measure;
  /** Exactly the text `counted` measures, for copying into a form. */
  exportText: string;
  /** Suggestions still open in this section. */
  pending: number;
  /** `counted` over the limit; null when no limit is set. */
  over: boolean | null;
}

export interface DocStats {
  config: Config;
  clean: Measure;
  original: Measure;
  counted: Measure;
  /** Suggestions still open (insert, delete, replace). */
  pending: number;
  /** Comment threads and highlights still open. */
  comments: number;
  sections: Section[];
}

/** The clean text as it leaves redline: compacted when the settings ask for it. */
export function exportOf(clean: string, config: Config): string {
  return config.compact === "off" ? clean : compact(clean, config.compact, config.eol);
}

function headingLevel(mode: SectionMode): number {
  return mode === "none" ? 0 : Number(mode[1]);
}

export function docStats(src: string, override: Partial<Config> = {}, lang: Lang = "markdown"): DocStats {
  const config = { ...readConfig(src).config, ...override };
  if (lang !== "markdown") config.compact = "off";
  const { changes } = parse(src, lang);
  const pending = changes.filter(isSuggestion).length;
  const comments = changes.length - pending;
  if (lang === "latex") {
    const macros = harvestMacros(src);
    const clean = texToPlain(cleanText(src, lang), macros);
    const m = measure(clean, config.eol);
    return {
      config,
      clean: m,
      counted: m,
      original: measure(texToPlain(originalText(src, lang), macros), config.eol),
      pending,
      comments,
      sections: splitTexSections(src, config, macros),
    };
  }
  if (lang === "typst") {
    const body = stripConfig(src, lang);
    const m = measure(typstToPlain(cleanText(body, lang)), config.eol);
    return {
      config,
      clean: m,
      counted: m,
      original: measure(typstToPlain(originalText(body, lang)), config.eol),
      pending,
      comments,
      sections: splitTypstSections(src, config),
    };
  }
  const body = trimBody(stripConfig(src, lang));
  const sections = splitSections(src, config, lang);
  const clean = trimBody(cleanText(body, lang));
  return {
    config,
    clean: measure(clean, config.eol),
    counted: measure(exportOf(clean, config), config.eol),
    original: measure(trimBody(originalText(body, lang)), config.eol),
    pending,
    comments,
    sections,
  };
}

/**
 * Sections of a LaTeX file: front matter, the abstract, then one per heading at or above
 * the level. Counted as the plain prose of their clean text.
 */
export function splitTexSections(src: string, config: Config, macros: MacroTable = harvestMacros(src)): Section[] {
  const level = headingLevel(config.sections);
  const parsed = parse(src, "latex");
  const { changes } = parsed;
  const scan = scanTex(src, parsed, macros);
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
  const inChange = (pos: number) => changes.some((c) => pos > c.start && pos < c.end);
  const heads = level ? texHeadings(scan).filter((h) => h.level <= level && !inChange(h.start)) : [];
  const abstract = scan.envs.find((e) => e.name === "abstract");
  const cut: [number, number] | null = abstract && level ? [abstract.start, abstract.end] : null;

  const ranges: { title: string; line: number; start: number; end: number }[] = [];
  const firstAt = heads.length ? heads[0].start : src.length;
  ranges.push({ title: heads.length || cut ? "Front matter" : "Document", line: 1, start: 0, end: firstAt });
  if (cut) ranges.push({ title: "Abstract", line: lineOf(starts, abstract!.start), start: abstract!.beginEnd, end: abstract!.endStart });
  heads.forEach((h, k) => {
    ranges.push({
      title: texTitle(cleanText(h.title.text, "latex"), macros) || "(untitled)",
      line: lineOf(starts, h.start),
      start: h.end,
      end: k + 1 < heads.length ? heads[k + 1].start : src.length,
    });
  });

  const out: Section[] = [];
  for (const r of ranges) {
    let slice = src.slice(r.start, r.end);
    if (cut && r.title !== "Abstract" && cut[0] >= r.start && cut[1] <= r.end) {
      slice = src.slice(r.start, cut[0]) + src.slice(cut[1], r.end);
    }
    // a slice of the body only: keep the preamble out of every section but the first
    const body = r.start === 0 ? slice : `\\begin{document}${slice}`;
    const clean = texToPlain(cleanText(body, "latex"), macros);
    const original = texToPlain(originalText(body, "latex"), macros);
    if (r.title === "Front matter" && !clean && !original) continue;
    const counted = measure(clean, config.eol);
    out.push({
      ...r,
      clean: counted,
      original: measure(original, config.eol),
      counted,
      exportText: clean,
      pending: changes.filter((x) => isSuggestion(x) && x.start >= r.start && x.start < r.end && (r.title === "Abstract" || !cut || x.start < cut[0] || x.start >= cut[1])).length,
      over: config.limit ? amount(counted, config.unit) > config.limit : null,
    });
  }
  return out;
}

/**
 * Sections of a Typst file: one per heading (`=`, `==`, ...) at or above the level, counted as
 * the prose they print; what comes before the first heading is the front matter.
 */
export function splitTypstSections(src: string, config: Config): Section[] {
  const level = headingLevel(config.sections);
  const { changes } = parse(src, "typst");
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
  const inChange = (pos: number) => changes.some((c) => pos > c.start && pos < c.end);
  const heads = level ? typstHeadings(src).filter((h) => h.level <= level && !inChange(h.start)) : [];
  const ranges: { title: string; line: number; start: number; end: number }[] = [];
  ranges.push({ title: heads.length ? "Front matter" : "Document", line: 1, start: 0, end: heads.length ? heads[0].start : src.length });
  heads.forEach((h, k) => {
    ranges.push({
      title: typstToPlain(cleanText(src.slice(h.titleFrom, h.titleTo), "typst")).replace(/\s+/g, " ").trim() || "(untitled)",
      line: lineOf(starts, h.start),
      start: Math.min(src.length, h.end + 1),
      end: k + 1 < heads.length ? heads[k + 1].start : src.length,
    });
  });
  const out: Section[] = [];
  for (const r of ranges) {
    const slice = stripConfig(src.slice(r.start, r.end), "typst");
    const clean = typstToPlain(cleanText(slice, "typst"));
    const original = typstToPlain(originalText(slice, "typst"));
    if (r.title === "Front matter" && !clean && !original) continue;
    const counted = measure(clean, config.eol);
    out.push({
      ...r,
      clean: counted,
      original: measure(original, config.eol),
      counted,
      exportText: clean,
      pending: changes.filter((x) => isSuggestion(x) && x.start >= r.start && x.start < r.end).length,
      over: config.limit ? amount(counted, config.unit) > config.limit : null,
    });
  }
  return out;
}

export function splitSections(src: string, config: Config, lang: Lang = "markdown"): Section[] {
  const level = headingLevel(config.sections);
  const { changes } = parse(src, lang);
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
  const inChange = (pos: number) => changes.some((c) => pos > c.start && pos < c.end);

  const heads: { title: string; at: number; bodyStart: number }[] = [];
  // plain text has no headings: `#` is just a character there
  if (level && lang !== "plain") {
    let fence: string | null = null;
    for (let n = 0; n < starts.length; n++) {
      const at = starts[n];
      const end = n + 1 < starts.length ? starts[n + 1] - 1 : src.length;
      const line = src.slice(at, end);
      const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (fence) {
        if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
        continue;
      }
      if (f) {
        fence = f[1];
        continue;
      }
      const h = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t#]*$/.exec(line);
      if (h && h[1].length <= level && !inChange(at)) {
        heads.push({ title: cleanText(h[2], lang).trim(), at, bodyStart: Math.min(end + 1, src.length) });
      }
    }
  }

  const ranges: { title: string; line: number; start: number; end: number }[] = [];
  const firstAt = heads.length ? heads[0].at : src.length;
  ranges.push({ title: heads.length ? "Preamble" : "Document", line: 1, start: 0, end: firstAt });
  heads.forEach((h, k) => {
    ranges.push({
      title: h.title || "(untitled)",
      line: lineOf(starts, h.at),
      start: h.bodyStart,
      end: k + 1 < heads.length ? heads[k + 1].at : src.length,
    });
  });

  const out: Section[] = [];
  for (const r of ranges) {
    const slice = stripConfig(src.slice(r.start, r.end), lang);
    const clean = trimBody(cleanText(slice, lang));
    const original = trimBody(originalText(slice, lang));
    if (r.title === "Preamble" && !clean && !original) continue;
    const exportText = exportOf(clean, config);
    const counted = measure(exportText, config.eol);
    out.push({
      ...r,
      clean: measure(clean, config.eol),
      original: measure(original, config.eol),
      counted,
      exportText,
      pending: changes.filter((x) => isSuggestion(x) && x.start >= r.start && x.start < r.end).length,
      over: config.limit ? amount(counted, config.unit) > config.limit : null,
    });
  }
  return out;
}
