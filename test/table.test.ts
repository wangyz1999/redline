import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import {
  accept,
  applyToSource,
  cellRange,
  cleanText,
  emptyTable,
  findTables,
  formatTable,
  originalText,
  reject,
  stripSentinels,
  suggestRowDelete,
  suggestRowInsert,
  toRenderSource,
} from "../src/core/index.js";

const doc = ["Intro", "", "| Setting | Ours | Δ |", "|-|-:|:-:|", "| 5 users | 89.8 | {~~+4.1~>+4.3~~} |", "| 20 | 88.1 | +2.1 |", "", "After"].join("\n");

describe("tables", () => {
  it("finds a table with alignment and raw cells", () => {
    const [t] = findTables(doc);
    expect(t.startLine).toBe(3);
    expect(t.endLine).toBe(6);
    expect(t.table.header).toEqual(["Setting", "Ours", "Δ"]);
    expect(t.table.align).toEqual([null, "right", "center"]);
    expect(t.table.rows[0]).toEqual(["5 users", "89.8", "{~~+4.1~>+4.3~~}"]);
    expect(t.locked).toBe(false);
  });

  it("skips fenced code", () => {
    expect(findTables("```\n| a | b |\n|-|-|\n```")).toHaveLength(0);
  });

  it("gives the source range of a cell", () => {
    const [t] = findTables(doc);
    const r = cellRange(t, doc, 1, 1)!;
    expect(doc.slice(r.from, r.to)).toBe("88.1");
    const h = cellRange(t, doc, -1, 0)!;
    expect(doc.slice(h.from, h.to)).toBe("Setting");
  });

  it("formats aligned pipes", () => {
    expect(formatTable(emptyTable(1, 2))).toBe(
      ["| Column 1 | Column 2 |", "| -------- | -------- |", "|          |          |"].join("\n"),
    );
  });

  it("applies structural operations", () => {
    const [t] = findTables(doc);
    const added = applyToSource(doc, t, { op: "insertCol", at: 1 });
    expect(findTables(added)[0].table.header).toEqual(["Setting", "", "Ours", "Δ"]);
    const cell = applyToSource(doc, t, { op: "setCell", row: 1, col: 0, text: "20 | users" });
    expect(findTables(cell)[0].table.rows[1][0]).toBe("20 " + String.fromCharCode(92) + "| users");
  });

  it("suggests whole rows that accept and reject cleanly", () => {
    const [t] = findTables(doc);
    const ins = suggestRowInsert(doc, t, 1, "human");
    expect(findTables(ins)[0].locked).toBe(true);
    expect(reject(ins, [1])).toBe(doc);
    expect(findTables(cleanText(ins))[0].table.rows).toHaveLength(3);
    const del = suggestRowDelete(doc, t, 0);
    expect(findTables(cleanText(del))[0].table.rows).toEqual([["20", "88.1", "+2.1"]]);
    expect(originalText(del)).toBe(originalText(doc));
    expect(accept(del)).not.toContain("5 users");
  });

  it("renders a suggested row inside the table", () => {
    const [t] = findTables(doc);
    const html = new MarkdownIt().render(toRenderSource(suggestRowDelete(doc, t, 0)));
    expect(stripSentinels(html).match(/<tr>/g)).toHaveLength(3);
    expect(stripSentinels(html)).toContain("5 users");
  });
});
