/**
 * Word-level diff of two texts, written as CriticMarkup.
 *
 * This is the other way into redline: an agent (or a person) writes a revised file outright
 * and redline turns the difference into suggestions a reviewer can take one by one. It is
 * also how unmarked edits are caught: when the text outside any markup changes between two
 * versions, `diffToCritic(before, after)` shows that change as suggestions.
 *
 * Lines are aligned first, then each changed block is diffed by tokens (words, whitespace,
 * single punctuation marks). An unchanged run that is only whitespace, or one short token,
 * between two changes is folded into them, so marks read as phrases rather than confetti.
 */

export const TOKEN = /\s+|\\\$|[\p{L}\p{N}_]+(?:['’.\-/×][\p{L}\p{N}_]+)*%?|[^\s]/gu;

export function tokenize(s: string): string[] {
  return s.match(TOKEN) ?? [];
}

type Op = { tag: "equal" | "delete" | "insert"; a: string[]; b: string[] };

/** Myers' O(ND) diff over two sequences, as runs of equal / deleted / inserted items. */
export function diffSeq(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  // trace[d] is the furthest-reaching x per diagonal before step d.
  const trace: Int32Array[] = [];
  search: for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) break search;
    }
  }
  // Walk back through the snapshots to recover the edit path.
  const steps: ("=" | "-" | "+")[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const t = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && t[off + k - 1] < t[off + k + 1]) ? k + 1 : k - 1;
    const prevX = t[off + prevK];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      steps.push("=");
      x--;
      y--;
    }
    if (d > 0) steps.push(x === prevX ? "+" : "-");
    x = prevX;
    y = prevY;
  }
  steps.reverse();

  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  for (const s of steps) {
    const tag = s === "=" ? "equal" : s === "-" ? "delete" : "insert";
    let last = ops[ops.length - 1];
    if (!last || last.tag !== tag) {
      last = { tag, a: [], b: [] };
      ops.push(last);
    }
    if (s !== "+") last.a.push(a[i++]);
    if (s !== "-") last.b.push(b[j++]);
  }
  return ops;
}

function markup(del: string, ins: string): string {
  if (del && ins) return `{~~${del}~>${ins}~~}`;
  if (del) return `{--${del}--}`;
  return ins ? `{++${ins}++}` : "";
}

function diffTokens(a: string, b: string): string {
  const ops = diffSeq(tokenize(a), tokenize(b));
  // Fold small equal runs that sit between two changes.
  type Run = { equal: boolean; del: string; ins: string };
  const runs: Run[] = ops.map((o) => ({
    equal: o.tag === "equal",
    del: o.tag === "insert" ? "" : o.a.join(""),
    ins: o.tag === "delete" ? "" : o.b.join(""),
  }));
  const merged: Run[] = [];
  for (let k = 0; k < runs.length; k++) {
    const r = runs[k];
    const prev = merged[merged.length - 1];
    const small = r.equal && (/^\s+$/.test(r.del) || (r.del.length <= 3 && !/\s/.test(r.del)));
    if (r.equal && small && prev && !prev.equal && runs[k + 1] && !runs[k + 1].equal) {
      prev.del += r.del;
      prev.ins += r.ins;
    } else if (!r.equal && prev && !prev.equal) {
      prev.del += r.del;
      prev.ins += r.ins;
    } else merged.push({ ...r });
  }
  return merged.map((r) => (r.equal ? r.del : markup(r.del, r.ins))).join("");
}

/** The edits that turn `before` into `after`, as CriticMarkup over `before`. */
export function diffToCritic(before: string, after: string): string {
  const la = before.split(/(?<=\n)/);
  const lb = after.split(/(?<=\n)/);
  let out = "";
  const ops = diffSeq(la, lb);
  for (let k = 0; k < ops.length; k++) {
    const o = ops[k];
    if (o.tag === "equal") {
      out += o.a.join("");
      continue;
    }
    // A delete next to an insert is one changed block: diff it word by word.
    const next = ops[k + 1];
    let del = o.tag === "delete" ? o.a.join("") : "";
    let ins = o.tag === "insert" ? o.b.join("") : "";
    if (next && next.tag !== "equal" && next.tag !== o.tag) {
      if (next.tag === "insert") ins = next.b.join("");
      else del = next.a.join("");
      k++;
    }
    out += del && ins ? diffTokens(del, ins) : markup(del, ins);
  }
  return out;
}
