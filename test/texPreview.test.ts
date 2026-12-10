import { EditorState } from "@codemirror/state";
import { WidgetType } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { criticField } from "../src/app/editor/critic.ts";
import { docLang } from "../src/app/editor/langFacet.ts";
import { livePreview, livePreviewField, setFocused } from "../src/app/editor/livePreview.ts";
import { dismissBlocks, openBlock, openBlocks } from "../src/app/editor/openBlocks.ts";
import { texInfoField } from "../src/app/editor/texState.ts";
import { BlockWidget, ChipTextWidget, LabelWidget, TextWidget } from "../src/app/editor/widgets.ts";

const preview = (doc: string) => EditorState.create({
  doc,
  extensions: [docLang.of("latex"), criticField, texInfoField, openBlocks, ...livePreview()],
});

function widgets(state: EditorState) {
  const found: { from: number; to: number; widget: WidgetType }[] = [];
  state.field(livePreviewField).decos.between(0, state.doc.length, (from, to, decoration) => {
    const widget = decoration.spec.widget;
    if (widget instanceof WidgetType) found.push({ from, to, widget });
  });
  return found;
}

describe("LaTeX live preview", () => {
  it("shows a grouped title as editable, centered text with its font declarations applied", () => {
    const title = "An Example Research Title";
    const doc = String.raw`\begin{center}
{\large\bfseries ${title}}
Example authors
\end{center}
Ordinary prose.`;
    const titleStart = doc.indexOf(title);
    const titleEnd = titleStart + title.length;
    const state = preview(doc).update({ selection: { anchor: titleStart + 3 }, effects: setFocused.of(true) }).state;

    const titleDecorations = (view: EditorState) => {
      const ranges: { text: string; cls?: string; style?: string }[] = [];
      const line = view.doc.line(2);
      view.field(livePreviewField).decos.between(line.from, line.to, (from, to, { spec }) => {
        ranges.push({ text: doc.slice(from, to), cls: spec.class, style: spec.attributes?.style });
      });
      return ranges;
    };
    expect(titleDecorations(state)).toEqual(expect.arrayContaining([
      { text: "{", cls: undefined, style: undefined },
      { text: "\\large", cls: undefined, style: undefined },
      { text: "\\bfseries ", cls: undefined, style: undefined },
      { text: "}", cls: undefined, style: undefined },
      { text: title, cls: "cm-lp-strong", style: undefined },
      { text: `\\bfseries ${title}`, cls: "cm-lp-texsize", style: "--tex-font-scale:1.2" },
      { text: "", cls: "cm-lp-texcenter", style: undefined },
    ]));
    expect(widgets(state).some(({ from, to, widget }) => from < titleEnd && to > titleStart && widget instanceof BlockWidget)).toBe(false);
    const editing = state.update({ selection: { anchor: doc.indexOf("\\large") + 2 } }).state;
    expect(titleDecorations(editing)).toContainEqual({ text: "\\large", cls: "cm-lp-texsrc", style: undefined });
  });

  it("groups unsupported source and reveals it without swallowing prose or tracked edits", () => {
    const doc = String.raw`Before \customInline*{option} after.
\customOne{a}
\customTwo{b} % a comment
\customThree{c}

\trackedCommand{{++visible edit++}}
\begin{tikzpicture}
  \draw (0,0) -- (1,1);
\end{tikzpicture}
\caption{Still visible.}`;
    const state = preview(doc);
    const initial = widgets(state);
    const boxes = initial.flatMap(({ from, to, widget }) =>
      widget instanceof BlockWidget && widget.cls === "cm-lp-texfold"
        ? [{ text: widget.html, inline: widget.inline, source: doc.slice(from, to), from, to }]
        : [],
    );
    expect(boxes).toMatchObject([
      { text: "\\customInline*", inline: true, source: String.raw`\customInline*{option}` },
      { text: "\\customOne \\customTwo …", inline: false, source: String.raw`\customOne{a}
\customTwo{b} % a comment
\customThree{c}` },
      { text: "tikzpicture", inline: false, source: String.raw`\begin{tikzpicture}
  \draw (0,0) -- (1,1);
\end{tikzpicture}` },
    ]);
    expect(initial.some(({ widget }) => widget instanceof TextWidget && widget.cls === "cm-lp-caplabel")).toBe(true);
    const tikz = { kind: "texfold", from: boxes[2].from, to: boxes[2].to };
    const expanded = state.update({ effects: openBlock.of(tikz) }).state;
    expect(widgets(expanded).some(({ widget }) => widget instanceof BlockWidget && widget.html === "tikzpicture")).toBe(false);
    expect(expanded.field(livePreviewField).shownOpen).toEqual([tikz]);
  });

  it("dismisses expanded TikZ even when an outside click leaves the caret in its source", () => {
    const doc = String.raw`\begin{tikzpicture}
  \draw (0,0) -- (1,1);
\end{tikzpicture}
Ordinary prose.
\customCommand{option}`;
    const initial = preview(doc);
    const [tikz, command] = widgets(initial).flatMap(({ from, to, widget }) => (widget instanceof BlockWidget ? [{ kind: "texfold", from, to }] : []));
    expect(tikz).toEqual({ kind: "texfold", from: 0, to: doc.indexOf("\nOrdinary prose.") });
    expect(command).toEqual({ kind: "texfold", from: doc.indexOf("\\customCommand"), to: doc.length });
    const anchor = doc.indexOf("(0,0)");
    // the command is opened, and the caret sits in the TikZ source
    const expanded = initial.update({ selection: { anchor }, effects: [openBlock.of(command), setFocused.of(true)] }).state;
    expect(expanded.field(livePreviewField).shownOpen).toEqual([tikz, command]);

    const collapsed = expanded.update({ effects: dismissBlocks.of([tikz]) }).state;
    expect(collapsed.selection.main.head).toBe(anchor);
    const folded = widgets(collapsed).flatMap(({ from, widget }) => (widget instanceof BlockWidget ? [from] : []));
    expect(folded).toEqual([tikz.from]);
    expect(collapsed.field(livePreviewField).shownOpen).toEqual([command]);

    const returned = collapsed.update({ selection: { anchor: anchor + 1 } }).state;
    expect(returned.field(livePreviewField).shownOpen).toEqual([tikz]);
  });

  it("strikes a citation the agent deletes and marks one it adds", () => {
    const doc = String.raw`Old {--\cite{a}--} and {~~\cite{a}~>\cite{b}~~} and {++\cite{b}++}.
\begin{thebibliography}{9}
\bibitem{a} A. Author, \newblock \emph{One}.
\bibitem{b} B. Author, \newblock \emph{Two}.
\end{thebibliography}`;
    const cites = widgets(preview(doc)).map(({ widget }) => widget).filter((w): w is ChipTextWidget => w instanceof ChipTextWidget && w.cls.startsWith("cm-lp-cite"));
    expect(cites.map((w) => w.cls)).toEqual(["cm-lp-cite is-del", "cm-lp-cite is-del", "cm-lp-cite is-ins", "cm-lp-cite is-ins"]);
  });

  it("renders citations and reference markers from the current LaTeX text before the project arrives", () => {
    const doc = String.raw`See \cite{example}.
\begin{thebibliography}{9}
\bibitem{example} A. Author, \newblock \emph{Example work}.
\end{thebibliography}`;
    const state = preview(doc);
    expect(widgets(state).map(({ widget }) => widget).filter((widget) => widget instanceof ChipTextWidget || widget instanceof LabelWidget)
      .map((widget) => [widget.cls, widget.text])).toEqual([
      ["cm-lp-cite", "[1]"],
      ["cm-lp-bibheading", "References"],
      ["cm-lp-bibitem", "[1]"],
    ]);
  });
});
