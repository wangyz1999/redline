// Just enough CriticMarkup to replay a finished pass one suggestion at a time: the fixture's
// end state is the truth, and each earlier state reverts the units not yet written.

const TOKEN = /\{(--|\+\+|~~|==|>>)([\s\S]*?)(--|\+\+|~~|==|<<)\}/g;

/**
 * The markup units of `text` in document order: a suggestion (or highlight) with the notes
 * written right after it, or a run of notes on their own (a general comment).
 * Each: { start, end, kind, source, original }.
 */
export function units(text) {
  const toks = [...text.matchAll(TOKEN)].map((m) => ({ start: m.index, end: m.index + m[0].length, kind: m[1], body: m[2], src: m[0] }));
  const out = [];
  for (const t of toks) {
    const prev = out.at(-1);
    if (t.kind === ">>" && prev && prev.end === t.start) {
      prev.end = t.end;
      prev.notes.push(t.body);
      continue;
    }
    let original = "", accepted = "";
    if (t.kind === "--") original = t.body;
    else if (t.kind === "++") accepted = t.body;
    else if (t.kind === "~~") [original, accepted] = t.body.split("~>");
    else if (t.kind === "==") original = accepted = t.body;
    out.push({ start: t.start, end: t.end, kind: t.kind, original, accepted, notes: t.kind === ">>" ? [t.body] : [] });
  }
  for (const u of out) u.source = text.slice(u.start, u.end);
  return out;
}

/** `text` with only the units `keep(unit, index)` approves; the rest go back to the original. */
export function keepOnly(text, keep) {
  const list = units(text);
  let out = "";
  let at = 0;
  list.forEach((u, i) => {
    out += text.slice(at, u.start) + (keep(u, i) ? u.source : u.original);
    at = u.end;
  });
  return out + text.slice(at);
}

/** `text` with `fn(unit, index)` deciding each unit's text (return the source to leave it). */
export function rewrite(text, fn) {
  const list = units(text);
  let out = "";
  let at = 0;
  list.forEach((u, i) => {
    out += text.slice(at, u.start) + fn(u, i);
    at = u.end;
  });
  return out + text.slice(at);
}

/** The states of a pass that wrote the units `order` one by one: [before, after 1st, ..., after]. */
export function replay(after, order) {
  const states = [];
  for (let k = 0; k <= order.length; k++) {
    const written = new Set(order.slice(0, k));
    states.push(keepOnly(after, (u, i) => !order.includes(i) || written.has(i)));
  }
  return states;
}
