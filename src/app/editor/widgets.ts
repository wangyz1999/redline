/** The small widgets the live preview draws in place of markdown and CriticMarkup syntax. */
import { EditorView, WidgetType } from "@codemirror/view";
import katex from "katex";
import { I, svg } from "../lib/icons.tsx";
import { markFor, markSvg } from "../lib/marks.ts";
import { assetUrl, loadImage } from "../lib/pdfimage.ts";
import { widgetHost } from "./host.ts";

const escapeHtml = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export class ChipWidget extends WidgetType {
  constructor(
    readonly id: number,
    readonly count: number,
    readonly tone: string,
    /** The last note's author. */
    readonly who: string,
    readonly state: string,
    /** The author's colour (`personColor`). */
    readonly color: string | null = null,
  ) {
    super();
  }
  eq(o: ChipWidget) {
    return o.id === this.id && o.count === this.count && o.tone === this.tone && o.who === this.who && o.state === this.state && o.color === this.color;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = `cm-lp-chip tone-${this.tone} ${this.state}`;
    el.dataset.changeId = String(this.id);
    el.dataset.chip = "";
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", `Open comment thread (${this.count} ${this.count === 1 ? "note" : "notes"})`);
    el.title = "Open the thread";
    const mark = this.tone === "agent" ? markFor(this.who) : undefined;
    const av = mark
      ? `<span class="cm-lp-chip-av is-mark" style="background:${mark.bg}" title="${mark.title}">${markSvg(mark, 14)}</span>`
      : `<span class="cm-lp-chip-av">${escapeHtml((this.who[0] ?? "?").toUpperCase())}</span>`;
    el.innerHTML = `${av}${svg(I.comment, "cm-lp-chip-ic")}${
      this.count > 1 ? `<span class="cm-lp-chip-n">${this.count}</span>` : ""
    }`;
    if (this.color && !mark) (el.firstElementChild as HTMLElement).style.background = this.color;
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      widgetHost.openThread(this.id);
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

export class FoldWidget extends WidgetType {
  constructor(readonly folded: boolean) {
    super();
  }
  eq(o: FoldWidget) {
    return o.folded === this.folded;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = `cm-lp-fold${this.folded ? " is-folded" : ""}`;
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", this.folded ? "Expand section" : "Collapse section");
    el.title = this.folded ? "Expand section" : "Collapse section";
    el.innerHTML = svg(I.chevronDown);
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      widgetHost.toggleFold(view, view.posAtDOM(el));
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

export class BulletWidget extends WidgetType {
  constructor(readonly depth: number) {
    super();
  }
  eq(o: BulletWidget) {
    return o.depth === this.depth;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-lp-bullet";
    el.textContent = ["•", "◦", "▪"][this.depth % 3];
    return el;
  }
}

export class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(o: CheckboxWidget) {
    return o.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = `cm-lp-task${this.checked ? " is-done" : ""}`;
    el.setAttribute("role", "checkbox");
    el.setAttribute("aria-checked", String(this.checked));
    el.innerHTML = this.checked ? svg(I.check) : "";
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      widgetHost.toggleTask(view, view.posAtDOM(el));
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

export class HrWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-lp-hr";
    return el;
  }
}

const mathCache = new Map<string, string>();
export function renderTex(tex: string, display: boolean, macros?: Record<string, string>, macrosKey = ""): string {
  const key = (display ? "D" : "I") + macrosKey.length + ":" + macrosKey.slice(0, 64) + tex;
  let html = mathCache.get(key);
  if (html === undefined) {
    try {
      // KaTeX writes \gdef definitions into the macros object: give it a copy
      html = katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: "ignore", macros: macros ? { ...macros } : undefined, trust: false });
    } catch (err) {
      html = `<span class="cm-lp-math-error">${String(err instanceof Error ? err.message : err).replace(/</g, "&lt;")}</span>`;
    }
    if (mathCache.size > 500) mathCache.clear();
    mathCache.set(key, html);
  }
  return html;
}

export class MathWidget extends WidgetType {
  constructor(
    readonly tex: string,
    readonly display: boolean,
    readonly block: boolean,
    readonly macros?: Record<string, string>,
    readonly macrosKey = "",
    /** Equation numbers shown at the right of a display. */
    readonly tags: string[] = [],
  ) {
    super();
  }
  eq(o: MathWidget) {
    return o.tex === this.tex && o.display === this.display && o.block === this.block && o.macrosKey === this.macrosKey && o.tags.join() === this.tags.join();
  }
  toDOM() {
    const el = document.createElement(this.block ? "div" : "span");
    el.className = this.block ? "cm-lp-math-block" : this.display ? "cm-lp-math-display" : "cm-lp-math";
    el.innerHTML = renderTex(this.tex.trim(), this.display, this.macros, this.macrosKey);
    if (this.tags.length) {
      const tag = document.createElement("span");
      tag.className = "cm-lp-eqtag";
      tag.textContent = this.tags.map((t) => `(${t})`).join(" ");
      el.append(tag);
    }
    el.title = "Click to edit the TeX";
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

export class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    /** Width as a fraction of the text column (`width=0.8\linewidth`), when the source gives one. */
    readonly width: number | null = null,
    readonly cls = "cm-lp-image",
  ) {
    super();
  }
  eq(o: ImageWidget) {
    return o.src === this.src && o.alt === this.alt && o.width === this.width && o.cls === this.cls;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = this.cls;
    if (/^\s*javascript:/i.test(this.src)) return el;
    const url = assetUrl(this.src);
    const img = document.createElement("img");
    img.alt = this.alt;
    if (this.width) el.style.width = `${Math.round(Math.min(1, this.width) * 100)}%`;
    el.append(img);
    el.classList.add("is-loading");
    loadImage(url).then(
      (l) => {
        img.src = l.src;
        el.classList.remove("is-loading");
      },
      (err: Error) => {
        el.classList.remove("is-loading");
        el.classList.add("is-missing");
        img.remove();
        el.textContent = `${this.src} (${err.message})`;
      },
    );
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

/** Text drawn in place of source: a character LaTeX prints differently, a macro's expansion. */
export class TextWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly cls = "",
    readonly title = "",
  ) {
    super();
  }
  eq(o: TextWidget) {
    return o.text === this.text && o.cls === this.cls && o.title === this.title;
  }
  toDOM() {
    const el = document.createElement("span");
    if (this.cls) el.className = this.cls;
    el.textContent = this.text;
    if (this.title) el.title = this.title;
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

/** A small chip: a citation, a reference, a label, an input file. */
export class ChipTextWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly cls: string,
    readonly title: string,
    readonly onClick?: (view: EditorView, e: MouseEvent) => void,
  ) {
    super();
  }
  eq(o: ChipTextWidget) {
    return o.text === this.text && o.cls === this.cls && o.title === this.title;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = this.cls;
    el.textContent = this.text;
    el.title = this.title;
    if (this.onClick) {
      el.setAttribute("role", "button");
      el.addEventListener("mousedown", (e) => {
        if (!(e.ctrlKey || e.metaKey) && !this.cls.includes("is-action")) return;
        e.preventDefault();
        e.stopPropagation();
        this.onClick!(view, e);
      });
    }
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

/** Collapsed source or rendered HTML that opens for editing. */
export class BlockWidget extends WidgetType {
  constructor(
    readonly key: string,
    readonly html: string,
    readonly cls: string,
    readonly title: string,
    /** Opens the block; `from` is where it starts now (the widget may outlive edits above it). */
    readonly onOpen: (view: EditorView, from: number) => void,
    readonly inline = false,
  ) {
    super();
  }
  eq(o: BlockWidget) {
    return o.key === this.key && o.html === this.html && o.cls === this.cls && o.title === this.title && o.inline === this.inline;
  }
  toDOM(view: EditorView) {
    const el: HTMLElement = document.createElement(this.inline ? "span" : "div");
    el.className = this.cls;
    el.innerHTML = this.html;
    el.title = this.title;
    el.setAttribute("role", "button");
    el.tabIndex = 0;
    // the space around a block is the wrapper's padding: CodeMirror measures heights
    // without margins, so a margin would shift every position below the block
    const wrap = this.inline ? null : document.createElement("div");
    const open = () => this.onOpen(view, view.posAtDOM(wrap ?? el));
    el.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).closest("a")) return;
      e.preventDefault();
      open();
    });
    el.addEventListener("keydown", (e) => {
      if (e.target !== el || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      open();
    });
    if (!wrap) return el;
    wrap.className = "cm-lp-block";
    wrap.append(el);
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

export class FenceWidget extends WidgetType {
  constructor(readonly lang: string) {
    super();
  }
  eq(o: FenceWidget) {
    return o.lang === this.lang;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-lp-fence-label";
    el.textContent = this.lang;
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

export class SettingsWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(o: SettingsWidget) {
    return o.text === this.text;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-lp-settings";
    el.innerHTML = `${svg(I.budget)}<span></span>`;
    el.querySelector("span")!.textContent = this.text;
    el.title = "Budget settings stored in the file (click to change)";
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      widgetHost.openBudget();
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

export class PilcrowWidget extends WidgetType {
  constructor(readonly cls: string) {
    super();
  }
  eq(o: PilcrowWidget) {
    return o.cls === this.cls;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = `cm-lp-pilcrow ${this.cls}`;
    el.textContent = "¶";
    return el;
  }
}

export class LabelWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly cls: string,
    readonly onClick?: (view: EditorView, pos: number) => void,
  ) {
    super();
  }
  eq(o: LabelWidget) {
    return o.text === this.text && o.cls === this.cls;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = this.cls;
    el.textContent = this.text;
    if (this.onClick) {
      el.setAttribute("role", "button");
      el.addEventListener("mousedown", (e) => {
        e.preventDefault();
        this.onClick!(view, view.posAtDOM(el));
      });
    }
    return el;
  }
  ignoreEvent() {
    return !!this.onClick;
  }
}
