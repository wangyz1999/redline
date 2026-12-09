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
import { Decoration, EditorView, ViewPlugin, type DecorationSet } from "@codemirror/view";
import { EditorState, RangeSet, StateEffect, StateField, type Range, type Text } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import { findTables, frontMatterRange, isSuggestion, readConfig } from "../../core/index.ts";
import { authorTone, threadOf } from "../lib/changes.ts";
import { personColor } from "../lib/collab.ts";
import { fmt } from "../lib/util.ts";
import { criticField, type CriticState } from "./critic.ts";
import { docFormat, docLang } from "./langFacet.ts";
import { widgetHost } from "./host.ts";
import { TableWidget } from "./tableWidget.ts";
import { texBlocks, texInline } from "./texPreview.ts";
import { typstBlocks, typstInline } from "./typstPreview.ts";
import { dismissBlocks, isDismissed, isOpen, openAt, type OpenBlock } from "./openBlocks.ts";
import {
  BlockWidget,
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
  /** Blocks showing their source (opened, or the cursor is in them): a click outside closes them. */
  shownOpen: OpenBlock[];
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

export class Intervals {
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

/** What each step of the preview reads and writes: shared by the markdown and LaTeX steps. */
export interface LPContext {
  state: EditorState;
  doc: Text;
  src: string;
  parsed: CriticState["parsed"];
  active: number | null;
  fresh: Set<number>;
  ro: boolean;
  /** Read-only or unfocused: no syntax shown anywhere. */
  quiet: boolean;
  out: Range<Decoration>[];
  atomic: Range<Decoration>[];
  /** Blocks showing their source (opened, or the cursor is in them): a click outside closes them. */
  shownOpen: OpenBlock[];
  /** Widgets: nothing else may decorate inside. */
  replaced: Intervals;
  /** Hidden CriticMarkup delimiters. */
  delims: Intervals;
  code: Intervals;
  math: Intervals;
  touches(a: number, b: number): boolean;
  onLines(a: number, b: number): boolean;
  free(a: number, b: number): boolean;
  addMark(a: number, b: number, d: Decoration): void;
  hideMd(a: number, b: number): void;
  addLine(pos: number, cls: string): void;
  linesOf(a: number, b: number, cls: string | ((n: number, first: boolean, last: boolean) => string)): void;
  replaceWith(a: number, b: number, d: Decoration, isAtomic?: boolean): void;
  isFolded(lineEnd: number): boolean;
  mark(cls: string): Decoration;
  lineDeco(cls: string): Decoration;
}

function context(state: EditorState): LPContext {
  const { parsed, active, fresh } = state.field(criticField);
  const doc = state.doc;
  const ro = state.readOnly;
  // read-only views and an unfocused editor show the document with no syntax at all
  const quiet = ro || !state.field(focusedField, false);
  const ranges = state.selection.ranges;
  const lineNo = (pos: number) => doc.lineAt(pos).number;
  const out: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  const replaced = new Intervals();
  const delims = new Intervals();
  const free = (a: number, b: number) => !replaced.hits(a, b) && !(a === b && replaced.contains(a, a));
  const folded = foldedRanges(state);
  return {
    state,
    doc,
    src: parsed.src,
    parsed,
    active,
    fresh,
    ro,
    quiet,
    out,
    atomic,
    shownOpen: [],
    replaced,
    delims,
    code: new Intervals(),
    math: new Intervals(),
    touches: (a, b) => !quiet && ranges.some((r) => r.from <= b && r.to >= a),
    onLines(a, b) {
      if (quiet) return false;
      const la = lineNo(a);
      const lb = lineNo(b);
      return ranges.some((r) => lineNo(r.to) >= la && lineNo(r.from) <= lb);
    },
    free,
    addMark(a, b, d) {
      if (b > a && free(a, b)) out.push(d.range(a, b));
    },
    hideMd(a, b) {
      if (b > a && free(a, b) && !delims.hits(a, b)) out.push(HIDE.range(a, b));
    },
    addLine: (pos, cls) => out.push(lineDeco(cls).range(doc.lineAt(pos).from)),
    linesOf(a, b, cls) {
      const l1 = lineNo(a);
      const l2 = lineNo(Math.max(a, b));
      for (let l = l1; l <= l2; l++) {
        const c = typeof cls === "string" ? cls : cls(l, l === l1, l === l2);
        if (c) out.push(lineDeco(c).range(doc.line(l).from));
      }
    },
    replaceWith(a, b, d, isAtomic = false) {
      out.push(d.range(a, b));
      replaced.add(a, b);
      if (isAtomic) atomic.push(d.range(a, b));
    },
    isFolded(lineEnd) {
      let hit = false;
      folded.between(lineEnd, lineEnd, (from) => {
        if (from === lineEnd) hit = true;
      });
      return hit;
    },
    mark,
    lineDeco,
  };
}

/** CriticMarkup: delimiters hidden and atomic, insertions green, deletions struck, threads as chips. */
function criticStep(ctx: LPContext) {
  const { parsed, active, fresh, src, doc, out, atomic, delims, free, replaceWith } = ctx;
  const me = widgetHost.author();
  const lineNo = (pos: number) => doc.lineAt(pos).number;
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
        const widget = new ChipWidget(c.id, thread.length, authorTone(last.author, me), who[0].toUpperCase(), state.trim(), last.author ? personColor(last.author) : null);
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
}

/** YAML front matter of a blog post: a card with its fields, opened by a click. */
function frontMatterStep(ctx: LPContext): [number, number] | null {
  const fm = frontMatterRange(ctx.src);
  if (!fm) return null;
  const { state, doc, src, parsed } = ctx;
  const to = doc.lineAt(Math.max(0, fm[1] - 1)).to;
  const opened = isOpen(state, "frontmatter", 0, to);
  const crosses = parsed.changes.some((c) => c.start < to && c.end > 0);
  const inside = !ctx.quiet && !isDismissed(state, "frontmatter", 0, to) && state.selection.ranges.some((r) => r.head > 0 && r.head < to);
  if (opened || inside) ctx.shownOpen.push({ kind: "frontmatter", from: 0, to });
  if (!opened && !crosses && !inside) {
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const rows = src
      .slice(0, to)
      .split("\n")
      .slice(1, -1)
      .map((l) => /^([\w-]+)[ \t]*:[ \t]*(.*)$/.exec(l))
      .filter((m): m is RegExpExecArray => !!m)
      .slice(0, 8)
      .map((m) => `<span class="cm-lp-fm-row"><span class="cm-lp-fm-k">${esc(m[1])}</span>${esc(m[2].replace(/^["']|["']$/g, ""))}</span>`)
      .join("");
    const widget = new BlockWidget(`frontmatter:${to}`, rows, "cm-lp-frontmatter", "Front matter", (view, from) => openAt(view, "frontmatter", from, to));
    ctx.replaceWith(0, to, Decoration.replace({ widget, block: true }));
  } else {
    ctx.linesOf(0, to, "cm-lp-texsrc-line");
  }
  return [0, to];
}

function compute(state: EditorState): LP {
  const ctx = context(state);
  const lang = state.facet(docLang);
  if (lang === "latex") {
    texBlocks(ctx);
    criticStep(ctx);
    texInline(ctx);
  } else if (lang === "typst") {
    typstBlocks(ctx);
    criticStep(ctx);
    typstInline(ctx);
  } else if (lang === "plain") {
    criticStep(ctx);
    settingsStep(ctx);
  } else markdown(ctx);
  return { decos: Decoration.set(ctx.out, true), atomic: RangeSet.of(ctx.atomic, true), shownOpen: ctx.shownOpen };
}

/** The settings comment as one quiet line. */
function settingsStep(ctx: LPContext) {
  const { doc, src, quiet, state } = ctx;
  const cfg = readConfig(src);
  if (!cfg.range) return;
  const line = doc.lineAt(cfg.range[0]);
  const inside = !quiet && state.selection.ranges.some((r) => r.to > line.from && r.from < line.to);
  if (!inside && ctx.free(line.from, line.to)) {
    const { limit, eol, sections, compact } = cfg.config;
    const parts = [limit ? `Limit ${fmt(limit)} per ${sections === "none" ? "document" : "section"}` : "No limit", eol === "crlf" ? "CRLF" : "LF"];
    if (sections !== "none") parts.push(`Sections ${sections.toUpperCase()}`);
    if (compact && compact !== "off") parts.push(`Compact ${compact}`);
    ctx.replaceWith(line.from, line.to, Decoration.replace({ widget: new SettingsWidget(parts.join(" · ")) }));
  } else ctx.addLine(cfg.range[0], "cm-lp-html-line");
}

/** A Word file's atoms (`⟦n:label⟧`: images, fields, equations, footnotes) as locked chips. */
function docxAtoms(ctx: LPContext) {
  const { src, code, delims, free, replaceWith } = ctx;
  for (const m of src.matchAll(/⟦(\d+)(?::([^⟧\n]*))?⟧/g)) {
    const a = m.index!;
    const b = a + m[0].length;
    if (code.hits(a, b) || delims.hits(a, b) || !free(a, b)) continue;
    const label = (m[2] ?? "").trim() || "item";
    replaceWith(a, b, Decoration.replace({ widget: new LabelWidget(label, "cm-lp-atom") }), true);
  }
}

/**
 * What MDX, Quarto and R Markdown add to markdown, kept quiet so the prose reads: MDX `import`
 * and `export` lines and JSX component lines, Quarto/R chunk options (`#|`) and fenced divs (`:::`).
 */
function formatExtras(ctx: LPContext) {
  const format = ctx.state.facet(docFormat);
  if (format === "docx") return docxAtoms(ctx);
  if (format !== "mdx" && format !== "quarto" && format !== "rmarkdown") return;
  const { doc, code } = ctx;
  let inFence = false;
  let fenceInfo = "";
  for (let l = 1; l <= doc.lines && l < 20000; l++) {
    const line = doc.line(l);
    const text = line.text;
    const fence = /^\s*(`{3,}|~{3,})(.*)$/.exec(text);
    if (fence) {
      if (!inFence) fenceInfo = fence[2].trim();
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      if (/^\{/.test(fenceInfo) && /^\s*#\|/.test(text)) ctx.addLine(line.from, "cm-lp-chunkopt-line");
      continue;
    }
    if (code.hits(line.from, line.to)) continue;
    if (format === "mdx") {
      if (/^(import|export)\s/.test(text) || /^\s*<\/?[A-Z][\w.]*[\s/>]/.test(text) || /^\s*\{\/\*.*\*\/\}\s*$/.test(text)) {
        ctx.addLine(line.from, "cm-lp-texsrc-line");
      }
    } else if (/^\s*:::/.test(text)) ctx.addLine(line.from, "cm-lp-div-line");
  }
}

function markdown(ctx: LPContext) {
  const { state, parsed, doc, src, ro, quiet, out, replaced, code, math, delims } = ctx;
  const { touches, onLines, free, addMark, hideMd, addLine, linesOf, replaceWith, isFolded } = ctx;
  const ranges = state.selection.ranges;
  const fm = frontMatterStep(ctx);

  // 1. Tables: one widget each, unless shown as markdown.
  findTables(src).forEach((t, index) => {
    // a change that runs into the table from outside (a whole table suggested at once)
    // cannot be drawn cell by cell: show those lines as marked-up markdown instead
    const crossing = parsed.changes.some((c) => (c.start < t.start && c.end > t.start) || (c.start < t.end && c.end > t.end));
    if (crossing) {
      linesOf(t.start, t.end, "cm-lp-table-raw");
      return;
    }
    if (isOpen(state, "mdtable", t.start, t.end) && !ro) {
      ctx.shownOpen.push({ kind: "mdtable", from: t.start, to: t.end });
      linesOf(t.start, t.end, "cm-lp-table-raw");
      return;
    }
    const inside = parsed.changes.filter((c) => c.start >= t.start - 1 && c.start < t.end);
    const key = `${src.slice(t.start, t.end)}\u0000${inside.map((c) => `${c.id}:${c.start - t.start}`).join(",")}`;
    const widget = new TableWidget(t, index, src, inside, ro, key);
    replaceWith(t.start, t.end, Decoration.replace({ widget, block: true }));
  });

  // 2. CriticMarkup.
  criticStep(ctx);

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
  const listDepth = (node: SyntaxNode) => {
    let d = -1;
    for (let p: SyntaxNode | null = node; p; p = p.parent) if (p.name === "BulletList" || p.name === "OrderedList") d++;
    return Math.max(0, d);
  };

  tree.iterate({
    enter: (n) => {
      const name = n.name;
      if (name === "Document") return undefined;
      if (fm && n.from < fm[1] && n.to > fm[0]) return false;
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
            addMark(marks[0].to, marks[1].from, Decoration.mark({ class: "cm-lp-link", attributes: { "data-href": href } }));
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
          const chunk = /^\{([\w.-]+)[\s,]*([^}]*)\}/.exec(lang);
          const label = chunk ? [chunk[1], chunk[2].split(/[\s,]/)[0]].filter((x) => x && !x.includes("=")).join(" · ") : lang;
          linesOf(n.from, n.to, (_l, isFirst, isLast) =>
            `cm-lp-codeblock${isFirst ? " cm-lp-codeblock-first" : ""}${isLast ? " cm-lp-codeblock-last" : ""}${
              !inside && ((isFirst && last.number > first.number) || (isLast && /^\s*(`{3,}|~{3,})/.test(last.text))) ? " cm-lp-fence-line" : ""
            }`,
          );
          if (!inside) {
            if (first.to > first.from) replaceWith(first.from, first.to, Decoration.replace({ widget: new FenceWidget(label) }));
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

  formatExtras(ctx);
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

/**
 * A click outside a block that shows its source closes it. It runs after the click, so the
 * click places the caret or activates a widget before the block folds and moves the text;
 * a drag (selecting text) closes nothing.
 */
const closeOnOutsideClick = ViewPlugin.fromClass(
  class {
    private readonly doc: Document;
    private press: { id: number; x: number; y: number; blocks: OpenBlock[] } | null = null;
    private frame = 0;

    constructor(readonly view: EditorView) {
      this.doc = view.dom.ownerDocument;
      this.doc.addEventListener("pointerdown", this.pointerDown, true);
      this.doc.addEventListener("pointerup", this.pointerUp, true);
    }

    private pointerDown = (event: PointerEvent) => {
      this.press = null;
      if (event.button !== 0 || !event.isPrimary) return;
      const { shownOpen } = this.view.state.field(livePreviewField);
      if (!shownOpen.length) return;
      const { clientX: x, clientY: y } = event;
      const hit = this.view.contentDOM.contains(event.target as Node) ? this.view.posAndSideAtCoords({ x, y }) : null;
      const pos = hit && (hit.assoc < 0 ? hit.pos - 1 : hit.pos);
      const blocks = shownOpen.filter((b) => pos === null || pos < b.from || pos >= b.to);
      if (blocks.length) this.press = { id: event.pointerId, x, y, blocks };
    };

    private pointerUp = (event: PointerEvent) => {
      const press = this.press;
      if (!press || press.id !== event.pointerId) return;
      this.press = null;
      if (Math.hypot(press.x - event.clientX, press.y - event.clientY) > 5) return;
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.view.dispatch({ effects: dismissBlocks.of(press.blocks) });
      });
    };

    destroy() {
      this.doc.removeEventListener("pointerdown", this.pointerDown, true);
      this.doc.removeEventListener("pointerup", this.pointerUp, true);
      if (this.frame) cancelAnimationFrame(this.frame);
    }
  },
);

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
  return [focusedField, focusTracker, livePreviewField, closeOnOutsideClick, livePreviewHandlers];
}
