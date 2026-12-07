/**
 * Profiles: the setup the page picks for what is being written. A profile is data, so a
 * person or an agent can write one (`~/.redline/profiles/<id>.json`) as easily as a
 * built-in: which panels exist, settings that suit the document, tips worth showing, CSS,
 * and the rules that recognise the document.
 *
 * Detection is cheap and deterministic: the file's format, its front matter, its settings
 * comment, its LaTeX class and its headings. Every profile gets a score with the reasons
 * behind it; the highest wins, ties going to the earlier profile. A profile chosen for the
 * file (in the page or by `redline ui profile`) beats `profile=` in the settings comment,
 * which beats detection.
 */
import { configKeys, frontMatterRange } from "./count.js";
import { formatOf, type Format } from "./lang.js";
import { coerce, type UiValue } from "./ui.js";

export type LeftPanelTab = "outline" | "files" | "history";
export type RightPanelTab = "review" | "budget";

export interface ProfileDetect {
  /** The formats it applies to; other formats never pick it. */
  formats?: Format[];
  /** Formats it suits best (+2). */
  prefer?: Format[];
  /** Front matter keys that suggest it (+3 when any is there). */
  frontMatter?: string[];
  /** A regular expression (case-insensitive) on heading titles (+2 per heading, up to +6). */
  headings?: string;
  /** Settings comment keys that suggest it (+3 each), e.g. `limit`. */
  config?: string[];
  /** LaTeX document classes (+6). */
  classes?: string[];
  /** A regular expression (case-insensitive) on the text (+2). */
  text?: string;
  /** Base score. */
  weight?: number;
}

export interface Profile {
  id: string;
  label: string;
  description?: string;
  /** A profile to start from: its panels, settings, tips and CSS, overridden by this one's. */
  extends?: string;
  detect?: ProfileDetect;
  panels?: { left?: LeftPanelTab[]; right?: RightPanelTab[] };
  /** Settings by id (see core/ui.ts), applied under the person's own. */
  settings?: Record<string, UiValue>;
  /** Tip ids (see TIPS). */
  tips?: string[];
  /** CSS added to the page while the profile is active. */
  css?: string;
  /** Where it came from: built in, or the file it was read from. */
  source?: string;
}

export interface Tip {
  id: string;
  text: string;
  action?: { label: string; command: string };
}

/** Tips about what the page can do; a profile lists the ones worth showing for its documents. */
export const TIPS: readonly Tip[] = [
  { id: "palette", text: "Ctrl+Shift+P finds any command, setting or profile." },
  { id: "suggesting", text: "Ctrl+Shift+E switches to Suggesting: your edits become suggestions the agent sees as yours.", action: { label: "Suggesting", command: "set mode=suggesting" } },
  { id: "ask-agent", text: "Your agent can set up this page too: ask it to change the view, the panels or the profile." },
  { id: "final-view", text: "Show → Final reads the text as if every suggestion were accepted.", action: { label: "Show final", command: "set doc.mode=final" } },
  { id: "split", text: "Alt+2 puts the source beside the document.", action: { label: "Split", command: "set view=split" } },
  { id: "review-keys", text: "j / k step through the review; a accepts, r rejects." },
  { id: "budget", text: "The budget counts each section against the limit, as the form will.", action: { label: "Budget", command: "budget.show" } },
  { id: "compact", text: "compact=safe in the settings comment counts the compact export: same rendering, fewer characters." },
  { id: "pdf", text: "Alt+4 compiles and shows the PDF beside the text.", action: { label: "PDF", command: "set view=pdf" } },
  { id: "peek", text: "Hover a \\ref or \\cite to peek at it; Ctrl+click goes there, Alt+← comes back." },
  { id: "history", text: "History keeps each round of review; open a version to compare it with now." },
  { id: "docx-apply", text: "The .docx changes only when you Apply: accepted text goes in, its styles stay as Word has them." },
  { id: "docx-export", text: "Export with changes gives Word users your suggestions as tracked changes and your threads as comments." },
];

const SECTION_HEADS =
  "^(abstract|introduction|related work|background|preliminaries|method(s|ology)?|approach|experiments?|evaluation|results|discussion|conclusions?|limitations|references|acknowledge?ments?)\\b";
const CV_HEADS = "^(experience|work experience|employment|education|skills|publications|awards|honou?rs|projects|teaching|service)\\b";
const REBUTTAL_HEADS = "^(reviewer|response to|responses? to|rebuttal|general response|common response|meta-?review|(to )?r\\d+\\b|reviewer\\s*#?\\s*\\w+|[qw]\\d+\\b)";

export const BUILTIN_PROFILES: readonly Profile[] = [
  {
    id: "word",
    label: "Word",
    description: "A Word file through its markdown view: Apply writes accepted text into the .docx.",
    detect: { formats: ["docx"], weight: 10 },
    panels: { right: ["review"] },
    tips: ["docx-apply", "docx-export", "review-keys"],
  },
  {
    id: "form",
    label: "Form",
    description: "Answers to a form or an application, each section against its limit.",
    detect: { formats: ["markdown", "text", "mdx", "latex", "typst"], config: ["limit"] },
    panels: { right: ["review", "budget"] },
    settings: { "panel.right.tab": "budget" },
    tips: ["budget", "review-keys"],
  },
  {
    id: "rebuttal",
    label: "Rebuttal",
    description: "Answers to reviewers, section by section, against a character limit.",
    detect: { formats: ["markdown", "text", "mdx", "latex", "typst"], headings: REBUTTAL_HEADS, config: ["limit"], text: "\\brebuttal\\b|\\breviewer\\s*#?\\s*\\d" },
    panels: { right: ["review", "budget"] },
    settings: { "panel.right.tab": "budget" },
    tips: ["budget", "compact", "review-keys"],
  },
  {
    id: "cv",
    label: "CV",
    description: "A CV or résumé: short entries, read in the PDF.",
    detect: {
      formats: ["latex", "typst", "markdown", "text"],
      classes: ["awesome-cv", "moderncv", "altacv", "res", "resume", "friggeri-cv", "twentysecondcv", "russell", "simplehipstercv", "deedy-resume", "developercv", "europasscv"],
      headings: CV_HEADS,
      text: "\\\\(cventry|cvitem|cvsection|resumeItem|resumeSubheading)\\b",
    },
    panels: { right: ["review"] },
    tips: ["pdf", "final-view"],
  },
  {
    id: "notebook",
    label: "Notebook",
    description: "Prose with code chunks (Quarto, R Markdown).",
    detect: { formats: ["quarto", "rmarkdown"], prefer: ["quarto", "rmarkdown"], weight: 1 },
    panels: { right: ["review"] },
    tips: ["split", "final-view", "review-keys"],
  },
  {
    id: "blog",
    label: "Blog post",
    description: "A post with front matter.",
    detect: { formats: ["markdown", "mdx"], prefer: ["mdx"], frontMatter: ["title", "date", "tags", "slug", "description", "draft", "categories"] },
    panels: { right: ["review"] },
    tips: ["final-view", "split", "review-keys"],
  },
  {
    id: "paper",
    label: "Paper",
    description: "A paper: sections, citations, a PDF.",
    detect: {
      formats: ["latex", "typst", "markdown", "quarto", "rmarkdown"],
      prefer: ["latex", "typst"],
      headings: SECTION_HEADS,
      text: "\\\\begin\\{abstract\\}|\\\\cite[pt]?\\{|#bibliography\\(",
    },
    panels: { right: ["review"] },
    tips: ["pdf", "peek", "final-view", "review-keys"],
  },
  {
    id: "note",
    label: "Note",
    description: "Plain prose: the document and the review, nothing else.",
    detect: { formats: ["markdown", "text"], weight: 1 },
    panels: { right: ["review"] },
    tips: ["palette", "suggesting", "ask-agent", "history"],
  },
];

/** A profile read from JSON, checked; settings with bad values are reported, not kept. */
export function validateProfile(raw: unknown, source?: string): { ok: true; profile: Profile; warnings: string[] } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "a profile is a JSON object" };
  const r = raw as Record<string, any>;
  if (typeof r.id !== "string" || !/^[a-z0-9][\w-]{0,40}$/i.test(r.id)) return { ok: false, error: "id is required: letters, digits, - and _" };
  const warnings: string[] = [];
  const settings: Record<string, UiValue> = {};
  for (const [k, v] of Object.entries(r.settings ?? {})) {
    const c = coerce(k, v);
    if (c.ok) settings[k] = c.value;
    else warnings.push(c.error);
  }
  for (const k of ["headings", "text"] as const) {
    if (typeof r.detect?.[k] !== "string") continue;
    try {
      new RegExp(r.detect[k], "i");
    } catch {
      return { ok: false, error: `detect.${k} is not a valid regular expression` };
    }
  }
  const tips = Array.isArray(r.tips) ? r.tips.filter((t: unknown): t is string => typeof t === "string") : undefined;
  for (const t of tips ?? []) if (!TIPS.some((x) => x.id === t)) warnings.push(`no tip ${t}`);
  const list = <T extends string>(v: unknown, ok: readonly T[]): T[] | undefined => (Array.isArray(v) ? v.filter((x): x is T => ok.includes(x)) : undefined);
  const panels = r.panels && typeof r.panels === "object" ? { left: list(r.panels.left, ["outline", "files", "history"] as const), right: list(r.panels.right, ["review", "budget"] as const) } : undefined;
  return {
    ok: true,
    warnings,
    profile: {
      id: r.id,
      label: typeof r.label === "string" ? r.label : r.id,
      ...(typeof r.description === "string" ? { description: r.description } : {}),
      ...(typeof r.extends === "string" ? { extends: r.extends } : {}),
      ...(r.detect && typeof r.detect === "object" ? { detect: r.detect as ProfileDetect } : {}),
      ...(panels ? { panels: { ...(panels.left ? { left: panels.left } : {}), ...(panels.right ? { right: panels.right } : {}) } } : {}),
      ...(Object.keys(settings).length ? { settings } : {}),
      ...(tips ? { tips } : {}),
      ...(typeof r.css === "string" ? { css: r.css } : {}),
      ...(source ? { source } : {}),
    },
  };
}

/** Built-ins and user profiles, a user profile replacing a built-in of the same id. */
export function allProfiles(user: Profile[] = []): Profile[] {
  const byId = new Map<string, Profile>();
  for (const p of BUILTIN_PROFILES) byId.set(p.id, { ...p, source: "built-in" });
  const order = [...user.map((p) => p.id).filter((id) => !byId.has(id)), ...BUILTIN_PROFILES.map((p) => p.id)];
  for (const p of user) byId.set(p.id, p);
  // user profiles first, so a tie goes to the one written for this person
  return order.map((id) => resolveProfile(id, byId)!).filter(Boolean);
}

/** A profile with what it extends folded in. */
function resolveProfile(id: string, byId: Map<string, Profile>, seen = new Set<string>()): Profile | undefined {
  const p = byId.get(id);
  if (!p) return undefined;
  if (!p.extends || seen.has(id)) return p;
  seen.add(id);
  const base = resolveProfile(p.extends, byId, seen);
  if (!base) return p;
  return {
    ...base,
    ...p,
    detect: p.detect ?? base.detect,
    panels: { ...base.panels, ...p.panels },
    settings: { ...base.settings, ...p.settings },
    tips: [...new Set([...(p.tips ?? []), ...(base.tips ?? [])])],
    css: [base.css, p.css].filter(Boolean).join("\n") || undefined,
  };
}

/** Heading titles, in the syntax of the format (cheap: enough to recognise a document). */
export function headingTitles(text: string, format: Format): string[] {
  const src = text.length > 300_000 ? text.slice(0, 300_000) : text;
  const out: string[] = [];
  const clean = (s: string) => s.replace(/[*_`#]+/g, "").replace(/\s+/g, " ").trim();
  if (format === "latex") {
    for (const m of src.matchAll(/\\(?:part|chapter|(?:sub){0,2}section|paragraph|cvsection)\*?\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g)) out.push(clean(m[1]));
  } else if (format === "typst") {
    for (const m of src.matchAll(/^[ \t]*=+[ \t]+(.+)$/gm)) out.push(clean(m[1]));
  } else {
    for (const m of src.matchAll(/^[ \t]{0,3}#{1,6}[ \t]+(.+?)[ \t#]*$/gm)) out.push(clean(m[1]));
    // a line that is bold and nothing else, as rebuttals often do
    for (const m of src.matchAll(/^[ \t]*\*\*([^*\n]{1,80})\*\*:?[ \t]*$/gm)) out.push(clean(m[1]));
    if (format === "text") for (const m of src.matchAll(/^([^\n.!?]{2,60}):?[ \t]*$/gm)) if (/^[A-Z#*]/.test(m[1])) out.push(clean(m[1]));
  }
  return out.filter(Boolean);
}

export interface ProfileScore {
  id: string;
  score: number;
  reasons: string[];
}

/** Score one profile on a document (0 when its formats exclude it). */
export function scoreProfile(p: Profile, format: Format, text: string, heads: string[]): ProfileScore {
  const d = p.detect ?? {};
  const reasons: string[] = [];
  if (d.formats && !d.formats.includes(format)) return { id: p.id, score: 0, reasons: [] };
  let score = d.weight ?? 0;
  if (d.weight) reasons.push(`a ${format} file`);
  if (d.prefer?.includes(format)) {
    score += 2;
    if (!d.weight) reasons.push(`a ${format} file`);
  }
  if (d.frontMatter?.length) {
    const fm = frontMatterRange(text);
    if (fm) {
      const keys = [...text.slice(0, fm[1]).matchAll(/^([\w-]+)[ \t]*:/gm)].map((m) => m[1].toLowerCase());
      const hit = d.frontMatter.find((k) => keys.includes(k.toLowerCase()));
      if (hit) {
        score += 3;
        reasons.push(`front matter with ${hit}:`);
      }
    }
  }
  if (d.config?.length) {
    const keys = configKeys(text);
    for (const k of d.config)
      if (keys[k] !== undefined) {
        score += 3;
        reasons.push(`${k}=${keys[k]} in the settings comment`);
      }
  }
  if (d.classes?.length && format === "latex") {
    const cls = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/.exec(text)?.[1].trim();
    if (cls && d.classes.includes(cls)) {
      score += 6;
      reasons.push(`the ${cls} class`);
    }
  }
  if (d.headings) {
    let re: RegExp | null = null;
    try {
      re = new RegExp(d.headings, "i");
    } catch {
      re = null;
    }
    const hits = re ? heads.filter((h) => re!.test(h)) : [];
    if (hits.length) {
      score += 2 * Math.min(3, hits.length);
      reasons.push(`heading${hits.length > 1 ? "s" : ""} ${hits.slice(0, 3).map((h) => `"${h.length > 30 ? `${h.slice(0, 29)}…` : h}"`).join(", ")}`);
    }
  }
  if (d.text) {
    try {
      const m = new RegExp(d.text, "i").exec(text.length > 300_000 ? text.slice(0, 300_000) : text);
      if (m) {
        score += 2;
        reasons.push(`"${m[0].trim().slice(0, 24)}" in the text`);
      }
    } catch {
      // a bad pattern in a user profile counts for nothing
    }
  }
  return { id: p.id, score, reasons };
}

export interface Detection {
  id: string;
  score: number;
  reasons: string[];
  /** Every profile that scored, best first. */
  ranking: ProfileScore[];
}

const FALLBACK: Record<Format, string> = {
  docx: "word",
  latex: "paper",
  typst: "paper",
  quarto: "notebook",
  rmarkdown: "notebook",
  mdx: "blog",
  markdown: "note",
  text: "note",
};

/** The profile that fits the document best, with the reasons. */
export function detectProfile(path: string, text: string, profiles: readonly Profile[] = BUILTIN_PROFILES): Detection {
  const format = formatOf(path);
  const heads = headingTitles(text, format);
  const ranking = profiles
    .map((p) => scoreProfile(p, format, text, heads))
    .filter((s) => s.score > 0)
    .map((s, k) => ({ s, k }))
    .sort((a, b) => b.s.score - a.s.score || a.k - b.k)
    .map(({ s }) => s);
  const best = ranking[0];
  if (best) return { ...best, ranking };
  const id = profiles.some((p) => p.id === FALLBACK[format]) ? FALLBACK[format] : profiles[profiles.length - 1]?.id ?? "note";
  return { id, score: 0, reasons: [`a ${format} file`], ranking };
}

export interface ProfileChoice {
  profile: Profile;
  /** chosen: picked for this file; file: profile= in the settings comment; detected. */
  how: "chosen" | "file" | "detected";
  reasons: string[];
  detection: Detection;
}

/** Which profile applies: the one chosen for the file, else `profile=` in the file, else detection. */
export function chooseProfile(path: string, text: string, profiles: readonly Profile[], chosen?: string | null): ProfileChoice {
  const detection = detectProfile(path, text, profiles);
  const byId = (id: string | null | undefined) => (id ? profiles.find((p) => p.id === id) : undefined);
  const picked = byId(chosen);
  if (picked) return { profile: picked, how: "chosen", reasons: ["chosen for this file"], detection };
  const inFile = configKeys(text).profile;
  const named = byId(inFile);
  if (named) return { profile: named, how: "file", reasons: [`profile=${inFile} in the settings comment`], detection };
  return { profile: byId(detection.id) ?? profiles[profiles.length - 1], how: "detected", reasons: detection.reasons, detection };
}

/**
 * Whether the budget panel shows: `budget.panel` show or hide decides; on auto it shows
 * when the profile lists it or the file sets a limit.
 */
export function budgetVisible(setting: string, profile: Profile | null, limit: number | null): boolean {
  if (setting === "show") return true;
  if (setting === "hide") return false;
  return !!profile?.panels?.right?.includes("budget") || limit !== null;
}

/** The profile's tips, in order, as tip objects. */
export function profileTips(profile: Profile | null): Tip[] {
  return (profile?.tips ?? []).map((id) => TIPS.find((t) => t.id === id)).filter((t): t is Tip => !!t);
}
