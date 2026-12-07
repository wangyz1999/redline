/**
 * Other people in a shared document: their cursor and selection, drawn in the editors, and
 * who wrote each stretch of the text (the "Who wrote it" view). Both are decorations the
 * controller sets from what the server sends; they follow local edits until the next update.
 */
import { StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";

export interface Peer {
  id: string;
  name: string;
  color: string;
  from: number;
  to: number;
}

export const setPeers = StateEffect.define<Peer[]>();

class Caret extends WidgetType {
  constructor(
    readonly name: string,
    readonly color: string,
  ) {
    super();
  }
  eq(o: Caret) {
    return o.name === this.name && o.color === this.color;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-peer-caret";
    el.style.setProperty("--peer", this.color);
    el.setAttribute("data-tip", this.name);
    el.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.className = "cm-peer-name";
    label.textContent = this.name;
    el.append(label);
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

function peerDecorations(peers: Peer[], length: number): DecorationSet {
  const out: Range<Decoration>[] = [];
  for (const p of peers) {
    const from = Math.min(p.from, length);
    const to = Math.min(Math.max(p.to, from), length);
    if (to > from) out.push(Decoration.mark({ class: "cm-peer-sel", attributes: { style: `--peer: ${p.color}` } }).range(from, to));
    out.push(Decoration.widget({ widget: new Caret(p.name, p.color), side: 1 }).range(to));
  }
  return Decoration.set(out, true);
}

export const peersField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    for (const e of tr.effects) if (e.is(setPeers)) return peerDecorations(e.value, tr.state.doc.length);
    return tr.docChanged ? set.map(tr.changes) : set;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ---------------------------------------------------------------- who wrote it

export interface Authored {
  from: number;
  to: number;
  by: string | null;
  approvedBy?: string;
  color: string;
}

export const setAuthored = StateEffect.define<Authored[] | null>();

function authoredDecorations(spans: Authored[], length: number): DecorationSet {
  const out: Range<Decoration>[] = [];
  for (const s of spans) {
    const from = Math.min(s.from, length);
    const to = Math.min(s.to, length);
    if (to <= from) continue;
    const tip = s.by ? `Written by @${s.by}${s.approvedBy ? ` · approved by @${s.approvedBy}` : ""}` : "Edited outside redline";
    out.push(
      Decoration.mark({
        class: s.by ? "cm-authored" : "cm-authored is-unknown",
        attributes: { style: `--author: ${s.color}`, "data-tip": tip },
      }).range(from, to),
    );
  }
  return Decoration.set(out, true);
}

export const authoredField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    for (const e of tr.effects) if (e.is(setAuthored)) return e.value ? authoredDecorations(e.value, tr.state.doc.length) : Decoration.none;
    return tr.docChanged ? set.map(tr.changes) : set;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export const presenceExtensions = [peersField, authoredField];
