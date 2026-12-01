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
 */
import { compact, type CompactMode } from "./compact.js";
import { cleanText, isSuggestion, lineOf, originalText, parse } from "./critic.js";

export type Eol = "lf" | "crlf";
export type SectionMode = "h1" | "h2" | "h3" | "none";

export interface Config {
  limit: number | null;
  eol: Eol;
  sections: SectionMode;
  /** Count (and copy) the compact export instead of the text as written. */
  compact: CompactMode;
}

export const DEFAULT_CONFIG: Config = { limit: null, eol: "lf", sections: "h1", compact: "off" };

const CONFIG_RE = /<!--\s*redline:([^]*?)-->[ \t]*\n?/;

export function readConfig(src: string): { config: Config; range: [number, number] | null } {
  const m = CONFIG_RE.exec(src);
  const config: Config = { ...DEFAULT_CONFIG };
  if (!m) return { config, range: null };
  for (const [, key, value] of m[1].matchAll(/(\w+)\s*=\s*([^\s]+)/g)) {
    if (key === "limit") config.limit = /^\d+$/.test(value) ? Number(value) : null;
    else if (key === "eol" && (value === "lf" || value === "crlf")) config.eol = value;
    else if (key === "sections" && ["h1", "h2", "h3", "none"].includes(value)) config.sections = value as SectionMode;
    else if (key === "compact" && ["off", "safe", "max"].includes(value)) config.compact = value as CompactMode;
  }
  return { config, range: [m.index, m.index + m[0].length] };
}

/** Write the settings comment, replacing the existing one or adding it as the first line. */
export function writeConfig(src: string, config: Config): string {
  const parts = [`sections=${config.sections}`, `eol=${config.eol}`];
  if (config.limit) parts.unshift(`limit=${config.limit}`);
  if (config.compact !== "off") parts.push(`compact=${config.compact}`);
  const line = `<!-- redline: ${parts.join(" ")} -->\n`;
  const { range } = readConfig(src);
  return range ? src.slice(0, range[0]) + line + src.slice(range[1]) : line + src;
}

function stripConfig(src: string): string {
  const { range } = readConfig(src);
  return range ? src.slice(0, range[0]) + src.slice(range[1]) : src;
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

export function docStats(src: string, override: Partial<Config> = {}): DocStats {
  const config = { ...readConfig(src).config, ...override };
  const { changes } = parse(src);
  const pending = changes.filter(isSuggestion).length;
  const comments = changes.length - pending;
  const body = trimBody(stripConfig(src));
  const sections = splitSections(src, config);
  const clean = trimBody(cleanText(body));
  return {
    config,
    clean: measure(clean, config.eol),
    counted: measure(exportOf(clean, config), config.eol),
    original: measure(trimBody(originalText(body)), config.eol),
    pending,
    comments,
    sections,
  };
}

export function splitSections(src: string, config: Config): Section[] {
  const level = headingLevel(config.sections);
  const { changes } = parse(src);
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
  const inChange = (pos: number) => changes.some((c) => pos > c.start && pos < c.end);

  const heads: { title: string; at: number; bodyStart: number }[] = [];
  if (level) {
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
        heads.push({ title: cleanText(h[2]).trim(), at, bodyStart: Math.min(end + 1, src.length) });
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
    const slice = stripConfig(src.slice(r.start, r.end));
    const clean = trimBody(cleanText(slice));
    const original = trimBody(originalText(slice));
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
      over: config.limit ? counted.chars > config.limit : null,
    });
  }
  return out;
}
