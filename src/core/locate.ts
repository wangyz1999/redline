/**
 * Find the source range of text a reader selected in the rendered view.
 *
 * The rendered view shows `bold` where the source says `**bold**`, so the selection is
 * matched against the source with markdown punctuation skipped and whitespace collapsed.
 * `lines` (1-based, inclusive) narrows the search to the block the selection came from;
 * a match there wins, otherwise the first match anywhere is used.
 */

const SKIP = new Set(["*", "_", "`", "\\"]);

interface Projection {
  text: string;
  /** Source offset of each projected character. */
  map: number[];
}

function project(src: string, from: number, to: number): Projection {
  let text = "";
  const map: number[] = [];
  let space = false;
  for (let i = from; i < to; i++) {
    const ch = src[i];
    if (SKIP.has(ch)) continue;
    if (/\s/.test(ch)) {
      if (!space && text) {
        text += " ";
        map.push(i);
      }
      space = true;
      continue;
    }
    space = false;
    text += ch;
    map.push(i);
  }
  return { text, map };
}

function normalize(s: string): string {
  return [...s]
    .filter((c) => !SKIP.has(c))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

export function locateSelection(
  src: string,
  selected: string,
  lines?: [number, number],
): { from: number; to: number } | null {
  const needle = normalize(selected);
  if (!needle) return null;
  const find = (from: number, to: number) => {
    const p = project(src, from, to);
    const at = p.text.indexOf(needle);
    if (at < 0) return null;
    return { from: p.map[at], to: p.map[at + needle.length - 1] + 1 };
  };
  if (lines) {
    const starts = [0];
    for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
    const a = starts[Math.max(0, lines[0] - 1)] ?? 0;
    const b = starts[lines[1]] ?? src.length;
    const hit = find(a, b);
    if (hit) return hit;
  }
  return find(0, src.length);
}
