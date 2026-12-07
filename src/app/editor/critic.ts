/**
 * CriticMarkup in the source editor: tinted insertions, struck deletions, highlights and
 * comments with their delimiters dimmed, a dot in the gutter beside every line with an open
 * change, `$math$` tinted, and the change selected in the review feed outlined.
 */
import {
  Decoration,
  EditorView,
  GutterMarker,
  MatchDecorator,
  ViewPlugin,
  gutter,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { RangeSet, StateEffect, StateField, type Range, type Text } from "@codemirror/state";
import { isSuggestion, parse, type Parsed } from "../../core/index.ts";
import { docLang } from "./langFacet.ts";

export const setActive = StateEffect.define<number | null>();
export const setFresh = StateEffect.define<number[]>();

export interface CriticState {
  parsed: Parsed;
  active: number | null;
  fresh: Set<number>;
  decos: DecorationSet;
  dots: RangeSet<GutterMarker>;
}

class Dot extends GutterMarker {
  constructor(readonly tone: string) {
    super();
  }
  eq(other: Dot) {
    return other.tone === this.tone;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = `cm-change-dot tone-${this.tone}`;
    return s;
  }
}
const DOTS: Record<string, Dot> = {};
const dot = (tone: string) => (DOTS[tone] ??= new Dot(tone));

const AUTHOR = /^@[\w.-]+:[ \t]*/;
const markCache = new Map<string, Decoration>();
const mk = (cls: string) => {
  let d = markCache.get(cls);
  if (!d) markCache.set(cls, (d = Decoration.mark({ class: cls })));
  return d;
};

function build(doc: Text, parsed: Parsed, active: number | null, fresh: Set<number>) {
  const src = parsed.src;
  const ranges: Range<Decoration>[] = [];
  const mark = (from: number, to: number, cls: string) => {
    if (to > from) ranges.push(mk(cls).range(from, to));
  };
  const lineTones = new Map<number, Set<string>>();
  for (const c of parsed.changes) {
    const extra = (c.id === active ? " cm-critic-active" : "") + (fresh.has(c.id) ? " cm-critic-fresh" : "");
    const a = c.start;
    const b = c.bodyEnd;
    const delim = "cm-critic-delim";
    switch (c.kind) {
      case "insert":
      case "delete":
      case "highlight": {
        const cls = c.kind === "insert" ? "cm-critic-ins" : c.kind === "delete" ? "cm-critic-del" : "cm-critic-mark";
        mark(a, a + 3, delim);
        mark(a + 3, b - 3, cls + extra);
        mark(b - 3, b, delim);
        break;
      }
      case "replace": {
        const sep = a + 3 + c.oldText.length;
        mark(a, a + 3, delim);
        mark(a + 3, sep, "cm-critic-del" + extra);
        mark(sep, sep + 2, delim + " cm-critic-arrow");
        mark(sep + 2, b - 3, "cm-critic-ins" + extra);
        mark(b - 3, b, delim);
        break;
      }
      case "comment":
        break;
    }
    for (const n of c.notes) {
      const empty = !n.text.trim();
      const bodyStart = n.start + 3;
      const bodyEnd = n.end - 3;
      mark(n.start, n.end, `cm-critic-note${empty ? " cm-critic-attrib" : ""}${c.kind === "comment" ? extra : ""}`);
      mark(n.start, bodyStart, delim);
      const who = AUTHOR.exec(src.slice(bodyStart, bodyEnd));
      if (who) mark(bodyStart, bodyStart + who[0].length, "cm-critic-author");
      mark(bodyEnd, n.end, delim);
    }
    const tone = isSuggestion(c) ? c.kind : "note";
    const l1 = doc.lineAt(c.start).number;
    const l2 = doc.lineAt(Math.max(c.start, c.end - 1)).number;
    for (let l = l1; l <= l2; l++) {
      let s = lineTones.get(l);
      if (!s) lineTones.set(l, (s = new Set()));
      s.add(tone);
    }
  }
  const dots = [...lineTones.entries()]
    .sort((x, y) => x[0] - y[0])
    .map(([l, tones]) => {
      const sug = [...tones].filter((t) => t !== "note");
      const tone = sug.length === 0 ? "note" : sug.length === 1 ? sug[0] : "replace";
      const from = doc.line(l).from;
      return dot(tone).range(from, from);
    });
  return { decos: Decoration.set(ranges, true), dots: RangeSet.of(dots) };
}

export const criticField = StateField.define<CriticState>({
  create(state) {
    const parsed = parse(state.doc.toString(), state.facet(docLang));
    return { parsed, active: null, fresh: new Set(), ...build(state.doc, parsed, null, new Set()) };
  },
  update(value, tr) {
    let { parsed, active, fresh } = value;
    let dirty = false;
    if (tr.docChanged) {
      parsed = parse(tr.newDoc.toString(), tr.state.facet(docLang));
      dirty = true;
    }
    for (const e of tr.effects) {
      if (e.is(setActive)) {
        active = e.value;
        dirty = true;
      } else if (e.is(setFresh)) {
        fresh = new Set(e.value);
        dirty = true;
      }
    }
    if (!dirty) return value;
    return { parsed, active, fresh, ...build(tr.state.doc, parsed, active, fresh) };
  },
});

/** CriticMarkup tinting of the raw source (the Markdown / LaTeX view and "Show markup"). */
export const criticDecorations = EditorView.decorations.from(criticField, (v) => v.decos);

export const changeGutter = gutter({
  class: "cm-change-gutter",
  markers: (view) => view.state.field(criticField).dots,
  initialSpacer: () => dot("insert"),
});

const mathMatcher = new MatchDecorator({
  regexp: /\$\$[^$]+?\$\$|(?<![\\$\w])\$(?=[^\s$])[^$\n]*?[^\s\\$]\$(?![\w$])|(?<![\\$\w])\$[^\s$\\]\$(?![\w$])/g,
  decoration: Decoration.mark({ class: "cm-math" }),
});

export const mathTint = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = mathMatcher.createDeco(view);
    }
    update(u: ViewUpdate) {
      this.decorations = mathMatcher.updateDeco(u, this.decorations);
    }
  },
  { decorations: (v) => v.decorations },
);
