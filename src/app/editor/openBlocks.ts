/**
 * Blocks the live preview draws as a card or a widget (the LaTeX preamble, a comment run,
 * front matter, a table, a folded run of commands) that show their source while open.
 *
 * A block is open when the person opened it (one at a time, the cursor at its start) or while
 * the cursor is inside it. It closes by itself: when the cursor leaves it, or when a click
 * lands outside it (see `closeOnOutsideClick` in livePreview.ts). A block closed that way
 * while the cursor is still inside stays closed until the selection moves. Ranges are mapped
 * through edits, so an open block stays open while text above it changes.
 */
import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export interface OpenBlock {
  /** What the block is: "preamble", "comments", "frontmatter", "textable", "mdtable", ... */
  kind: string;
  from: number;
  to: number;
}

interface Blocks {
  opened: readonly OpenBlock[];
  dismissed: readonly OpenBlock[];
}

export const openBlock = StateEffect.define<OpenBlock>();
/** Close these blocks, and keep them closed while the selection stays where it is. */
export const dismissBlocks = StateEffect.define<readonly OpenBlock[]>();

const overlaps = (b: OpenBlock, kind: string, from: number, to: number) => b.kind === kind && b.from <= to && b.to >= from;
const same = (a: OpenBlock, b: OpenBlock) => a.kind === b.kind && a.from === b.from && a.to === b.to;

export const openBlocksField = StateField.define<Blocks>({
  create: () => ({ opened: [], dismissed: [] }),
  update(value, tr) {
    let { opened, dismissed } = value;
    if (tr.docChanged) {
      const map = (b: OpenBlock) => ({ ...b, from: tr.changes.mapPos(b.from, -1), to: tr.changes.mapPos(b.to, 1) });
      opened = opened.map(map);
      dismissed = dismissed.map(map);
    }
    const moved = !!tr.selection && !tr.newSelection.eq(tr.startState.selection);
    if (moved && dismissed.length) dismissed = [];
    let justOpened = false;
    for (const e of tr.effects) {
      if (e.is(openBlock)) {
        opened = [e.value];
        justOpened = true;
      } else if (e.is(dismissBlocks)) {
        opened = opened.filter((b) => !e.value.some((d) => same(b, d)));
        dismissed = [...dismissed, ...e.value];
      }
    }
    if (!justOpened && opened.length && tr.selection) {
      const head = tr.selection.main.head;
      const kept = opened.filter((b) => head >= b.from && head <= b.to);
      if (kept.length !== opened.length) opened = kept;
    }
    return opened === value.opened && dismissed === value.dismissed ? value : { opened, dismissed };
  },
});

/** Whether the person opened a block of `kind` overlapping [from, to]. */
export function isOpen(state: EditorState, kind: string, from: number, to: number): boolean {
  return !!state.field(openBlocksField, false)?.opened.some((b) => overlaps(b, kind, from, to));
}

/** Whether a block of `kind` overlapping [from, to] was closed by a click while the cursor stayed in it. */
export function isDismissed(state: EditorState, kind: string, from: number, to: number): boolean {
  return !!state.field(openBlocksField, false)?.dismissed.some((b) => overlaps(b, kind, from, to));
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

export const openBlocks = openBlocksField;
