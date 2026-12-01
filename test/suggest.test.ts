import { describe, expect, it } from "vitest";
import { cleanText, originalText, suggestEdit } from "../src/core/index.js";

/** Type `chars` one key at a time from `pos`, as an editor would. */
function type(src: string, pos: number, chars: string, author?: string) {
  let r = { text: src, cursor: pos };
  for (const ch of chars) r = suggestEdit(r.text, r.cursor, r.cursor, ch, { author });
  return r;
}

/** Press Backspace (or Delete) `n` times from `pos`. */
function press(src: string, pos: number, n: number, direction: "backward" | "forward" = "backward") {
  let r = { text: src, cursor: pos };
  for (let i = 0; i < n; i++) {
    const [a, b] = direction === "backward" ? [r.cursor - 1, r.cursor] : [r.cursor, r.cursor + 1];
    r = suggestEdit(r.text, a, b, "", { direction });
  }
  return r;
}

describe("suggestEdit", () => {
  it("types a word as one insertion", () => {
    const r = type("Hello world", 5, " brave");
    expect(r.text).toBe("Hello{++ brave++} world");
    expect(cleanText(r.text)).toBe("Hello brave world");
  });

  it("tags new suggestions with their author", () => {
    const r = type("ab", 1, "x", "human");
    expect(r.text).toBe("a{++x++}{>>@human:<<}b");
    expect(type(r.text, r.cursor, "y").text).toBe("a{++xy++}{>>@human:<<}b");
  });

  it("grows a deletion with Backspace and with Delete", () => {
    const back = press("one two three", 7, 3);
    expect(back.text).toBe("one {--two--} three");
    expect(originalText(back.text)).toBe("one two three");
    const fwd = press("one two three", 4, 3, "forward");
    expect(fwd.text).toBe("one {--two--} three");
  });

  it("replaces a selection, and keeps typing into the new side", () => {
    let r = suggestEdit("a big cat", 2, 5, "s");
    expect(r.text).toBe("a {~~big~>s~~} cat");
    r = type(r.text, r.cursor, "mall");
    expect(r.text).toBe("a {~~big~>small~~} cat");
  });

  it("turns a deletion into a replacement when typing after it", () => {
    const del = press("say hi now", 6, 2);
    const r = type(del.text, del.cursor + "{--hi--}".length, "yo");
    expect(r.text).toBe("say {~~hi~>yo~~} now");
  });

  it("edits a proposal directly and withdraws it when emptied", () => {
    const src = "a {++new++} b";
    expect(suggestEdit(src, 6, 7, "").text).toBe("a {++nw++} b");
    expect(suggestEdit(src, 5, 8, "").text).toBe("a  b");
    expect(suggestEdit("a {~~x~>y~~} b", 8, 9, "").text).toBe("a {--x--} b");
  });

  it("deletes across markup piece by piece", () => {
    const src = "one {++two++} three {--four--} five";
    const r = suggestEdit(src, 0, src.length, "");
    expect(r.text).toBe("{--one --}{--four--}{-- five--}".replace("{--four--}", "{-- three --}{--four--}"));
    expect(cleanText(r.text)).toBe("");
  });

  it("does not touch comments when deleting over them", () => {
    const r = suggestEdit("a {>>note<<} b", 0, 14, "");
    expect(r.text).toContain("{>>note<<}");
  });
});
