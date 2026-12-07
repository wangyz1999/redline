/**
 * The page's setup on disk (server/ui.ts) with a temporary REDLINE_HOME: who may change what,
 * profile choices, extension consent and the inbox. Synthetic files only.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { UI_COMMANDS } from "../src/core/index.js";
import { PAGE_COMMANDS } from "../src/app/lib/commands.ts";

const home = mkdtempSync(path.join(tmpdir(), "redline-ui-"));
process.env.REDLINE_HOME = home;
type Store = typeof import("../src/server/ui.js");
let ui: Store;
const doc = path.join(home, "doc.md");

beforeAll(async () => {
  writeFileSync(doc, "<!-- redline: limit=500 -->\n# Reviewer 1\n\nThanks.\n");
  ui = await import("../src/server/ui.js");
});

describe("page commands", () => {
  it("has a page handler for every command of the registry", () => {
    expect([...PAGE_COMMANDS].sort()).toEqual(UI_COMMANDS.map((c) => c.id).sort());
  });
});

describe("ui store", () => {
  it("keeps the person's values from an agent unless forced", async () => {
    expect((await ui.patchUi({ scope: "global", set: { theme: "dark" }, by: "user" })).ok).toBe(true);
    const r = await ui.patchUi({ scope: "global", set: { theme: "light" }, by: "claude" });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.owned).toEqual(["theme"]);
    // the same value is not a change, so it passes
    expect((await ui.patchUi({ scope: "global", set: { theme: "dark" }, by: "claude" })).ok).toBe(true);
    // a per-file value would hide the person's preference just the same
    expect((await ui.patchUi({ scope: "file", file: doc, set: { theme: "light" }, by: "claude" })).ok).toBe(false);
    const forced = await ui.patchUi({ scope: "file", file: doc, set: { theme: "light" }, by: "claude", force: true });
    expect(forced.ok && forced.changes).toEqual([{ id: "theme", from: undefined, to: "light" }]);
    // an agent's own value is the agent's to change
    expect((await ui.patchUi({ scope: "file", file: doc, set: { theme: "system" }, by: "claude" })).ok).toBe(true);
    expect((await ui.patchUi({ scope: "global", set: { theme: "nope" }, by: "user" })).ok).toBe(false);
  });

  it("resolves values with who set them, and the profile", async () => {
    await ui.patchUi({ scope: "file", file: doc, set: { view: "split" }, by: "claude" });
    const s = await ui.uiState(doc, "<!-- redline: limit=500 -->\n# Reviewer 1\n\nThanks.\n");
    expect(s.values.view).toMatchObject({ value: "split", source: "file", by: "claude" });
    expect(s.values.theme).toMatchObject({ value: "system", source: "file", by: "claude" });
    expect(s.profile).toMatchObject({ id: "rebuttal", how: "detected" });
    expect(s.budget).toBe(true);
    expect(s.settings.rightTab).toBe("budget");
  });

  it("keeps the person's profile choice and refuses unknown profiles", async () => {
    expect((await ui.setProfile(doc, "nope", "user")).ok).toBe(false);
    expect(await ui.setProfile(doc, "paper", "user")).toMatchObject({ ok: true, from: null, changed: true });
    expect((await ui.setProfile(doc, "note", "claude")).ok).toBe(false);
    expect((await ui.setProfile(doc, "note", "claude", true)).ok).toBe(true);
    // the agent's choice is its own to change back
    expect((await ui.setProfile(doc, null, "claude")).ok).toBe(true);
    const s = await ui.uiState(doc, "# Notes\n");
    expect(s.profile?.how).toBe("detected");
  });

  it("asks before an extension runs, and again after it changes", async () => {
    const dir = path.join(home, "extensions", "words");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "extension.json"), JSON.stringify({ id: "words", name: "Words", main: "index.js" }));
    writeFileSync(path.join(dir, "index.js"), "export function activate() {}\n");
    expect((await ui.listExtensions())[0].state).toBe("new");
    const asked = await ui.requestExtension("words", "claude");
    expect(asked?.requested?.by).toBe("claude");
    let [e] = await ui.listExtensions();
    expect(e.state).toBe("new");
    expect(e.requested?.by).toBe("claude");
    expect(await ui.extensionFile("words", "index.js")).toBeNull();
    await ui.setExtension("words", true);
    [e] = await ui.listExtensions();
    expect(e.state).toBe("on");
    expect(e.requested).toBeUndefined();
    expect((await ui.extensionFile("words", "index.js"))?.file).toBe(path.join(dir, "index.js"));
    expect(await ui.extensionFile("words", "../../ui/settings.json")).toBeNull();
    writeFileSync(path.join(dir, "index.js"), "export function activate() { /* changed */ }\n");
    [e] = await ui.listExtensions();
    expect(e.state).toBe("changed");
    expect(await ui.extensionFile("words", "index.js")).toBeNull();
  });

  it("answers questions, and lets the default stand when they expire", async () => {
    const q = await ui.addQuestion({ text: "Split view?", by: "claude", choices: [{ label: "Yes", command: "set view=split" }, { label: "No" }], default: "No" });
    expect(q.ok).toBe(true);
    const bad = await ui.addQuestion({ text: "?", by: "claude", choices: [{ label: "A", command: "set nope=1" }, { label: "B" }] });
    expect(bad.ok).toBe(false);
    const late = await ui.addQuestion({ text: "Theme?", by: "claude", choices: [{ label: "Dark" }, { label: "Light" }], ttlMs: -1000 });
    expect(late.ok).toBe(true);
    const answered = await ui.answerItem(q.ok ? q.item.id : "", "Yes");
    expect(answered?.answer?.label).toBe("Yes");
    expect(await ui.answerItem(q.ok ? q.item.id : "", "No")).toBeNull();
    const items = await ui.readInbox();
    const expired = items.find((x) => x.id === (late.ok ? late.item.id : ""));
    expect(expired?.answer).toMatchObject({ label: "Light", by: "default" });
    expect(ui.liveItems(items, doc).map((x) => x.id)).not.toContain(expired?.id);
  });

  it("keeps one hint per agent", async () => {
    const a = await ui.addHint({ text: "first", by: "claude" });
    const b = await ui.addHint({ text: "second", by: "claude", actions: [{ label: "Split", command: "set view=split" }] });
    const live = ui.liveItems(await ui.readInbox(), null).filter((x) => x.kind === "hint");
    expect(live.map((x) => x.id)).toEqual([b.ok ? b.item.id : ""]);
    expect(a.ok).toBe(true);
  });
});
