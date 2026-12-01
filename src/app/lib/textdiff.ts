import { diffSeq } from "../../core/index.ts";

export interface Edit {
  from: number;
  to: number;
  insert: string;
}

function trimEdit(a: string, b: string, offset: number): Edit {
  let p = 0;
  const max = Math.min(a.length, b.length);
  while (p < max && a.charCodeAt(p) === b.charCodeAt(p)) p++;
  let s = 0;
  while (s < max - p && a.charCodeAt(a.length - 1 - s) === b.charCodeAt(b.length - 1 - s)) s++;
  return { from: offset + p, to: offset + a.length - s, insert: b.slice(p, b.length - s) };
}

/**
 * The smallest set of edits (in positions of `a`, ascending, non-overlapping) that turns
 * `a` into `b`: a line diff refined to characters, so an editor keeps the cursor and the
 * scroll position of everything the edits do not touch.
 */
export function minimalChanges(a: string, b: string): Edit[] {
  if (a === b) return [];
  const whole = trimEdit(a, b, 0);
  const midA = a.slice(whole.from, whole.to);
  const midB = whole.insert;
  if (!midA.includes("\n") || !midB.includes("\n")) return [whole];
  const la = midA.split(/(?<=\n)/);
  const lb = midB.split(/(?<=\n)/);
  if (la.length + lb.length > 1500) return [whole];
  const out: Edit[] = [];
  let pos = whole.from;
  const ops = diffSeq(la, lb);
  for (let k = 0; k < ops.length; k++) {
    const o = ops[k];
    if (o.tag === "equal") {
      pos += o.a.join("").length;
      continue;
    }
    let del = o.a.join("");
    let ins = o.b.join("");
    const next = ops[k + 1];
    if (next && next.tag !== "equal") {
      del += next.a.join("");
      ins += next.b.join("");
      k++;
    }
    out.push(trimEdit(del, ins, pos));
    pos += del.length;
  }
  return out;
}
