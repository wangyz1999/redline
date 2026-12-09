import { describe, expect, it } from "vitest";
import { addSummaries, describeSummary, type RemoteSummary } from "../src/app/lib/changes";
import { markFor } from "../src/app/lib/marks";

const s = (p: Partial<RemoteSummary>): RemoteSummary => ({ newSuggestions: 0, goneSuggestions: 0, newComments: 0, newReplies: 0, fresh: [], authors: [], ...p });

describe("remote updates", () => {
  it("a run of writes reads as one total", () => {
    const total = [s({ newSuggestions: 1, fresh: [0], authors: ["claude"] }), s({ newSuggestions: 2, newComments: 1, fresh: [1, 0], authors: ["claude"] }), s({ newReplies: 1, authors: ["codex"] })].reduce(addSummaries);
    expect(total.fresh).toEqual([0, 1]);
    expect(total.authors).toEqual(["claude", "codex"]);
    expect(describeSummary(total)).toBe("3 new suggestions · 1 new comment · 1 reply");
  });
});

describe("agent marks", () => {
  it("names the agents people use", () => {
    expect(markFor("claude")?.title).toBe("Claude Code");
    expect(markFor("@claude-opus")?.title).toBe("Claude Code");
    expect(markFor("codex")?.title).toBe("OpenAI");
    expect(markFor("gpt-5")?.title).toBe("OpenAI");
    expect(markFor("gpt5")?.title).toBe("OpenAI");
    expect(markFor("wren")).toBeUndefined();
    expect(markFor(undefined)).toBeUndefined();
  });
});
