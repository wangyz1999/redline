/**
 * The three editors on the page, all CodeMirror over the same text:
 *
 *   document  live preview (the main surface; owns the undo history)
 *   source    raw markdown with CriticMarkup tinted, gutters and folding
 *   preview   read-only live preview for Final / Original / history versions
 */
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  HighlightStyle,
  codeFolding,
  foldGutter,
  foldKeymap,
  syntaxHighlighting,
} from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, Prec, type Extension } from "@codemirror/state";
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
import { findTables, isSuggestion } from "../../core/index.ts";
import { threadOf } from "../lib/changes.ts";
import { I, svg } from "../lib/icons.tsx";
import { changeGutter, criticDecorations, criticField, mathTint } from "./critic.ts";
import { livePreview } from "./livePreview.ts";
import { deleteAcrossMarkup, protectMarkup, suggestingFilter, type SuggestHost } from "./suggesting.ts";

export interface EditorHost extends SuggestHost {
  /** Formatting and page commands bound to keys. */
  command(name: string, view: EditorView): boolean;
  undo(): boolean;
  redo(): boolean;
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
  const tables = findTables(text).length;
  const heads = blocks.filter((b) => /^#{1,6}\s/.test(b)).length;
  const paras = Math.max(0, blocks.length - tables - heads);
  const { changes } = state.field(criticField).parsed;
  const inside = changes.filter((c) => c.start >= range.from && c.start < range.to);
  const sug = inside.filter(isSuggestion).length;
  const com = inside.filter((c) => c.kind === "highlight" || c.kind === "comment" || threadOf(c).length).length;
  const p = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const parts = [];
  if (paras) parts.push(p(paras, "paragraph"));
  if (tables) parts.push(p(tables, "table"));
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
export const livePreviewMode = () => livePreview();
export const rawMode = () => [criticDecorations, syntaxHighlighting(mdHighlight), mathTint];

export function documentExtensions(host: EditorHost, raw = false): Extension[] {
  return [
    criticField,
    markdown({ base: markdownLanguage }),
    renderMode.of(raw ? rawMode() : livePreviewMode()),
    history(),
    drawSelection(),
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
    placeholder("Start writing…"),
    EditorView.scrollMargins.of(() => ({ top: 48, bottom: 96 })),
    EditorView.contentAttributes.of({ spellcheck: "true", "aria-label": "Document", autocorrect: "on" }),
  ];
}

export function sourceExtensions(host: EditorHost): Extension[] {
  return [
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
    markdown({ base: markdownLanguage }),
    syntaxHighlighting(mdHighlight),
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
    EditorView.contentAttributes.of({ spellcheck: "false", "aria-label": "Markdown source" }),
  ];
}

export function previewExtensions(): Extension[] {
  return [
    criticField,
    markdown({ base: markdownLanguage }),
    livePreview(),
    EditorView.lineWrapping,
    docFolding,
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    EditorView.contentAttributes.of({ "aria-label": "Read-only document" }),
  ];
}
