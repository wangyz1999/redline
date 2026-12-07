/**
 * The selection drawn inside each line's own text box.
 *
 * CodeMirror's selection layer takes the left and right padding of the first `.cm-line`
 * and uses it for every line, so on lines indented by padding (the abstract, quotes,
 * lists) a selection that runs past a line end spills into the margin. This layer draws
 * the same rectangles, clipped to the padding box of each line they cross, and hides
 * CodeMirror's own selection layer.
 */
import { Direction, EditorView, RectangleMarker, layer } from "@codemirror/view";
import type { Extension } from "@codemirror/state";

const CLS = "cm-selectionBackground";

interface Span {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** The text box of each block in the content, in client coordinates. */
function spans(view: EditorView, top: number, bottom: number): Span[] {
  const out: Span[] = [];
  for (const el of Array.from(view.contentDOM.children) as HTMLElement[]) {
    const r = el.getBoundingClientRect();
    if (r.bottom <= top || r.top >= bottom || r.height === 0) continue;
    let left = r.left;
    let right = r.right;
    if (el.classList.contains("cm-line")) {
      const s = getComputedStyle(el);
      left += (parseFloat(s.paddingLeft) || 0) + Math.min(0, parseFloat(s.textIndent) || 0);
      right -= parseFloat(s.paddingRight) || 0;
    }
    out.push({ top: r.top, bottom: r.bottom, left, right });
  }
  return out;
}

function markers(view: EditorView): RectangleMarker[] {
  const out: RectangleMarker[] = [];
  const ranges = view.state.selection.ranges.filter((r) => !r.empty);
  if (!ranges.length) return out;
  const raw = ranges.flatMap((r) => RectangleMarker.forRange(view, CLS, r));
  if (view.textDirection !== Direction.LTR) return raw;

  const box = view.scrollDOM.getBoundingClientRect();
  const baseLeft = box.left - view.scrollDOM.scrollLeft * view.scaleX;
  const baseTop = box.top - view.scrollDOM.scrollTop * view.scaleY;
  for (const m of raw) {
    const top = m.top + baseTop;
    const bottom = top + m.height;
    const left = m.left + baseLeft;
    const right = left + (m.width ?? 0);
    const lines = spans(view, top, bottom);
    if (!lines.length) {
      out.push(m);
      continue;
    }
    for (const s of lines) {
      const l = Math.max(left, s.left);
      const r = Math.min(right, s.right);
      const t = Math.max(top, s.top);
      const b = Math.min(bottom, s.bottom);
      if (r > l && b > t) out.push(new RectangleMarker(CLS, l - baseLeft, t - baseTop, r - l, b - t));
    }
  }
  return out;
}

/** Use with `drawSelection()`, which still draws the cursor. */
export const clippedSelection: Extension = [
  layer({
    above: false,
    class: "rl-clipsel",
    markers,
    update: (u) => u.docChanged || u.selectionSet || u.viewportChanged || u.geometryChanged,
  }),
  EditorView.theme({ ".cm-selectionLayer": { display: "none" } }),
];
