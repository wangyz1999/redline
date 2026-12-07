import { describe, expect, it } from "vitest";
import {
  accept,
  addComment,
  cleanText,
  convertLegacy,
  diffSeq,
  diffToCritic,
  docStats,
  editNote,
  locateSelection,
  originalText,
  parse,
  readConfig,
  reject,
  removeNote,
  reply,
  scanSentinels,
  stripSentinels,
  toRenderSource,
  writeConfig,
} from "../src/core/index.js";

describe("parse", () => {
  it("reads every kind with offsets and lines", () => {
    const src = "a {++b++} c\n{--d--} {~~e~>f~~} {==g==}{>>@human: why?<<}\n{>>note<<}";
    const { changes } = parse(src);
    expect(changes.map((c) => c.kind)).toEqual(["insert", "delete", "replace", "highlight", "comment"]);
    expect(changes[0]).toMatchObject({ start: 2, end: 9, newText: "b", line: 1 });
    expect(changes[2]).toMatchObject({ oldText: "e", newText: "f", line: 2 });
    expect(changes[3].notes).toEqual([expect.objectContaining({ author: "human", text: "why?" })]);
    expect(changes[4].notes[0]).toMatchObject({ text: "note", author: undefined });
  });

  it("attaches a thread of notes separated by spaces", () => {
    const { changes } = parse("x {++y++} {>>@claude: one<<} {>>@human: two<<} z");
    expect(changes).toHaveLength(1);
    expect(changes[0].notes.map((n) => n.author)).toEqual(["claude", "human"]);
  });

  it("leaves markup in code literal, and unclosed markup as text", () => {
    const src = "`{++a++}` and\n```\n{--b--}\n```\n{++c";
    expect(parse(src).changes).toHaveLength(0);
  });

  it("spans lines", () => {
    const { changes } = parse("{++one\n\ntwo++}");
    expect(changes[0].newText).toBe("one\n\ntwo");
  });
});

describe("resolve", () => {
  const src = "The {--very --}big {~~cat~>dog~~} sat{++ down++}. {>>@claude: shorter<<}";
  it("accepts and rejects all, keeping comments", () => {
    expect(accept(src)).toBe("The big dog sat down. {>>@claude: shorter<<}");
    expect(reject(src)).toBe("The very big cat sat. {>>@claude: shorter<<}");
  });
  it("cleans and restores", () => {
    expect(cleanText(src)).toBe("The big dog sat down.");
    expect(originalText(src)).toBe("The very big cat sat.");
  });
  it("decides one change by id", () => {
    expect(accept(src, [1])).toBe("The {--very --}big dog sat{++ down++}. {>>@claude: shorter<<}");
  });
  it("closes the seam a removal leaves", () => {
    expect(cleanText("the {--very--} big")).toBe("the big");
    expect(cleanText("said {--so--}.")).toBe("said.");
    expect(cleanText("text {>>note<<} more")).toBe("text more");
  });
  it("drops attached notes with the change", () => {
    expect(accept("a{++b++} {>>why<<} c", [0])).toBe("ab c");
  });
});

describe("comments", () => {
  const src = "Hello brave new world.";
  it("highlights a selection and attaches the note", () => {
    expect(addComment(src, 6, 15, "too much", "human")).toBe("Hello {==brave new==}{>>@human: too much<<} world.");
  });
  it("replies when the selection touches markup", () => {
    const s = "a {++b++} c";
    expect(addComment(s, 3, 5, "ok?", "human")).toBe("a {++b++}{>>@human: ok?<<} c");
    expect(reply(s, 0, "fine", "claude")).toBe("a {++b++}{>>@claude: fine<<} c");
  });
  it("removes and edits notes", () => {
    const s = "a {==b==}{>>@human: x<<}{>>@claude: y<<} c";
    expect(removeNote(s, 0, 1)).toBe("a {==b==}{>>@human: x<<} c");
    expect(removeNote(removeNote(s, 0, 1), 0, 0)).toBe("a b c");
    expect(editNote(s, 0, 0, "z")).toBe("a {==b==}{>>@human: z<<}{>>@claude: y<<} c");
  });
});

describe("counts", () => {
  const doc = [
    "<!-- redline: limit=20 eol=crlf sections=h1 -->",
    "# One",
    "",
    "ab {++cd++}",
    "ef",
    "",
    "---",
    "",
    "# Two",
    "x",
  ].join("\n");
  it("reads and writes settings", () => {
    expect(readConfig(doc).config).toEqual({ limit: 20, eol: "crlf", sections: "h1", compact: "off", unit: "chars" });
    const next = writeConfig(doc, { limit: null, eol: "lf", sections: "h2", compact: "safe", unit: "chars" });
    expect(readConfig(next).config).toEqual({ limit: null, eol: "lf", sections: "h2", compact: "safe", unit: "chars" });
    expect(next.split("\n").length).toBe(doc.split("\n").length);
  });
  it("counts each section without its heading, CRLF as two", () => {
    const s = docStats(doc);
    expect(s.sections.map((x) => x.title)).toEqual(["One", "Two"]);
    // "ab cd\nef" = 8 chars + 1 extra for CRLF
    expect(s.sections[0].clean.chars).toBe(9);
    expect(s.sections[0].original.chars).toBe(6);
    expect(s.sections[0].pending).toBe(1);
    expect(s.sections[1].clean.chars).toBe(1);
    expect(s.pending).toBe(1);
  });
});

describe("render sentinels", () => {
  it("round-trips through the scanner", () => {
    const src = "a {~~b~>c~~}{>>n<<} d";
    const out = toRenderSource(src);
    const state = { part: null, id: null };
    const pieces = scanSentinels(out, state);
    expect(pieces).toEqual([
      { type: "text", text: "a ", part: null, id: null },
      { type: "text", text: "b", part: "del", id: 0 },
      { type: "text", text: "c", part: "ins", id: 0 },
      { type: "note", id: 0 },
      { type: "text", text: " d", part: null, id: null },
    ]);
    expect(stripSentinels(out)).toBe("a bc d");
  });
  it("keeps block markers outside the sentinel", () => {
    expect(stripSentinels(toRenderSource("{++- item++}"))).toBe("- item");
    expect(toRenderSource("{++- item++}").startsWith("- ")).toBe(true);
  });
});

describe("diff", () => {
  it("diffs sequences", () => {
    const ops = diffSeq(["a", "b", "c"], ["a", "x", "c"]);
    expect(ops.map((o) => o.tag)).toEqual(["equal", "delete", "insert", "equal"]);
  });
  it("writes word edits as markup that resolves both ways", () => {
    const before = "The quick brown fox jumps over the dog.\n\nSecond paragraph stays.\n";
    const after = "The slow brown fox leaps over the lazy dog.\n\nSecond paragraph stays.\n";
    const marked = diffToCritic(before, after);
    expect(cleanText(marked)).toBe(after);
    expect(originalText(marked)).toBe(before);
    expect(marked).toContain("{~~quick~>slow~~}");
  });
  it("handles added and removed lines", () => {
    const marked = diffToCritic("a\nb\n", "a\nb\nc\n");
    expect(marked).toBe("a\nb\n{++c\n++}");
  });
});

describe("legacy", () => {
  it("converts colored HTML edits", () => {
    const src =
      'x <del style="color:#e5534b">old</del><span style="color:#57ab5a">new</span> y <del style="color:#e5534b">gone</del> <span style="color:lightblue">note</span>';
    expect(convertLegacy(src)).toBe("x {~~old~>new~~} y {--gone--} {>>note<<}");
  });
});

describe("locate", () => {
  it("matches rendered text against markdown source", () => {
    const src = "Intro.\n\nSome **bold** words here.";
    const hit = locateSelection(src, "bold words", [3, 3])!;
    expect(src.slice(hit.from, hit.to)).toBe("bold** words");
  });
});
