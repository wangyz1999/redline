import { amount, cleanText, harvestMacros, isSuggestion, scanTex, texHeadings, texTitle, typstHeadings, typstToPlain, type DocStats, type Lang, type Parsed } from "../../core/index.ts";
import { threadOf } from "./changes.ts";

export interface OutlineItem {
  level: number;
  /** 1-based source line of the heading. */
  line: number;
  /** Source offset of the heading line. */
  from: number;
  /** End of the section (next heading of the same or a higher level). */
  end: number;
  title: string;
  pending: number;
  comments: number;
  budget: { counted: number; limit: number | null; over: boolean | null } | null;
}

export function plainTitle(line: string): string {
  return cleanText(line)
    .replace(/^ {0,3}#{1,6}[ \t]*/, "")
    .replace(/[ \t]+#+[ \t]*$/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|\*|_|~~|`)/g, "")
    .replace(/<[^>]+>/g, "")
    .trim();
}

/** Headings of a LaTeX file: sectioning commands, titles as they print. */
function texHeads(text: string, parsed: Parsed): { level: number; line: number; from: number; title: string }[] {
  const cut = text.search(/\\begin\s*\{document\}/);
  const macros = harvestMacros(cut < 0 ? text : text.slice(0, cut));
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  const lineOf = (pos: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  return texHeadings(scanTex(text, parsed, macros)).map((h) => {
    const k = lineOf(h.start);
    return { level: h.level, line: k + 1, from: starts[k], title: texTitle(h.title.text, macros) || "(untitled)" };
  });
}

function typstHeads(text: string): { level: number; line: number; from: number; title: string }[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return typstHeadings(text).map((h) => {
    let k = 0;
    while (k + 1 < starts.length && starts[k + 1] <= h.start) k++;
    const title = typstToPlain(cleanText(text.slice(h.titleFrom, h.titleTo), "typst")).replace(/\s+/g, " ").trim();
    return { level: h.level, line: k + 1, from: starts[k], title: title || "(untitled)" };
  });
}

export function buildOutline(text: string, parsed: Parsed, stats: DocStats | null, lang: Lang = "markdown"): OutlineItem[] {
  const heads: { level: number; line: number; from: number; title: string }[] = lang === "latex" ? texHeads(text, parsed) : lang === "typst" ? typstHeads(text) : [];
  let fence: string | null = null;
  let pos = 0;
  const lines = text.split("\n");
  if (lang === "markdown") lines.forEach((l, k) => {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(l);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
    } else if (f) fence = f[1];
    else {
      const h = /^ {0,3}(#{1,6})[ \t]+\S/.exec(l);
      if (h) heads.push({ level: h[1].length, line: k + 1, from: pos, title: plainTitle(l) || "(untitled)" });
    }
    pos += l.length + 1;
  });
  const sections = new Map((stats?.sections ?? []).map((s) => [s.line, s]));
  return heads.map((h, i) => {
    let end = text.length;
    for (let j = i + 1; j < heads.length; j++) {
      if (heads[j].level <= h.level) {
        end = heads[j].from;
        break;
      }
    }
    const inside = parsed.changes.filter((c) => c.start >= h.from && c.start < end);
    const s = sections.get(h.line);
    return {
      ...h,
      end,
      pending: inside.filter(isSuggestion).length,
      comments: inside.filter((c) => c.kind === "highlight" || c.kind === "comment" || (isSuggestion(c) && threadOf(c).length > 0)).length,
      budget: s ? { counted: amount(s.counted, stats!.config.unit), limit: stats!.config.limit, over: s.over } : null,
    };
  });
}

export function budgetTone(counted: number, limit: number | null): "ok" | "warn" | "over" | "none" {
  if (!limit) return "none";
  if (counted > limit) return "over";
  if (counted >= limit * 0.95) return "warn";
  return "ok";
}
