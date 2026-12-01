/**
 * Live preview: the markdown source shown as a document, the way Typora or Obsidian do it.
 *
 * Markdown syntax is hidden except around the selection (heading marks while the cursor is
 * on the heading line, emphasis markers while the cursor touches the span), math and images
 * become widgets, tables become an editable table widget. CriticMarkup is never shown as
 * syntax: its delimiters are hidden and atomic (the cursor steps over them), insertions read
 * green, deletions struck red, and each comment thread collapses into one chip.
 *
 * Everything is computed in one state field from the syntax tree and the CriticMarkup
 * parse, since block widgets and hidden line breaks may only come from state.
 */
import { foldedRanges, syntaxTree } from "@codemirror/language";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { EditorState, RangeSet, StateEffect, StateField, type Range } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import { findTables, isSuggestion, readConfig } from "../../core/index.ts";
import { authorTone, threadOf } from "../lib/changes.ts";
import { fmt } from "../lib/util.ts";
import { criticField } from "./critic.ts";
import { widgetHost } from "./host.ts";
import { TableWidget } from "./tableWidget.ts";
import {
  BulletWidget,
  ChipWidget,
  CheckboxWidget,
  FenceWidget,
  FoldWidget,
  HrWidget,
  ImageWidget,
  LabelWidget,
  MathWidget,
  PilcrowWidget,
  SettingsWidget,
} from "./widgets.ts";

/** Show one table (by its 1-based start line) as raw markdown, or render it again. */
export const toggleRawTable = StateEffect.define<number>();

export const rawTablesField = StateField.define<Set<number>>({
  create: () => new Set(),
  update(value, tr) {
    let next = value;
    for (const e of tr.effects) {
      if (!e.is(toggleRawTable)) continue;
      next = new Set(next);
      if (next.has(e.value)) next.delete(e.value);
      else next.add(e.value);
    }
    return next;
  },
});

/** Whether the editor has focus: syntax is only revealed around the cursor while it does. */
export const setFocused = StateEffect.define<boolean>();
const focusedField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setFocused)) value = e.value;
    return value;
  },
});
const focusTracker = EditorView.focusChangeEffect.of((_state, focusing) => setFocused.of(focusing));

interface LP {
  decos: DecorationSet;
  atomic: RangeSet<Decoration>;
}

const HIDE = Decoration.replace({});
const markCache = new Map<string, Decoration>();
const mark = (cls: string) => {
  let d = markCache.get(cls);
  if (!d) markCache.set(cls, (d = Decoration.mark({ class: cls })));
  return d;
};
const lineCache = new Map<string, Decoration>();
const lineDeco = (cls: string) => {
  let d = lineCache.get(cls);
  if (!d) lineCache.set(cls, (d = Decoration.line({ class: cls })));
  return d;
};

const INLINE_MARKS: Record<string, [string, string]> = {
  Emphasis: ["EmphasisMark", "cm-lp-em"],
  StrongEmphasis: ["EmphasisMark", "cm-lp-strong"],
  Strikethrough: ["StrikethroughMark", "cm-lp-strike"],
  InlineCode: ["CodeMark", "cm-lp-code"],
};

const COLOR_SPAN = /<span style="color:\s*([^";<>]+);?">([^<]*?)<\/span>/g;
const BLOCK_MATH = /^[ \t]*\$\$[ \t]*\n([^]*?)\n[ \t]*\$\$[ \t]*$/gm;
const DISPLAY_MATH = /\$\$([^$\n]+?)\$\$/g;
const INLINE_MATH = /(?<![\\$\w])\$(?=[^\s$])([^$\n]*?[^\s\\$])\$(?![\w$])|(?<![\\$\w])\$([^\s$\\])\$(?![\w$])/g;

class Intervals {
  private list: [number, number][] = [];
  add(a: number, b: number) {
    this.list.push([a, b]);
  }
  /** True when [a, b] overlaps an interval (a point inside counts). */
  hits(a: number, b: number): boolean {
    for (const [x, y] of this.list) if (a < y && b > x) return true;
    return false;
  }
  contains(a: number, b: number): boolean {
    for (const [x, y] of this.list) if (a >= x && b <= y) return true;
    return false;
  }
}

function compute(state: EditorState): LP {
  const { parsed, active, fresh } = state.field(criticField);
  const me = widgetHost.author();
  const doc = state.doc;
  const src = parsed.src;
  const ro = state.readOnly;
  // read-only views and an unfocused editor show the document with no syntax at all
  const quiet = ro || !state.field(focusedField, false);
  const ranges = state.selection.ranges;
  const touches = (a: number, b: number) => !quiet && ranges.some((r) => r.from <= b && r.to >= a);
  const lineNo = (pos: number) => doc.lineAt(pos).number;
  const onLines = (a: number, b: number) => {
    if (quiet) return false;
    const la = lineNo(a);
    const lb = lineNo(b);
    return ranges.some((r) => lineNo(r.to) >= la && lineNo(r.from) <= lb);
  };

  const out: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  const replaced = new Intervals(); // widgets: nothing else may decorate inside
  const delims = new Intervals(); // hidden CriticMarkup delimiters
  const code = new Intervals();
  const math = new Intervals();

  const free = (a: number, b: number) => !replaced.hits(a, b) && !(a === b && replaced.contains(a, a));
  const addMark = (a: number, b: number, d: Decoration) => {
    if (b > a && free(a, b)) out.push(d.range(a, b));
  };
  const hideMd = (a: number, b: number) => {
    if (b > a && free(a, b) && !delims.hits(a, b)) out.push(HIDE.range(a, b));
  };
  const addLine = (pos: number, cls: string) => out.push(lineDeco(cls).range(doc.lineAt(pos).from));
  const linesOf = (a: number, b: number, cls: string | ((n: number, first: boolean, last: boolean) => string)) => {
    const l1 = lineNo(a);
    const l2 = lineNo(Math.max(a, b));
    for (let l = l1; l <= l2; l++) {
      const c = typeof cls === "string" ? cls : cls(l, l === l1, l === l2);
      if (c) out.push(lineDeco(c).range(doc.line(l).from));
    }
  };
  const replaceWith = (a: number, b: number, d: Decoration, isAtomic = false) => {
    out.push(d.range(a, b));
    replaced.add(a, b);
    if (isAtomic) atomic.push(d.range(a, b));
  };

  // 1. Tables: one widget each, unless shown as markdown.
  const rawTables = state.field(rawTablesField, false) ?? new Set<number>();
  findTables(src).forEach((t, index) => {
    // a change that runs into the table from outside (a whole table suggested at once)
    // cannot be drawn cell by cell: show those lines as marked-up markdown instead
    const crossing = parsed.changes.some((c) => (c.start < t.start && c.end > t.start) || (c.start < t.end && c.end > t.end));
    if (crossing) {
      linesOf(t.start, t.end, "cm-lp-table-raw");
      return;
    }
    if (rawTables.has(t.startLine) && !ro) {
      linesOf(t.start, t.end, "cm-lp-table-raw");
      out.push(
        Decoration.widget({
          widget: new LabelWidget("Show as table", "cm-lp-table-done", (view) =>
            view.dispatch({ effects: toggleRawTable.of(t.startLine) }),
          ),
          side: 1,
        }).range(doc.line(t.startLine).to),
      );
      return;
    }
    const inside = parsed.changes.filter((c) => c.start >= t.start - 1 && c.start < t.end);
    const key = `${src.slice(t.start, t.end)}\u0000${inside.map((c) => `${c.id}:${c.start - t.start}`).join(",")}`;
    const widget = new TableWidget(t, index, src, inside, ro, key);
    replaceWith(t.start, t.end, Decoration.replace({ widget, block: true }));
  });

  // 2. CriticMarkup.
  const lineTones = new Map<number, Set<string>>();
  for (const c of parsed.changes) {
    if (!free(c.start, c.end)) continue;
    const state = (c.id === active ? " cm-lp-active" : "") + (fresh.has(c.id) ? " cm-lp-fresh" : "");
    const attrs = { "data-change-id": String(c.id) };
    const part = (a: number, b: number, cls: string) => {
      if (b <= a) return;
      out.push(Decoration.mark({ class: cls + state, attributes: attrs }).range(a, b));
      if (!src.slice(a, b).trim()) out.push(Decoration.widget({ widget: new PilcrowWidget(cls), side: 1 }).range(a));
    };
    const hide = (a: number, b: number) => {
      if (b <= a) return;
      out.push(HIDE.range(a, b));
      atomic.push(HIDE.range(a, b));
      delims.add(a, b);
    };
    const a = c.start;
    const b = c.bodyEnd;
    if (c.kind === "insert" || c.kind === "delete" || c.kind === "highlight") {
      hide(a, a + 3);
      part(a + 3, b - 3, c.kind === "insert" ? "cm-lp-ins" : c.kind === "delete" ? "cm-lp-del" : "cm-lp-mark");
      hide(b - 3, b);
    } else if (c.kind === "replace") {
      const sep = a + 3 + c.oldText.length;
      hide(a, a + 3);
      part(a + 3, sep, "cm-lp-del cm-lp-replace");
      hide(sep, sep + 2);
      part(sep + 2, b - 3, "cm-lp-ins cm-lp-replace");
      hide(b - 3, b);
    }
    const notesFrom = c.kind === "comment" ? c.start : c.bodyEnd;
    if (c.end > notesFrom) {
      const thread = threadOf(c);
      if (thread.length) {
        const last = thread[thread.length - 1].note;
        const who = last.author ?? "?";
        const widget = new ChipWidget(c.id, thread.length, authorTone(last.author, me), who[0].toUpperCase(), state.trim());
        replaceWith(notesFrom, c.end, Decoration.replace({ widget }), true);
        delims.add(notesFrom, c.end);
      } else hide(notesFrom, c.end);
    }
    const tone = isSuggestion(c) ? c.kind : "note";
    for (let l = lineNo(c.start); l <= lineNo(Math.max(c.start, c.end - 1)); l++) {
      let s = lineTones.get(l);
      if (!s) lineTones.set(l, (s = new Set()));
      s.add(tone);
    }
  }
  for (const [l, tones] of lineTones) {
    const sug = [...tones].filter((t) => t !== "note");
    const tone = sug.length === 0 ? "note" : sug.length === 1 ? sug[0] : "replace";
    out.push(lineDeco(`cm-lp-bar bar-${tone}`).range(doc.line(l).from));
  }

  // 3. Code spans and blocks (math and markup inside them stay literal).
  const tree = syntaxTree(state);
  tree.iterate({
    enter: (n) => {
      if (n.name === "InlineCode" || n.name === "FencedCode" || n.name === "CodeBlock") {
        code.add(n.from, n.to);
        return false;
      }
      return undefined;
    },
  });

  // 4. Math.
  const mathOk = (a: number, b: number) => !code.hits(a, b) && !delims.hits(a, b) && free(a, b) && !math.hits(a, b);
  for (const m of src.matchAll(BLOCK_MATH)) {
    const a = m.index!;
    const b = a + m[0].length;
    if (!mathOk(a, b)) continue;
    math.add(a, b);
    if (!touches(a, b)) replaceWith(a, b, Decoration.replace({ widget: new MathWidget(m[1], true, true), block: true }));
    else linesOf(a, b, "cm-lp-mathsrc-line");
  }
  for (const m of src.matchAll(DISPLAY_MATH)) {
    const a = m.index!;
    const b = a + m[0].length;
    if (!mathOk(a, b)) continue;
    math.add(a, b);
    if (!touches(a, b)) replaceWith(a, b, Decoration.replace({ widget: new MathWidget(m[1], true, false) }));
    else addMark(a, b, mark("cm-lp-mathsrc"));
  }
  for (const m of src.matchAll(INLINE_MATH)) {
    const a = m.index!;
    const b = a + m[0].length;
    if (!mathOk(a, b)) continue;
    math.add(a, b);
    if (!touches(a, b)) replaceWith(a, b, Decoration.replace({ widget: new MathWidget(m[1] ?? m[2], false, false) }));
    else addMark(a, b, mark("cm-lp-mathsrc"));
  }

  // 5. Colored text written as HTML spans.
  for (const m of src.matchAll(COLOR_SPAN)) {
    const a = m.index!;
    const b = a + m[0].length;
    if (code.hits(a, b) || !free(a, b)) continue;
    const open = m[0].indexOf(">") + 1;
    const color = m[1].trim();
    if (!/^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([^)]*\)|hsla?\([^)]*\))$/i.test(color)) continue;
    if (!touches(a, b)) {
      hideMd(a, a + open);
      hideMd(b - 7, b);
    } else {
      addMark(a, a + open, mark("cm-lp-tag"));
      addMark(b - 7, b, mark("cm-lp-tag"));
    }
    if (b - 7 > a + open) out.push(Decoration.mark({ attributes: { style: `color:${color}` }, class: "cm-lp-colored" }).range(a + open, b - 7));
  }

  // 6. The settings comment.
  const cfg = readConfig(src);
  if (cfg.range) {
    const [a] = cfg.range;
    const line = doc.lineAt(a);
    const inside = !quiet && ranges.some((r) => r.to > line.from && r.from < line.to);
    if (!inside && free(line.from, line.to)) {
      const { limit, eol, sections, compact } = cfg.config;
      const parts = [
        limit ? `Limit ${fmt(limit)} per ${sections === "none" ? "document" : "section"}` : "No limit",
        eol === "crlf" ? "CRLF" : "LF",
      ];
      if (sections !== "none") parts.push(`Sections ${sections.toUpperCase()}`);
      if (compact && compact !== "off") parts.push(`Compact ${compact}`);
      replaceWith(line.from, line.to, Decoration.replace({ widget: new SettingsWidget(parts.join(" · ")) }));
    } else addLine(a, "cm-lp-html-line");
  }

  // Blank lines between blocks read as paragraph spacing, not as a full empty line.
  if (doc.lines < 20000) {
    for (let l = 1; l <= doc.lines; l++) {
      const line = doc.line(l);
      if (line.length === 0 || /^[ 	]+$/.test(line.text)) {
        if (!code.hits(line.from, line.to + 1)) out.push(lineDeco("cm-lp-blank").range(line.from));
      }
    }
  }

  // 7. Markdown structure.
  const folded = foldedRanges(state);
  const isFolded = (lineEnd: number) => {
    let hit = false;
    folded.between(lineEnd, lineEnd, (from) => {
      if (from === lineEnd) hit = true;
    });
    return hit;
  };
  const listDepth = (node: SyntaxNode) => {
    let d = -1;
    for (let p: SyntaxNode | null = node; p; p = p.parent) if (p.name === "BulletList" || p.name === "OrderedList") d++;
    return Math.max(0, d);
  };

  tree.iterate({
    enter: (n) => {
      const name = n.name;
      if (name === "Document") return undefined;
      if (replaced.contains(n.from, n.to) && n.from !== n.to) return false;
      if (math.contains(n.from, n.to) && n.from !== n.to) return false;

      const h = /^ATXHeading(\d)$/.exec(name) ?? /^SetextHeading(\d)$/.exec(name);
      if (h) {
        const level = Number(h[1]);
        const line = doc.lineAt(n.from);
        addLine(line.from, `cm-lp-h cm-lp-h${level}`);
        if (!ro) out.push(Decoration.widget({ widget: new FoldWidget(isFolded(line.to)), side: -1 }).range(line.from));
        if (!onLines(n.from, n.to)) {
          for (const m of n.node.getChildren("HeaderMark")) {
            if (name.startsWith("Setext")) {
              hideMd(m.from, m.to);
              continue;
            }
            if (m.from === line.from || doc.sliceString(line.from, m.from).trim() === "") {
              hideMd(line.from, Math.min(line.to, m.to + (doc.sliceString(m.to, m.to + 1) === " " ? 1 : 0)));
            } else {
              hideMd(m.from - (doc.sliceString(m.from - 1, m.from) === " " ? 1 : 0), m.to);
            }
          }
        }
        return undefined;
      }

      const inline = INLINE_MARKS[name];
      if (inline) {
        const marks = n.node.getChildren(inline[0]);
        if (marks.some((m) => delims.hits(m.from, m.to))) return undefined;
        addMark(n.from, n.to, mark(inline[1]));
        if (!touches(n.from, n.to)) for (const m of marks) hideMd(m.from, m.to);
        return name === "InlineCode" ? false : undefined;
      }

      switch (name) {
        case "Link":
        case "Image": {
          const marks = n.node.getChildren("LinkMark");
          const url = n.node.getChild("URL");
          const href = url ? doc.sliceString(url.from, url.to) : "";
          if (name === "Image") {
            if (!touches(n.from, n.to) && marks.length >= 2 && href) {
              const alt = doc.sliceString(marks[0].to, marks[1].from);
              replaceWith(n.from, n.to, Decoration.replace({ widget: new ImageWidget(href, alt) }));
              return false;
            }
            return undefined;
          }
          // `[W1]` with no URL and no reference label is plain text, not a link
          if (!url && !n.node.getChild("LinkLabel")) return undefined;
          if (marks.length >= 2 && marks[1].from > marks[0].to) {
            addMark(marks[0].to, marks[1].from, Decoration.mark({ class: "cm-lp-link", attributes: { "data-href": href, title: `${href} (Ctrl+click to open)` } }));
            if (!touches(n.from, n.to)) {
              hideMd(marks[0].from, marks[0].to);
              hideMd(marks[1].from, n.to);
            } else addMark(marks[1].from, n.to, mark("cm-lp-linksrc"));
          }
          return undefined;
        }
        case "Autolink": {
          const marks = n.node.getChildren("LinkMark");
          const url = n.node.getChild("URL");
          if (url) addMark(url.from, url.to, Decoration.mark({ class: "cm-lp-link", attributes: { "data-href": doc.sliceString(url.from, url.to) } }));
          if (!touches(n.from, n.to)) for (const m of marks) hideMd(m.from, m.to);
          return false;
        }
        case "URL": {
          const parent = n.node.parent?.name;
          if (parent !== "Link" && parent !== "Image" && parent !== "Autolink") {
            addMark(n.from, n.to, Decoration.mark({ class: "cm-lp-link", attributes: { "data-href": doc.sliceString(n.from, n.to) } }));
          }
          return false;
        }
        case "ListMark": {
          const list = n.node.parent?.parent;
          const depth = listDepth(n.node);
          const line = doc.lineAt(n.from);
          const bullet = list?.name === "BulletList";
          addLine(line.from, `cm-lp-li cm-lp-li-${Math.min(depth, 5)}${bullet ? "" : " cm-lp-li-ol"}`);
          const indentEnd = n.from;
          const reveal = touches(line.from, n.to + 1);
          if (!reveal && indentEnd > line.from && /^[ \t]+$/.test(doc.sliceString(line.from, indentEnd))) hideMd(line.from, indentEnd);
          const task = n.node.parent?.getChild("Task")?.getChild("TaskMarker");
          const space = doc.sliceString(n.to, n.to + 1) === " " ? 1 : 0;
          if (!reveal && task) hideMd(n.from, Math.min(n.to + space, task.from));
          else if (!reveal && free(n.from, n.to + space)) {
            const widget = bullet ? new BulletWidget(depth) : new LabelWidget(doc.sliceString(n.from, n.to), "cm-lp-olnum");
            replaceWith(n.from, n.to + space, Decoration.replace({ widget }));
          } else addMark(n.from, n.to, mark("cm-lp-mdmark"));
          return undefined;
        }
        case "TaskMarker": {
          const space = doc.sliceString(n.to, n.to + 1) === " " ? 1 : 0;
          if (!touches(n.from, n.to) && free(n.from, n.to + space)) {
            const checked = /x/i.test(doc.sliceString(n.from, n.to));
            replaceWith(n.from, n.to + space, Decoration.replace({ widget: new CheckboxWidget(checked) }));
            if (checked) {
              const line = doc.lineAt(n.from);
              addMark(n.to, line.to, mark("cm-lp-task-done"));
            }
          }
          return false;
        }
        case "Blockquote": {
          linesOf(n.from, n.to, "cm-lp-quote");
          return undefined;
        }
        case "QuoteMark": {
          if (!onLines(n.from, n.to)) hideMd(n.from, n.to + (doc.sliceString(n.to, n.to + 1) === " " ? 1 : 0));
          else addMark(n.from, n.to, mark("cm-lp-mdmark"));
          return false;
        }
        case "HorizontalRule": {
          if (!onLines(n.from, n.to) && free(n.from, n.to)) replaceWith(n.from, n.to, Decoration.replace({ widget: new HrWidget() }));
          else addMark(n.from, n.to, mark("cm-lp-mdmark"));
          return false;
        }
        case "FencedCode": {
          const first = doc.lineAt(n.from);
          const last = doc.lineAt(n.to);
          const info = n.node.getChild("CodeInfo");
          const lang = info ? doc.sliceString(info.from, info.to).trim() : "";
          const inside = touches(n.from, n.to);
          if (lang === "math" && !inside && last.number > first.number + 1) {
            const tex = doc.sliceString(doc.line(first.number + 1).from, doc.line(last.number - 1).to);
            replaceWith(first.from, last.to, Decoration.replace({ widget: new MathWidget(tex, true, true), block: true }));
            return false;
          }
          linesOf(n.from, n.to, (_l, isFirst, isLast) =>
            `cm-lp-codeblock${isFirst ? " cm-lp-codeblock-first" : ""}${isLast ? " cm-lp-codeblock-last" : ""}${
              !inside && ((isFirst && last.number > first.number) || (isLast && /^\s*(`{3,}|~{3,})/.test(last.text))) ? " cm-lp-fence-line" : ""
            }`,
          );
          if (!inside) {
            if (first.to > first.from) replaceWith(first.from, first.to, Decoration.replace({ widget: new FenceWidget(lang) }));
            if (last.number > first.number && /^\s*(`{3,}|~{3,})\s*$/.test(last.text)) hideMd(last.from, last.to);
          } else {
            const marks = n.node.getChildren("CodeMark");
            for (const m of marks) addMark(m.from, m.to, mark("cm-lp-mdmark"));
          }
          return false;
        }
        case "CodeBlock":
          linesOf(n.from, n.to, "cm-lp-codeblock cm-lp-codeblock-indented");
          return false;
        case "HTMLBlock":
        case "CommentBlock": {
          if (cfg.range && n.from <= cfg.range[0] && n.to >= cfg.range[0]) return false;
          linesOf(n.from, n.to, "cm-lp-html-line");
          return false;
        }
        case "Comment":
          addMark(n.from, n.to, mark("cm-lp-html"));
          return false;
        case "Table":
          linesOf(n.from, n.to, "cm-lp-table-raw");
          return false;
        case "Escape":
          if (!touches(n.from, n.to)) hideMd(n.from, n.from + 1);
          return false;
        case "HardBreak":
          return false;
      }
      return undefined;
    },
  });

  return { decos: Decoration.set(out, true), atomic: RangeSet.of(atomic, true) };
}

export const livePreviewField = StateField.define<LP>({
  create: (state) => compute(state),
  update(value, tr) {
    if (
      tr.docChanged ||
      tr.selection ||
      tr.reconfigured ||
      syntaxTree(tr.startState) !== syntaxTree(tr.state) ||
      tr.effects.length ||
      foldedRanges(tr.startState) !== foldedRanges(tr.state)
    ) {
      return compute(tr.state);
    }
    return value;
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.decos),
    EditorView.atomicRanges.of((view) => view.state.field(f, false)?.atomic ?? RangeSet.empty),
  ],
});

/** Ctrl/Cmd+click opens links; a click elsewhere on a change selects it. */
export const livePreviewHandlers = EditorView.domEventHandlers({
  mousedown(e) {
    const t = e.target as HTMLElement;
    const link = t.closest(".cm-lp-link") as HTMLElement | null;
    if (link && (e.ctrlKey || e.metaKey) && link.dataset.href) {
      window.open(link.dataset.href, "_blank", "noopener,noreferrer");
      e.preventDefault();
      return true;
    }
    return false;
  },
});

export function livePreview() {
  return [focusedField, focusTracker, rawTablesField, livePreviewField, livePreviewHandlers];
}
