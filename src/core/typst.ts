/**
 * Typst, read just far enough to review it: where the markup is (headings, emphasis, raw
 * text, math, comments, labels and references) and where code is (`#set`, `#show`, `#let`,
 * function calls), with the content blocks (`[...]`) inside calls read as markup again.
 *
 * Like the LaTeX support, this never converts: the `.typ` file stays the source of truth.
 * The page decorates it, the budget counts the prose it prints (`typstToPlain`), and the
 * outline and sections come from its headings.
 */

export type TypstTokenKind =
  | "comment"
  | "raw"
  | "math"
  | "heading"
  | "code"
  | "strong"
  | "emph"
  | "label"
  | "ref"
  | "escape"
  | "linebreak"
  | "list"
  | "url";

export interface TypstToken {
  kind: TypstTokenKind;
  from: number;
  to: number;
  /** heading: its level; list: 1 bullet, 2 numbered, 3 term. */
  level?: number;
  /** code: the function or keyword (`set`, `show`, `let`, `link`, ...); raw: the language. */
  name?: string;
  /** code: a statement (`set`, `show`, `let`, `import`, `include`) rather than something that prints. */
  statement?: boolean;
  /** code: the content blocks inside it, as [from, to] of their text (brackets excluded). */
  blocks?: [number, number][];
  /** code: tokens inside its content blocks. raw: whether it is a block (``` fences). */
  children?: TypstToken[];
  block?: boolean;
  /** strong and emph: the closing delimiter's start (the opening one is at `from`). */
  close?: number;
}

const STATEMENTS = new Set(["set", "show", "let", "import", "include", "if", "for", "while", "return", "context"]);
const IDENT = /[\p{L}_][\p{L}\p{N}_-]*/uy;

/** The end of a string literal starting at the quote at `i`. */
function stringEnd(src: string, i: number, end: number): number {
  let j = i + 1;
  while (j < end && src[j] !== '"' && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
  return Math.min(end, j + 1);
}

/** The end of a block comment opening at `i` (they nest). */
function blockCommentEnd(src: string, i: number, end: number): number {
  let depth = 0;
  let j = i;
  while (j < end) {
    if (src.startsWith("/*", j)) {
      depth++;
      j += 2;
    } else if (src.startsWith("*/", j)) {
      depth--;
      j += 2;
      if (depth === 0) return j;
    } else j++;
  }
  return end;
}

function rawEnd(src: string, i: number, end: number): { to: number; n: number } {
  let n = 0;
  while (src[i + n] === "`") n++;
  if (n === 2) return { to: i + 2, n };
  const fence = "`".repeat(n);
  let j = i + n;
  while (j < end) {
    const k = src.indexOf(fence, j);
    if (k < 0 || k >= end) return { to: end, n };
    let m = 0;
    while (src[k + m] === "`") m++;
    if (m === n || (n === 1 && m >= 1)) return { to: k + n, n };
    j = k + m;
  }
  return { to: end, n };
}

/** The end of markup inside a content block opened at `i` (`[`): the matching `]`. */
function contentEnd(src: string, i: number, end: number): number {
  let depth = 0;
  let j = i;
  while (j < end) {
    const c = src[j];
    if (c === "\\") j += 2;
    else if (c === "`") j = rawEnd(src, j, end).to;
    else if (c === "/" && src[j + 1] === "/" && src[j - 1] !== ":") j = lineEnd(src, j, end);
    else if (c === "/" && src[j + 1] === "*") j = blockCommentEnd(src, j, end);
    else if (c === "[") {
      depth++;
      j++;
    } else if (c === "]") {
      depth--;
      j++;
      if (depth === 0) return j;
    } else j++;
  }
  return end;
}

/** The end of code bracketed by the opener at `i` (`(`, `{` or `[`), collecting content blocks. */
function codeEnd(src: string, i: number, end: number, blocks: [number, number][]): number {
  if (src[i] === "[") {
    const to = contentEnd(src, i, end);
    blocks.push([i + 1, src[to - 1] === "]" ? to - 1 : to]);
    return to;
  }
  const close = src[i] === "(" ? ")" : "}";
  let j = i + 1;
  while (j < end) {
    const c = src[j];
    if (c === close) return j + 1;
    if (c === '"') j = stringEnd(src, j, end);
    else if (c === "/" && src[j + 1] === "/") j = lineEnd(src, j, end);
    else if (c === "/" && src[j + 1] === "*") j = blockCommentEnd(src, j, end);
    else if (c === "(" || c === "{" || c === "[") j = codeEnd(src, j, end, blocks);
    else if (c === ")" || c === "}" || c === "]") return j + 1; // unbalanced: stop here
    else j++;
  }
  return end;
}

function lineEnd(src: string, i: number, end: number): number {
  const k = src.indexOf("\n", i);
  return k < 0 || k > end ? end : k;
}

/** A code expression after `#` at `i`: `#name`, calls with arguments and trailing content, `#{..}`, `#(..)`, statements. */
function codeToken(src: string, i: number, end: number): TypstToken {
  const blocks: [number, number][] = [];
  let j = i + 1;
  if (src[j] === "{" || src[j] === "(" || src[j] === "[") {
    j = codeEnd(src, j, end, blocks);
    return { kind: "code", from: i, to: j, name: "", blocks };
  }
  IDENT.lastIndex = j;
  const m = IDENT.exec(src);
  if (!m) return { kind: "code", from: i, to: j, name: "" };
  const name = m[0];
  j += name.length;
  if (STATEMENTS.has(name)) {
    // runs to the end of the line, and on over lines its brackets keep open
    while (j < end && src[j] !== "\n") {
      const c = src[j];
      if (c === "(" || c === "{" || c === "[") j = codeEnd(src, j, end, blocks);
      else if (c === '"') j = stringEnd(src, j, end);
      else if (c === "/" && src[j + 1] === "/") j = lineEnd(src, j, end);
      else j++;
    }
    return { kind: "code", from: i, to: j, name, statement: name !== "context" && name !== "if" && name !== "for" && name !== "while", blocks };
  }
  // field access and method calls chain: #a.b(...)[...]
  for (;;) {
    if (src[j] === "(" || src[j] === "[") {
      j = codeEnd(src, j, end, blocks);
      continue;
    }
    if (src[j] === "." && /[\p{L}_]/u.test(src[j + 1] ?? "")) {
      IDENT.lastIndex = j + 1;
      const k = IDENT.exec(src);
      if (k) {
        j += 1 + k[0].length;
        continue;
      }
    }
    break;
  }
  return { kind: "code", from: i, to: j, name, blocks };
}

const LABEL = /<([\p{L}\p{N}_:.-]+)>/uy;
const REF = /@([\p{L}\p{N}_:.-]*[\p{L}\p{N}_])/uy;
const URL = /https?:\/\/[^\s<>()\[\]"]+[^\s<>()\[\]".,;:!?]/y;

/** Tokens of markup from `from` to `to`, code blocks with the tokens of their content inside. */
export function scanTypst(src: string, from = 0, to = src.length): TypstToken[] {
  const out: TypstToken[] = [];
  let i = from;
  let lineStart = true;
  const open: { strong: number | null; emph: number | null } = { strong: null, emph: null };
  const delim = (kind: "strong" | "emph", at: number) => {
    const start = open[kind];
    if (start === null) {
      open[kind] = at;
      return;
    }
    out.push({ kind, from: start, to: at + 1, close: at });
    open[kind] = null;
  };
  while (i < to) {
    const c = src[i];
    if (c === "\n") {
      // a paragraph break ends unclosed emphasis
      if (src.slice(i + 1, lineEnd(src, i + 1, to)).trim() === "") open.strong = open.emph = null;
      i++;
      lineStart = true;
      continue;
    }
    if (lineStart) {
      if (c === " " || c === "\t") {
        i++;
        continue;
      }
      lineStart = false;
      const h = /^(=+)[ \t]+/.exec(src.slice(i, Math.min(to, i + 12)));
      if (h) {
        out.push({ kind: "heading", from: i, to: i + h[0].length, level: h[1].length });
        i += h[0].length;
        continue;
      }
      const l = /^(?:([-+])|(\/)(?=[ \t][^:\n]*:))[ \t]+/.exec(src.slice(i, Math.min(to, i + 4)));
      if (l && !src.startsWith("//", i)) {
        out.push({ kind: "list", from: i, to: i + l[0].length, level: l[1] === "-" ? 1 : l[1] === "+" ? 2 : 3 });
        i += l[0].length;
        continue;
      }
    }
    if (c === "\\") {
      const next = src[i + 1];
      if (next === undefined || next === "\n" || next === " " || next === "\t") {
        out.push({ kind: "linebreak", from: i, to: i + 1 });
        i++;
      } else {
        out.push({ kind: "escape", from: i, to: i + 2 });
        i += 2;
      }
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      const e = lineEnd(src, i, to);
      out.push({ kind: "comment", from: i, to: e });
      i = e;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const e = blockCommentEnd(src, i, to);
      out.push({ kind: "comment", from: i, to: e });
      i = e;
      continue;
    }
    if (c === "h" && (src.startsWith("http://", i) || src.startsWith("https://", i))) {
      URL.lastIndex = i;
      const m = URL.exec(src);
      if (m && i + m[0].length <= to) {
        out.push({ kind: "url", from: i, to: i + m[0].length });
        i += m[0].length;
        continue;
      }
    }
    if (c === "`") {
      const r = rawEnd(src, i, to);
      const tok: TypstToken = { kind: "raw", from: i, to: r.to, block: r.n >= 3 };
      if (r.n >= 3) tok.name = /^[\w+-]*/.exec(src.slice(i + r.n))?.[0] ?? "";
      out.push(tok);
      i = r.to;
      continue;
    }
    if (c === "$") {
      let j = i + 1;
      while (j < to && src[j] !== "$") j += src[j] === "\\" ? 2 : 1;
      const e = Math.min(to, j + 1);
      const inner = src.slice(i + 1, e - 1);
      out.push({ kind: "math", from: i, to: e, block: /^\s/.test(inner) && /\s$/.test(inner) });
      i = e;
      continue;
    }
    if (c === "#") {
      const tok = codeToken(src, i, to);
      if (tok.blocks?.length) tok.children = tok.blocks.flatMap(([a, b]) => scanTypst(src, a, b));
      out.push(tok);
      i = Math.max(tok.to, i + 1);
      continue;
    }
    if (c === "<") {
      LABEL.lastIndex = i;
      const m = LABEL.exec(src);
      if (m && i + m[0].length <= to) {
        out.push({ kind: "label", from: i, to: i + m[0].length, name: m[1] });
        i += m[0].length;
        continue;
      }
    }
    if (c === "@" && !/[\p{L}\p{N}]/u.test(src[i - 1] ?? "")) {
      REF.lastIndex = i;
      const m = REF.exec(src);
      if (m && i + m[0].length <= to) {
        out.push({ kind: "ref", from: i, to: i + m[0].length, name: m[1] });
        i += m[0].length;
        continue;
      }
    }
    if (c === "*" || c === "_") {
      const kind = c === "*" ? "strong" : "emph";
      const prev = src[i - 1] ?? " ";
      const next = src[i + 1] ?? " ";
      const opening = open[kind] === null;
      // `_` inside a word (snake_case) is text; `*` is always a delimiter in Typst markup
      if (kind === "emph" && /[\p{L}\p{N}]/u.test(prev) && /[\p{L}\p{N}]/u.test(next)) {
        i++;
        continue;
      }
      if (opening && /\s/.test(next)) {
        i++;
        continue;
      }
      delim(kind, i);
      i++;
      continue;
    }
    i++;
  }
  return out.sort((a, b) => a.from - b.from);
}

/** Every token, those inside code content blocks included, in document order. */
export function flatTypst(tokens: TypstToken[]): TypstToken[] {
  const out: TypstToken[] = [];
  const walk = (list: TypstToken[]) => {
    for (const t of list) {
      out.push(t);
      if (t.children) walk(t.children);
    }
  };
  walk(tokens);
  return out.sort((a, b) => a.from - b.from);
}

export interface TypstHeading {
  level: number;
  /** Start of the heading line's marker and end of the line. */
  start: number;
  end: number;
  /** The title's source range. */
  titleFrom: number;
  titleTo: number;
  title: string;
}

/** Headings at the top level of the markup (not inside code), with their plain titles. */
export function typstHeadings(src: string, tokens: TypstToken[] = scanTypst(src)): TypstHeading[] {
  const out: TypstHeading[] = [];
  for (const t of tokens) {
    if (t.kind !== "heading") continue;
    const e = lineEnd(src, t.to, src.length);
    // a label at the end names the heading; it is not part of its title
    const raw = src.slice(t.to, e);
    const label = /\s*<[\p{L}\p{N}_:.-]+>\s*$/u.exec(raw);
    const titleTo = label ? t.to + label.index : e;
    out.push({
      level: t.level ?? 1,
      start: t.from,
      end: e,
      titleFrom: t.to,
      titleTo,
      title: typstToPlain(src.slice(t.to, titleTo)).replace(/\s+/g, " ").trim(),
    });
  }
  return out;
}

const DASHES: [RegExp, string][] = [
  [/---/g, "—"],
  [/--/g, "–"],
  [/~/g, " "],
];

function plainText(s: string): string {
  let out = s;
  for (const [re, by] of DASHES) out = out.replace(re, by);
  return out;
}

function plainOfRange(src: string, from: number, to: number, tokens: TypstToken[]): string {
  let s = "";
  let at = from;
  for (const t of tokens) {
    if (t.from < at || t.from >= to) continue;
    s += plainText(src.slice(at, t.from));
    at = Math.min(to, t.to);
    switch (t.kind) {
      case "raw": {
        let n = 0;
        while (src[t.from + n] === "`") n++;
        let inner = src.slice(t.from + n, Math.max(t.from + n, t.to - n));
        if (t.block) inner = inner.replace(/^[\w+-]*\n?/, "").replace(/\n$/, "");
        s += inner;
        break;
      }
      case "math":
        s += `$${src.slice(t.from + 1, t.to - 1).trim()}$`;
        break;
      case "code":
        if (t.statement || !t.blocks?.length) break;
        if (t.name === "footnote") s += " ";
        s += t.blocks.map(([a, b]) => plainOfRange(src, a, b, t.children ?? [])).join(" ");
        break;
      case "strong":
      case "emph": {
        const inner = tokens.filter((x) => x.from > t.from && x.to <= t.close!);
        s += plainOfRange(src, t.from + 1, t.close!, inner);
        break;
      }
      case "ref":
        s += "?";
        break;
      case "escape":
        s += src[t.from + 1];
        break;
      case "linebreak":
        if (src[t.from + 1] !== "\n") s += "\n";
        break;
      case "url":
        s += src.slice(t.from, t.to);
        break;
      // comment, heading and list markers, labels print nothing
    }
  }
  s += plainText(src.slice(at, to));
  return s;
}

/**
 * The prose a Typst document prints, for counting: code statements and comments dropped,
 * calls reduced to their content, markup delimiters removed, math kept in dollars.
 */
export function typstToPlain(src: string): string {
  return plainOfRange(src, 0, src.length, scanTypst(src))
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, (m) => (m.includes(" ") ? " " : " ")).trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------------------------------------------------------------- numbering and figures

const ROMAN: [number, string][] = [
  [1000, "m"],
  [900, "cm"],
  [500, "d"],
  [400, "cd"],
  [100, "c"],
  [90, "xc"],
  [50, "l"],
  [40, "xl"],
  [10, "x"],
  [9, "ix"],
  [5, "v"],
  [4, "iv"],
  [1, "i"],
];

function counter(kind: string, n: number): string {
  if (kind === "1") return String(n);
  if (kind === "a" || kind === "A") {
    let s = "";
    for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(97 + ((k - 1) % 26)) + s;
    return kind === "A" ? s.toUpperCase() : s || "0";
  }
  if (kind === "i" || kind === "I") {
    let s = "";
    let k = n;
    for (const [v, r] of ROMAN)
      while (k >= v) {
        s += r;
        k -= v;
      }
    return kind === "I" ? s.toUpperCase() : s || "0";
  }
  return String(n);
}

/**
 * A numbering pattern applied to counters as Typst applies it: `"1."` gives `1.2.` for a
 * second-level heading, `"1.a)"` gives `2.c)`, `"I.1"` gives `II.3`. Counters past the
 * pattern's last one repeat it.
 */
export function typstNumber(pattern: string, numbers: number[]): string {
  const pieces: [string, string][] = [];
  let prefix = "";
  for (const ch of pattern) {
    if ("1aAiI".includes(ch)) {
      pieces.push([prefix, ch]);
      prefix = "";
    } else prefix += ch;
  }
  if (!pieces.length) return pattern;
  const suffix = prefix;
  let out = "";
  numbers.forEach((n, k) => {
    if (k < pieces.length) out += pieces[k][0] + counter(pieces[k][1], n);
    else {
      const [p, kind] = pieces[pieces.length - 1];
      out += (p || suffix) + counter(kind, n);
    }
  });
  return out + suffix;
}

/** The string pattern of a `numbering:` argument, null for `none`, undefined when absent or not a plain string. */
function numberingArg(text: string): string | null | undefined {
  const m = /\bnumbering\s*:\s*(?:"((?:[^"\\]|\\.)*)"|(none)\b)/.exec(text);
  if (!m) return undefined;
  return m[2] ? null : m[1];
}

/**
 * Heading numbers by the start of each heading, from top-level `#set heading(numbering: ...)`
 * rules: each applies to the headings after it, `none` turns numbering off.
 */
export function typstHeadingNumbers(src: string, tokens: TypstToken[] = scanTypst(src)): Record<number, string> {
  const out: Record<number, string> = {};
  let pattern: string | null = null;
  const counts: number[] = [];
  for (const t of tokens) {
    if (t.kind === "code" && t.statement && t.name === "set" && /^#set\s+heading\s*\(/.test(src.slice(t.from, t.to))) {
      const p = numberingArg(src.slice(t.from, t.to));
      if (p !== undefined) pattern = p;
      continue;
    }
    if (t.kind !== "heading") continue;
    const level = t.level ?? 1;
    if (counts.length >= level) {
      counts[level - 1]++;
      counts.length = level;
    } else while (counts.length < level) counts.push(1);
    if (pattern) out[t.from] = typstNumber(pattern, counts);
  }
  return out;
}

export interface TypstImage {
  path: string;
  /** Width as a fraction of the text column (`width: 80%`), when given. */
  width: number | null;
}

/** The path and width of `image("path", width: 80%)` (with or without the `#`). */
export function typstImageArgs(text: string): TypstImage | null {
  const m = /^#?image\s*\(\s*"((?:[^"\\]|\\.)*)"/.exec(text.trim());
  if (!m) return null;
  const w = /\bwidth\s*:\s*(\d+(?:\.\d+)?)\s*%/.exec(text);
  return { path: m[1].replace(/\\(.)/g, "$1"), width: w ? Number(w[1]) / 100 : null };
}

export interface TypstFigure {
  from: number;
  to: number;
  kind: "image" | "table" | "raw" | "other";
  /** What its number reads with: Figure, Table, Listing, or its own supplement. */
  supplement: string;
  /** Its number among figures of its kind, 1-based. */
  num: number;
  image?: TypstImage;
  /** Where `caption:` starts, and its content (brackets excluded). */
  captionKey?: number;
  caption?: [number, number];
  label?: string;
}

const SUPPLEMENT: Record<TypstFigure["kind"], string> = { image: "Figure", table: "Table", raw: "Listing", other: "Figure" };

/** Every `#figure(...)` at the top level or inside content, numbered per kind in order. */
export function typstFigures(src: string, tokens: TypstToken[] = scanTypst(src)): TypstFigure[] {
  const out: TypstFigure[] = [];
  const nums: Record<string, number> = {};
  for (const t of flatTypst(tokens)) {
    if (t.kind !== "code" || t.name !== "figure") continue;
    const text = src.slice(t.from, t.to);
    const open = text.indexOf("(");
    if (open < 0) continue;
    const body = text.slice(open + 1).trimStart();
    const explicit = /\bkind\s*:\s*(image|table|raw)\b/.exec(text)?.[1] as TypstFigure["kind"] | undefined;
    let kind: TypstFigure["kind"] = explicit ?? "other";
    let image: TypstImage | undefined;
    if (/^image\s*\(/.test(body)) {
      kind = explicit ?? "image";
      image = typstImageArgs(body) ?? undefined;
    } else if (/^table\s*\(/.test(body)) kind = explicit ?? "table";
    else if (/^(raw\s*\(|`)/.test(body)) kind = explicit ?? "raw";
    else if (body.startsWith("[")) {
      const inner = /^\[\s*#?image\s*\(/.test(body) ? typstImageArgs(body.replace(/^\[\s*/, "")) : null;
      if (inner) {
        kind = explicit ?? "image";
        image = inner;
      }
    }
    const supplement = /\bsupplement\s*:\s*\[([^\]]*)\]/.exec(text)?.[1].trim() || /\bsupplement\s*:\s*"([^"]*)"/.exec(text)?.[1] || SUPPLEMENT[kind];
    nums[supplement] = (nums[supplement] ?? 0) + 1;
    const fig: TypstFigure = { from: t.from, to: t.to, kind, supplement, num: nums[supplement], ...(image ? { image } : {}) };
    const cap = /\bcaption\s*:\s*\[/g;
    for (let m = cap.exec(text); m; m = cap.exec(text)) {
      const bracket = t.from + m.index + m[0].length;
      const block = t.blocks?.find(([a]) => a === bracket);
      if (block) {
        fig.captionKey = t.from + m.index;
        fig.caption = block;
        break;
      }
    }
    const label = /^[ \t]*<([\p{L}\p{N}_:.-]+)>/u.exec(src.slice(t.to, t.to + 120));
    if (label) fig.label = label[1];
    out.push(fig);
  }
  return out;
}
