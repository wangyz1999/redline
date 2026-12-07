/**
 * The three editors on the page, all CodeMirror over the same text:
 *
 *   document  live preview (the main surface; owns the undo history)
 *   source    raw markdown or LaTeX with CriticMarkup tinted, gutters and folding
 *   preview   read-only live preview for Final / Original / history versions
 *
 * Each takes the document's format: markdown (and MDX, Quarto, R Markdown), LaTeX, Typst or
 * plain text, which swaps the parser, the highlighting, the folding and the live preview's
 * rendering.
 */
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  HighlightStyle,
  StreamLanguage,
  codeFolding,
  foldGutter,
  foldKeymap,
  foldService,
  syntaxHighlighting,
} from "@codemirror/language";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, Prec, type Extension } from "@codemirror/state";
import { presenceExtensions } from "./presence.ts";
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
  type Command,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { FORMAT_LABEL, findTables, isSuggestion, langOfFormat, typstHeadings, type Format } from "../../core/index.ts";
import { threadOf } from "../lib/changes.ts";
import { I, svg } from "../lib/icons.tsx";
import { changeGutter, criticDecorations, criticField, mathTint } from "./critic.ts";
import { docFormat, docLang } from "./langFacet.ts";
import { livePreview } from "./livePreview.ts";
import { peekExtension, type PeekHost } from "./peek.ts";
import { clippedSelection } from "./selection.ts";
import { openBlocks } from "./openBlocks.ts";
import { texInfoField, texProjectField } from "./texState.ts";
import { deleteAcrossMarkup, protectMarkup, suggestingFilter, type SuggestHost } from "./suggesting.ts";

export interface EditorHost extends SuggestHost, PeekHost {
  /** Formatting and page commands bound to keys. */
  command(name: string, view: EditorView): boolean;
  undo(): boolean;
  redo(): boolean;
  /** An image pasted or dropped into the document: upload it and insert a reference at `pos`. */
  pasteImage(file: File, view: EditorView, pos: number): void;
}

export const mdHighlight = HighlightStyle.define([
  { tag: t.heading1, fontWeight: "700", fontSize: "1.32em" },
  { tag: t.heading2, fontWeight: "700", fontSize: "1.18em" },
  { tag: t.heading3, fontWeight: "650", fontSize: "1.08em" },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: "650" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.link, color: "var(--accent)" },
  { tag: t.url, color: "var(--fg-subtle)" },
  { tag: t.monospace, color: "var(--code-fg)" },
  { tag: [t.processingInstruction, t.contentSeparator, t.labelName], color: "var(--fg-subtle)" },
  { tag: t.quote, color: "var(--fg-muted)" },
  { tag: [t.comment, t.meta, t.angleBracket, t.tagName, t.attributeName, t.attributeValue], color: "var(--fg-subtle)" },
]);

export const texHighlight = HighlightStyle.define([
  { tag: t.tagName, color: "var(--accent)" },
  { tag: [t.atom, t.typeName], color: "var(--code-fg)" },
  { tag: [t.keyword, t.special(t.variableName)], color: "var(--fg-muted)" },
  { tag: t.comment, color: "var(--fg-subtle)", fontStyle: "italic" },
  { tag: [t.bracket, t.number], color: "var(--fg-subtle)" },
]);

/** Sections fold to the next heading of the same or a higher level. */
const texFolding = foldService.of((state, lineStart, lineEnd) => {
  if (state.facet(docLang) !== "latex") return null;
  const info = state.field(texInfoField, false);
  if (!info) return null;
  const i = info.headings.findIndex((h) => h.start >= lineStart && h.start <= lineEnd);
  if (i < 0) return null;
  const h = info.headings[i];
  const next = info.headings.slice(i + 1).find((o) => o.level <= h.level);
  const docEnd = info.scan.docEnd;
  let end = next ? state.doc.lineAt(next.start).from - 1 : docEnd !== null && docEnd > lineEnd ? state.doc.lineAt(docEnd).from - 1 : state.doc.length;
  while (end > lineEnd && /\s/.test(state.doc.sliceString(end - 1, end))) end--;
  return end > lineEnd ? { from: lineEnd, to: end } : null;
});

/** Typst sections fold to the next heading of the same or a higher level. */
const typstFolding = foldService.of((state, lineStart, lineEnd) => {
  if (state.facet(docLang) !== "typst") return null;
  const line = state.doc.sliceString(lineStart, lineEnd);
  const m = /^[ \t]*(=+)[ \t]/.exec(line);
  if (!m) return null;
  const level = m[1].length;
  const text = state.doc.toString();
  const next = typstHeadings(text).find((h) => h.start > lineEnd && h.level <= level);
  let end = next ? state.doc.lineAt(next.start).from - 1 : state.doc.length;
  while (end > lineEnd && /\s/.test(state.doc.sliceString(end - 1, end))) end--;
  return end > lineEnd ? { from: lineEnd, to: end } : null;
});

/** Typst source highlighting: headings, emphasis, raw, math, comments, code. */
const typstStream = StreamLanguage.define<{ raw: string | null; math: boolean; comment: number }>({
  name: "typst",
  startState: () => ({ raw: null, math: false, comment: 0 }),
  token(stream, st) {
    if (st.comment) {
      while (!stream.eol()) {
        if (stream.match("*/")) {
          st.comment--;
          if (!st.comment) return "comment";
        } else if (stream.match("/*")) st.comment++;
        else stream.next();
      }
      return "comment";
    }
    if (st.raw) {
      if (stream.skipTo(st.raw)) {
        stream.match(st.raw);
        st.raw = null;
      } else stream.skipToEnd();
      return "monospace";
    }
    if (st.math) {
      if (stream.skipTo("$")) {
        stream.next();
        st.math = false;
      } else stream.skipToEnd();
      return "atom";
    }
    if (stream.sol() && stream.match(/^[ \t]*=+[ \t]/)) {
      const level = stream.current().trim().length;
      stream.skipToEnd();
      return level === 1 ? "heading1" : level === 2 ? "heading2" : level === 3 ? "heading3" : "heading4";
    }
    if (stream.match(/^https?:\/\/\S+/)) return "url";
    if (stream.match("//")) {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.match("/*")) {
      st.comment = 1;
      return "comment";
    }
    if (stream.match(/^```+/)) {
      st.raw = stream.current();
      return "monospace";
    }
    if (stream.match(/^`[^`]*`/)) return "monospace";
    if (stream.match("$")) {
      st.math = true;
      return "atom";
    }
    if (stream.match(/^#(set|show|let|import|include|if|else|for|while|return|context)\b/)) return "keyword";
    if (stream.match(/^#[\p{L}_][\p{L}\p{N}_.-]*/u)) return "tagName";
    if (stream.match(/^<[\p{L}\p{N}_:.-]+>/u)) return "labelName";
    if (stream.match(/^@[\p{L}\p{N}_:.-]*[\p{L}\p{N}_]/u)) return "link";
    if (stream.match(/^"(?:[^"\\]|\\.)*"/)) return "string";
    if (stream.match(/^\*[^*\n]+\*/)) return "strong";
    if (stream.match(/^_[^_\s][^_\n]*_/)) return "emphasis";
    if (stream.match(/^\\./)) return "escape";
    stream.next();
    return null;
  },
});

export const typstHighlight = HighlightStyle.define([
  { tag: t.heading1, fontWeight: "700", fontSize: "1.32em" },
  { tag: t.heading2, fontWeight: "700", fontSize: "1.18em" },
  { tag: t.heading3, fontWeight: "650", fontSize: "1.08em" },
  { tag: t.heading4, fontWeight: "650" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: [t.link, t.tagName], color: "var(--accent)" },
  { tag: t.url, color: "var(--fg-subtle)" },
  { tag: [t.monospace, t.string], color: "var(--code-fg)" },
  { tag: t.atom, color: "var(--code-fg)" },
  { tag: [t.keyword, t.labelName, t.escape], color: "var(--fg-muted)" },
  { tag: t.comment, color: "var(--fg-subtle)", fontStyle: "italic" },
]);

const highlightOf = (format: Format) => {
  const lang = langOfFormat(format);
  return lang === "latex" ? texHighlight : lang === "typst" ? typstHighlight : lang === "plain" ? null : mdHighlight;
};

/** What a document's format brings: its parser and what the editors know about it. */
function language(format: Format): Extension[] {
  const lang = langOfFormat(format);
  const facets = [docLang.of(lang), docFormat.of(format)];
  if (lang === "latex") return [facets, StreamLanguage.define(stex), texProjectField, texInfoField, openBlocks, texFolding];
  if (lang === "typst") return [facets, typstStream, openBlocks, typstFolding];
  if (lang === "plain") return [facets, openBlocks];
  return [facets, markdown({ base: markdownLanguage }), openBlocks];
}

/** Images pasted or dropped into the editor are uploaded next to the document. */
function imageDrops(host: EditorHost): Extension {
  const images = (list: FileList | null | undefined) => [...(list ?? [])].filter((f) => /^image\/(png|jpe?g|gif|webp|svg\+xml)$/.test(f.type));
  return EditorView.domEventHandlers({
    paste(e, view) {
      const files = images(e.clipboardData?.files);
      if (!files.length || view.state.readOnly) return false;
      e.preventDefault();
      for (const f of files) host.pasteImage(f, view, view.state.selection.main.head);
      return true;
    },
    drop(e, view) {
      const files = images(e.dataTransfer?.files);
      if (!files.length || view.state.readOnly) return false;
      e.preventDefault();
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
      for (const f of files) host.pasteImage(f, view, pos);
      return true;
    },
  });
}

const call = (host: EditorHost, name: string): Command => (view) => host.command(name, view);

function formatKeys(host: EditorHost): Extension {
  const k = (key: string, name: string) => ({ key, run: call(host, name), preventDefault: true });
  return Prec.high(
    keymap.of([
      k("Mod-b", "bold"),
      k("Mod-i", "italic"),
      k("Mod-Shift-x", "strike"),
      k("Mod-e", "code"),
      k("Mod-k", "link"),
      k("Mod-Alt-m", "comment"),
      k("Mod-Alt-1", "h1"),
      k("Mod-Alt-2", "h2"),
      k("Mod-Alt-3", "h3"),
      k("Mod-Alt-0", "p"),
      k("Mod-Shift-7", "ol"),
      k("Mod-Shift-8", "ul"),
      k("Mod-Shift-9", "quote"),
      k("Mod-m", "math"),
      k("Mod-Alt-t", "format-table"),
      k("Mod-s", "save"),
    ]),
  );
}

function foldSummary(state: EditorState, range: { from: number; to: number }): string {
  const text = state.doc.sliceString(range.from, range.to);
  const blocks = text
    .split(/\n[ \t]*\n/)
    .map((b) => b.trim())
    .filter(Boolean);
  const lang = state.facet(docLang);
  const tex = lang === "latex";
  const tables = tex ? (text.match(/\\begin\s*\{(table|figure)\*?\}/g) ?? []).length : lang === "typst" ? (text.match(/#(figure|table)\(/g) ?? []).length : findTables(text).length;
  const heads = blocks.filter((b) => (tex ? /^\\(sub)*section\*?\s*[[{]/ : lang === "typst" ? /^=+\s/ : /^#{1,6}\s/).test(b)).length;
  const paras = Math.max(0, blocks.length - tables - heads);
  const { changes } = state.field(criticField).parsed;
  const inside = changes.filter((c) => c.start >= range.from && c.start < range.to);
  const sug = inside.filter(isSuggestion).length;
  const com = inside.filter((c) => c.kind === "highlight" || c.kind === "comment" || threadOf(c).length).length;
  const p = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const parts = [];
  if (paras) parts.push(p(paras, "paragraph"));
  if (tables) parts.push(p(tables, tex ? "float" : "table"));
  if (heads) parts.push(p(heads, "subsection"));
  if (sug) parts.push(p(sug, "suggestion"));
  if (com) parts.push(p(com, "comment"));
  return parts.join(" · ") || "empty";
}

const docFolding = codeFolding({
  preparePlaceholder: foldSummary,
  placeholderDOM(_view, onclick, prepared) {
    const el = document.createElement("span");
    el.className = "cm-lp-foldsummary";
    el.innerHTML = `${svg(I.more)}<span></span>`;
    el.querySelector("span")!.textContent = String(prepared);
    el.title = "Expand section";
    el.setAttribute("aria-label", `Folded: ${prepared}. Click to expand.`);
    el.onclick = onclick;
    return el;
  },
});

/** Live preview or raw markup (the "Show markup" switch). */
export const renderMode = new Compartment();
/** Read-only while this page's role in a shared document is view or comment. */
export const roleLock = new Compartment();
export const lockExt = (locked: boolean) => (locked ? EditorState.readOnly.of(true) : []);
export const livePreviewMode = () => livePreview();
export const rawMode = (format: Format = "markdown") => {
  const hl = highlightOf(format);
  return [criticDecorations, hl ? syntaxHighlighting(hl) : [], mathTint];
};

export function documentExtensions(host: EditorHost, raw = false, format: Format = "markdown"): Extension[] {
  return [
    language(format),
    criticField,
    renderMode.of(raw ? rawMode(format) : livePreviewMode()),
    history(),
    drawSelection(),
    clippedSelection,
    dropCursor(),
    EditorView.lineWrapping,
    docFolding,
    search({ top: true }),
    Prec.highest(
      keymap.of([
        { key: "Backspace", run: deleteAcrossMarkup(false) },
        { key: "Delete", run: deleteAcrossMarkup(true) },
      ]),
    ),
    formatKeys(host),
    keymap.of([...foldKeymap, ...searchKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
    protectMarkup(host),
    suggestingFilter(host),
    roleLock.of(lockExt(!!host.locked?.())),
    presenceExtensions,
    imageDrops(host),
    peekExtension(host),
    placeholder("Start writing…"),
    EditorView.scrollMargins.of(() => ({ top: 48, bottom: 96 })),
    EditorView.contentAttributes.of({ spellcheck: "true", "aria-label": "Document", autocorrect: "on" }),
  ];
}

export function sourceExtensions(host: EditorHost, format: Format = "markdown"): Extension[] {
  const hl = highlightOf(format);
  const lang = langOfFormat(format);
  return [
    language(format),
    criticField,
    criticDecorations,
    changeGutter,
    lineNumbers(),
    foldGutter({
      markerDOM(open) {
        const el = document.createElement("span");
        el.className = `cm-src-fold${open ? "" : " is-folded"}`;
        el.innerHTML = svg(I.chevronDown);
        return el;
      },
    }),
    codeFolding(),
    hl ? syntaxHighlighting(hl) : [],
    mathTint,
    drawSelection(),
    dropCursor(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    EditorView.lineWrapping,
    search({ top: true }),
    formatKeys(host),
    keymap.of([
      { key: "Mod-z", run: () => host.undo(), preventDefault: true },
      { key: "Mod-y", run: () => host.redo(), preventDefault: true },
      { key: "Mod-Shift-z", run: () => host.redo(), preventDefault: true },
      ...foldKeymap,
      ...searchKeymap,
      ...defaultKeymap,
      indentWithTab,
    ]),
    suggestingFilter(host),
    roleLock.of(lockExt(!!host.locked?.())),
    presenceExtensions,
    imageDrops(host),
    peekExtension(host),
    EditorView.contentAttributes.of({ spellcheck: lang === "plain" ? "true" : "false", "aria-label": `${FORMAT_LABEL[format]} source` }),
  ];
}

export function previewExtensions(format: Format = "markdown", host?: PeekHost): Extension[] {
  return [
    language(format),
    criticField,
    livePreview(),
    host ? peekExtension(host) : [],
    EditorView.lineWrapping,
    docFolding,
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    EditorView.contentAttributes.of({ "aria-label": "Read-only document" }),
  ];
}
