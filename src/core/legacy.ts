/**
 * Convert HTML redline annotations to CriticMarkup.
 *
 * Before redline, suggestions were written as colored HTML inside the markdown:
 *
 *   <del style="color:#e5534b">old</del><span style="color:#57ab5a">new</span>
 *   <span style="color:lightblue">note</span>
 *
 * `<del>` is a deletion, `<ins>` or a green `<span>` an insertion, a deletion immediately
 * followed by an insertion a replacement, and a light-blue `<span>` a comment.
 */

const PIECE =
  /<del\b[^>]*>([^]*?)<\/del>|<ins\b[^>]*>([^]*?)<\/ins>|<span\s+style="\s*color:\s*(?:#57ab5a|green)[^"]*">([^]*?)<\/span>|<span\s+style="\s*color:\s*lightblue[^"]*">([^]*?)<\/span>/g;

export function hasLegacyMarkup(src: string): boolean {
  PIECE.lastIndex = 0;
  const found = PIECE.test(src);
  PIECE.lastIndex = 0;
  return found;
}

export function convertLegacy(src: string): string {
  let out = "";
  let last = 0;
  let pendingDel: string | null = null;
  const flushDel = () => {
    if (pendingDel !== null) out += `{--${pendingDel}--}`;
    pendingDel = null;
  };
  for (const m of src.matchAll(PIECE)) {
    const at = m.index!;
    if (at > last) {
      flushDel();
      out += src.slice(last, at);
    }
    const [, del, ins, green, note] = m;
    if (del !== undefined) {
      flushDel();
      pendingDel = del;
    } else if (ins !== undefined || green !== undefined) {
      const text = ins ?? green!;
      if (pendingDel !== null) out += `{~~${pendingDel}~>${text}~~}`;
      else out += `{++${text}++}`;
      pendingDel = null;
    } else {
      flushDel();
      out += `{>>${note!.trim()}<<}`;
    }
    last = at + m[0].length;
  }
  flushDel();
  return out + src.slice(last);
}
