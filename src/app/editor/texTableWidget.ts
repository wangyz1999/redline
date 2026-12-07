/**
 * A LaTeX table (`tabular` and relatives) drawn as a grid you edit in place, the way the
 * markdown table widget works: click a cell to select it, Enter, F2, double-click or typing
 * edits the cell's LaTeX, Tab and arrows move, Escape leaves. The bar above the table adds,
 * deletes and moves rows and columns, and opens the LaTeX source.
 *
 * Edits go through the widget host to the controller, which finds the table again from the
 * widget's position, so a widget that outlived edits above it still edits the right table.
 * In Suggesting mode a cell edit becomes a suggestion inside the cell; rows and columns
 * change in Editing mode only.
 */
import { EditorView, WidgetType } from "@codemirror/view";
import { cellAt, type Change, type TexTable, type TexTableOp } from "../../core/index.ts";
import { I, svg } from "../lib/icons.tsx";
import { texCellHtml, type TexHtmlContext } from "../lib/texhtml.ts";
import { widgetHost } from "./host.ts";

interface Sel {
  row: number;
  col: number;
}

/** The cell to select when the table at `at` is next drawn (after an edit redraws it). */
let pendingFocus: { at: number; row: number; col: number; edit: boolean } | null = null;

export type TexTableAction = TexTableOp | { op: "source" };

export class TexTableWidget extends WidgetType {
  constructor(
    readonly table: TexTable,
    /** Where the replaced lines start in the document. */
    readonly at: number,
    readonly length: number,
    readonly changes: Change[],
    readonly ctx: TexHtmlContext,
    readonly readOnly: boolean,
    readonly key: string,
  ) {
    super();
  }

  eq(o: TexTableWidget) {
    return o.key === this.key && o.readOnly === this.readOnly && o.ctx.macrosKey === this.ctx.macrosKey;
  }

  get estimatedHeight() {
    return this.table.rows.length * 32 + 40;
  }

  ignoreEvent() {
    return true;
  }

  toDOM(view: EditorView): HTMLElement {
    const t = this.table;
    const cols = t.cols;
    const root = document.createElement("div");
    root.className = "cm-lp-table cm-lp-textable-editor";
    root.tabIndex = this.readOnly ? -1 : 0;
    root.setAttribute("role", "group");
    root.setAttribute("aria-label", `Table, ${t.rows.length} rows, ${cols} columns`);
    const here = () => {
      try {
        return view.posAtDOM(root);
      } catch {
        return this.at;
      }
    };

    let sel: Sel | null = null;
    let editing: HTMLInputElement | null = null;

    // ---- the grid
    const scroll = document.createElement("div");
    scroll.className = "cm-lp-table-scroll";
    const el = document.createElement("table");
    el.className = "cm-lp-textable";
    const body = el.createTBody();
    const cellEls: (HTMLElement | null)[][] = [];
    const fill = (cell: HTMLElement, row: number, col: number) => {
      const hit = cellAt(t.rows[row], col);
      const text = hit?.cell.text ?? "";
      const from = hit?.cell.from ?? 0;
      const idAt = (local: number) => this.changes.find((c) => c.start === from + local)?.id;
      cell.innerHTML = text ? texCellHtml(text, this.ctx, idAt) : "";
      cell.classList.toggle("is-empty", !text.trim());
    };
    t.rows.forEach((r, k) => {
      const tr = body.insertRow();
      tr.dataset.row = String(k);
      if (r.rulesBefore.length && k > 0) tr.classList.add("rule-above");
      if (k < t.headerRows) tr.classList.add("is-head");
      const line: (HTMLElement | null)[] = [];
      let col = 0;
      for (const c of r.cells) {
        const td = document.createElement(k < t.headerRows ? "th" : "td");
        td.dataset.row = String(k);
        td.dataset.col = String(col);
        if (c.span > 1) td.colSpan = c.span;
        td.style.textAlign = t.aligns[col] ?? "left";
        fill(td, k, col);
        tr.append(td);
        line.push(td);
        for (let s = 1; s < c.span; s++) line.push(null);
        col += c.span;
      }
      // a short row: empty cells to the table's width
      for (; col < cols; col++) {
        const td = document.createElement(k < t.headerRows ? "th" : "td");
        td.dataset.row = String(k);
        td.dataset.col = String(col);
        td.className = "is-empty";
        tr.append(td);
        line.push(td);
      }
      cellEls.push(line);
    });
    scroll.append(el);

    /** The element drawing (row, col): a spanned column's is its multicolumn's. */
    const cellAtSel = (s: Sel) => {
      const line = cellEls[s.row];
      if (!line) return null;
      for (let c = s.col; c >= 0; c--) if (line[c]) return line[c];
      return null;
    };
    /** Snap a column to the first column of the cell that covers it. */
    const snap = (s: Sel): Sel => {
      const r = t.rows[s.row];
      const hit = r && cellAt(r, s.col);
      if (!hit) return s;
      let c = 0;
      for (let k = 0; k < hit.index; k++) c += r.cells[k].span;
      return { row: s.row, col: c };
    };

    // ---- the bar
    const bar = document.createElement("div");
    bar.className = "cm-lp-table-bar";
    const suggesting = () => widgetHost.suggesting();
    type Btn = { icon: string; label: string; run: () => void; enabled: () => string | null };
    const act = (a: TexTableAction, focus?: Sel) => {
      if (focus) pendingFocus = { at: here(), ...focus, edit: false };
      widgetHost.texTableAction(view, here(), a);
    };
    const needSel = () => (sel ? null : "Select a cell first");
    const structural = () => needSel() ?? (suggesting() ? "Rows and columns change in Editing mode" : null);
    const groups: (Btn | "|")[] = [
      { icon: svg(I.up) + "<b>+</b>", label: "Insert row above", run: () => act({ op: "insertRow", at: sel!.row }, { ...sel! }), enabled: structural },
      { icon: svg(I.down) + "<b>+</b>", label: "Insert row below", run: () => act({ op: "insertRow", at: sel!.row + 1 }, { row: sel!.row + 1, col: sel!.col }), enabled: structural },
      { icon: svg(I.trash), label: "Delete row", run: () => act({ op: "deleteRow", at: sel!.row }), enabled: () => structural() ?? (t.rows.length <= 1 ? "A table needs one row" : null) },
      { icon: svg(I.chevronUp), label: "Move row up", run: () => act({ op: "moveRow", from: sel!.row, to: sel!.row - 1 }, { row: sel!.row - 1, col: sel!.col }), enabled: () => structural() ?? (sel!.row <= 0 ? "Already at the top" : null) },
      {
        icon: svg(I.chevronDown),
        label: "Move row down",
        run: () => act({ op: "moveRow", from: sel!.row, to: sel!.row + 1 }, { row: sel!.row + 1, col: sel!.col }),
        enabled: () => structural() ?? (sel!.row >= t.rows.length - 1 ? "Already at the bottom" : null),
      },
      "|",
      { icon: svg(I.left) + "<b>+</b>", label: "Insert column left", run: () => act({ op: "insertCol", at: sel!.col }, { ...sel! }), enabled: structural },
      { icon: svg(I.right) + "<b>+</b>", label: "Insert column right", run: () => act({ op: "insertCol", at: sel!.col + 1 }, { row: sel!.row, col: sel!.col + 1 }), enabled: structural },
      { icon: svg(I.trash), label: "Delete column", run: () => act({ op: "deleteCol", at: sel!.col }), enabled: () => structural() ?? (cols <= 1 ? "A table needs one column" : null) },
      {
        icon: svg(I.chevronLeft),
        label: "Move column left",
        run: () => act({ op: "moveCol", from: sel!.col, to: sel!.col - 1 }, { row: sel!.row, col: sel!.col - 1 }),
        enabled: () => structural() ?? (sel!.col <= 0 ? "Already at the left" : null),
      },
      {
        icon: svg(I.chevronRight),
        label: "Move column right",
        run: () => act({ op: "moveCol", from: sel!.col, to: sel!.col + 1 }, { row: sel!.row, col: sel!.col + 1 }),
        enabled: () => structural() ?? (sel!.col >= cols - 1 ? "Already at the right" : null),
      },
      "|",
      { icon: svg(I.code), label: "Edit the LaTeX", run: () => act({ op: "source" }), enabled: () => null },
    ];
    const label = document.createElement("span");
    label.className = "cm-lp-table-label";
    label.textContent = `${t.rows.length} × ${cols}`;
    bar.append(label);
    const buttons: { b: HTMLButtonElement; spec: Btn }[] = [];
    for (const g of groups) {
      if (g === "|") {
        const s = document.createElement("span");
        s.className = "cm-lp-table-sep";
        bar.append(s);
        continue;
      }
      const b = document.createElement("button");
      b.type = "button";
      b.className = "cm-lp-table-btn";
      b.innerHTML = g.icon;
      b.setAttribute("aria-label", g.label);
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", (e) => {
        e.preventDefault();
        if (g.enabled()) return;
        g.run();
      });
      bar.append(b);
      buttons.push({ b, spec: g });
    }
    const refreshBar = () => {
      for (const { b, spec } of buttons) {
        const why = spec.enabled();
        b.setAttribute("aria-disabled", String(!!why));
        b.dataset.tip = why ? `${spec.label}: ${why}` : spec.label;
      }
    };

    // ---- selection and editing
    const select = (s: Sel | null) => {
      if (sel) cellAtSel(sel)?.classList.remove("is-sel");
      sel = s && cellAtSel(s) ? snap(s) : null;
      if (sel) {
        const c = cellAtSel(sel)!;
        c.classList.add("is-sel");
        c.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      root.classList.toggle("has-sel", !!sel);
      refreshBar();
    };

    const spanOf = (s: Sel) => cellAt(t.rows[s.row], s.col)?.cell.span ?? 1;
    const move = (dr: number, dc: number, wrap = false) => {
      if (!sel) return select({ row: 0, col: 0 });
      let { row, col } = sel;
      col += dc > 0 ? spanOf(sel) : dc;
      row += dr;
      if (wrap && col >= cols) {
        col = 0;
        row++;
      } else if (wrap && col < 0) {
        col = cols - 1;
        row--;
      }
      row = Math.max(0, Math.min(t.rows.length - 1, row));
      col = Math.max(0, Math.min(cols - 1, col));
      select({ row, col });
    };

    const startEdit = (initial?: string) => {
      if (!sel || this.readOnly || editing) return;
      const cell = cellAtSel(sel)!;
      const at = { ...sel };
      const before = cellAt(t.rows[at.row], at.col)?.cell.text ?? "";
      const input = document.createElement("input");
      input.className = "cm-lp-cell-input";
      input.size = 1;
      cell.style.width = `${cell.getBoundingClientRect().width}px`;
      input.value = initial !== undefined ? before + initial : before;
      input.setAttribute("aria-label", `Edit cell, row ${at.row + 1}, column ${at.col + 1}`);
      input.spellcheck = true;
      cell.classList.add("is-editing");
      cell.replaceChildren(input);
      editing = input;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      let done = false;
      const finish = (commit: boolean, next?: Sel & { edit: boolean }) => {
        if (done) return;
        done = true;
        editing = null;
        cell.classList.remove("is-editing");
        cell.style.width = "";
        const value = input.value;
        if (commit && value !== before) {
          pendingFocus = next ? { at: here(), ...next } : { at: here(), ...at, edit: false };
          widgetHost.texTableCell(view, here(), at.row, at.col, value);
        } else {
          fill(cell, at.row, at.col);
          if (next) {
            select(next);
            if (next.edit) startEdit();
            else root.focus();
          } else root.focus();
        }
      };
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true, { row: Math.min(at.row + 1, t.rows.length - 1), col: at.col, edit: false });
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(false);
        } else if (e.key === "Tab") {
          e.preventDefault();
          let { row, col } = at;
          col += e.shiftKey ? -1 : spanOf(at);
          if (col >= cols) {
            col = 0;
            row++;
          } else if (col < 0) {
            col = cols - 1;
            row--;
          }
          if (row >= t.rows.length || row < 0) finish(true);
          else finish(true, { ...snap({ row, col }), edit: true });
        }
      });
      input.addEventListener("blur", () => finish(true));
    };

    root.addEventListener("mousedown", (e) => {
      const target = e.target as HTMLElement;
      if (target.closest(".cm-lp-cell-input") || target.closest(".cm-lp-table-bar")) return;
      const cell = target.closest("th, td") as HTMLElement | null;
      if (!cell || this.readOnly) return;
      if (target.closest("a") && (e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      root.focus({ preventScroll: true });
      select({ row: Number(cell.dataset.row), col: Number(cell.dataset.col) });
    });
    root.addEventListener("dblclick", (e) => {
      if ((e.target as HTMLElement).closest("th, td") && sel) startEdit();
    });
    root.addEventListener("keydown", (e) => {
      if (editing || this.readOnly || e.target !== root) return;
      const k = e.key;
      if (k === "Escape") {
        e.preventDefault();
        select(null);
        view.focus();
      } else if (k === "Enter" || k === "F2") {
        e.preventDefault();
        if (!sel) select({ row: 0, col: 0 });
        else startEdit();
      } else if (k === "Tab") {
        e.preventDefault();
        move(0, e.shiftKey ? -1 : 1, true);
      } else if (k.startsWith("Arrow")) {
        e.preventDefault();
        move(k === "ArrowUp" ? -1 : k === "ArrowDown" ? 1 : 0, k === "ArrowLeft" ? -1 : k === "ArrowRight" ? 1 : 0);
      } else if ((k === "Delete" || k === "Backspace") && sel) {
        e.preventDefault();
        if (cellAt(t.rows[sel.row], sel.col)?.cell.text) {
          pendingFocus = { at: here(), ...sel, edit: false };
          widgetHost.texTableCell(view, here(), sel.row, sel.col, "");
        }
      } else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && sel) {
        e.preventDefault();
        startEdit(k);
      } else return;
      e.stopPropagation();
    });
    root.addEventListener("focusout", (e) => {
      if (!root.contains(e.relatedTarget as Node) && !editing) select(null);
    });

    if (!this.readOnly) root.append(bar);
    const wrap = document.createElement("div");
    wrap.className = "cm-lp-table-body";
    wrap.append(scroll);
    root.append(wrap);
    refreshBar();

    const pending = pendingFocus;
    if (pending && pending.at === this.at && !this.readOnly) {
      pendingFocus = null;
      requestAnimationFrame(() => {
        if (!root.isConnected) return;
        root.focus({ preventScroll: true });
        select({ row: Math.min(pending.row, t.rows.length - 1), col: Math.min(pending.col, cols - 1) });
        if (pending.edit) startEdit();
      });
    }
    return root;
  }
}
