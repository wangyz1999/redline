import { describe, expect, it } from "vitest";
import {
  accept,
  addComment,
  aimEdit,
  authorSpans,
  authorTotals,
  can,
  changeRefs,
  diffEdits,
  applyTextEdits,
  findRef,
  locateQuote,
  merge3,
  parse,
  personSlot,
  PERSON_SLOTS,
  proposeAt,
  reject,
  reply,
  reviewEvents,
  updateAuthors,
  writeRefusal,
  type Actor,
} from "../src/core/index.ts";

const DOC = `<!-- redline: limit=200 -->
# Intro

Glaciers move slowly across the valley floor.

# Results

Speeds doubled since 2010. The ice thinned fast.
`;

describe("merge3", () => {
  it("keeps both sides' edits when they touch different text", () => {
    const mine = DOC.replace("slowly", "very slowly");
    const theirs = DOC.replace("thinned fast", "thinned quickly");
    expect(merge3(DOC, mine, theirs)).toBe(DOC.replace("slowly", "very slowly").replace("thinned fast", "thinned quickly"));
  });

  it("returns null when both change the same words, and takes the same edit made twice", () => {
    expect(merge3(DOC, DOC.replace("slowly", "fast"), DOC.replace("slowly", "gently"))).toBeNull();
    const same = DOC.replace("2010", "2012");
    expect(merge3(DOC, same, same)).toBe(same);
    expect(merge3(DOC, DOC, same)).toBe(same);
  });

  it("diffs into edits that rebuild the text", () => {
    const b = DOC.replace("Glaciers", "Big glaciers").replace("# Results", "# Findings");
    expect(applyTextEdits(DOC, diffEdits(DOC, b))).toBe(b);
  });
});

describe("roles", () => {
  const actor = (role: Actor["role"], owner = false): Actor => ({ name: "alice", role, owner });
  const comment = addComment(DOC, DOC.indexOf("Glaciers"), DOC.indexOf("Glaciers") + 8, "Which ones?", "alice");
  const suggestion = proposeAt(DOC, DOC.indexOf("slowly"), DOC.indexOf("slowly") + 6, "slowly but surely", "alice");

  it("ranks what each role may do", () => {
    expect(can("view", "comment")).toBe(false);
    expect(can("comment", "comment")).toBe(true);
    expect(can("suggest", "decide")).toBe(false);
    expect(can("edit", "decide")).toBe(true);
  });

  it("lets a viewer change nothing", () => {
    expect(writeRefusal(DOC, comment, actor("view"))).toMatch(/view/);
  });

  it("lets a commenter comment and reply, signed, but not suggest or edit", () => {
    expect(writeRefusal(DOC, comment, actor("comment"))).toBeNull();
    const answered = reply(comment, 0, "The big ones.", "bob");
    expect(writeRefusal(comment, reply(comment, 0, "Thanks", "alice"), actor("comment"))).toBeNull();
    expect(writeRefusal(comment, answered, actor("comment"))).toMatch(/Sign/);
    expect(writeRefusal(DOC, suggestion, actor("comment"))).toMatch(/comment/);
    expect(writeRefusal(DOC, DOC.replace("slowly", "fast"), actor("comment"))).toMatch(/comment/);
  });

  it("lets a suggester suggest but not edit, decide on others', or sign as someone else", () => {
    expect(writeRefusal(DOC, suggestion, actor("suggest"))).toBeNull();
    expect(writeRefusal(DOC, DOC.replace("slowly", "fast"), actor("suggest"))).toMatch(/suggest/);
    const bobs = proposeAt(DOC, DOC.indexOf("fast"), DOC.indexOf("fast") + 4, "quickly", "bob");
    expect(writeRefusal(bobs, reject(bobs), actor("suggest"))).toMatch(/editor/);
    expect(writeRefusal(bobs, accept(bobs), actor("suggest"))).toMatch(/suggest/);
    expect(writeRefusal(DOC, proposeAt(DOC, 40, 45, "x", "bob"), actor("suggest"))).toMatch(/Sign/);
    // their own suggestion they may withdraw
    expect(writeRefusal(suggestion, DOC, actor("suggest"))).toBeNull();
  });

  it("lets an editor decide, and only the owner change the settings line", () => {
    const bobs = proposeAt(DOC, DOC.indexOf("fast"), DOC.indexOf("fast") + 4, "quickly", "bob");
    expect(writeRefusal(bobs, accept(bobs), actor("edit"))).toBeNull();
    const limit = DOC.replace("limit=200", "limit=500");
    expect(writeRefusal(DOC, limit, actor("edit"))).toMatch(/owner/);
    expect(writeRefusal(DOC, limit, actor("edit", true))).toBeNull();
  });
});

describe("refs, targets and events", () => {
  it("keeps a thread's ref while text above it changes, and finds it again", () => {
    const one = addComment(DOC, DOC.indexOf("Speeds"), DOC.indexOf("Speeds") + 6, "Source?", "bob");
    const ref = changeRefs(parse(one))[0];
    const moved = proposeAt(one, one.indexOf("Glaciers"), one.indexOf("Glaciers") + 8, "Ice sheets", "claude");
    const p = parse(moved);
    expect(changeRefs(p)).toContain(ref);
    expect(findRef(p, ref)?.notes[0].text).toBe("Source?");
    expect(findRef(p, "#0")?.newText).toBe("Ice sheets");
  });

  it("finds a quote once, within a section, and the nearest wording when it changed", () => {
    const at = locateQuote(DOC, "The ice  thinned fast.");
    expect(at.ok && DOC.slice(at.at.from, at.at.to)).toBe("The ice thinned fast.");
    expect(at.ok && at.at.section).toBe("Results");
    const changed = DOC.replace("thinned fast", "thinned rapidly");
    const miss = locateQuote(changed, "The ice thinned fast.");
    expect(miss.ok).toBe(false);
    if (!miss.ok) expect(miss.nearest?.text).toBe("The ice thinned rapidly.");
    expect(locateQuote(DOC, "slowly", { section: "Results" }).ok).toBe(false);
    expect(locateQuote(DOC, "slowly", { section: "intro" }).ok).toBe(true);
  });

  it("names what happened between two versions", () => {
    const s1 = proposeAt(DOC, DOC.indexOf("fast"), DOC.indexOf("fast") + 4, "quickly", "claude");
    const s2 = addComment(s1, s1.indexOf("Speeds"), s1.indexOf("Speeds") + 6, "Source?", "claude");
    expect(reviewEvents(DOC, s2).map((e) => e.type).sort()).toEqual(["commented", "suggested"]);
    const p = parse(s2);
    const thread = p.changes.find((c) => c.kind === "highlight")!;
    const s3 = reply(s2, thread.id, "NASA, 2023.", "alice", p);
    expect(reviewEvents(s2, s3)).toMatchObject([{ type: "replied", author: "alice", text: "NASA, 2023.", thread: "claude" }]);
    const sug = parse(s3).changes.find((c) => c.kind === "replace")!;
    expect(reviewEvents(s3, accept(s3, [sug.id]))).toMatchObject([{ type: "accepted", newText: "quickly", author: "claude" }]);
    expect(reviewEvents(s3, reject(s3, [sug.id]))).toMatchObject([{ type: "rejected", author: "claude" }]);
  });
});

describe("authorship", () => {
  it("keeps who wrote accepted text and who approved it; unknown edits are unattributed", () => {
    const s1 = proposeAt(DOC, DOC.indexOf("slowly"), DOC.indexOf("slowly") + 6, "steadily", "claude");
    let authors = updateAuthors(DOC, s1, null, "claude", "t1");
    const s2 = accept(s1);
    authors = updateAuthors(s1, s2, authors, "alice", "t2");
    const spans = authorSpans(authors);
    const steady = spans.find((s) => s2.slice(s.from, s.to).includes("steadily"))!;
    expect(s2.slice(steady.from, steady.to)).toBe("steadily");
    expect(steady.attribution).toMatchObject({ by: "claude", approvedBy: "alice", approvedAt: "t2" });
    const s3 = s2.replace("2010", "2011");
    authors = updateAuthors(s2, s3, authors, null, "t3");
    const outside = authorSpans(authors).find((s) => s3.slice(s.from, s.to).includes("2011"))!;
    expect(outside.attribution.by).toBeNull();
    expect(authorTotals(authors).map((t) => t.by)).toEqual(["claude", null]);
    // the person's own direct edit is theirs
    const s4 = s3.replace("Glaciers", "Big glaciers");
    authors = updateAuthors(s3, s4, authors, "human", "t4");
    expect(authorSpans(authors).some((s) => s4.slice(s.from, s.to) === "Big glaciers" && s.attribution.by === "human")).toBe(true);
  });
});

describe("aimed edits", () => {
  it("names a paper's sections as it prints them", () => {
    const tex = "\\documentclass{article}\n\\begin{document}\n\\begin{abstract}\nLichens grow slowly.\n\\end{abstract}\n\\section{Method}\nWe measured every legible headstone.\n\\end{document}\n";
    const s = aimEdit(tex, { kind: "suggest", quote: "every legible", with: "each legible" }, "codex", "latex");
    expect(s.ok && s.section).toBe("Method");
    const a = aimEdit(tex, { kind: "comment", quote: "grow slowly", text: "How slowly?" }, "codex", "latex");
    expect(a.ok && a.section).toBe("Abstract");
    const m = aimEdit(tex, { kind: "suggest", section: "method", with: "Then we fitted a line." }, "codex", "latex");
    expect(m.ok).toBe(true);
  });

  it("suggests on a quote, at the end of a section, comments and replies by ref", () => {
    const s1 = aimEdit(DOC, { kind: "suggest", quote: "valley floor", with: "valley bed", note: "plainer" }, "claude");
    expect(s1.ok && s1.text).toContain("{~~valley floor~>valley bed~~}{>>@claude: plainer<<}");
    expect(s1.ok && s1.section).toBe("Intro");
    const s2 = aimEdit(DOC, { kind: "suggest", section: "results", with: "Melt rose too." }, "claude");
    expect(s2.ok && s2.text).toContain("thinned fast.{++ Melt rose too.++}{>>@claude:<<}");
    const c = aimEdit(DOC, { kind: "comment", quote: "Speeds doubled", text: "Source?" }, "claude");
    expect(c.ok).toBe(true);
    const text = c.ok ? c.text : "";
    const ref = changeRefs(parse(text))[0];
    const r = aimEdit(text, { kind: "reply", to: ref, text: "NASA" }, "alice");
    expect(r.ok && parse(r.text).changes[0].notes.map((n) => n.author)).toEqual(["claude", "alice"]);
  });

  it("says when the target changed, with the current wording or the open threads", () => {
    const moved = DOC.replace("thinned fast", "thinned rapidly");
    const miss = aimEdit(moved, { kind: "suggest", quote: "The ice thinned fast.", with: "x" }, "claude");
    expect(miss.ok).toBe(false);
    if (!miss.ok) {
      expect(miss.changed).toBe(true);
      expect(miss.nearest?.text).toBe("The ice thinned rapidly.");
    }
    const gone = aimEdit(DOC, { kind: "reply", to: "zzzzzz", text: "hi" }, "claude");
    expect(!gone.ok && gone.changed && gone.threads).toEqual([]);
    const bad = aimEdit(DOC, { kind: "comment", quote: "", text: "hi" }, "claude");
    expect(!bad.ok && bad.changed).toBe(false);
  });
});

describe("person colours", () => {
  it("gives a name the same colour wherever it shows, whatever its case", () => {
    expect(personSlot("Alice")).toBe(personSlot("alice"));
    for (const n of ["alice", "bob", "claude", "human", "x"]) {
      const s = personSlot(n);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThan(PERSON_SLOTS);
    }
    // the usual pair, you and your agent, keep apart
    expect(personSlot("human")).not.toBe(personSlot("claude"));
  });

  it("keeps a shared document's people apart while there are colours enough", () => {
    const roster = ["hana", "alice", "bob", "claude", "human", "carol", "dan", "erin"];
    const slots = roster.map((n) => personSlot(n, roster));
    expect(new Set(slots).size).toBe(roster.length);
    // the same on every page, and earlier people keep theirs when someone joins
    expect(personSlot("bob", roster)).toBe(personSlot("BOB", roster.slice(0, 4)));
    expect(personSlot("hana", roster)).toBe(personSlot("hana"));
    // a name outside the roster avoids its colours while one is free
    const few = ["hana", "alice"];
    expect(few.map((n) => personSlot(n, few))).not.toContain(personSlot("zed", few));
    // more people than colours: still a colour each
    const many = [...roster, "fay", "gus"];
    for (const n of many) expect(personSlot(n, many)).toBeLessThan(PERSON_SLOTS);
  });
});
