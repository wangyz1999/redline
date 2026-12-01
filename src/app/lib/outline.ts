import { cleanText, isSuggestion, type DocStats, type Parsed } from "../../core/index.ts";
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

export function buildOutline(text: string, parsed: Parsed, stats: DocStats | null): OutlineItem[] {
  const heads: { level: number; line: number; from: number; title: string }[] = [];
  let fence: string | null = null;
  let pos = 0;
  const lines = text.split("\n");
  lines.forEach((l, k) => {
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
      budget: s ? { counted: s.counted.chars, limit: stats!.config.limit, over: s.over } : null,
    };
  });
}

export function budgetTone(counted: number, limit: number | null): "ok" | "warn" | "over" | "none" {
  if (!limit) return "none";
  if (counted > limit) return "over";
  if (counted >= limit * 0.95) return "warn";
  return "ok";
}
