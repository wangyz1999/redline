/**
 * LaTeX as redline reads it: a scanner over the source of a `.tex` file (CriticMarkup
 * included) that finds what the page draws in place of LaTeX syntax: commands with their
 * arguments, environments, math, comments and the characters LaTeX typesets differently
 * from how they are typed (`~`, ``` `` ```, `--`, `\%`, ...).
 *
 * It is not a TeX engine. It knows the arguments of the commands a paper uses (and of the
 * macros the file defines with `\newcommand`), matches braces, and leaves everything else
 * as text. CriticMarkup delimiters and comment notes are transparent to it: a brace in
 * `{++` is not a TeX group, and a `%` in a reviewer's note does not start a comment.
 *
 * Everything is offsets into the source (UTF-16 indices), like the rest of the core.
 */
import { cleanText, parse, type Parsed } from "./critic.js";

/** An argument: `open` is the bracket (or the control sequence of a bare `\newcommand\foo`). */
export interface TexArg {
  open: number;
  /** Content range. */
  start: number;
  end: number;
  /** Just past the closing bracket. */
  close: number;
  optional: boolean;
  text: string;
}

export interface TexCmd {
  name: string;
  star: boolean;
  start: number;
  nameEnd: number;
  /** Past the last argument read. */
  end: number;
  /** One slot per argument in the command's signature (stars excluded); null when absent. */
  args: (TexArg | null)[];
  /** End of the source to fold for an unknown command, including adjacent bracketed arguments. */
  fallbackEnd?: number;
}

export interface TexFontGroup {
  open: number;
  /** Past the closing brace. */
  close: number;
  /** The braces belong to a command's text argument. */
  argument: boolean;
  declarations: TexCmd[];
}

export interface TexEnv {
  name: string;
  /** `\begin` */
  start: number;
  /** Past `\begin{name}` and its arguments. */
  beginEnd: number;
  /** `\end{name}`, or the end of the text for an unclosed environment. */
  endStart: number;
  end: number;
  args: (TexArg | null)[];
  /** Index of the enclosing environment in `envs`, or -1. */
  parent: number;
  depth: number;
}

export interface TexMath {
  start: number;
  end: number;
  /** Content range (between the delimiters or inside the environment). */
  open: number;
  close: number;
  display: boolean;
  /** The math environment (`equation`, `align*`, ...), or null for `$`, `\(`, `\[`. */
  env: string | null;
}

export interface TexComment {
  start: number;
  /** End of the line (the line break excluded). */
  end: number;
  /** Nothing but blanks before the `%` on its line. */
  full: boolean;
}

/** nbsp: `~`; char: typed differently from how it prints; space: a spacing command; hidden: prints nothing; break: `\\`. */
export type SpecialKind = "nbsp" | "char" | "space" | "hidden" | "break";

export interface TexSpecial {
  start: number;
  end: number;
  kind: SpecialKind;
  text: string;
}

export interface TexScan {
  commands: TexCmd[];
  fontGroups: TexFontGroup[];
  envs: TexEnv[];
  math: TexMath[];
  comments: TexComment[];
  specials: TexSpecial[];
  /** Verbatim content (`\verb`, verbatim and listing environments), left literal. */
  verbatim: [number, number][];
  /** `\begin{document}`, and the offset just past it; null when there is none. */
  docBeginStart: number | null;
  docBegin: number | null;
  /** `\end{document}`, or null. */
  docEnd: number | null;
}

/**
 * Argument signatures. s: optional star; o: optional key `[..]`; O: optional text `[..]`;
 * m: mandatory text `{..}`; k: mandatory key (a label, a path, a color); v: verbatim
 * (`%` and `\` are literal); c: a control sequence (`\newcommand\foo` or `{\foo}`).
 * Text arguments are scanned for nested LaTeX; the others are not.
 */
export const TEX_SIG: Record<string, string> = {
  part: "sOm",
  chapter: "sOm",
  section: "sOm",
  subsection: "sOm",
  subsubsection: "sOm",
  paragraph: "sOm",
  subparagraph: "sOm",
  textbf: "m",
  textit: "m",
  emph: "m",
  texttt: "m",
  textsc: "m",
  textsf: "m",
  textrm: "m",
  textsl: "m",
  textup: "m",
  textmd: "m",
  textnormal: "m",
  underline: "m",
  uline: "m",
  sout: "m",
  st: "m",
  hl: "m",
  textsuperscript: "m",
  textsubscript: "m",
  mbox: "m",
  fbox: "m",
  text: "m",
  makebox: "oom",
  textcolor: "okm",
  colorbox: "okm",
  fcolorbox: "okkm",
  color: "ok",
  cite: "sOOk",
  citep: "sOOk",
  citet: "sOOk",
  citealp: "sOOk",
  citealt: "sOOk",
  citeauthor: "sOOk",
  citeyear: "sOOk",
  citeyearpar: "sOOk",
  citenum: "k",
  parencite: "sOOk",
  textcite: "sOOk",
  autocite: "sOOk",
  footcite: "OOk",
  nocite: "k",
  ref: "sk",
  eqref: "k",
  autoref: "sk",
  cref: "sk",
  Cref: "sk",
  cpageref: "k",
  pageref: "sk",
  nameref: "sk",
  vref: "k",
  label: "k",
  footnote: "om",
  footnotetext: "om",
  footnotemark: "o",
  thanks: "m",
  marginpar: "om",
  todo: "om",
  url: "v",
  nolinkurl: "v",
  href: "vm",
  path: "v",
  includegraphics: "sok",
  includesvg: "ok",
  includepdf: "ok",
  input: "k",
  include: "k",
  subfile: "k",
  includeonly: "k",
  bibliography: "k",
  bibliographystyle: "k",
  addbibresource: "ok",
  printbibliography: "o",
  caption: "sOm",
  captionof: "skOm",
  subcaption: "Om",
  item: "O",
  bibitem: "ok",
  newblock: "",
  title: "Om",
  author: "Om",
  date: "m",
  affiliation: "m",
  email: "k",
  institute: "m",
  keywords: "m",
  newcommand: "scoom",
  renewcommand: "scoom",
  providecommand: "scoom",
  DeclareRobustCommand: "scoom",
  DeclareMathOperator: "sck",
  newenvironment: "skookk",
  renewenvironment: "skookk",
  newtheorem: "skomo",
  documentclass: "ok",
  usepackage: "ok",
  RequirePackage: "ok",
  definecolor: "kkk",
  graphicspath: "k",
  setcounter: "kk",
  addtocounter: "kk",
  vspace: "sk",
  hspace: "sk",
  setlength: "kk",
  addtolength: "kk",
  newcolumntype: "kok",
  arrayrulecolor: "k",
  rowcolor: "ok",
  cellcolor: "ok",
  columncolor: "ok",
  multicolumn: "kkm",
  multirow: "okokom",
  makecell: "om",
  thead: "om",
  shortstack: "om",
  resizebox: "kkm",
  scalebox: "kom",
  rotatebox: "okm",
  raisebox: "koom",
  hypersetup: "k",
  phantom: "m",
  hphantom: "m",
  vphantom: "m",
  ensuremath: "m",
  ding: "k",
};

/** Arguments of `\begin{env}` after the name. Unknown environments take an optional `[..]`. */
export const ENV_SIG: Record<string, string> = {
  figure: "o",
  "figure*": "o",
  table: "o",
  "table*": "o",
  tabular: "ok",
  "tabular*": "kok",
  tabularx: "kok",
  tabulary: "kok",
  longtable: "ok",
  array: "ok",
  minipage: "ook",
  subfigure: "ok",
  subtable: "ok",
  wrapfigure: "okok",
  wraptable: "okok",
  thebibliography: "k",
  multicols: "kO",
  tcolorbox: "o",
  itemize: "o",
  enumerate: "o",
  description: "o",
  abstract: "",
  document: "",
  center: "",
  flushleft: "",
  flushright: "",
};

export const MATH_ENVS = new Set(
  ["equation", "align", "alignat", "gather", "multline", "flalign", "eqnarray", "displaymath", "math"].flatMap((e) => [e, `${e}*`]),
);
export const VERBATIM_ENVS = new Set(["verbatim", "verbatim*", "Verbatim", "Verbatim*", "lstlisting", "minted", "comment"]);

export const TEX_FONT_STYLES: Readonly<Record<string, "b" | "i" | "tt" | "sc" | "sf">> = {
  bf: "b", bfseries: "b",
  it: "i", itshape: "i", em: "i", sl: "i", slshape: "i",
  tt: "tt", ttfamily: "tt",
  sc: "sc", scshape: "sc",
  sf: "sf", sffamily: "sf",
};

export const TEX_FONT_SIZES: Readonly<Record<string, number>> = {
  tiny: 0.5, scriptsize: 0.7, footnotesize: 0.8, small: 0.9, normalsize: 1,
  large: 1.2, Large: 1.44, LARGE: 1.73, huge: 2.07, Huge: 2.49,
};

const isLetter = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);

const ACCENTS: Record<string, string> = {
  "'": "́",
  "`": "̀",
  "^": "̂",
  '"': "̈",
  "~": "̃",
  "=": "̄",
  ".": "̇",
  c: "̧",
  v: "̌",
  u: "̆",
  H: "̋",
  r: "̊",
  k: "̨",
};

/** Letters typed as commands. */
export const TEX_SYMBOLS: Record<string, string> = {
  ss: "ß",
  o: "ø",
  O: "Ø",
  ae: "æ",
  AE: "Æ",
  oe: "œ",
  OE: "Œ",
  aa: "å",
  AA: "Å",
  l: "ł",
  L: "Ł",
  i: "ı",
  j: "ȷ",
  ldots: "…",
  dots: "…",
  textellipsis: "…",
  LaTeX: "LaTeX",
  TeX: "TeX",
  LaTeXe: "LaTeX2ε",
  textendash: "–",
  textemdash: "—",
  textbullet: "•",
  textdagger: "†",
  dag: "†",
  ddag: "‡",
  textdaggerdbl: "‡",
  S: "§",
  P: "¶",
  copyright: "©",
  textregistered: "®",
  texttrademark: "™",
  textasciitilde: "~",
  textbackslash: "\\",
  textasciicircum: "^",
  textless: "<",
  textgreater: ">",
  textbar: "|",
  textquotedblleft: "“",
  textquotedblright: "”",
  textquoteleft: "‘",
  textquoteright: "’",
  textdegree: "°",
  textpm: "±",
  texttimes: "×",
  checkmark: "✓",
  xspace: "",
  noindent: "",
  indent: "",
  centering: "",
  raggedright: "",
  raggedleft: "",
  par: "",
  quad: " ",
  qquad: "  ",
  enspace: " ",
  thinspace: " ",
  nobreakspace: " ",
  newline: "\n",
  linebreak: "",
  smallskip: "",
  medskip: "",
  bigskip: "",
};

/** pifont `\ding{n}` glyphs used for check marks and stars. */
export const DINGS: Record<string, string> = {
  "51": "✓",
  "52": "✔",
  "53": "✕",
  "54": "✖",
  "55": "✗",
  "56": "✘",
  "72": "★",
  "73": "☆",
  "108": "●",
  "109": "❍",
  "110": "■",
  "113": "❑",
  "115": "▲",
  "116": "▼",
  "117": "◆",
  "118": "❖",
};

// ---------------------------------------------------------------- macros

export interface MacroDef {
  name: string;
  /** Number of arguments, the optional one included. */
  args: number;
  /** Default of the first argument when it is optional. */
  opt?: string;
  body: string;
  /** `\DeclareMathOperator` (body is the operator name; `star` for limits). */
  op?: boolean;
  star?: boolean;
}

export type MacroTable = Record<string, MacroDef>;

/** Read a balanced `{..}` starting at `i` (pure, no CriticMarkup). Returns the index past `}`. */
export function readGroup(src: string, i: number, verbatim = false): number {
  if (src[i] !== "{") return -1;
  let depth = 0;
  for (let p = i; p < src.length; p++) {
    const ch = src[p];
    if (ch === "\\" && !verbatim) {
      p++;
      continue;
    }
    if (ch === "%" && !verbatim) {
      const nl = src.indexOf("\n", p);
      if (nl < 0) return -1;
      p = nl;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return p + 1;
  }
  return -1;
}

const skipBlanks = (src: string, i: number) => {
  while (i < src.length && (src[i] === " " || src[i] === "\t" || src[i] === "\n" || src[i] === "\r")) i++;
  return i;
};

/** Strip line comments, keeping `\%`. */
export function stripComments(src: string): string {
  return src.replace(/(^|[^\\])((?:\\\\)*)%.*$/gm, "$1$2");
}

/**
 * Macro definitions in a LaTeX source: `\newcommand` and friends, `\def`, and
 * `\DeclareMathOperator`. Later definitions win, as in TeX.
 */
export function harvestMacros(src: string): MacroTable {
  const text = stripComments(cleanText(src, "latex"));
  const out: MacroTable = {};
  const re = /\\(newcommand|renewcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|def)(\*?)/g;
  for (const m of text.matchAll(re)) {
    let i = skipBlanks(text, m.index! + m[0].length);
    let name: string | null = null;
    if (text[i] === "{") {
      const close = readGroup(text, i);
      if (close < 0) continue;
      const inner = text.slice(i + 1, close - 1).trim();
      if (/^\\[a-zA-Z@]+$/.test(inner)) name = inner.slice(1);
      i = close;
    } else if (text[i] === "\\") {
      const nm = /^\\([a-zA-Z@]+|.)/.exec(text.slice(i));
      if (nm) {
        name = nm[1];
        i += nm[0].length;
      }
    }
    if (!name) continue;
    if (m[1] === "def") {
      // \def\foo#1#2{...}
      const params = /^(#\d)*/.exec(text.slice(i))![0];
      i += params.length;
      i = skipBlanks(text, i);
      const close = readGroup(text, i);
      if (close < 0) continue;
      out[name] = { name, args: params.length / 2, body: text.slice(i + 1, close - 1) };
      continue;
    }
    if (m[1] === "DeclareMathOperator") {
      i = skipBlanks(text, i);
      const close = readGroup(text, i);
      if (close < 0) continue;
      out[name] = { name, args: 0, body: text.slice(i + 1, close - 1), op: true, star: m[2] === "*" };
      continue;
    }
    let args = 0;
    let opt: string | undefined;
    i = skipBlanks(text, i);
    const n = /^\[(\d)\]/.exec(text.slice(i));
    if (n) {
      args = Number(n[1]);
      i = skipBlanks(text, i + n[0].length);
      if (text[i] === "[") {
        let depth = 0;
        let k = i;
        for (; k < text.length; k++) {
          if (text[k] === "{") depth++;
          else if (text[k] === "}") depth--;
          else if (text[k] === "]" && depth === 0) break;
        }
        opt = text.slice(i + 1, k);
        i = skipBlanks(text, k + 1);
      }
    }
    const close = readGroup(text, i);
    if (close < 0) continue;
    if (m[1] === "providecommand" && out[name]) continue;
    out[name] = { name, args, opt, body: text.slice(i + 1, close - 1) };
  }
  return out;
}

/** `\definecolor{name}{model}{spec}` as CSS colors (HTML, rgb, RGB and gray models). */
/** CSS for a color given in an xcolor model (`HTML`, `rgb`, `RGB`, `gray`), or null. */
function modelColor(model: string, spec: string): string | null {
  const m = model.trim();
  const nums = spec.split(",").map((s) => Number(s.trim()));
  if (/^html$/i.test(m) && /^[0-9a-f]{6}$/i.test(spec.trim())) return `#${spec.trim()}`;
  if (m === "rgb" && nums.length === 3 && nums.every((x) => x >= 0 && x <= 1)) return `rgb(${nums.map((x) => Math.round(x * 255)).join(",")})`;
  if (m === "RGB" && nums.length === 3 && nums.every((x) => x >= 0 && x <= 255)) return `rgb(${nums.map(Math.round).join(",")})`;
  if (m === "gray" && nums.length === 1 && nums[0] >= 0 && nums[0] <= 1) return `rgb(${Array(3).fill(Math.round(nums[0] * 255)).join(",")})`;
  return null;
}

export function harvestColors(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  const text = stripComments(cleanText(src, "latex"));
  for (const m of text.matchAll(/\\definecolor\s*\{([^}]+)\}\s*\{([^}]+)\}\s*\{([^}]+)\}/g)) {
    const css = modelColor(m[2], m[3]);
    if (css) out[m[1].trim()] = css;
  }
  return out;
}

/**
 * CSS for an xcolor color as `\textcolor` takes it: a defined or named color, a model and a
 * value (`[HTML]{D1383D}`), or a mix (`red!50`, shown as its first color). Null when unknown.
 */
export function texColor(spec: string, model: string | undefined, colors: Record<string, string>): string | null {
  const s = spec.trim();
  if (model?.trim()) return modelColor(model, s);
  if (colors[s]) return colors[s];
  const base = s.split("!")[0].trim();
  if (colors[base]) return colors[base];
  return /^[a-z]+$/i.test(base) ? base.toLowerCase() : null;
}

/** The signature of a user macro, in TEX_SIG letters. */
function macroSig(def: MacroDef | undefined): string | null {
  if (!def) return null;
  if (def.args === 0) return "";
  return (def.opt !== undefined ? "O" : "m") + "m".repeat(def.args - 1);
}

// ---------------------------------------------------------------- scanner

/** Ranges the scanner steps over: CriticMarkup delimiters and comment threads. */
function transparent(parsed: Parsed): Map<number, number> {
  const skip = new Map<number, number>();
  for (const c of parsed.changes) {
    if (c.kind === "comment") {
      skip.set(c.start, c.end);
      continue;
    }
    const a = c.start;
    const b = c.bodyEnd;
    skip.set(a, a + 3);
    if (c.kind === "replace") {
      const sep = a + 3 + c.oldText.length;
      skip.set(sep, sep + 2);
    }
    skip.set(b - 3, b);
    if (c.end > b) skip.set(b, c.end);
  }
  return skip;
}

export function scanTex(src: string, parsed: Parsed = parse(src, "latex"), macros: MacroTable = {}): TexScan {
  const n = src.length;
  const skip = transparent(parsed);
  const jump = new Map<number, number>();
  const out: TexScan = {
    commands: [],
    fontGroups: [],
    envs: [],
    math: [],
    comments: [],
    specials: [],
    verbatim: [],
    docBeginStart: null,
    docBegin: null,
    docEnd: null,
  };
  const stack: number[] = [];
  const groups: Omit<TexFontGroup, "close">[] = [];
  const textArgs = new Set<number>();

  const lineEnd = (p: number) => {
    const nl = src.indexOf("\n", p);
    return nl < 0 ? n : nl;
  };

  /** Past the `}` matching the `{` at `i`, or -1. */
  const matchGroup = (i: number, verbatim: boolean): number => {
    let depth = 0;
    const limit = Math.min(n, i + 40000);
    for (let p = i; p < limit; p++) {
      const s = skip.get(p);
      if (s !== undefined) {
        p = s - 1;
        continue;
      }
      const ch = src.charCodeAt(p);
      if (ch === 92 && !verbatim) {
        p++;
        continue;
      }
      if (ch === 37 && !verbatim) {
        p = lineEnd(p);
        continue;
      }
      if (ch === 123) depth++;
      else if (ch === 125 && --depth === 0) return p + 1;
    }
    return -1;
  };

  /** Past the `]` matching the `[` at `i` (braces nest, no blank line), or -1. */
  const matchBracket = (i: number): number => {
    let depth = 0;
    const limit = Math.min(n, i + 2000);
    for (let p = i + 1; p < limit; p++) {
      const s = skip.get(p);
      if (s !== undefined) {
        p = s - 1;
        continue;
      }
      const ch = src[p];
      if (ch === "\\") {
        p++;
        continue;
      }
      if (ch === "\n" && /^\n[ \t]*\n/.test(src.slice(p, p + 40))) return -1;
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === "]" && depth <= 0) return p + 1;
    }
    return -1;
  };

  /** Skip blanks before an argument: spaces always, one line break for mandatory ones. */
  const toArg = (j: number, newline: boolean): number => {
    let k = j;
    let nl = false;
    while (k < n) {
      if (skip.has(k)) break;
      const c = src[k];
      if (c === " " || c === "\t") k++;
      else if (c === "\n" && newline && !nl) {
        nl = true;
        k++;
      } else break;
    }
    return k;
  };

  const parseArgs = (j: number, sig: string): { star: boolean; args: (TexArg | null)[]; end: number } => {
    let star = false;
    const args: (TexArg | null)[] = [];
    let stop = false;
    for (const ch of sig) {
      if (ch === "s") {
        if (src[j] === "*") {
          star = true;
          j++;
        }
        continue;
      }
      if (stop) {
        args.push(null);
        continue;
      }
      if (ch === "o" || ch === "O") {
        const k = toArg(j, false);
        if (src[k] === "[") {
          const close = matchBracket(k);
          if (close > 0) {
            args.push({ open: k, start: k + 1, end: close - 1, close, optional: true, text: src.slice(k + 1, close - 1) });
            j = close;
            continue;
          }
        }
        args.push(null);
        continue;
      }
      const k = toArg(j, true);
      if (ch === "c" && src[k] === "\\") {
        const nm = /^\\([a-zA-Z@]+|.)/.exec(src.slice(k, k + 80));
        if (nm) {
          args.push({ open: k, start: k, end: k + nm[0].length, close: k + nm[0].length, optional: false, text: nm[0] });
          j = k + nm[0].length;
          continue;
        }
      }
      if (src[k] === "{" && !skip.has(k)) {
        const close = matchGroup(k, ch === "v");
        if (close > 0) {
          args.push({ open: k, start: k + 1, end: close - 1, close, optional: false, text: src.slice(k + 1, close - 1) });
          j = close;
          continue;
        }
      }
      args.push(null);
      stop = true;
    }
    return { star, args, end: j };
  };

  const unknownEnd = (at: number): number => {
    let end = at + (src[at] === "*" ? 1 : 0);
    for (;;) {
      const k = toArg(end, false);
      const close = src[k] === "{" ? matchGroup(k, false) : src[k] === "[" ? matchBracket(k) : -1;
      if (close < 0) return end;
      end = close;
    }
  };

  const special = (start: number, end: number, kind: SpecialKind, text: string) => out.specials.push({ start, end, kind, text });

  /** Find `needle` from `from`, stepping over CriticMarkup and escapes. */
  const findClose = (from: number, needle: string, paragraph: boolean): number => {
    for (let p = from; p < n; p++) {
      const s = skip.get(p);
      if (s !== undefined) {
        p = s - 1;
        continue;
      }
      if (src.startsWith(needle, p)) return p;
      if (src[p] === "\\") {
        p++;
        continue;
      }
      if (paragraph && src[p] === "\n" && /^\n[ \t]*\n/.test(src.slice(p, p + 40))) return -1;
    }
    return -1;
  };

  const command = (i: number): number => {
    const c1 = src.charCodeAt(i + 1);
    if (Number.isNaN(c1)) return i + 1;
    if (!isLetter(c1)) {
      const ch = src[i + 1];
      switch (ch) {
        case "\\": {
          let j = i + 2;
          if (src[j] === "*") j++;
          const k = toArg(j, false);
          if (src[k] === "[") {
            const close = matchBracket(k);
            if (close > 0) j = close;
          }
          special(i, j, "break", "\n");
          return j;
        }
        case "(":
        case "[": {
          const closer = ch === "(" ? "\\)" : "\\]";
          const close = findClose(i + 2, closer, false);
          if (close < 0) return i + 2;
          out.math.push({ start: i, end: close + 2, open: i + 2, close, display: ch === "[", env: null });
          return close + 2;
        }
        case "%":
        case "&":
        case "_":
        case "#":
        case "$":
        case "{":
        case "}":
          special(i, i + 2, "char", ch);
          return i + 2;
        case ",":
          special(i, i + 2, "space", " ");
          return i + 2;
        case ";":
        case ":":
          special(i, i + 2, "space", " ");
          return i + 2;
        case " ":
        case "\n":
          special(i, i + 2, "space", " ");
          return i + 2;
        case "!":
        case "@":
        case "-":
        case "/":
          special(i, i + 2, "hidden", "");
          return i + 2;
        default: {
          const acc = ACCENTS[ch];
          if (acc) {
            let j = i + 2;
            let base = "";
            if (src[j] === "{") {
              const close = matchGroup(j, false);
              if (close > 0) {
                base = src.slice(j + 1, close - 1).trim();
                j = close;
              }
            } else if (src[j] && src[j] !== "\\" && !/\s/.test(src[j])) {
              base = src[j];
              j++;
            }
            if (base === "\\i") base = "i";
            if (base.length === 1) {
              special(i, j, "char", (base + acc).normalize("NFC"));
              return j;
            }
          }
          return i + 2;
        }
      }
    }
    let nameEnd = i + 1;
    while (nameEnd < n && isLetter(src.charCodeAt(nameEnd))) nameEnd++;
    const name = src.slice(i + 1, nameEnd);
    // letter-named accents: \c{c}, \v{s}, \H{o}, ... (only when an argument follows)
    if (name.length === 1 && ACCENTS[name] && src[nameEnd] === "{") {
      const close = matchGroup(nameEnd, false);
      const base = close > 0 ? src.slice(nameEnd + 1, close - 1).trim() : "";
      if (close > 0 && base.length === 1) {
        special(i, close, "char", (base + ACCENTS[name]).normalize("NFC"));
        return close;
      }
    }
    if (name === "begin" || name === "end") {
      const k = toArg(nameEnd, false);
      if (src[k] !== "{") return nameEnd;
      const close = matchGroup(k, true);
      if (close < 0) return nameEnd;
      const env = src.slice(k + 1, close - 1).trim();
      if (name === "end") {
        for (let s = stack.length - 1; s >= 0; s--) {
          if (out.envs[stack[s]].name !== env) continue;
          const e = out.envs[stack[s]];
          e.endStart = i;
          e.end = close;
          stack.length = s;
          break;
        }
        if (env === "document") out.docEnd = i;
        return close;
      }
      if (VERBATIM_ENVS.has(env) || MATH_ENVS.has(env)) {
        const endTag = `\\end{${env}}`;
        const at = src.indexOf(endTag, close);
        const endStart = at < 0 ? n : at;
        const end = at < 0 ? n : at + endTag.length;
        if (MATH_ENVS.has(env)) out.math.push({ start: i, end, open: close, close: endStart, display: true, env });
        else {
          out.verbatim.push([close, endStart]);
          out.envs.push({ name: env, start: i, beginEnd: close, endStart, end, args: [], parent: stack.at(-1) ?? -1, depth: stack.length });
        }
        return end;
      }
      const { args, end } = parseArgs(close, ENV_SIG[env] ?? "o");
      for (const a of args) if (a) jump.set(a.open, a.close);
      out.envs.push({ name: env, start: i, beginEnd: end, endStart: n, end: n, args, parent: stack.at(-1) ?? -1, depth: stack.length });
      stack.push(out.envs.length - 1);
      if (env === "document") {
        out.docBeginStart = i;
        out.docBegin = end;
      }
      return end;
    }
    if (name === "verb") {
      let j = nameEnd;
      if (src[j] === "*") j++;
      const delim = src[j];
      if (!delim || /\s/.test(delim)) return j;
      const close = src.indexOf(delim, j + 1);
      if (close < 0 || src.slice(j + 1, close).includes("\n")) return j;
      out.verbatim.push([j + 1, close]);
      out.commands.push({ name, star: false, start: i, nameEnd, end: close + 1, args: [] });
      return close + 1;
    }
    if (name === "def") {
      const nm = /^\s*\\([a-zA-Z@]+|.)((?:#\d)*)\s*/.exec(src.slice(nameEnd, nameEnd + 120));
      if (!nm) return nameEnd;
      const k = nameEnd + nm[0].length;
      const close = src[k] === "{" ? matchGroup(k, false) : -1;
      if (close < 0) return nameEnd;
      const nameArg: TexArg = { open: nameEnd, start: nameEnd, end: k, close: k, optional: false, text: nm[1] };
      const body: TexArg = { open: k, start: k + 1, end: close - 1, close, optional: false, text: src.slice(k + 1, close - 1) };
      jump.set(k, close);
      out.commands.push({ name, star: false, start: i, nameEnd, end: close, args: [nameArg, body] });
      return close;
    }
    const sig = Object.hasOwn(TEX_SIG, name) ? TEX_SIG[name] : macroSig(Object.hasOwn(macros, name) ? macros[name] : undefined);
    const { star, args, end } = parseArgs(nameEnd, sig ?? "");
    const letters = (sig ?? "").replace(/s/g, "");
    args.forEach((a, k) => {
      if (!a) return;
      if ("okvc".includes(letters[k])) jump.set(a.open, a.close);
      else if (letters[k] === "m") textArgs.add(a.open);
    });
    const cmd: TexCmd = { name, star, start: i, nameEnd, end, args };
    if (Object.hasOwn(TEX_FONT_STYLES, name) || Object.hasOwn(TEX_FONT_SIZES, name)) {
      groups.at(-1)?.declarations.push(cmd);
    } else if (sig === null && !Object.hasOwn(TEX_SYMBOLS, name)) cmd.fallbackEnd = unknownEnd(nameEnd);
    out.commands.push(cmd);
    if (name === "ding" && args[0] && DINGS[args[0].text.trim()]) special(i, end, "char", DINGS[args[0].text.trim()]);
    return star ? nameEnd + 1 : nameEnd;
  };

  let i = 0;
  while (i < n) {
    const s = skip.get(i) ?? jump.get(i);
    if (s !== undefined) {
      i = s;
      continue;
    }
    const ch = src.charCodeAt(i);
    if (ch === 37) {
      // %
      const ls = src.lastIndexOf("\n", i - 1) + 1;
      const end = lineEnd(i);
      out.comments.push({ start: i, end, full: /^[ \t]*$/.test(src.slice(ls, i)) });
      i = end;
      continue;
    }
    if (ch === 92) {
      i = command(i);
      continue;
    }
    if (ch === 36) {
      // $
      if (src[i + 1] === "$") {
        const close = findClose(i + 2, "$$", false);
        if (close > i + 2) {
          out.math.push({ start: i, end: close + 2, open: i + 2, close, display: true, env: null });
          i = close + 2;
          continue;
        }
        i += 2;
        continue;
      }
      const close = findClose(i + 1, "$", true);
      if (close > i + 1) {
        out.math.push({ start: i, end: close + 1, open: i + 1, close, display: false, env: null });
        i = close + 1;
        continue;
      }
      i++;
      continue;
    }
    if (ch === 123) groups.push({ open: i, argument: textArgs.delete(i), declarations: [] });
    if (ch === 125) {
      const group = groups.pop();
      if (group?.declarations.length) out.fontGroups.push({ ...group, close: i + 1 });
    }
    if (ch === 126) {
      special(i, i + 1, "nbsp", " ");
      i++;
      continue;
    }
    if (ch === 96) {
      // `
      if (src[i + 1] === "`" && !skip.has(i + 1)) {
        special(i, i + 2, "char", "“");
        i += 2;
      } else {
        special(i, i + 1, "char", "‘");
        i++;
      }
      continue;
    }
    if (ch === 39 && src[i + 1] === "'" && !skip.has(i + 1)) {
      special(i, i + 2, "char", "”");
      i += 2;
      continue;
    }
    if (ch === 45 && src[i + 1] === "-" && !skip.has(i + 1)) {
      if (src[i + 2] === "-" && !skip.has(i + 2)) {
        special(i, i + 3, "char", "—");
        i += 3;
      } else {
        special(i, i + 2, "char", "–");
        i += 2;
      }
      continue;
    }
    i++;
  }
  out.commands.sort((a, b) => a.start - b.start);
  out.specials.sort((a, b) => a.start - b.start);
  out.math.sort((a, b) => a.start - b.start);
  return out;
}

// ---------------------------------------------------------------- structure

export const SECTION_LEVELS: Record<string, number> = {
  part: 0,
  chapter: 1,
  section: 2,
  subsection: 3,
  subsubsection: 4,
  paragraph: 5,
  subparagraph: 6,
};

export interface TexHeading {
  /** 1 for the top level the document uses (`\chapter` when it has chapters, else `\section`). */
  level: number;
  name: string;
  star: boolean;
  /** The command, start to past its title. */
  start: number;
  end: number;
  /** The title argument (CriticMarkup included). */
  title: TexArg;
}

/** Sectioning commands down to `\subsubsection` (and `\paragraph` with `paragraphs`). */
export function texHeadings(scan: TexScan, opts: { paragraphs?: boolean } = {}): TexHeading[] {
  const chapters = scan.commands.some((c) => c.name === "chapter");
  const base = chapters ? 1 : 2;
  const out: TexHeading[] = [];
  for (const c of scan.commands) {
    const raw = SECTION_LEVELS[c.name];
    if (raw === undefined || raw < base - 1) continue;
    if (!opts.paragraphs && raw > 4) continue;
    const title = c.args[1];
    if (!title) continue;
    out.push({ level: Math.max(1, raw - base + 1), name: c.name, star: c.star, start: c.start, end: c.end, title });
  }
  return out;
}

const FLOAT_KIND: Record<string, "figure" | "table" | "algorithm"> = {
  figure: "figure",
  "figure*": "figure",
  wrapfigure: "figure",
  table: "table",
  "table*": "table",
  wraptable: "table",
  algorithm: "algorithm",
  "algorithm*": "algorithm",
};

export type LabelKind = "section" | "figure" | "table" | "algorithm" | "equation" | "item" | "other";

/** What a `\label` numbers, the number `\ref` prints, and where the `\label` is. */
export interface TexLabel {
  num: string;
  kind: LabelKind;
  /** Offset of the `\label` command: in `file` when given, else in the text numbered. */
  at: number;
  /** The file it is in, for the labels of a whole project. */
  file?: string;
}

export interface TexNumbers {
  /** Label key to the number `\ref` prints and what it numbers. */
  labels: Record<string, TexLabel>;
  /** Section number by the heading's start offset (numbered headings only). */
  headings: Record<number, string>;
  /** Caption number by the `\caption` command's start offset. */
  captions: Record<number, { kind: "figure" | "table" | "algorithm"; num: string }>;
  /** Equation numbers (one per numbered row) by the math construct's start offset. */
  equations: Record<number, string[]>;
}

const alpha = (k: number) => {
  let s = "";
  for (let x = k; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};

/** Split math content into rows at top-level `\\` (for numbering align rows). */
export function mathRows(tex: string): string[] {
  const rows: string[] = [];
  let depth = 0;
  let last = 0;
  for (let p = 0; p < tex.length; p++) {
    const ch = tex[p];
    if (ch === "\\") {
      if (tex[p + 1] === "\\" && depth === 0) {
        rows.push(tex.slice(last, p));
        last = p + 2;
      } else if (tex.startsWith("\\begin{", p)) depth++;
      else if (tex.startsWith("\\end{", p)) depth--;
      p++;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
  }
  rows.push(tex.slice(last));
  return rows.filter((r, k) => k < rows.length - 1 || r.trim());
}

/**
 * The numbers LaTeX gives sections, floats and equations, and so what each `\label` prints
 * through `\ref`. Approximate where LaTeX is configurable (counters reset per section,
 * theorem numbering), exact for the usual article.
 */
export function numberTex(src: string, scan: TexScan): TexNumbers {
  const out: TexNumbers = { labels: {}, headings: {}, captions: {}, equations: {} };
  const heads = texHeadings(scan);
  const chapters = scan.commands.some((c) => c.name === "chapter");
  type Ev =
    | { at: number; t: "head"; h: TexHeading }
    | { at: number; t: "appendix" }
    | { at: number; t: "caption"; c: TexCmd }
    | { at: number; t: "label"; key: string }
    | { at: number; t: "math"; m: TexMath }
    | { at: number; t: "item"; c: TexCmd };
  const evs: Ev[] = [];
  for (const h of heads) evs.push({ at: h.start, t: "head", h });
  for (const c of scan.commands) {
    if (c.name === "appendix") evs.push({ at: c.start, t: "appendix" });
    else if ((c.name === "caption" || c.name === "captionof") && !c.star) evs.push({ at: c.start, t: "caption", c });
    else if (c.name === "label" && c.args[0]) evs.push({ at: c.start, t: "label", key: c.args[0].text.trim() });
    else if (c.name === "item") evs.push({ at: c.start, t: "item", c });
  }
  for (const m of scan.math) if (m.env) evs.push({ at: m.start, t: "math", m });
  // labels inside math environments belong to the equation
  for (const m of scan.math) {
    if (!m.env) continue;
    for (const lm of src.slice(m.open, m.close).matchAll(/\\label\s*\{([^}]*)\}/g)) {
      evs.push({ at: m.open + lm.index!, t: "label", key: lm[1].trim() });
    }
  }
  evs.sort((a, b) => a.at - b.at);

  const envAt = (pos: number, pred: (e: TexEnv) => boolean): TexEnv | null => {
    let best: TexEnv | null = null;
    for (const e of scan.envs) if (e.start < pos && pos < e.end && pred(e) && (!best || e.start > best.start)) best = e;
    return best;
  };

  const counters = [0, 0, 0, 0, 0];
  let appendix = false;
  let current = { num: "", kind: "section" as LabelKind };
  const floatCount = { figure: 0, table: 0, algorithm: 0 };
  const floatNums = new Map<number, string>(); // env start -> number
  const subCount = new Map<number, number>(); // parent float start -> sub index
  let eq = 0;
  const eqRows: { start: number; end: number; num: string }[] = [];
  const itemNums = new Map<number, string>();
  const enumCount = new Map<number, number>();

  for (const ev of evs) {
    if (ev.t === "appendix") {
      appendix = true;
      counters.fill(0);
      continue;
    }
    if (ev.t === "head") {
      const { h } = ev;
      if (h.star) continue;
      const lvl = h.level - 1;
      if (lvl > 3) continue;
      counters[lvl]++;
      for (let k = lvl + 1; k < counters.length; k++) counters[k] = 0;
      const top = appendix ? alpha(counters[0]) : String(counters[0]);
      const num = [top, ...counters.slice(1, lvl + 1)].join(".");
      out.headings[h.start] = num;
      current = { num, kind: "section" };
      continue;
    }
    if (ev.t === "caption") {
      const sub = envAt(ev.at, (e) => e.name === "subfigure" || e.name === "subtable");
      const float = envAt(ev.at, (e) => !!FLOAT_KIND[e.name]);
      if (ev.c.name === "captionof") {
        const kind = (ev.c.args[0]?.text.trim() ?? "figure") as "figure" | "table";
        if (kind !== "figure" && kind !== "table") continue;
        floatCount[kind]++;
        const num = `${chapters && counters[0] ? `${counters[0]}.` : ""}${floatCount[kind]}`;
        out.captions[ev.at] = { kind, num };
        current = { num, kind };
        continue;
      }
      if (sub && float && sub.start > float.start) {
        const k = (subCount.get(float.start) ?? 0) + 1;
        subCount.set(float.start, k);
        const kind = FLOAT_KIND[float.name];
        let parent = floatNums.get(float.start);
        if (!parent) {
          // the parent's own caption comes after its subfigures: reserve its number now
          floatCount[kind]++;
          parent = String(floatCount[kind]);
          floatNums.set(float.start, parent);
        }
        const num = `${parent}${String.fromCharCode(96 + k)}`;
        out.captions[ev.at] = { kind, num: `(${String.fromCharCode(96 + k)})` };
        current = { num, kind };
        continue;
      }
      if (!float) continue;
      const kind = FLOAT_KIND[float.name];
      let num = floatNums.get(float.start);
      if (!num) {
        floatCount[kind]++;
        num = String(floatCount[kind]);
        floatNums.set(float.start, num);
      }
      out.captions[ev.at] = { kind, num };
      current = { num, kind };
      continue;
    }
    if (ev.t === "math") {
      const { m } = ev;
      if (!m.env || m.env.endsWith("*") || m.env === "displaymath" || m.env === "math") continue;
      const tex = src.slice(m.open, m.close);
      const nums: string[] = [];
      if (m.env === "equation" || m.env === "multline") {
        if (!/\\(nonumber|notag)\b/.test(tex)) {
          eq++;
          nums.push(String(eq));
          eqRows.push({ start: m.open, end: m.close, num: String(eq) });
        }
      } else {
        let pos = m.open;
        for (const row of mathRows(tex)) {
          const at = src.indexOf(row, pos);
          const start = at < 0 ? pos : at;
          pos = start + row.length;
          if (/\\(nonumber|notag)\b/.test(row) || !row.trim()) continue;
          eq++;
          nums.push(String(eq));
          eqRows.push({ start, end: pos + 2, num: String(eq) });
        }
      }
      out.equations[m.start] = nums;
      continue;
    }
    if (ev.t === "item") {
      const list = envAt(ev.at, (e) => e.name === "enumerate" || e.name === "itemize" || e.name === "description");
      if (list?.name === "enumerate") {
        const k = (enumCount.get(list.start) ?? 0) + 1;
        enumCount.set(list.start, k);
        itemNums.set(ev.at, String(k));
        current = { num: String(k), kind: "item" };
      }
      continue;
    }
    if (ev.t === "label") {
      const row = eqRows.find((r) => ev.at >= r.start && ev.at < r.end);
      if (row) {
        out.labels[ev.key] = { num: row.num, kind: "equation", at: ev.at };
        continue;
      }
      const float = envAt(ev.at, (e) => !!FLOAT_KIND[e.name]);
      if (float && current.kind !== "figure" && current.kind !== "table" && current.kind !== "algorithm") {
        // a label before its caption: give it the float's number once known
        const num = floatNums.get(float.start);
        if (num) {
          out.labels[ev.key] = { num, kind: FLOAT_KIND[float.name], at: ev.at };
          continue;
        }
      }
      out.labels[ev.key] = { ...current, at: ev.at };
    }
  }
  return out;
}

/** Files a source pulls in with `\input`, `\include` and `\subfile`, as written. */
export function texInputs(scan: TexScan): string[] {
  return scan.commands
    .filter((c) => (c.name === "input" || c.name === "include" || c.name === "subfile") && c.args[0])
    .map((c) => c.args[0]!.text.trim())
    .filter(Boolean);
}

/** `.bib` files named by `\bibliography{a,b}` and `\addbibresource{x.bib}`. */
export function texBibFiles(scan: TexScan): string[] {
  const out: string[] = [];
  for (const c of scan.commands) {
    if (c.name === "bibliography" && c.args[0]) out.push(...c.args[0].text.split(",").map((s) => s.trim()).filter(Boolean));
    if (c.name === "addbibresource" && c.args[1]) out.push(c.args[1].text.trim());
  }
  return out.map((f) => (/\.bib$/i.test(f) ? f : `${f}.bib`));
}

/** Directories named by `\graphicspath{{a/}{b/}}`. */
export function texGraphicsPath(scan: TexScan): string[] {
  const c = scan.commands.find((x) => x.name === "graphicspath" && x.args[0]);
  if (!c) return [];
  return [...c.args[0]!.text.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]).filter(Boolean);
}

/** `% !TEX root = ../main.tex` (and `% !TeX program = xelatex`) magic comments. */
export function texMagic(src: string): { root?: string; program?: string } {
  const head = src.slice(0, 2000);
  const root = /^\s*%\s*!\s*TEX\s+root\s*=\s*(.+?)\s*$/im.exec(head)?.[1];
  const program = /^\s*%\s*!\s*TEX\s+(?:TS-)?program\s*=\s*(\w+)/im.exec(head)?.[1]?.toLowerCase();
  return { root, program };
}

/** A file that compiles on its own. */
export function isTexRoot(src: string): boolean {
  return /^[^%\n]*\\documentclass/m.test(src);
}
