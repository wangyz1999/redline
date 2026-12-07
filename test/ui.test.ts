import { describe, expect, it } from "vitest";
import {
  BUILTIN_PROFILES,
  PAGE_DEFAULTS,
  TIPS,
  UI_COMMANDS,
  UI_SETTINGS,
  allProfiles,
  budgetVisible,
  chooseProfile,
  coerce,
  configKeys,
  detectProfile,
  headingTitles,
  pageSettings,
  parseAction,
  readConfig,
  resolveUi,
  updateConfig,
  validateProfile,
} from "../src/core/index.js";

describe("ui registry", () => {
  it("names and describes every setting and command once", () => {
    const ids = new Set<string>();
    for (const s of UI_SETTINGS) {
      expect(s.label, s.id).toBeTruthy();
      expect(s.description.length, s.id).toBeGreaterThan(10);
      expect(ids.has(s.id), s.id).toBe(false);
      ids.add(s.id);
      expect(coerce(s.id, s.default).ok, s.id).toBe(true);
      if (s.type === "enum") expect(s.values!.includes(String(s.default)), s.id).toBe(true);
    }
    for (const c of UI_COMMANDS) {
      expect(c.label && c.description, c.id).toBeTruthy();
      expect(ids.has(c.id), c.id).toBe(false);
      ids.add(c.id);
    }
    expect(PAGE_DEFAULTS.view).toBe("document");
    expect(PAGE_DEFAULTS.budgetPanel).toBe("auto");
  });

  it("coerces CLI strings and rejects bad values", () => {
    expect(coerce("view", "split")).toEqual({ ok: true, value: "split" });
    expect(coerce("view", "source")).toEqual({ ok: true, value: "markdown" });
    expect(coerce("panel.right.open", "off")).toEqual({ ok: true, value: false });
    expect(coerce("reading.size", "20px")).toEqual({ ok: true, value: 20 });
    expect(coerce("reading.size", "200").ok).toBe(false);
    expect(coerce("theme", "blue").ok).toBe(false);
    expect(coerce("author", "a b").ok).toBe(false);
    const miss = coerce("size", "3");
    expect(!miss.ok && miss.error).toMatch(/did you mean .*reading\.size/);
  });

  it("layers default, profile, global and file, keeping who set each value", () => {
    const r = resolveUi({
      profile: { "panel.right.tab": "budget", theme: "dark" },
      global: { values: { theme: "light", "reading.size": 20 }, meta: { theme: { by: "user", at: "t1" } } },
      file: { values: { theme: "dark", view: "nonsense" }, meta: { theme: { by: "claude", at: "t2" } } },
    });
    expect(r["panel.right.tab"]).toEqual({ value: "budget", source: "profile" });
    expect(r.theme).toEqual({ value: "dark", source: "file", by: "claude", at: "t2" });
    expect(r["reading.size"]).toEqual({ value: 20, source: "global" });
    expect(r.view).toEqual({ value: "document", source: "default" });
    const page = pageSettings(r);
    expect(page.rightTab).toBe("budget");
    expect(page.fontSize).toBe(20);
  });

  it("parses actions for hints and questions", () => {
    expect(parseAction("set view=split panel.right.open=off")).toEqual({ ok: true, action: { kind: "set", values: { view: "split", "panel.right.open": false } } });
    expect(parseAction("profile rebuttal")).toEqual({ ok: true, action: { kind: "profile", id: "rebuttal" } });
    expect(parseAction("goto.line 12")).toEqual({ ok: true, action: { kind: "run", command: "goto.line", arg: "12" } });
    expect(parseAction("explode").ok).toBe(false);
    expect(parseAction("set view=sideways").ok).toBe(false);
  });
});

describe("profiles", () => {
  const detect = (path: string, text: string) => detectProfile(path, text, allProfiles());

  it("recognises common documents", () => {
    expect(detect("/x/notes.md", "Some thoughts.\n\nMore.\n").id).toBe("note");
    expect(detect("/x/notes.txt", "Some thoughts.\n").id).toBe("note");
    expect(detect("/x/post.md", "---\ntitle: Hello\ndate: 2026-01-01\n---\n\nBody.\n").id).toBe("blog");
    expect(detect("/x/post.mdx", "import X from './x'\n\nBody.\n").id).toBe("blog");
    expect(detect("/x/a.qmd", "# Intro\n\n```{r}\n1\n```\n").id).toBe("notebook");
    expect(detect("/x/paper.tex", "\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n").id).toBe("paper");
    expect(detect("/x/paper.typ", "= Introduction\nText\n").id).toBe("paper");
    expect(detect("/x/a.docx", "").id).toBe("word");
    const md = detect("/x/draft.md", "# Introduction\n\n# Method\n\n# Results\n\nText.\n");
    expect(md.id).toBe("paper");
    expect(md.reasons.join(" ")).toMatch(/Introduction/);
  });

  it("tells a rebuttal from a form, and a CV from a paper", () => {
    const rebuttal = "<!-- redline: limit=5000 -->\n# Reviewer 1\n\nThanks.\n\n# Reviewer 2\n\nWe added.\n";
    const r = detect("/x/r.md", rebuttal);
    expect(r.id).toBe("rebuttal");
    expect(r.reasons).toContain("limit=5000 in the settings comment");
    expect(detect("/x/r.md", "**R1-W1: unclear**\n\nWe clarify.\n\n**R2-Q1**\n\nYes.\n").id).toBe("rebuttal");
    expect(detect("/x/f.md", "<!-- redline: limit=2500 sections=h1 -->\n# Why this program\n\nBecause.\n").id).toBe("form");
    expect(detect("/x/cv.tex", "\\documentclass{awesome-cv}\n\\begin{document}\n\\cvsection{Education}\n\\end{document}\n").id).toBe("cv");
    expect(detect("/x/cv.tex", "\\documentclass{article}\n\\section{Education}\n\\section{Experience}\n\\section{Skills}\n").id).toBe("cv");
    expect(detect("/x/p.tex", "\\documentclass{article}\n\\section{Introduction}\n\\section{Experiments}\n\\section{Projects}\n").id).toBe("paper");
  });

  it("finds headings per format", () => {
    expect(headingTitles("# A\n## **B**\ntext\n**C:**\n", "markdown")).toEqual(["A", "B", "C:"]);
    expect(headingTitles("\\section*{Intro}\n\\subsection[x]{Deep}\n", "latex")).toEqual(["Intro", "Deep"]);
    expect(headingTitles("= One\n== Two\n", "typst")).toEqual(["One", "Two"]);
  });

  it("prefers the chosen profile, then profile= in the file, then detection", () => {
    const ps = allProfiles();
    const text = "<!-- redline: limit=100 profile=blog -->\n# Reviewer 1\n";
    expect(chooseProfile("/x/a.md", text, ps).profile.id).toBe("blog");
    expect(chooseProfile("/x/a.md", text, ps).how).toBe("file");
    expect(chooseProfile("/x/a.md", text, ps, "paper").profile.id).toBe("paper");
    expect(chooseProfile("/x/a.md", text, ps, "missing").profile.id).toBe("blog");
    expect(chooseProfile("/x/a.md", "# Reviewer 1\nx\n# Reviewer 2\n", ps).how).toBe("detected");
  });

  it("reads user profiles that extend built-ins", () => {
    const v = validateProfile({ id: "grant", label: "Grant", extends: "form", settings: { "reading.measure": 90, view: "bogus" }, tips: ["budget", "nope"], detect: { formats: ["markdown"], text: "specific aims" } });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.warnings.length).toBe(2);
    const ps = allProfiles([v.profile]);
    const grant = ps.find((p) => p.id === "grant")!;
    expect(grant.panels?.right).toEqual(["review", "budget"]);
    expect(grant.settings).toEqual({ "panel.right.tab": "budget", "reading.measure": 90 });
    expect(detectProfile("/x/g.md", "# Specific Aims\n\nWe aim.\n", ps).id).toBe("grant");
    expect(validateProfile({ id: "bad id!" }).ok).toBe(false);
    expect(validateProfile({ id: "x", detect: { headings: "(" } }).ok).toBe(false);
  });

  it("shows the budget panel only when it is wanted", () => {
    const note = BUILTIN_PROFILES.find((p) => p.id === "note")!;
    const rebuttal = BUILTIN_PROFILES.find((p) => p.id === "rebuttal")!;
    expect(budgetVisible("auto", note, null)).toBe(false);
    expect(budgetVisible("auto", note, 5000)).toBe(true);
    expect(budgetVisible("auto", rebuttal, null)).toBe(true);
    expect(budgetVisible("hide", rebuttal, 5000)).toBe(false);
    expect(budgetVisible("show", note, null)).toBe(true);
  });

  it("lists only tips that exist, with valid actions", () => {
    for (const p of BUILTIN_PROFILES) for (const t of p.tips ?? []) expect(TIPS.some((x) => x.id === t), `${p.id}: ${t}`).toBe(true);
    for (const t of TIPS) if (t.action) expect(parseAction(t.action.command).ok, t.id).toBe(true);
    for (const p of BUILTIN_PROFILES) for (const [k, v] of Object.entries(p.settings ?? {})) expect(coerce(k, v).ok, `${p.id}: ${k}`).toBe(true);
  });
});

describe("settings comment keys", () => {
  it("reads every key and keeps profile= when rewritten", () => {
    const src = "<!-- redline: limit=20 profile=rebuttal -->\nText\n";
    expect(configKeys(src)).toEqual({ limit: "20", profile: "rebuttal" });
    expect(readConfig(src).config.profile).toBe("rebuttal");
    const r = updateConfig(src, "markdown", { limit: "300", unit: "words" });
    expect(r.ok && r.text).toBe("<!-- redline: limit=300 unit=words sections=h1 eol=lf profile=rebuttal -->\nText\n");
    const tex = updateConfig("\\documentclass{article}\n", "latex", { profile: "cv" });
    expect(tex.ok && tex.text).toBe("% redline: sections=h1 profile=cv\n\\documentclass{article}\n");
    const off = updateConfig(src, "markdown", { limit: "none", profile: "none" });
    expect(off.ok && off.text).toBe("<!-- redline: sections=h1 eol=lf -->\nText\n");
    expect(updateConfig(src, "markdown", { limit: "lots" }).ok).toBe(false);
    expect(updateConfig(src, "markdown", { colour: "red" }).ok).toBe(false);
  });
});
