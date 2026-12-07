import { describe, expect, it } from "vitest";
import {
  cleanText,
  docStats,
  flatTypst,
  formatOf,
  langOf,
  parse,
  readConfig,
  scanTypst,
  typstHeadings,
  typstToPlain,
  writeConfig,
  DEFAULT_CONFIG,
} from "../src/core/index.ts";

const DOC = `// redline: limit=60 sections=h1
#set page(paper: "a4")
#set text(font: "Libertinus Serif", size: 11pt)
#let sys = [Lumen]

= Introduction <intro>
#sys waters plants when the *soil* is dry, see @results.
// an older sentence
Costs are $c = 2n$ per day -- roughly.

= Results
#figure(
  table(columns: 2, [Timer], [12 L]),
  caption: [Water used in one _month_.],
) <tab>
Visit https://example.org/a//b for data.
`;

describe("formats", () => {
  it("reads the format and language from the extension", () => {
    expect([formatOf("a.typ"), langOf("a.typ")]).toEqual(["typst", "typst"]);
    expect([formatOf("a.TXT"), langOf("a.txt")]).toEqual(["text", "plain"]);
    expect([formatOf("a.mdx"), langOf("a.mdx")]).toEqual(["mdx", "markdown"]);
    expect([formatOf("a.qmd"), formatOf("a.Rmd")]).toEqual(["quarto", "rmarkdown"]);
    expect([formatOf("a.docx"), langOf("a.docx")]).toEqual(["docx", "markdown"]);
    expect(langOf("a.tex")).toBe("latex");
  });

  it("keeps CriticMarkup in Typst raw text literal, and in plain text live", () => {
    const src = "a `{++x++}` b {++y++}";
    expect(parse(src, "typst").changes.map((c) => c.newText)).toEqual(["y"]);
    expect(parse(src, "plain").changes.map((c) => c.newText)).toEqual(["x", "y"]);
    // a backslash is not a LaTeX command outside LaTeX
    expect(parse("\\verb|{++x++}|", "plain").changes).toHaveLength(1);
  });

  it("counts plain text as one section, as typed", () => {
    const s = docStats("Notes\n\n# not a heading\nsome {++more ++}text\n", {}, "plain");
    expect(s.sections.map((x) => x.title)).toEqual(["Document"]);
    expect(s.clean.chars).toBe("Notes\n\n# not a heading\nsome more text".length);
  });
});

describe("settings comments", () => {
  it("reads and writes each syntax", () => {
    expect(readConfig("// redline: limit=10\n= A").config.limit).toBe(10);
    expect(readConfig("{/* redline: limit=12 eol=crlf */}\n# A").config).toMatchObject({ limit: 12, eol: "crlf" });
    const typ = writeConfig("= A\n", { ...DEFAULT_CONFIG, limit: 5 }, "typst");
    expect(typ).toBe("// redline: limit=5 sections=h1\n= A\n");
    const mdx = writeConfig("# A\n", { ...DEFAULT_CONFIG, limit: 5 }, "mdx");
    expect(mdx).toBe("{/* redline: limit=5 sections=h1 eol=lf */}\n# A\n");
    // an existing line keeps its own syntax
    expect(writeConfig(mdx, { ...DEFAULT_CONFIG, limit: 9 }, "markdown")).toBe("{/* redline: limit=9 sections=h1 eol=lf */}\n# A\n");
  });
});

describe("Typst", () => {
  it("finds markup, code and their content", () => {
    const kinds = flatTypst(scanTypst(DOC)).map((t) => t.kind);
    expect(kinds).toContain("heading");
    expect(kinds).toContain("label");
    expect(kinds).toContain("ref");
    expect(kinds).toContain("math");
    expect(kinds).toContain("url");
    const fig = scanTypst(DOC).find((t) => t.kind === "code" && t.name === "figure")!;
    expect(fig.blocks!.map(([a, b]) => DOC.slice(a, b))).toEqual(["Timer", "12 L", "Water used in one _month_."]);
    expect(fig.children!.some((t) => t.kind === "emph")).toBe(true);
    const set = scanTypst(DOC).filter((t) => t.kind === "code" && t.statement).map((t) => t.name);
    expect(set).toEqual(["set", "set", "let"]);
  });

  it("does not read a URL as a comment", () => {
    const toks = scanTypst("see https://a.org//x now // note");
    expect(toks.map((t) => t.kind)).toEqual(["url", "comment"]);
  });

  it("reads headings and their titles", () => {
    expect(typstHeadings(DOC).map((h) => [h.level, h.title])).toEqual([
      [1, "Introduction"],
      [1, "Results"],
    ]);
  });

  it("prints the prose", () => {
    const plain = typstToPlain(DOC);
    expect(plain).toContain("waters plants when the soil is dry, see ?.");
    expect(plain).toContain("Costs are $c = 2n$ per day – roughly.");
    expect(plain).toContain("Timer 12 L Water used in one month.");
    expect(plain).not.toContain("#set");
    expect(plain).not.toContain("older sentence");
    expect(plain).not.toContain("<intro>");
    expect(plain).toContain("https://example.org/a//b");
  });

  it("keeps snake_case words and lone stars", () => {
    expect(typstToPlain("a snake_case_name and 2 * 3")).toBe("a snake_case_name and 2 * 3");
  });

  it("counts sections of the printed text", () => {
    const src = DOC.replace("is dry", "is {~~dry~>parched~~}");
    const s = docStats(src, {}, "typst");
    expect(s.config.limit).toBe(60);
    expect(s.pending).toBe(1);
    // the front matter prints nothing (settings, `#set`, `#let`), so it is no section
    expect(s.sections.map((x) => x.title)).toEqual(["Introduction", "Results"]);
    const intro = s.sections.find((x) => x.title === "Introduction")!;
    expect(intro.exportText).toContain("parched");
    expect(intro.exportText).not.toContain("Introduction");
    expect(cleanText(src, "typst")).toContain("is parched");
  });
});
