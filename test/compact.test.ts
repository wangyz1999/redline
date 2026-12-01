import { readFileSync } from "node:fs";
import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { cleanText, compact, compactReport } from "../src/core/index.js";

const md = new MarkdownIt({ html: true });
/** Rendered HTML with insignificant whitespace normalized. */
const render = (s: string) =>
  md
    .render(s)
    .replace(/\s+/g, " ")
    .replace(/> </g, "><")
    .replace(/ </g, "<")
    .replace(/> /g, ">")
    .trim();

const SAMPLE = [
  "## Results ##",
  "",
  "",
  "We report the paired gains   ",
  "over two rounds, and the",
  "intervals are bootstrap.",
  "",
  "- first item",
  "- second item",
  "",
  "Text before a heading.",
  "",
  "### Next",
  "",
  "| Setting   | Ours |   Δ  |",
  "| :-------- | ---: | :--: |",
  "| 5 users   | 89.8 | +4.3 |",
  "|           | 88.1 | +2.1 |",
  "",
  "See [https://example.org/a](https://example.org/a) and $x_1 + y$.",
  "",
  "> quoted",
  "lazy line",
  "",
  "```",
  "code   ",
  "  kept",
  "```",
  "",
  "    indented code  ",
  "    more code",
  "",
  "$$",
  "a + b",
  "$$",
  "",
  "1. one",
  "2. two",
  "",
  "Last paragraph",
  "",
  "---",
  "",
  "End.",
].join("\n");

describe("compact", () => {
  for (const mode of ["safe", "max"] as const) {
    it(`renders the same (${mode})`, () => {
      const out = compact(SAMPLE, mode, "crlf");
      expect(render(out)).toBe(render(SAMPLE));
      expect(out.length).toBeLessThan(SAMPLE.length);
    });
  }

  it("writes minimal tables", () => {
    const out = compact("| a | b |\n| --- | ---: |\n| 1 | 2 |", "safe");
    expect(out).toBe("|a|b|\n|-|-:|\n|1|2|");
    expect(compact("| a | b |\n| --- | ---: |\n| 1 | 2 |", "max")).toBe("a|b\n-|-:\n1|2");
  });

  it("keeps code, math and setext-sensitive breaks", () => {
    const out = compact(SAMPLE, "max", "crlf");
    expect(out).toContain("```\ncode   \n  kept\n```");
    expect(out).toContain("    indented code\n    more code");
    expect(out).toContain("$$\na + b\n$$");
    expect(out).toContain("Last paragraph\n\n---");
  });

  it("only joins soft breaks when line breaks cost two", () => {
    expect(compact("a\nb", "safe", "lf")).toBe("a\nb");
    expect(compact("a\nb", "safe", "crlf")).toBe("a b");
  });

  it("reports savings per rule", () => {
    const r = compactReport(SAMPLE, "crlf");
    expect(r.find((x) => x.rule === "tables")!.saved).toBeGreaterThan(10);
    expect(r.every((x) => x.saved >= 0)).toBe(true);
  });

  it("renders the demo document the same", () => {
    const text = cleanText(readFileSync("example/rebuttal.md", "utf8"));
    expect(render(compact(text, "max", "crlf"))).toBe(render(text));
  });
});
