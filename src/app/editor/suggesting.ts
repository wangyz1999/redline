/**
 * How edits reach the text: Suggesting mode turns every user edit into CriticMarkup through
 * core `suggestEdit`; in Editing mode, edits are kept from cutting into the hidden markup
 * delimiters (which would leave broken markup behind). Remote updates, page actions and
 * the mirror between the two editors carry `bypass` and are left alone.
 */
import { Annotation, EditorSelection, EditorState, Transaction, type TransactionSpec } from "@codemirror/state";
import type { Command, EditorView } from "@codemirror/view";
import { suggestEdit, type Change } from "../../core/index.ts";
import type { SaveReason } from "../lib/api.ts";
import { minimalChanges } from "../lib/textdiff.ts";
import { criticField } from "./critic.ts";
import { docLang } from "./langFacet.ts";

/** Leave this transaction as it is (page actions, remote updates, mirroring). */
export const bypass = Annotation.define<boolean>();
/** Why the page made this change; saved as the history reason. */
export const reasonAnn = Annotation.define<SaveReason>();
/** A change that came from disk. */
export const remoteAnn = Annotation.define<boolean>();
/** A change mirrored from the other editor. */
export const syncAnn = Annotation.define<boolean>();

export interface SuggestHost {
  suggesting(): boolean;
  author(): string;
  /** Typing is off: this page may only view or comment (a shared document's role). */
  locked?(): boolean;
}

const userEdit = (tr: Transaction) =>
  tr.docChanged &&
  !tr.annotation(bypass) &&
  !tr.annotation(syncAnn) &&
  !tr.annotation(remoteAnn) &&
  !tr.isUserEvent("undo") &&
  !tr.isUserEvent("redo") &&
  (tr.isUserEvent("input") || tr.isUserEvent("delete") || tr.isUserEvent("move"));

function carry(tr: Transaction): Pick<TransactionSpec, "annotations" | "effects"> {
  const reason = tr.annotation(reasonAnn);
  const userEvent = tr.annotation(Transaction.userEvent);
  return {
    annotations: [bypass.of(true), ...(reason ? [reasonAnn.of(reason)] : []), ...(userEvent ? [Transaction.userEvent.of(userEvent)] : [])],
    effects: tr.effects,
  };
}

export function suggestingFilter(host: SuggestHost) {
  return EditorState.transactionFilter.of((tr) => {
    if (host.locked?.() && userEdit(tr)) return [];
    if (!host.suggesting() || !userEdit(tr)) return tr;
    const src = tr.startState.doc.toString();
    const edits: { from: number; to: number; insert: string }[] = [];
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => edits.push({ from: fromA, to: toA, insert: inserted.toString() }));
    const direction = tr.isUserEvent("delete.forward") ? "forward" : "backward";
    let text = src;
    let cursor = tr.newSelection.main.head;
    for (let k = edits.length - 1; k >= 0; k--) {
      const e = edits[k];
      const r = suggestEdit(text, e.from, e.to, e.insert, { author: host.author(), direction, lang: tr.startState.facet(docLang) });
      text = r.text;
      cursor = r.cursor;
    }
    const spec: TransactionSpec = {
      changes: minimalChanges(src, text),
      selection: EditorSelection.cursor(Math.min(cursor, text.length)),
      scrollIntoView: true,
      ...carry(tr),
    };
    return spec;
  });
}

/** The hidden parts of a change: delimiters, the `~>` of a replacement, its notes. */
export function hiddenParts(c: Change): [number, number][] {
  if (c.kind === "comment") return [[c.start, c.end]];
  const out: [number, number][] = [[c.start, c.start + 3]];
  if (c.kind === "replace") {
    const sep = c.start + 3 + c.oldText.length;
    out.push([sep, sep + 2]);
  }
  out.push([c.bodyEnd - 3, c.bodyEnd]);
  if (c.end > c.bodyEnd) out.push([c.bodyEnd, c.end]);
  return out;
}

/** In Editing mode, keep edits out of the hidden delimiters of changes they only partly cover. */
export function protectMarkup(host: SuggestHost) {
  return EditorState.transactionFilter.of((tr) => {
    if (host.suggesting() || !userEdit(tr)) return tr;
    const { changes } = tr.startState.field(criticField).parsed;
    if (!changes.length) return tr;
    let touched = false;
    const out: { from: number; to: number; insert: string }[] = [];
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      const insert = inserted.toString();
      if (toA === fromA) {
        out.push({ from: fromA, to: toA, insert });
        return;
      }
      // cut the hidden parts of partly covered changes out of [fromA, toA)
      let pieces: [number, number][] = [[fromA, toA]];
      for (const c of changes) {
        if (c.end <= fromA || c.start >= toA) continue;
        if (fromA <= c.start && toA >= c.end) continue;
        for (const [a, b] of hiddenParts(c)) {
          const next: [number, number][] = [];
          for (const [x, y] of pieces) {
            if (b <= x || a >= y) next.push([x, y]);
            else {
              if (a > x) next.push([x, a]);
              if (b < y) next.push([b, y]);
              touched = true;
            }
          }
          pieces = next;
        }
      }
      if (!pieces.length) {
        if (insert) out.push({ from: fromA, to: fromA, insert });
        return;
      }
      pieces.forEach(([x, y], k) => out.push({ from: x, to: y, insert: k === 0 ? insert : "" }));
    });
    if (!touched) return tr;
    const first = out[0];
    return {
      changes: out,
      selection: EditorSelection.cursor(first ? first.from + first.insert.length : tr.startState.selection.main.head),
      scrollIntoView: true,
      ...carry(tr),
    };
  });
}

/** The hidden range (delimiter or comment chip) ending at / starting at a position. */
function hiddenAt(changes: Change[], pos: number, side: -1 | 1): [number, number] | null {
  for (const c of changes) {
    if (c.end < pos - 1 && side < 0) continue;
    if (c.start > pos + 1 && side > 0) break;
    for (const [a, b] of hiddenParts(c)) {
      if (side < 0 && b === pos && a < b) return [a, b];
      if (side > 0 && a === pos && a < b) return [a, b];
    }
  }
  return null;
}

/**
 * Backspace / Delete next to hidden markup: step over the delimiters (and comment chips)
 * and delete the visible character beyond them, as a reader would expect.
 */
export function deleteAcrossMarkup(forward: boolean): Command {
  return (view: EditorView) => {
    const st = view.state;
    if (st.readOnly) return false;
    const sel = st.selection.main;
    if (!sel.empty) return false;
    const { changes } = st.field(criticField).parsed;
    let p = sel.head;
    let moved = false;
    for (let guard = 0; guard < 20; guard++) {
      const h = hiddenAt(changes, p, forward ? 1 : -1);
      if (!h) break;
      p = forward ? h[1] : h[0];
      moved = true;
    }
    if (!moved) return false;
    const text = st.doc;
    if (forward ? p >= text.length : p <= 0) return true;
    let from = forward ? p : p - 1;
    let to = forward ? p + 1 : p;
    const code = text.sliceString(from, to).charCodeAt(0);
    if (!forward && code >= 0xdc00 && code <= 0xdfff && from > 0) from--;
    if (forward && code >= 0xd800 && code <= 0xdbff) to++;
    view.dispatch({
      changes: { from, to },
      selection: { anchor: from },
      userEvent: forward ? "delete.forward" : "delete.backward",
      scrollIntoView: true,
    });
    return true;
  };
}
