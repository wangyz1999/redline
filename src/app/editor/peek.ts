/**
 * Peek and go to: hovering a citation, a reference, a label, a macro, an included file, an
 * image or a link shows what it points at; Ctrl/Cmd+click goes there; a right-click opens a
 * menu of both. A plain click still edits, as everywhere else in the page.
 *
 * Targets are found from document positions, not from the drawn widgets, so the same
 * works on the live preview, on revealed source and in the source view.
 */
import { syntaxTree } from "@codemirror/language";
import { Prec, RangeSetBuilder, StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, keymap, type DecorationSet } from "@codemirror/view";
import { argKeys, CITE_CMDS, lastArg, REF_CMDS, type TexCmd } from "../../core/index.ts";
import { docLang } from "./langFacet.ts";
import { texInfoField } from "./texState.ts";

type Key = { key: string; start: number; end: number };

export type PeekTarget =
  | { t: "cite"; from: number; to: number; cmd: string; keys: Key[] }
  | { t: "ref"; from: number; to: number; cmd: string; keys: Key[] }
  | { t: "label"; from: number; to: number; key: string }
  | { t: "macro"; from: number; to: number; name: string }
  | { t: "input"; from: number; to: number; path: string }
  | { t: "image"; from: number; to: number; ref: string }
  | { t: "link"; from: number; to: number; href: string };

export interface PeekHost {
  /** The pointer rests on `target` (null: it left the target it was on). */
  peek(view: EditorView, target: PeekTarget | null, anchor: DOMRect | null): void;
  /** Go where `target` points; `at` is the position clicked (which key of `\cite{a,b}`). */
  goTo(view: EditorView, target: PeekTarget, at?: number): void;
  peekMenu(view: EditorView, target: PeekTarget, x: number, y: number): void;
  /** Ctrl+click on text: show the place in the PDF, when the PDF is open. */
  syncPdf(view: EditorView, pos: number): boolean;
  /** Back to where the last go-to started. */
  back(): boolean;
}

const INPUTS = new Set(["input", "include", "subfile"]);

function texTarget(state: EditorState, pos: number): PeekTarget | null {
  const info = state.field(texInfoField, false);
  if (!info) return null;
  let best: TexCmd | null = null;
  for (const c of info.scan.commands) {
    if (c.start > pos || pos > c.end) continue;
    const name = c.name;
    const known =
      CITE_CMDS.test(name) ||
      REF_CMDS.test(name) ||
      name === "label" ||
      INPUTS.has(name) ||
      name === "includegraphics" ||
      name === "href" ||
      name === "url" ||
      (!!info.macros[name] && !info.scan.math.some((m) => m.start <= c.start && c.end <= m.end));
    if (known && (!best || c.start >= best.start)) best = c;
  }
  if (!best) return null;
  const c = best;
  const arg = lastArg(c);
  const text = arg?.text.trim() ?? "";
  const span = { from: c.start, to: c.end };
  if (CITE_CMDS.test(c.name)) return arg ? { t: "cite", ...span, cmd: c.name, keys: argKeys(c) } : null;
  if (REF_CMDS.test(c.name)) return arg ? { t: "ref", ...span, cmd: c.name, keys: argKeys(c) } : null;
  if (c.name === "label") return text ? { t: "label", ...span, key: text } : null;
  if (INPUTS.has(c.name)) return text ? { t: "input", ...span, path: text } : null;
  if (c.name === "includegraphics") return text ? { t: "image", ...span, ref: text } : null;
  if (c.name === "href" || c.name === "url") {
    const url = c.args[0]?.text.trim();
    return url ? { t: "link", ...span, href: url } : null;
  }
  return { t: "macro", from: c.start, to: c.nameEnd, name: c.name };
}

function markdownTarget(state: EditorState, pos: number): PeekTarget | null {
  for (const side of [1, -1] as const) {
    for (let n = syntaxTree(state).resolveInner(pos, side) as ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null; n; n = n.parent) {
      if (n.name === "Image" || n.name === "Link") {
        const url = n.getChild("URL");
        if (!url) return null;
        const href = state.sliceDoc(url.from, url.to);
        return n.name === "Image" ? { t: "image", from: n.from, to: n.to, ref: href } : { t: "link", from: n.from, to: n.to, href };
      }
      if (n.name === "Autolink" || n.name === "URL") {
        const url = n.name === "URL" ? n : n.getChild("URL");
        if (!url) return null;
        return { t: "link", from: n.from, to: n.to, href: state.sliceDoc(url.from, url.to) };
      }
    }
  }
  return null;
}

/** What `pos` sits on that can be peeked, if anything. */
export function targetAt(state: EditorState, pos: number): PeekTarget | null {
  return state.facet(docLang) === "latex" ? texTarget(state, pos) : markdownTarget(state, pos);
}

/** Widgets that stand for more than one target, or for none: never peeked as a whole. */
const SKIP = ".cm-lp-preamble, .cm-lp-commentrun, .cm-lp-frontmatter, .cm-lp-texfold, .cm-lp-textable, .cm-gutters, .cm-lp-math-block, .cm-lp-math-display";
/** Widgets that are one target: their box is the anchor. */
const CHIP = ".cm-lp-cite, .cm-lp-ref, .cm-lp-inputchip, .cm-lp-image, .cm-lp-teximage, .cm-lp-link, .cm-lp-macro";

/** The key of a `\cite{a,b}` or `\ref` at `at` (the first when `at` is not on one). */
export function keyAt(target: PeekTarget, at?: number): string | null {
  if (target.t !== "cite" && target.t !== "ref") return null;
  const hit = at === undefined ? undefined : target.keys.find((k) => at >= k.start && at <= k.end);
  return (hit ?? target.keys[0])?.key ?? null;
}

/** The box `target` is drawn in. */
export function targetRect(view: EditorView, target: PeekTarget): DOMRect | null {
  const a = view.coordsAtPos(target.from, 1);
  const b = view.coordsAtPos(target.to, -1);
  if (!a) return null;
  if (!b || Math.abs(a.top - b.top) > 4) return new DOMRect(a.left, a.top, 8, a.bottom - a.top);
  return new DOMRect(a.left, a.top, Math.max(8, b.right - a.left), Math.max(a.bottom, b.bottom) - a.top);
}

/**
 * The target under the pointer and the box to anchor a peek to. A hover skips images drawn
 * large: the page already shows them.
 */
export function hitTest(view: EditorView, x: number, y: number, el: Element | null, hover = false): { target: PeekTarget; anchor: DOMRect; pos: number } | null {
  if (el?.closest(SKIP)) return null;
  // a drawn chip knows its own place; coordinates go through the height map
  const chip = el?.closest(CHIP);
  let pos: number | null = null;
  if (chip && view.contentDOM.contains(chip)) {
    try {
      pos = view.posAtDOM(chip);
    } catch {
      pos = null;
    }
  }
  pos ??= view.posAtCoords({ x, y });
  if (pos === null) return null;
  const target = targetAt(view.state, pos);
  if (!target) return null;
  if (chip) {
    // a chip that wraps has a box per line: the one under the pointer
    const box = [...chip.getClientRects()].find((r) => x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1) ?? chip.getBoundingClientRect();
    if (hover && target.t === "image" && box.width > 200) return null;
    return { target, anchor: box, pos };
  }
  const a = view.coordsAtPos(target.from, 1);
  const b = view.coordsAtPos(target.to, -1);
  if (!a || !b) return null;
  if (Math.abs(a.top - b.top) < 4) {
    const r = new DOMRect(a.left, Math.min(a.top, b.top), Math.max(1, b.right - a.left), Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top));
    return x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1 ? { target, anchor: r, pos } : null;
  }
  // over several lines: inside unless before its start on the first line or past its end on the last
  if (y < a.top || y > b.bottom || (y <= a.bottom && x < a.left) || (y >= b.top && x > b.right)) return null;
  return { target, anchor: new DOMRect(x - 4, y - 9, 8, 18), pos };
}

const sameTarget = (a: PeekTarget | null, b: PeekTarget | null) => !!a && !!b && a.t === b.t && a.from === b.from && a.to === b.to;

function hoverPlugin(host: PeekHost) {
  return ViewPlugin.fromClass(
    class {
      timer = 0;
      frame = 0;
      last: MouseEvent | null = null;
      pending: PeekTarget | null = null;
      shown: PeekTarget | null = null;
      constructor(readonly view: EditorView) {
        view.contentDOM.addEventListener("mousemove", this.move);
        view.contentDOM.addEventListener("mouseleave", this.leave);
        view.scrollDOM.addEventListener("scroll", this.leave, { passive: true });
      }
      move = (e: MouseEvent) => {
        this.last = e;
        if (!this.frame) this.frame = requestAnimationFrame(this.check);
      };
      check = () => {
        this.frame = 0;
        const e = this.last;
        if (!e) return;
        if (e.buttons) return this.leave();
        const hit = hitTest(this.view, e.clientX, e.clientY, e.target as Element, true);
        if (hit && sameTarget(hit.target, this.pending)) return;
        clearTimeout(this.timer);
        this.pending = hit?.target ?? null;
        if (!hit) {
          if (this.shown) {
            this.shown = null;
            host.peek(this.view, null, null);
          }
          return;
        }
        // a first peek waits for the pointer to rest; moving on to the next one is quicker
        this.timer = window.setTimeout(
          () => {
            this.shown = hit.target;
            host.peek(this.view, hit.target, hit.anchor);
          },
          this.shown ? 150 : 450,
        );
      };
      leave = () => {
        clearTimeout(this.timer);
        this.pending = null;
        if (this.shown) {
          this.shown = null;
          host.peek(this.view, null, null);
        }
      };
      /** A click or a right-click: drop the hover, and a peek still waiting to show. */
      cancel() {
        clearTimeout(this.timer);
        cancelAnimationFrame(this.frame);
        this.frame = 0;
        this.last = null;
        this.pending = null;
        this.shown = null;
      }
      update(u: { docChanged: boolean }) {
        if (u.docChanged) this.leave();
      }
      destroy() {
        clearTimeout(this.timer);
        cancelAnimationFrame(this.frame);
        this.view.contentDOM.removeEventListener("mousemove", this.move);
        this.view.contentDOM.removeEventListener("mouseleave", this.leave);
        this.view.scrollDOM.removeEventListener("scroll", this.leave);
      }
    },
  );
}

/** Light up the lines a go-to landed on (null: stop). */
export const flashLines = StateEffect.define<{ from: number; to: number } | null>();

const landedLine = Decoration.line({ class: "cm-rl-landed" });

const flashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(flashLines)) continue;
      if (!e.value) {
        deco = Decoration.none;
        continue;
      }
      const doc = tr.state.doc;
      const b = new RangeSetBuilder<Decoration>();
      const first = doc.lineAt(Math.min(e.value.from, doc.length)).number;
      const last = Math.min(doc.lineAt(Math.min(e.value.to, doc.length)).number, first + 40);
      for (let n = first; n <= last; n++) b.add(doc.line(n).from, doc.line(n).from, landedLine);
      deco = b.finish();
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** Hover to peek, Ctrl/Cmd+click to go, right-click for the menu, Alt+Left to come back. */
export function peekExtension(host: PeekHost): Extension {
  const hover = hoverPlugin(host);
  return [
    flashField,
    hover,
    Prec.high(
      EditorView.domEventHandlers({
        mousedown(e, view) {
          view.plugin(hover)?.cancel();
          if (e.button === 2) {
            // a right-click on a target opens its menu: the caret stays put, so the chip is not
            // turned into its source under the menu
            if (!hitTest(view, e.clientX, e.clientY, e.target as Element)) return false;
            e.preventDefault();
            return true;
          }
          if (e.button !== 0) return false;
          if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) {
            host.peek(view, null, null);
            return false;
          }
          const hit = hitTest(view, e.clientX, e.clientY, e.target as Element);
          if (hit) {
            e.preventDefault();
            host.goTo(view, hit.target, hit.pos);
            return true;
          }
          const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
          if (pos !== null && view.state.facet(docLang) === "latex" && host.syncPdf(view, pos)) {
            e.preventDefault();
            return true;
          }
          return false;
        },
        contextmenu(e, view) {
          view.plugin(hover)?.cancel();
          const hit = hitTest(view, e.clientX, e.clientY, e.target as Element);
          if (!hit) return false;
          e.preventDefault();
          host.peekMenu(view, hit.target, e.clientX, e.clientY);
          return true;
        },
      }),
    ),
    Prec.high(
      keymap.of([
        { key: "Alt-ArrowLeft", run: () => host.back() },
        {
          key: "F12",
          run: (view) => {
            const target = targetAt(view.state, view.state.selection.main.head);
            if (!target) return false;
            host.goTo(view, target);
            return true;
          },
        },
      ]),
    ),
  ];
}

/** GitHub-style anchor of a heading: `## Why it matters` is `#why-it-matters`. */
export function slugOf(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

/** The markdown heading an `#anchor` link points at. */
export function headingForAnchor(state: EditorState, anchor: string): { pos: number; title: string } | null {
  const slug = decodeURIComponent(anchor.replace(/^#/, "")).toLowerCase();
  const doc = state.doc;
  let fence = false;
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (/^\s*(```|~~~)/.test(line.text)) fence = !fence;
    if (fence) continue;
    const m = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line.text);
    if (m && slugOf(m[1]) === slug) return { pos: line.from, title: m[1] };
  }
  return null;
}
