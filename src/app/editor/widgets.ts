/** The small widgets the live preview draws in place of markdown and CriticMarkup syntax. */
import { EditorView, WidgetType } from "@codemirror/view";
import katex from "katex";
import { I, svg } from "../lib/icons.tsx";
import { widgetHost } from "./host.ts";

export class ChipWidget extends WidgetType {
  constructor(
    readonly id: number,
    readonly count: number,
    readonly tone: string,
    readonly initial: string,
    readonly state: string,
  ) {
    super();
  }
  eq(o: ChipWidget) {
    return o.id === this.id && o.count === this.count && o.tone === this.tone && o.initial === this.initial && o.state === this.state;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = `cm-lp-chip tone-${this.tone} ${this.state}`;
    el.dataset.changeId = String(this.id);
    el.dataset.chip = "";
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", `Open comment thread (${this.count} ${this.count === 1 ? "note" : "notes"})`);
    el.title = "Open the thread";
    el.innerHTML = `<span class="cm-lp-chip-av">${this.initial}</span>${svg(I.comment, "cm-lp-chip-ic")}${
      this.count > 1 ? `<span class="cm-lp-chip-n">${this.count}</span>` : ""
    }`;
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
function renderTex(tex: string, display: boolean): string {
  const key = (display ? "D" : "I") + tex;
  let html = mathCache.get(key);
  if (html === undefined) {
    try {
      html = katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: "ignore" });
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
  ) {
    super();
  }
  eq(o: MathWidget) {
    return o.tex === this.tex && o.display === this.display && o.block === this.block;
  }
  toDOM() {
    const el = document.createElement(this.block ? "div" : "span");
    el.className = this.block ? "cm-lp-math-block" : this.display ? "cm-lp-math-display" : "cm-lp-math";
    el.innerHTML = renderTex(this.tex.trim(), this.display);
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
  ) {
    super();
  }
  eq(o: ImageWidget) {
    return o.src === this.src && o.alt === this.alt;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-lp-image";
    const img = document.createElement("img");
    if (!/^\s*javascript:/i.test(this.src)) img.src = this.src;
    img.alt = this.alt;
    img.loading = "lazy";
    el.append(img);
    return el;
  }
  ignoreEvent() {
    return false;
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
