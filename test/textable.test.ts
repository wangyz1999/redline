import { describe, expect, it } from "vitest";
import { applyEdits, parseTabular, scanTex, setCellEdit, specColumns, tableOpEdits, type TexTable, type TexTableOp } from "../src/core/index.ts";

const BOOKTABS = `\\begin{table}[t]
\\centering
\\begin{tabular}{lcr}
\\toprule
Method & Acc & Time \\\\
\\midrule
Base & 71.2 & 3 s \\\\
Ours & \\textbf{80.1} & 4 s \\\\ % best
\\bottomrule
\\end{tabular}
\\end{table}
`;

function table(src: string): TexTable {
  const env = scanTex(src).envs.find((e) => e.name.startsWith("tabular"))!;
  return parseTabular(src, env)!;
}

function op(src: string, o: TexTableOp): string {
  const edits = tableOpEdits(src, table(src), o);
  if ("error" in edits) throw new Error(edits.error);
  return applyEdits(src, edits);
}

describe("parseTabular", () => {
  it("reads rows, cells and the header", () => {
    const t = table(BOOKTABS);
    expect(t.cols).toBe(3);
    expect(t.aligns).toEqual(["left", "center", "right"]);
    expect(t.rows.map((r) => r.cells.map((c) => c.text))).toEqual([
      ["Method", "Acc", "Time"],
      ["Base", "71.2", "3 s"],
      ["Ours", "\\textbf{80.1}", "4 s"],
    ]);
    expect(t.headerRows).toBe(1);
    expect(t.rows[0].rulesBefore).toEqual(["\\toprule"]);
  });

  it("reads multicolumn spans and keeps CriticMarkup inside one cell", () => {
    const src = "\\begin{tabular}{|l|c|c|}\\hline\n\\multicolumn{2}{c}{Both} & {++new++} x \\\\\na & b & c \\\\\n\\end{tabular}";
    const t = table(src);
    expect(t.rows[0].cells.map((c) => [c.text, c.span])).toEqual([
      ["Both", 2],
      ["{++new++} x", 1],
    ]);
    expect(t.rows[1].cells).toHaveLength(3);
  });

  it("expands repeated spec columns", () => {
    expect(specColumns("@{}l*{2}{c}p{2cm}@{}").map((c) => c.align)).toEqual(["left", "center", "center", "left"]);
  });
});

describe("table edits", () => {
  it("sets a cell's text and nothing else", () => {
    const t = table(BOOKTABS);
    const e = setCellEdit(BOOKTABS, t, 1, 1, "72.0")!;
    expect(applyEdits(BOOKTABS, [e])).toBe(BOOKTABS.replace("71.2", "72.0"));
  });

  it("fills an empty cell with a space around it", () => {
    const src = "\\begin{tabular}{ll}\na && b \\\\\n\\end{tabular}";
    const t = table(src);
    expect(t.rows[0].cells.map((c) => c.text)).toEqual(["a", "", "b"]);
  });

  it("inserts and deletes rows, keeping the rules", () => {
    const added = op(BOOKTABS, { op: "insertRow", at: 2 });
    expect(added).toContain("Base & 71.2 & 3 s \\\\\n& & \\\\\nOurs");
    expect(table(added).rows).toHaveLength(4);
    const removed = op(BOOKTABS, { op: "deleteRow", at: 1 });
    expect(removed).not.toContain("Base");
    expect(removed).toContain("\\midrule\nOurs");
    const appended = op(BOOKTABS, { op: "insertRow", at: 3 });
    expect(appended).toContain("4 s \\\\ % best\n& & \\\\\n\\bottomrule");
  });

  it("moves a row", () => {
    const moved = op(BOOKTABS, { op: "moveRow", from: 2, to: 1 });
    expect(table(moved).rows.map((r) => r.cells[0].text)).toEqual(["Method", "Ours", "Base"]);
    expect(moved).toContain("% best");
  });

  it("inserts a column and widens the spec", () => {
    const out = op(BOOKTABS, { op: "insertCol", at: 1 });
    const t = table(out);
    expect(t.spec?.text).toBe("lccr");
    expect(t.rows.map((r) => r.cells.map((c) => c.text))).toEqual([
      ["Method", "", "Acc", "Time"],
      ["Base", "", "71.2", "3 s"],
      ["Ours", "", "\\textbf{80.1}", "4 s"],
    ]);
    const end = op(BOOKTABS, { op: "insertCol", at: 3 });
    expect(table(end).rows[1].cells.map((c) => c.text)).toEqual(["Base", "71.2", "3 s", ""]);
    const first = op(BOOKTABS, { op: "insertCol", at: 0 });
    expect(table(first).rows[0].cells.map((c) => c.text)).toEqual(["", "Method", "Acc", "Time"]);
  });

  it("deletes a column and narrows the spec", () => {
    for (const [at, spec, row] of [
      [0, "cr", "71.2 & 3 s"],
      [1, "lr", "Base & 3 s"],
      [2, "lc", "Base & 71.2"],
    ] as const) {
      const out = op(BOOKTABS, { op: "deleteCol", at });
      expect(table(out).spec?.text).toBe(spec);
      expect(out).toContain(`${row} \\\\`);
    }
  });

  it("widens a multicolumn a new column falls inside", () => {
    const src = "\\begin{tabular}{lll}\n\\multicolumn{2}{c}{Both} & z \\\\\na & b & c \\\\\n\\end{tabular}";
    const out = op(src, { op: "insertCol", at: 1 });
    expect(out).toContain("\\multicolumn{3}{c}{Both} & z");
    expect(out).toContain("a & & b & c");
  });

  it("moves a column, cells and spec together", () => {
    const right = op(BOOKTABS, { op: "moveCol", from: 0, to: 1 });
    const t = table(right);
    expect(t.spec?.text).toBe("clr");
    expect(t.rows.map((r) => r.cells.map((c) => c.text))).toEqual([
      ["Acc", "Method", "Time"],
      ["71.2", "Base", "3 s"],
      ["\\textbf{80.1}", "Ours", "4 s"],
    ]);
    expect(right).toContain("4 s \\\\ % best\n\\bottomrule");
    const left = op(BOOKTABS, { op: "moveCol", from: 2, to: 1 });
    expect(table(left).spec?.text).toBe("lrc");
    expect(left).toContain("Base & 3 s & 71.2 \\\\");
    expect(op(right, { op: "moveCol", from: 1, to: 0 })).toBe(BOOKTABS);
  });

  it("moves a column's spec with its options and an empty cell with spaces", () => {
    const src = "\\begin{tabular}{|>{\\bfseries}l|S[table-format=2.1]|}\na & \\\\\nb & 2.5 \\\\\nc \\\\\n\\end{tabular}";
    const out = op(src, { op: "moveCol", from: 0, to: 1 });
    expect(table(out).spec?.text).toBe("|S[table-format=2.1]|>{\\bfseries}l|");
    expect(out).toContain("\n & a \\\\\n2.5 & b \\\\\n& c \\\\\n");
    expect(table(out).rows.map((r) => r.cells.map((c) => c.text))).toEqual([
      ["", "a"],
      ["2.5", "b"],
      ["", "c"],
    ]);
  });

  it("keeps a multicolumn over both columns and refuses one that crosses", () => {
    const over = "\\begin{tabular}{lll}\n\\multicolumn{2}{c}{Both} & z \\\\\na & b & c \\\\\n\\end{tabular}";
    const out = op(over, { op: "moveCol", from: 0, to: 1 });
    expect(out).toContain("\\multicolumn{2}{c}{Both} & z");
    expect(out).toContain("b & a & c");
    expect("error" in tableOpEdits(over, table(over), { op: "moveCol", from: 1, to: 2 })).toBe(true);
    expect("error" in tableOpEdits(over, table(over), { op: "moveCol", from: 0, to: 2 })).toBe(true);
    const comment = "\\begin{tabular}{ll}\na % x\n & b \\\\\n\\end{tabular}";
    expect("error" in tableOpEdits(comment, table(comment), { op: "moveCol", from: 0, to: 1 })).toBe(true);
  });

  it("refuses spec edits it cannot make exactly", () => {
    const src = "\\begin{tabular}{*{3}{c}}\na & b & c \\\\\n\\end{tabular}";
    const r = tableOpEdits(src, table(src), { op: "insertCol", at: 1 });
    expect("error" in r).toBe(true);
  });
});
