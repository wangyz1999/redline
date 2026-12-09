import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { NAME_MS, peersField, peerWrote, placePeers, setPeers, type Peer } from "../src/app/editor/presence.ts";

const peer = (id: string, at: number): Peer => ({ id, name: id, color: "var(--person-0)", from: at, to: at });

/** Whose caret shows its name, and where each caret is. */
function carets(state: EditorState) {
  const out: Record<string, { at: number; named: boolean }> = {};
  state.field(peersField).deco.between(0, state.doc.length, (from, _to, d) => {
    const w = d.spec.widget as { name?: string; active?: boolean } | undefined;
    if (w?.name) out[w.name] = { at: from, named: !!w.active };
  });
  return out;
}

describe("collaborators' carets", () => {
  const start = EditorState.create({ doc: "Glaciers move slowly across the valley.", extensions: [peersField] });

  it("names a caret for a moment after it moves, then only on hover", () => {
    let s = start.update({ effects: setPeers.of({ peers: [peer("alice", 9), peer("bob", 20)], at: 1000 }) }).state;
    expect(carets(s)).toEqual({ alice: { at: 9, named: true }, bob: { at: 20, named: true } });
    // bob moves, alice stays: only bob's moment starts again
    s = s.update({ effects: setPeers.of({ peers: [peer("alice", 9), peer("bob", 25)], at: 1000 + NAME_MS }) }).state;
    expect(carets(s)).toEqual({ alice: { at: 9, named: false }, bob: { at: 25, named: true } });
  });

  it("does not count a caret pushed along by text typed before it as a move", () => {
    let s = start.update({ effects: setPeers.of({ peers: [peer("alice", 9)], at: 1000 }) }).state;
    s = s.update({ changes: { from: 0, insert: "Big " } }).state;
    expect(carets(s).alice.at).toBe(13);
    // alice's page reports the same place, moved by the same edit
    s = s.update({ effects: setPeers.of({ peers: [peer("alice", 13)], at: 1000 + NAME_MS }) }).state;
    expect(carets(s).alice).toEqual({ at: 13, named: false });
  });

  it("names whoever's edit just arrived", () => {
    let s = start.update({ effects: setPeers.of({ peers: [peer("alice", 9), peer("bob", 20)], at: 1000 }) }).state;
    s = s.update({ effects: setPeers.of({ peers: [peer("alice", 9), peer("bob", 20)], at: 1000 + NAME_MS }) }).state;
    expect(carets(s).alice.named).toBe(false);
    s = s.update({ effects: peerWrote.of({ name: "Alice", at: 1000 + NAME_MS + 10 }) }).state;
    expect(carets(s)).toEqual({ alice: { at: 9, named: true }, bob: { at: 20, named: false } });
  });

  it("keeps a caret where edits moved it when its report predates them", () => {
    let s = start.update({ effects: setPeers.of({ peers: [peer("alice", 9)], at: 1000 }) }).state;
    s = s.update({ changes: { from: 0, insert: "Big " } }).state;
    // the server sends alice's old place again (counted before the edit): it does not jump back
    s = s.update({ effects: setPeers.of({ peers: [{ ...peer("alice", 9), stale: true }], at: 1000 + NAME_MS }) }).state;
    expect(carets(s).alice).toEqual({ at: 13, named: false });
    // her next report, in the current text, moves it
    s = s.update({ effects: setPeers.of({ peers: [peer("alice", 20)], at: 1000 + 2 * NAME_MS }) }).state;
    expect(carets(s).alice).toEqual({ at: 20, named: true });
  });

  it("carries a report from the version it was counted in to the text shown", () => {
    const v1 = "Where\n\nthe stones";
    const texts: Record<string, string> = { v1 };
    const at = (from: number, version?: string) => ({ id: "t", name: "tomas", color: "", from, to: from, version });
    // tomas's caret after "Where", counted in v1; his next word has arrived since: it lands after it
    expect(placePeers([at(5, "v1")], (v) => texts[v], v1, "Where a\n\nthe stones")[0]).toMatchObject({ from: 7, to: 7 });
    // and over what is typed here and not saved yet
    expect(placePeers([at(17, "v1")], (v) => texts[v], v1, "Big Where\n\nthe stones")[0]).toMatchObject({ from: 21 });
    // a version whose text has not arrived yet keeps the caret where it is
    expect(placePeers([at(5, "v9")], (v) => texts[v], v1, v1)[0]).toMatchObject({ stale: true });
    // no version: counted in the saved text
    expect(placePeers([at(5)], (v) => texts[v], v1, v1)[0]).toMatchObject({ from: 5 });
  });
});
