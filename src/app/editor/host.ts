import type { EditorView } from "@codemirror/view";
import type { TableOp, TexTableOp } from "../../core/index.ts";

export type TableAction = TableOp | { op: "raw" } | { op: "format" };

/**
 * Callbacks the editor's widgets call into the page. The controller fills these in; the
 * widgets only know this object, so they stay plain DOM.
 */
export interface WidgetHost {
  suggesting(): boolean;
  author(): string;
  openThread(id: number): void;
  toggleFold(view: EditorView, pos: number): void;
  toggleTask(view: EditorView, pos: number): void;
  tableAction(view: EditorView, table: number, action: TableAction): void;
  tableCell(view: EditorView, table: number, row: number, col: number, text: string): void;
  /** A LaTeX table, found by where its lines start: set a cell's LaTeX. */
  texTableCell(view: EditorView, at: number, row: number, col: number, text: string): void;
  /** A LaTeX table: change rows or columns, or open its source. */
  texTableAction(view: EditorView, at: number, action: TexTableOp | { op: "source" }): void;
  openBudget(): void;
  /** The open document's path, for resolving the files it includes. */
  docPath(): string | null;
  /** Open another file (an `\input` file of a LaTeX project) in place of this one. */
  openFile(path: string): void;
}

export const widgetHost: WidgetHost = {
  suggesting: () => false,
  author: () => "human",
  openThread: () => {},
  toggleFold: () => {},
  toggleTask: () => {},
  tableAction: () => {},
  tableCell: () => {},
  texTableCell: () => {},
  texTableAction: () => {},
  openBudget: () => {},
  docPath: () => null,
  openFile: () => {},
};

/** The cell to select when a table widget is next drawn (after an edit redraws it). */
export let pendingTableFocus: { table: number; row: number; col: number; edit: boolean } | null = null;
export function setPendingTableFocus(v: { table: number; row: number; col: number; edit: boolean } | null) {
  pendingTableFocus = v;
}
