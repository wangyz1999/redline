/**
 * Blocks the live preview draws as a card or a widget (the LaTeX preamble, a comment run,
 * front matter, a table) that the person opened to edit as source.
 *
 * One block is open at a time, and it closes by itself: when the cursor leaves it, or when
 * a click lands outside it. Opening puts the cursor at the block's start, so the person can
 * type straight away. Ranges are mapped through edits, so an open block stays open while
 * text above it changes.
 */
import { StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { ViewPlugin, type EditorView } from "@codemirror/view";

export interface OpenBlock {
  /** What the block is: "preamble", "comments", "frontmatter", "textable", "mdtable", ... */
  kind: string;
  from: number;
  to: number;
}

export const openBlock = StateEffect.define<OpenBlock>();
export const closeBlocks = StateEffect.define<null>();

export const openBlocksField = StateField.define<readonly OpenBlock[]>({
  create: () => [],
  update(value, tr) {
    let next = value;
    if (tr.docChanged && next.length) {
      next = next.map((b) => ({ ...b, from: tr.changes.mapPos(b.from, -1), to: tr.changes.mapPos(b.to, 1) }));
    }
    let opened = false;
    for (const e of tr.effects) {
      if (e.is(openBlock)) {
        next = [e.value];
        opened = true;
      } else if (e.is(closeBlocks)) next = [];
    }
    if (!opened && next.length && tr.selection) {
      const head = tr.selection.main.head;
      const kept = next.filter((b) => head >= b.from && head <= b.to);
      if (kept.length !== next.length) next = kept;
    }
    return next;
  },
});

/** Whether a block of `kind` overlapping [from, to] is open. */
export function isOpen(state: EditorState, kind: string, from: number, to: number): boolean {
  const list = state.field(openBlocksField, false);
  return !!list?.some((b) => b.kind === kind && b.from <= to && b.to >= from);
}

/** Open the block of `kind` that starts at `from` and is `length` long, the cursor at its start. */
export function openAt(view: EditorView, kind: string, from: number, length: number) {
  const pos = Math.min(from, view.state.doc.length);
  view.dispatch({
    effects: openBlock.of({ kind, from: pos, to: Math.min(view.state.doc.length, pos + length) }),
    selection: { anchor: pos },
  });
  view.focus();
}

/** A click outside the open block closes it (also on widgets that keep the cursor where it is). */
const closer = ViewPlugin.fromClass(
  class {
    constructor(readonly view: EditorView) {
      view.dom.addEventListener("mousedown", this.down, true);
    }
    down = (e: MouseEvent) => {
      const list = this.view.state.field(openBlocksField, false);
      if (!list?.length) return;
      const pos = this.view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
      if (list.some((b) => pos >= b.from && pos <= b.to)) return;
      this.view.dispatch({ effects: closeBlocks.of(null) });
    };
    destroy() {
      this.view.dom.removeEventListener("mousedown", this.down, true);
    }
  },
);

export const openBlocks: Extension = [openBlocksField, closer];
