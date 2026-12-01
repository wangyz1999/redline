/**
 * A pipe table drawn as a real table inside the document. Click a cell to select it, then
 * use the bar above the table (rows, columns, alignment) or the keyboard: Enter or
 * double-click edits the cell's markdown in place, Tab / Shift+Tab move on, arrows move the
 * selection, Escape leaves. Edits go back to the source through the widget host, which
 * routes them through suggesting mode when it is on.
 */
import { EditorView, WidgetType } from "@codemirror/view";
import { cellRange, type Change, type FoundTable } from "../../core/index.ts";
import { renderCell } from "../lib/inline.ts";
import { I, svg } from "../lib/icons.tsx";
import { pendingTableFocus, setPendingTableFocus, widgetHost, type TableAction } from "./host.ts";

interface Sel {
  row: number;
  col: number;
}

export class TableWidget extends WidgetType {
  constructor(
    readonly found: FoundTable,
    readonly index: number,
    readonly src: string,
    readonly changes: Change[],
    readonly readOnly: boolean,
    readonly key: string,
  ) {
    super();
  }

  eq(o: TableWidget) {
    return o.key === this.key && o.index === this.index && o.readOnly === this.readOnly;
  }

  get estimatedHeight() {
    return (this.found.table.rows.length + 1) * 38 + 24;
  }

  ignoreEvent() {
    return true;
  }

  private cellText(row: number, col: number): { from: number; to: number; text: string } | null {
    const r = cellRange(this.found, this.src, row, col);
    return r ? { ...r, text: this.src.slice(r.from, r.to) } : null;
  }

  private rowChange(row: number): Change | undefined {
    const line = this.found.lines[row + 2];
    if (!line) return undefined;
    return this.changes.find(
      (c) =>
        ((c.kind === "insert" && /^\n/.test(c.newText)) || (c.kind === "delete" && /^\n/.test(c.oldText))) &&
        c.start < line.from &&
        c.bodyEnd > line.from,
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const { table, locked } = this.found;
    const cols = table.header.length;
    const root = document.createElement("div");
    root.className = "cm-lp-table";
    root.dataset.table = String(this.index);
    root.tabIndex = this.readOnly ? -1 : 0;
    root.setAttribute("role", "group");
    root.setAttribute("aria-label", `Table, ${table.rows.length} rows, ${cols} columns`);

    let sel: Sel | null = null;
    let editing: HTMLInputElement | null = null;

    // ---- the table itself
    const scroll = document.createElement("div");
    scroll.className = "cm-lp-table-scroll";
    const el = document.createElement("table");
    const thead = el.createTHead();
    const tbody = el.createTBody();
    const cellEls: HTMLElement[][] = [];
    const fill = (cell: HTMLElement, row: number, col: number) => {
      const r = this.cellText(row, col);
      const idAt = (local: number) => this.changes.find((c) => r && c.start === r.from + local)?.id;
      cell.innerHTML = r && r.text ? renderCell(r.text, idAt) : "";
      cell.classList.toggle("is-empty", !r || !r.text.trim());
    };
    const addRow = (section: HTMLTableSectionElement, row: number) => {
      const tr = section.insertRow();
      tr.dataset.row = String(row);
      const ch = row >= 0 ? this.rowChange(row) : undefined;
      if (ch) {
        tr.classList.add(ch.kind === "insert" ? "is-ins" : "is-del");
        tr.dataset.changeId = String(ch.id);
      }
      const cells: HTMLElement[] = [];
      for (let col = 0; col < cols; col++) {
        const cell = document.createElement(row < 0 ? "th" : "td");
        cell.dataset.row = String(row);
        cell.dataset.col = String(col);
        const a = table.align[col];
        if (a) cell.style.textAlign = a;
        fill(cell, row, col);
        tr.append(cell);
        cells.push(cell);
      }
      cellEls.push(cells);
    };
    addRow(thead, -1);
    table.rows.forEach((_, k) => addRow(tbody, k));
    scroll.append(el);

    const cellAt = (s: Sel) => cellEls[s.row + 1]?.[s.col];

    // ---- the bar
    const bar = document.createElement("div");
    bar.className = "cm-lp-table-bar";
    const suggesting = () => widgetHost.suggesting();
    type Btn = { icon: string; label: string; run: () => void; enabled: () => string | null };
    const needSel = () => (sel ? null : "Select a cell first");
    const structural = (colOp = false) => () =>
      needSel() ?? (locked ? "Accept or reject the suggested rows first" : colOp && suggesting() ? "Column changes apply in Editing mode only" : null);
    const act = (a: TableAction, focus?: Sel) => {
      if (focus) setPendingTableFocus({ table: this.index, ...focus, edit: false });
      widgetHost.tableAction(view, this.index, a);
    };
    const groups: (Btn | "|")[] = [
      {
        icon: svg(I.up) + "<b>+</b>",
        label: "Insert row above",
        run: () => act({ op: "insertRow", at: Math.max(0, sel!.row) }, { row: Math.max(0, sel!.row), col: sel!.col }),
        enabled: structural(),
      },
      {
        icon: svg(I.down) + "<b>+</b>",
        label: "Insert row below",
        run: () => act({ op: "insertRow", at: sel!.row + 1 }, { row: sel!.row + 1, col: sel!.col }),
        enabled: structural(),
      },
      {
        icon: svg(I.trash),
        label: "Delete row",
        run: () => act({ op: "deleteRow", at: sel!.row }),
        enabled: () => structural()() ?? (sel!.row < 0 ? "The header row cannot be deleted" : table.rows.length <= 1 ? "A table needs one row" : null),
      },
      {
        icon: svg(I.chevronUp),
        label: "Move row up",
        run: () => act({ op: "moveRow", from: sel!.row, to: sel!.row - 1 }, { row: sel!.row - 1, col: sel!.col }),
        enabled: () => structural(true)() ?? (sel!.row <= 0 ? "Already at the top" : null),
      },
      {
        icon: svg(I.chevronDown),
        label: "Move row down",
        run: () => act({ op: "moveRow", from: sel!.row, to: sel!.row + 1 }, { row: sel!.row + 1, col: sel!.col }),
        enabled: () => structural(true)() ?? (sel!.row < 0 || sel!.row >= table.rows.length - 1 ? "Already at the bottom" : null),
      },
      "|",
      {
        icon: svg(I.left) + "<b>+</b>",
        label: "Insert column left",
        run: () => act({ op: "insertCol", at: sel!.col }, { row: sel!.row, col: sel!.col }),
        enabled: structural(true),
      },
      {
        icon: svg(I.right) + "<b>+</b>",
        label: "Insert column right",
        run: () => act({ op: "insertCol", at: sel!.col + 1 }, { row: sel!.row, col: sel!.col + 1 }),
        enabled: structural(true),
      },
      {
        icon: svg(I.trash),
        label: "Delete column",
        run: () => act({ op: "deleteCol", at: sel!.col }),
        enabled: () => structural(true)() ?? (cols <= 1 ? "A table needs one column" : null),
      },
      {
        icon: svg(I.left),
        label: "Move column left",
        run: () => act({ op: "moveCol", from: sel!.col, to: sel!.col - 1 }, { row: sel!.row, col: sel!.col - 1 }),
        enabled: () => structural(true)() ?? (sel!.col <= 0 ? "Already first" : null),
      },
      {
        icon: svg(I.right),
        label: "Move column right",
        run: () => act({ op: "moveCol", from: sel!.col, to: sel!.col + 1 }, { row: sel!.row, col: sel!.col + 1 }),
        enabled: () => structural(true)() ?? (sel!.col >= cols - 1 ? "Already last" : null),
      },
      "|",
      ...(["left", "center", "right"] as const).map(
        (a): Btn => ({
          icon: svg(a === "left" ? I.alignLeft : a === "center" ? I.alignCenter : I.alignRight),
          label: `Align column ${a}`,
          run: () => act({ op: "align", col: sel!.col, align: table.align[sel!.col] === a ? null : a }, sel!),
          enabled: structural(true),
        }),
      ),
      "|",
      { icon: svg(I.code), label: "Edit as markdown", run: () => widgetHost.tableAction(view, this.index, { op: "raw" }), enabled: () => null },
    ];
    const label = document.createElement("span");
    label.className = "cm-lp-table-label";
    label.textContent = `Table · ${table.rows.length} × ${cols}`;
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
        b.title = why ? `${spec.label}: ${why}` : spec.label;
        if (spec.label.startsWith("Align column") && sel) {
          const a = spec.label.split(" ").pop();
          b.classList.toggle("is-on", table.align[sel.col] === a);
        }
      }
    };

    // ---- selection and editing
    const select = (s: Sel | null) => {
      if (sel) cellAt(sel)?.classList.remove("is-sel");
      sel = s && cellAt(s) ? s : null;
      if (sel) {
        cellAt(sel)!.classList.add("is-sel");
        cellAt(sel)!.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      root.classList.toggle("has-sel", !!sel);
      refreshBar();
    };

    const move = (dr: number, dc: number, wrap = false) => {
      if (!sel) return select({ row: -1, col: 0 });
      let { row, col } = sel;
      col += dc;
      row += dr;
      if (wrap && col >= cols) {
        col = 0;
        row++;
      } else if (wrap && col < 0) {
        col = cols - 1;
        row--;
      }
      row = Math.max(-1, Math.min(table.rows.length - 1, row));
      col = Math.max(0, Math.min(cols - 1, col));
      select({ row, col });
    };

    const startEdit = (initial?: string) => {
      if (!sel || this.readOnly || editing) return;
      const cell = cellAt(sel)!;
      const r = this.cellText(sel.row, sel.col);
      const at = { ...sel };
      const before = r?.text ?? "";
      const input = document.createElement("input");
      input.className = "cm-lp-cell-input";
      input.size = 1;
      cell.style.width = `${cell.getBoundingClientRect().width}px`;
      input.value = initial !== undefined ? before + initial : before;
      input.setAttribute("aria-label", `Edit cell, row ${at.row + 2}, column ${at.col + 1}`);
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
          setPendingTableFocus(next ? { table: this.index, ...next } : { table: this.index, ...at, edit: false });
          widgetHost.tableCell(view, this.index, at.row, at.col, value);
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
          finish(true, { row: Math.min(at.row + 1, table.rows.length - 1), col: at.col, edit: false });
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(false);
        } else if (e.key === "Tab") {
          e.preventDefault();
          let { row, col } = at;
          col += e.shiftKey ? -1 : 1;
          if (col >= cols) {
            col = 0;
            row++;
          } else if (col < 0) {
            col = cols - 1;
            row--;
          }
          if (row >= table.rows.length || row < -1) finish(true);
          else finish(true, { row, col, edit: true });
        }
      });
      input.addEventListener("blur", () => finish(true));
    };

    root.addEventListener("mousedown", (e) => {
      const target = e.target as HTMLElement;
      if (target.closest(".cm-lp-cell-input") || target.closest(".cm-lp-table-bar") || target.closest(".cm-lp-table-add")) return;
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
      if (editing || this.readOnly) return;
      if (e.target !== root) return;
      const k = e.key;
      if (k === "Escape") {
        e.preventDefault();
        select(null);
        view.focus();
      } else if (k === "Enter" || k === "F2") {
        e.preventDefault();
        if (!sel) select({ row: -1, col: 0 });
        else startEdit();
      } else if (k === "Tab") {
        e.preventDefault();
        move(0, e.shiftKey ? -1 : 1, true);
      } else if (k.startsWith("Arrow")) {
        e.preventDefault();
        move(k === "ArrowUp" ? -1 : k === "ArrowDown" ? 1 : 0, k === "ArrowLeft" ? -1 : k === "ArrowRight" ? 1 : 0);
      } else if ((k === "Delete" || k === "Backspace") && sel) {
        e.preventDefault();
        const r = this.cellText(sel.row, sel.col);
        if (r?.text) {
          setPendingTableFocus({ table: this.index, ...sel, edit: false });
          widgetHost.tableCell(view, this.index, sel.row, sel.col, "");
        }
      } else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && sel) {
        e.preventDefault();
        startEdit(k);
      }
      e.stopPropagation();
    });
    root.addEventListener("focusout", (e) => {
      if (!root.contains(e.relatedTarget as Node)) {
        if (!editing) select(null);
      }
    });

    // ---- add row / column handles
    const addRowBtn = document.createElement("button");
    addRowBtn.type = "button";
    addRowBtn.className = "cm-lp-table-add is-row";
    addRowBtn.innerHTML = svg(I.plus);
    addRowBtn.setAttribute("aria-label", "Add a row");
    addRowBtn.title = locked ? "Accept or reject the suggested rows first" : "Add a row";
    addRowBtn.addEventListener("mousedown", (e) => e.preventDefault());
    addRowBtn.addEventListener("click", () => {
      if (locked) return;
      act({ op: "insertRow", at: table.rows.length }, { row: table.rows.length, col: 0 });
    });
    const addColBtn = document.createElement("button");
    addColBtn.type = "button";
    addColBtn.className = "cm-lp-table-add is-col";
    addColBtn.innerHTML = svg(I.plus);
    addColBtn.setAttribute("aria-label", "Add a column");
    addColBtn.addEventListener("mousedown", (e) => e.preventDefault());
    addColBtn.addEventListener("click", () => {
      if (locked || suggesting()) return;
      act({ op: "insertCol", at: cols }, { row: -1, col: cols });
    });
    const refreshAdd = () => {
      addColBtn.title = locked
        ? "Accept or reject the suggested rows first"
        : suggesting()
          ? "Column changes apply in Editing mode only"
          : "Add a column";
      addColBtn.setAttribute("aria-disabled", String(locked || suggesting()));
      addRowBtn.setAttribute("aria-disabled", String(locked));
    };
    root.addEventListener("mouseenter", () => {
      refreshAdd();
      refreshBar();
    });

    if (!this.readOnly) root.append(bar);
    const body = document.createElement("div");
    body.className = "cm-lp-table-body";
    body.append(scroll);
    if (!this.readOnly) body.append(addColBtn);
    root.append(body);
    if (!this.readOnly) root.append(addRowBtn);
    refreshBar();

    const pending = pendingTableFocus;
    if (pending && pending.table === this.index && !this.readOnly) {
      setPendingTableFocus(null);
      requestAnimationFrame(() => {
        if (!root.isConnected) return;
        root.focus({ preventScroll: true });
        select({ row: Math.min(pending.row, table.rows.length - 1), col: Math.min(pending.col, cols - 1) });
        if (pending.edit) startEdit();
      });
    }
    return root;
  }
}
