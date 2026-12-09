import { describe, expect, it } from "vitest";
import { currentToasts, dismiss, toast } from "../src/app/lib/toast";

describe("toasts", () => {
  it("a keyed toast replaces the one before it", () => {
    const a = toast({ tone: "agent", title: "first", key: "remote", timeout: 0 });
    const b = toast({ tone: "info", title: "other", timeout: 0 });
    const c = toast({ tone: "agent", title: "second", key: "remote", timeout: 0 });
    expect(currentToasts().map((t) => t.title)).toEqual(["other", "second"]);
    [a, b, c].forEach(dismiss);
    expect(currentToasts()).toEqual([]);
  });

  it("keeps at most four, newest last", () => {
    const ids = [1, 2, 3, 4, 5].map((n) => toast({ tone: "info", title: String(n), timeout: 0 }));
    expect(currentToasts().map((t) => t.title)).toEqual(["2", "3", "4", "5"]);
    ids.forEach(dismiss);
  });
});
