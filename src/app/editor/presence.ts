/**
 * Other people in a shared document: their cursor and selection, drawn in the editors, and
 * who wrote each stretch of the text (the "Who wrote it" view). Both are decorations the
 * controller sets from what the server sends; they follow local edits until the next update.
 */
import { StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { diffEdits, mapPos, type TextEdit } from "../../core/index.ts";

export interface Peer {
  id: string;
  name: string;
  color: string;
  from: number;
  to: number;
  /** Counted in a version not seen here yet: keep the caret where edits since moved it. */
  stale?: boolean;
}

/** Where a collaborator's page says their cursor is: counted in the text of the saved version it had. */
export interface PeerReport {
  id: string;
  name: string;
  color: string;
  from: number;
  to: number;
  version?: string;
}

/**
 * Places reports in the text shown here. Each is counted in a saved version; the edits since
 * (the writer's own next words, someone's accept, what is typed here and not saved yet) carry
 * it along, so a caret keeps up with its writer instead of waiting for the next report. A
 * version whose text has not arrived here yet keeps the caret where it is.
 */
export function placePeers(reports: readonly PeerReport[], textOf: (version: string) => string | undefined, saved: string, shown: string): Peer[] {
  const diffs = new Map<string, TextEdit[]>();
  return reports.map(({ version, ...r }) => {
    const base = version ? textOf(version) : saved;
    if (base === undefined) return { ...r, stale: true };
    let edits = diffs.get(version ?? "");
    if (!edits) diffs.set(version ?? "", (edits = base === shown ? [] : diffEdits(base, shown)));
    return { ...r, from: mapPos(r.from, edits), to: mapPos(r.to, edits) };
  });
}

/** How long a collaborator's name stays beside their caret after they type or move it. */
export const NAME_MS = 2000;

/** Where the others are now; `at` is when it arrived (names show for a while after a move). */
export const setPeers = StateEffect.define<{ peers: Peer[]; at: number }>();
/** Someone's edit arrived: they are typing, so their name shows. */
export const peerWrote = StateEffect.define<{ name: string; at: number }>();
/** Time passed: names whose moment is over fade back to showing on hover. */
const tickPeers = StateEffect.define<number>();

class Caret extends WidgetType {
  constructor(
    readonly name: string,
    readonly color: string,
    /** Moved a moment ago: the name shows. */
    readonly active: boolean,
  ) {
    super();
  }
  eq(o: Caret) {
    return o.name === this.name && o.color === this.color && o.active === this.active;
  }
  toDOM() {
    const el = document.createElement("span");
    el.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.className = "cm-peer-name";
    el.append(label);
    this.updateDOM(el);
    return el;
  }
  // the same element, so the name fades out instead of vanishing
  updateDOM(el: HTMLElement) {
    el.className = this.active ? "cm-peer-caret is-active" : "cm-peer-caret";
    el.style.setProperty("--peer", this.color);
    el.setAttribute("data-tip", this.name);
    el.firstChild!.textContent = this.name;
    return true;
  }
  ignoreEvent() {
    return true;
  }
}

interface ShownPeer extends Peer {
  /** When it last moved by itself (not because text before it changed). */
  movedAt: number;
}

export interface PeersState {
  peers: ShownPeer[];
  /** The time the decorations were drawn for. */
  now: number;
  deco: DecorationSet;
}

export const peerActive = (p: ShownPeer, now: number) => now - p.movedAt < NAME_MS;

function peerDecorations(peers: ShownPeer[], now: number, length: number): DecorationSet {
  const out: Range<Decoration>[] = [];
  for (const p of peers) {
    const from = Math.min(p.from, length);
    const to = Math.min(Math.max(p.to, from), length);
    if (to > from) out.push(Decoration.mark({ class: "cm-peer-sel", attributes: { style: `--peer: ${p.color}` } }).range(from, to));
    out.push(Decoration.widget({ widget: new Caret(p.name, p.color, peerActive(p, now)), side: 1 }).range(to));
  }
  return Decoration.set(out, true);
}

export const peersField = StateField.define<PeersState>({
  create: () => ({ peers: [], now: 0, deco: Decoration.none }),
  update(value, tr) {
    let { peers, now } = value;
    // follow edits here the way each page's own selection does, so only a real move counts
    if (tr.docChanged && peers.length) peers = peers.map((p) => ({ ...p, from: tr.changes.mapPos(p.from, -1), to: tr.changes.mapPos(p.to, -1) }));
    let redraw = false;
    for (const e of tr.effects) {
      if (e.is(setPeers)) {
        now = e.value.at;
        const before = new Map(peers.map((p) => [p.id, p]));
        peers = e.value.peers.map((p) => {
          const b = before.get(p.id);
          if (b && p.stale) return { ...p, from: b.from, to: b.to, movedAt: b.movedAt };
          return { ...p, movedAt: !b || b.from !== p.from || b.to !== p.to ? now : b.movedAt };
        });
        redraw = true;
      } else if (e.is(peerWrote)) {
        const { name, at } = e.value;
        if (!peers.some((p) => p.name.toLowerCase() === name.toLowerCase())) continue;
        now = at;
        peers = peers.map((p) => (p.name.toLowerCase() === name.toLowerCase() ? { ...p, movedAt: at } : p));
        redraw = true;
      } else if (e.is(tickPeers)) {
        now = e.value;
        redraw = true;
      }
    }
    if (redraw) return { peers, now, deco: peerDecorations(peers, now, tr.state.doc.length) };
    return tr.docChanged ? { peers, now, deco: value.deco.map(tr.changes) } : value;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

/** Fades each name once its moment is over. */
const peerFade = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | null = null;
    constructor(readonly view: EditorView) {
      this.schedule();
    }
    update(u: ViewUpdate) {
      if (u.state.field(peersField) !== u.startState.field(peersField)) this.schedule();
    }
    schedule() {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      const { peers, now } = this.view.state.field(peersField);
      const ends = peers.filter((p) => peerActive(p, now)).map((p) => p.movedAt + NAME_MS);
      if (!ends.length) return;
      this.timer = setTimeout(() => this.view.dispatch({ effects: tickPeers.of(Math.max(Date.now(), Math.min(...ends))) }), Math.max(0, Math.min(...ends) - Date.now()));
    }
    destroy() {
      if (this.timer) clearTimeout(this.timer);
    }
  },
);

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

export const presenceExtensions = [peersField, peerFade, authoredField];
