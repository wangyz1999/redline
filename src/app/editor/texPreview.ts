/**
 * Live preview of a LaTeX file: the source shown as the document it typesets to, the way
 * the markdown preview shows markdown. Nothing is compiled and nothing is converted: the
 * `.tex` text stays what the editor edits, and decorations hide its syntax.
 *
 * Prose stays editable in place: headings, paragraphs, emphasis, captions, footnotes, list
 * items. Commands show their syntax again where the cursor touches them. What is not prose
 * is drawn and opens on a click: the preamble, runs of commented-out lines, tables (drawn
 * from their `tabular`). Math renders with KaTeX and the file's own macros; citations and
 * references read as the PDF prints them, from the project's bibliography and labels.
 *
 * Runs in two steps around the CriticMarkup layer of the shared preview (livePreview.ts):
 * `texBlocks` before it (blocks that hide their content), `texInline` after it.
 */
import { Decoration, type EditorView } from "@codemirror/view";
import {
  SECTION_LEVELS,
  TEX_FONT_SIZES,
  TEX_FONT_STYLES,
  TEX_SIG,
  TEX_SYMBOLS,
  citeLabel,
  parseTabular,
  readConfig,
  texColor,
  texTitle,
  type TexCmd,
  type TexEnv,
} from "../../core/index.ts";
import { texHtml, type TexHtmlContext } from "../lib/texhtml.ts";
import { fmt } from "../lib/util.ts";
import type { LPContext } from "./livePreview.ts";
import { isDismissed, isOpen, openAt } from "./openBlocks.ts";
import { TexTableWidget } from "./texTableWidget.ts";
import { STYLE_CLASS, texInfoField, type TexInfo } from "./texState.ts";
import { BlockWidget, BulletWidget, ChipTextWidget, FoldWidget, ImageWidget, LabelWidget, MathWidget, SettingsWidget, TextWidget } from "./widgets.ts";

const FLOAT_LABEL: Record<string, string> = {
  figure: "Figure",
  "figure*": "Figure",
  wrapfigure: "Figure",
  table: "Table",
  "table*": "Table",
  wraptable: "Table",
  algorithm: "Algorithm",
  "algorithm*": "Algorithm",
};
const TABLE_ENVS = new Set(["tabular", "tabular*", "tabularx", "tabulary", "longtable"]);
const CODE_ENVS = new Set(["verbatim", "verbatim*", "Verbatim", "Verbatim*", "lstlisting", "minted", "algorithmic", "algorithmic*", "filecontents", "filecontents*", "comment"]);
const LIST_ENVS = new Set(["itemize", "enumerate", "description"]);
const QUOTE_ENVS = new Set(["quote", "quotation", "verse"]);
const QUIET_ENVS = new Set(["center", "flushleft", "flushright", "minipage", "subfigure", "subtable", "small", "footnotesize", "scriptsize", "multicols", "adjustbox", "landscape", "table*", "figure*"]);
const FONT_CLASS = { b: STYLE_CLASS.textbf, i: STYLE_CLASS.textit, tt: STYLE_CLASS.texttt, sc: STYLE_CLASS.textsc, sf: STYLE_CLASS.textsf };
const THEOREMS = /^(theorem|lemma|proposition|corollary|definition|remark|example|proof|assumption|hypothesis|conjecture|claim|observation|problem|note)\*?$/;
const CITE = /^(cite|citep|citet|citealp|citealt|citeauthor|citeyear|citeyearpar|citenum|parencite|textcite|autocite|footcite|nocite)$/;
const REF = /^(ref|eqref|autoref|cref|Cref|cpageref|pageref|nameref|vref)$/;
const LAYOUT =
  /^(centering|raggedright|raggedleft|small|footnotesize|scriptsize|tiny|large|Large|LARGE|huge|Huge|normalsize|vspace|hspace|setlength|addtolength|setcounter|addtocounter|noindent|indent|newpage|clearpage|cleardoublepage|pagebreak|nopagebreak|medskip|smallskip|bigskip|vfill|hfill|par|linebreak|newline|resizebox|scalebox|arrayrulecolor|renewcommand|newcommand|providecommand|def|definecolor|usepackage|bibliographystyle|graphicspath|captionsetup|setlist|hypersetup|label|thispagestyle|pagestyle|selectfont|fontsize|color|let|makeatletter|makeatother|tableofcontents|listoffigures|listoftables|onecolumn|twocolumn|balance|FloatBarrier|newtheorem|DeclareMathOperator|newcolumntype|nocite|AND|And|and)$/;
const KIND_WORD: Record<string, string> = { section: "Sec.", figure: "Fig.", table: "Table", algorithm: "Alg.", equation: "Eq.", item: "Item", other: "" };
const CSS_COLOR = /^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([^)]*\)|hsla?\([^)]*\))$/i;
/** Text made only of commands and their bracketed arguments (and a trailing comment). */
const ONLY_CMDS = /^\s*(\\[a-zA-Z@]+\*?(\s*\[[^\]]*\])?(\s*\{(?:[^{}]|\{[^{}]*\})*\})*\s*)+(%.*)?$/;
const LABEL_LINE = /^\s*(\\label\s*\{[^}]*\}\s*)+(%.*)?$/;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function htmlContext(info: TexInfo): TexHtmlContext {
  return { macros: info.macros, colors: info.colors, katexMacros: info.katexMacros, macrosKey: info.macrosKey, labels: info.labels, bib: info.bib };
}

/** The line range [from, to] when `a..b` covers whole lines (only blanks around it on its lines). */
function wholeLines(ctx: LPContext, a: number, b: number): { from: number; to: number } | null {
  const la = ctx.doc.lineAt(a);
  const lb = ctx.doc.lineAt(Math.max(a, b));
  const before = ctx.doc.sliceString(la.from, a);
  const after = ctx.doc.sliceString(b, lb.to);
  if (before.trim() || (after.trim() && !after.trim().startsWith("%"))) return null;
  return { from: la.from, to: lb.to };
}

// ---------------------------------------------------------------- step 1: blocks

export function texBlocks(ctx: LPContext) {
  const { state, doc, src, parsed, replaceWith, quiet, ro } = ctx;
  const info = state.field(texInfoField, false);
  if (!info) return;
  const scan = info.scan;
  const crosses = (a: number, b: number) => parsed.changes.some((c) => c.start < b && c.end > a);
  const cursorIn = (a: number, b: number) => !quiet && state.selection.ranges.some((r) => r.from < b && r.to > a);
  /** Whether a block of `kind` over [a, b] shows its source: opened, or the cursor is in it. */
  const shown = (kind: string, a: number, b: number) => {
    const open = isOpen(state, kind, a, b) || (!isDismissed(state, kind, a, b) && cursorIn(a, b));
    if (open) ctx.shownOpen.push({ kind, from: a, to: b });
    return open;
  };
  /** A card in place of [a, b]; a click opens it as source, and it closes again when the cursor leaves. */
  const block = (kind: string, a: number, b: number, html: string, cls: string, title: string, inline = false): boolean => {
    if (b <= a || !ctx.free(a, b) || shown(kind, a, b) || crosses(a, b)) return false;
    const len = b - a;
    const widget = new BlockWidget(`${kind}:${len}`, html, cls, title, (view, from) => openAt(view, kind, from, len), inline);
    replaceWith(a, b, Decoration.replace({ widget, block: !inline }));
    return true;
  };
  /** Source the preview cannot draw, folded to a small chip with its names. */
  const sourceBox = (start: number, end: number, text: string) => {
    const lines = wholeLines(ctx, start, end);
    const a = lines?.from ?? start;
    const b = lines?.to ?? end;
    if (!ctx.free(a, b) || ctx.code.hits(a, b)) return;
    const inline = !lines && doc.lineAt(a).number === doc.lineAt(b).number;
    if (block("texfold", a, b, esc(text), "cm-lp-texfold", "LaTeX source", inline)) return;
    if (lines) ctx.linesOf(a, b, "cm-lp-texsrc-line");
    else ctx.addMark(a, b, ctx.mark("cm-lp-texsrc"));
    ctx.code.add(a, b);
  };

  // the preamble, up to and with \begin{document}: the title, if there is one
  if (scan.docBegin !== null) {
    const b = doc.lineAt(scan.docBegin).to;
    const title = scan.commands.find((c) => c.name === "title" && c.start < scan.docBegin! && c.args[1]);
    const html = title ? `<div class="cm-lp-pre-title">${texHtml(title.args[1]!.text, htmlContext(info))}</div>` : "";
    if (!block("preamble", 0, b, html, `cm-lp-preamble${html ? "" : " is-empty"}`, "Preamble")) {
      ctx.linesOf(0, b, "cm-lp-texsrc-line");
      ctx.code.add(0, b);
    }
  }

  // \end{document} and what follows
  if (scan.docEnd !== null) {
    const a = doc.lineAt(scan.docEnd).from;
    if (!block("postamble", a, doc.length, "", "cm-lp-texend", "\\end{document}")) {
      ctx.linesOf(a, doc.length, "cm-lp-texsrc-line");
      ctx.code.add(a, doc.length);
    }
  }

  // Environments that stay as source, including an expandable placeholder for TikZ.
  for (const env of scan.envs) {
    if (env.name === "tikzpicture" && env.endStart < env.end) {
      sourceBox(env.start, env.end, "tikzpicture");
    } else if ((env.name === "tikzpicture" || CODE_ENVS.has(env.name)) && ctx.free(env.start, env.end) && !ctx.code.hits(env.start, env.end)) {
      ctx.linesOf(env.start, env.end, (_l, first, last) => `cm-lp-codeblock cm-lp-texcode${first ? " cm-lp-codeblock-first" : ""}${last ? " cm-lp-codeblock-last" : ""}`);
      ctx.code.add(env.start, env.end);
    }
  }

  // the settings comment line
  const cfg = readConfig(src);
  let cfgLine = -1;
  if (cfg.range && /^\s*%/.test(src.slice(cfg.range[0], cfg.range[1]))) cfgLine = doc.lineAt(cfg.range[0]).number;

  // runs of two or more commented-out lines
  const full = scan.comments.filter((c) => c.full && doc.lineAt(c.start).number !== cfgLine && ctx.free(c.start, c.end) && !ctx.code.hits(c.start, c.end));
  let run: typeof full = [];
  const flush = () => {
    if (run.length >= 2) {
      const a = doc.lineAt(run[0].start).from;
      const b = run[run.length - 1].end;
      const first = src.slice(run[0].start, run[0].end).replace(/^%+\s*/, "").slice(0, 80);
      const html = `<span class="cm-lp-pre-k">% ${run.length}</span><span class="cm-lp-cm-first">${esc(first)}</span>`;
      block("comments", a, b, html, "cm-lp-commentrun", "Commented out");
    }
    run = [];
  };
  for (const c of full) {
    const line = doc.lineAt(c.start).number;
    const prev = run.length ? doc.lineAt(run[run.length - 1].start).number : -2;
    if (line !== prev + 1) flush();
    run.push(c);
  }
  flush();

  // tables: a grid edited in place, or their LaTeX while opened
  const ctxHtml = htmlContext(info);
  for (const env of scan.envs) {
    if (!TABLE_ENVS.has(env.name) || !ctx.free(env.start, env.end) || ctx.code.hits(env.start, env.end)) continue;
    if (scan.envs.some((o) => o !== env && TABLE_ENVS.has(o.name) && o.start < env.start && o.end > env.end)) continue;
    const lines = wholeLines(ctx, env.start, env.end);
    let drawn = false;
    if (lines && ctx.free(lines.from, lines.to) && !shown("textable", lines.from, lines.to)) {
      const table = parseTabular(src, env);
      // a change that crosses a cell boundary cannot be drawn cell by cell
      const inside = parsed.changes.filter((c) => c.start < lines.to && c.end > lines.from);
      const fits = inside.every((c) => table?.rows.some((r) => r.cells.some((cell) => c.start >= cell.from && c.end <= cell.to)));
      if (table && table.rows.length && fits) {
        const key = `${src.slice(lines.from, lines.to)}\u0000${inside.map((c) => `${c.id}:${c.start - lines.from}`).join(",")}`;
        const widget = new TexTableWidget(table, lines.from, lines.to - lines.from, inside, ctxHtml, ro, key);
        replaceWith(lines.from, lines.to, Decoration.replace({ widget, block: true }));
        drawn = true;
      }
    }
    if (!drawn) {
      ctx.linesOf(env.start, env.end, (_l, first, last) => `cm-lp-codeblock cm-lp-texcode${first ? " cm-lp-codeblock-first" : ""}${last ? " cm-lp-codeblock-last" : ""}`);
      ctx.code.add(env.start, env.end);
    }
  }

  // Group adjacent unsupported commands. Crossing a line break is allowed only for source-only lines.
  const runs: { start: number; end: number; names: string[] }[] = [];
  for (const c of scan.commands) {
    const end = c.fallbackEnd;
    if (end === undefined || LAYOUT.test(c.name) || !ctx.free(c.start, end) || ctx.code.hits(c.start, end)) continue;
    const last = runs.at(-1);
    if (last && c.start < last.end) continue;
    const name = src.slice(c.start, c.nameEnd + (src[c.nameEnd] === "*" ? 1 : 0));
    if (last && /^[ \t]*$/.test(src.slice(last.end, c.start))) {
      last.end = end;
      last.names.push(name);
    } else runs.push({ start: c.start, end, names: [name] });
  }
  for (let i = 0; i < runs.length; i++) {
    const { start, names } = runs[i];
    let end = runs[i].end;
    if (wholeLines(ctx, start, end)) {
      while (i + 1 < runs.length) {
        const next = runs[i + 1];
        if (doc.lineAt(next.start).number !== doc.lineAt(end).number + 1 || !wholeLines(ctx, next.start, next.end)) break;
        end = next.end;
        names.push(...next.names);
        i++;
      }
    }
    sourceBox(start, end, names.slice(0, 2).join(" ") + (names.length > 2 ? " …" : ""));
  }
}

// ---------------------------------------------------------------- step 2: inline

/** KaTeX source for a math environment: alignment environments become their inline forms. */
export function katexSource(env: string | null, tex: string): string {
  let body = tex.replace(/\\label\s*\{[^}]*\}/g, "").replace(/\\(nonumber|notag)\b/g, "");
  const base = env?.replace(/\*$/, "") ?? "";
  if (base === "align" || base === "flalign" || base === "eqnarray") {
    body = base === "eqnarray" ? `\\begin{array}{rcl}${body}\\end{array}` : `\\begin{aligned}${body}\\end{aligned}`;
  } else if (base === "alignat") {
    const m = /^\s*\{(\d+)\}/.exec(body);
    body = m ? `\\begin{alignedat}{${m[1]}}${body.slice(m[0].length)}\\end{alignedat}` : `\\begin{aligned}${body}\\end{aligned}`;
  } else if (base === "gather" || base === "multline") {
    body = `\\begin{gathered}${body}\\end{gathered}`;
  } else if (base === "equation" && /\\begin\s*\{split\}/.test(body)) {
    body = body.replace(/\\begin\s*\{split\}/, "\\begin{aligned}").replace(/\\end\s*\{split\}/, "\\end{aligned}");
  }
  return body;
}

function widthOf(opts: string | undefined): number | null {
  if (!opts) return null;
  const m = /width\s*=\s*([\d.]*)\s*\\(linewidth|textwidth|columnwidth|hsize)/.exec(opts);
  if (m) return m[1] ? Number(m[1]) : 1;
  return null;
}

export function resolveInput(file: string, info: { root: string | null; doc: string | null }): string | null {
  const base = info.root ?? info.doc;
  if (!base) return null;
  const sep = base.includes("\\") ? "\\" : "/";
  const dir = base.slice(0, Math.max(base.lastIndexOf("\\"), base.lastIndexOf("/")));
  const rel = /\.\w+$/.test(file) ? file : `${file}.tex`;
  if (/^([a-zA-Z]:)?[\\/]/.test(rel)) return rel;
  const parts = `${dir}${sep}${rel.replace(/[\\/]/g, sep)}`.split(sep);
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p !== ".") out.push(p);
  }
  return out.join(sep);
}

export function texInline(ctx: LPContext) {
  const { state, doc, src, out, free, addMark, hideMd, addLine, linesOf, replaceWith, touches, onLines, delims, code, math, ro } = ctx;
  const info = state.field(texInfoField, false);
  if (!info) return;
  const scan = info.scan;
  const isFolded = ctx.isFolded;
  const { parsed } = ctx;
  const crosses = (a: number, b: number) => parsed.changes.some((ch) => ch.start < b && ch.end > a);

  /** A command that prints nothing: layout (`\centering`, `\vspace{..}`) or a user macro that expands to no text. */
  const quietCmd = (c: TexCmd) => {
    if (c.name === "label") return false;
    if (LAYOUT.test(c.name)) return true;
    if (TEX_SIG[c.name] || c.name in TEX_SYMBOLS || SECTION_LEVELS[c.name] !== undefined) return false;
    const v = info.views[c.name];
    return !!v && v.kind === "text" && !v.text;
  };
  /** Lines holding nothing but such commands: drawn as a thin row, their source shown on the cursor's line. */
  const quietLines = new Set<number>();
  {
    const byLine = new Map<number, TexCmd[]>();
    for (const c of scan.commands) {
      const n = doc.lineAt(c.start).number;
      const list = byLine.get(n);
      if (list) list.push(c);
      else byLine.set(n, [c]);
    }
    for (const [n, cmds] of byLine) {
      const line = doc.line(n);
      if (!ONLY_CMDS.test(line.text) || crosses(line.from, line.to)) continue;
      const top = cmds.filter((c) => !cmds.some((o) => o !== c && o.start < c.start && o.end >= c.end));
      if (top.every(quietCmd)) quietLines.add(n);
    }
  }
  const firstInput = scan.commands.find((c) => c.name === "input" || c.name === "include" || c.name === "subfile")?.start ?? Infinity;

  // the settings comment
  const cfg = readConfig(src);
  if (cfg.range && /^\s*%/.test(src.slice(cfg.range[0], cfg.range[1]))) {
    const line = doc.lineAt(cfg.range[0]);
    if (!onLines(line.from, line.to) && free(line.from, line.to)) {
      const { limit, sections, unit } = cfg.config;
      const parts = [limit ? `Limit ${fmt(limit)} ${unit === "words" ? "words" : "chars"} per ${sections === "none" ? "document" : "section"}` : "No limit"];
      if (sections !== "none") parts.push(`Sections ${sections.toUpperCase()}`);
      replaceWith(line.from, line.to, Decoration.replace({ widget: new SettingsWidget(parts.join(" · ")) }));
    }
  }

  // math
  const mathOk = (a: number, b: number) => !code.hits(a, b) && !delims.hits(a, b) && free(a, b) && !math.hits(a, b);
  for (const m of scan.math) {
    if (!mathOk(m.start, m.end)) continue;
    math.add(m.start, m.end);
    const tex = src.slice(m.open, m.close);
    if (m.display) {
      const lines = wholeLines(ctx, m.start, m.end);
      if (touches(m.start, m.end)) {
        if (lines) linesOf(m.start, m.end, "cm-lp-mathsrc-line");
        else addMark(m.start, m.end, ctx.mark("cm-lp-mathsrc"));
        continue;
      }
      const tags = m.env ? info.numbers.equations[m.start] ?? [] : [];
      const widget = new MathWidget(katexSource(m.env, tex), true, !!lines, info.katexMacros, info.macrosKey, tags);
      if (lines) replaceWith(lines.from, lines.to, Decoration.replace({ widget, block: true }));
      else replaceWith(m.start, m.end, Decoration.replace({ widget }));
      continue;
    }
    if (touches(m.start, m.end)) addMark(m.start, m.end, ctx.mark("cm-lp-mathsrc"));
    else replaceWith(m.start, m.end, Decoration.replace({ widget: new MathWidget(tex, false, false, info.katexMacros, info.macrosKey) }));
  }

  // comments left on their own lines or after text
  for (const c of scan.comments) {
    if (!free(c.start, c.end) || code.hits(c.start, c.end)) continue;
    if (c.full) addLine(c.start, "cm-lp-texcomment-line");
    else addMark(c.start, c.end, ctx.mark("cm-lp-texcomment"));
  }

  // environments
  const envLine = (env: TexEnv, which: "begin" | "end") => {
    const a = which === "begin" ? env.start : env.endStart;
    const b = which === "begin" ? env.beginEnd : env.end;
    if (b <= a || a >= doc.length) return null;
    const line = doc.lineAt(a);
    if (which === "begin" && !doc.sliceString(line.from, a).trim() && b <= line.to) {
      // `\begin{table}[t]\centering`: commands that print nothing go with the begin line
      const rest = doc.sliceString(b, line.to);
      if (rest.trim() && !rest.trim().startsWith("%") && ONLY_CMDS.test(rest) && !crosses(b, line.to)) {
        const cmds = scan.commands.filter((c) => c.start >= b && c.start < line.to);
        const top = cmds.filter((c) => !cmds.some((o) => o !== c && o.start < c.start && o.end >= c.end));
        if (top.every(quietCmd)) return { a, b: line.to, line };
      }
    }
    return wholeLines(ctx, a, b) ? { a, b, line } : null;
  };
  const listDepth = (pos: number) => scan.envs.filter((e) => LIST_ENVS.has(e.name) && e.start < pos && pos < e.end).length - 1;
  let theorems = 0;
  for (const env of scan.envs) {
    if (env.name === "document" || code.contains(env.start, env.end) || TABLE_ENVS.has(env.name)) continue;
    if (!free(env.start, env.start + 1) && !free(env.end - 1, env.end)) continue;
    const begin = envLine(env, "begin");
    const end = env.endStart < doc.length ? envLine(env, "end") : null;
    const label = (text: string, cls: string) => {
      if (!begin || !free(begin.a, begin.b) || delims.hits(begin.a, begin.b)) return;
      addLine(begin.a, "cm-lp-envline");
      if (onLines(begin.line.from, begin.line.to)) addMark(begin.a, begin.b, ctx.mark("cm-lp-texsrc"));
      else if (text) replaceWith(begin.a, begin.b, Decoration.replace({ widget: new LabelWidget(text, cls) }));
      else hideMd(begin.a, begin.b);
    };
    const quietEnd = () => {
      if (!end || !free(end.a, end.b) || delims.hits(end.a, end.b)) return;
      addLine(end.a, "cm-lp-envline is-end");
      if (onLines(end.line.from, end.line.to)) addMark(end.a, end.b, ctx.mark("cm-lp-texsrc"));
      else hideMd(end.a, end.b);
    };
    const inner = (cls: string | ((first: boolean, last: boolean) => string)) => {
      const from = begin ? begin.line.to + 1 : env.beginEnd;
      const to = end ? end.line.from - 1 : env.endStart;
      if (to <= from) return;
      linesOf(from, to, (_l, first, last) => (typeof cls === "string" ? cls : cls(first, last)));
    };
    if (env.name === "abstract") {
      label("Abstract", "cm-lp-abstract-label");
      if (begin) addLine(begin.a, "cm-lp-abstract-head");
      inner("cm-lp-abstract");
      quietEnd();
    } else if (env.name === "thebibliography") {
      if (begin) label("References", "cm-lp-bibheading");
      else if (free(env.start, env.beginEnd) && !touches(env.start, env.beginEnd) && !delims.hits(env.start, env.beginEnd)) {
        replaceWith(env.start, env.beginEnd, Decoration.replace({ widget: new LabelWidget("References", "cm-lp-bibheading") }));
      }
      if (end) quietEnd();
      else if (!touches(env.endStart, env.end)) hideMd(env.endStart, env.end);
    } else if (FLOAT_LABEL[env.name]) {
      label("", "");
      linesOf(env.start, Math.min(env.end, doc.length), (_l, first, last) => `cm-lp-float${first ? " cm-lp-float-first" : ""}${last ? " cm-lp-float-last" : ""}`);
      quietEnd();
    } else if (LIST_ENVS.has(env.name)) {
      label("", "");
      quietEnd();
      // continuation lines of items keep the item's indent
      const depth = Math.min(5, Math.max(0, listDepth(env.start + 1)));
      const from = begin ? begin.line.to + 1 : env.beginEnd;
      const to = end ? end.line.from - 1 : env.endStart;
      if (to > from) {
        for (let l = doc.lineAt(from).number; l <= doc.lineAt(to).number; l++) {
          const line = doc.line(l);
          if (!line.text.trim() || /^\s*\\(item|begin|end)\b/.test(line.text)) continue;
          if (scan.envs.some((e) => LIST_ENVS.has(e.name) && e !== env && e.start < line.from && line.from < e.end && e.start > env.start)) continue;
          addLine(line.from, `cm-lp-licont cm-lp-li-${depth}`);
        }
      }
    } else if (QUOTE_ENVS.has(env.name)) {
      label("", "");
      inner("cm-lp-quote");
      quietEnd();
    } else if (THEOREMS.test(env.name)) {
      const name = env.name.replace(/\*$/, "");
      const numbered = !env.name.endsWith("*") && name !== "proof";
      if (numbered) theorems++;
      const title = env.args[0]?.text;
      label(`${name[0].toUpperCase()}${name.slice(1)}${numbered ? ` ${theorems}` : ""}${title ? ` (${texTitle(title, info.macros)})` : ""}.`, "cm-lp-theoremlabel");
      inner("cm-lp-theorem");
      quietEnd();
    } else if (QUIET_ENVS.has(env.name)) {
      label("", "");
      if (env.name === "center" && begin && end) inner("cm-lp-texcenter");
      quietEnd();
    } else {
      label(env.name, "cm-lp-envlabel");
      quietEnd();
    }
  }

  // Font declarations format the rest of their brace group while the prose stays editable.
  const scopedDeclarations = new Set<number>();
  const fontSyntax = (from: number, to: number) => {
    if (code.hits(from, to) || delims.hits(from, to)) return;
    if (touches(from, to)) addMark(from, to, ctx.mark("cm-lp-texsrc"));
    else hideMd(from, to);
  };
  for (const group of scan.fontGroups) {
    if (code.contains(group.open, group.close) || ctx.replaced.contains(group.open, group.close)) continue;
    const close = group.close - 1;
    if (!group.argument) {
      fontSyntax(group.open, group.open + 1);
      fontSyntax(close, group.close);
    }
    for (const c of group.declarations) {
      scopedDeclarations.add(c.start);
      let body = c.end;
      while (src[body] === " " || src[body] === "\t") body++;
      fontSyntax(c.start, body);
      if (body >= close) continue;
      const size = TEX_FONT_SIZES[c.name];
      const style = size === undefined
        ? ctx.mark(FONT_CLASS[TEX_FONT_STYLES[c.name]])
        : Decoration.mark({ class: "cm-lp-texsize", attributes: { style: `--tex-font-scale:${size}` } });
      out.push(style.range(body, close));
    }
  }

  // commands
  const lists = scan.envs.filter((e) => LIST_ENVS.has(e.name));
  const itemCount = new Map<number, number>();
  let footnotes = 0;
  const lastArg = (c: TexCmd) => {
    for (let k = c.args.length - 1; k >= 0; k--) if (c.args[k]) return c.args[k]!;
    return null;
  };
  /** Hide a command's syntax around one of its arguments, or tint it while the cursor is in it. */
  const around = (c: TexCmd, arg: { start: number; end: number; close: number }, touched: boolean) => {
    if (delims.hits(c.start, arg.start) || delims.hits(arg.end, arg.close)) return false;
    if (touched) {
      addMark(c.start, arg.start, ctx.mark("cm-lp-texsrc"));
      addMark(arg.end, arg.close, ctx.mark("cm-lp-texsrc"));
    } else {
      hideMd(c.start, arg.start);
      hideMd(arg.end, Math.max(arg.close, c.end));
    }
    return true;
  };
  /** A command that prints nothing here: hidden, its source dimmed on the cursor's line; a line of only such commands is a thin row. */
  const hideQuiet = (c: TexCmd, onlyLine: RegExp) => {
    if (delims.hits(c.start, c.end)) return;
    const line = doc.lineAt(c.start);
    if (onlyLine.test(line.text) && !crosses(line.from, line.to)) addLine(line.from, "cm-lp-quietline");
    if (onLines(line.from, line.to)) addMark(c.start, c.end, ctx.mark("cm-lp-texlayout"));
    else hideMd(c.start, c.end);
  };
  /** The side of a suggestion [a, b) sits in: struck (deleted, a replacement's old text) or added. */
  const sideOf = (a: number, b: number): "del" | "ins" | null => {
    for (const ch of parsed.changes) {
      if (ch.kind !== "delete" && ch.kind !== "replace" && ch.kind !== "insert") continue;
      const body = ch.start + 3;
      if (ch.kind !== "insert" && a >= body && b <= body + ch.oldText.length) return "del";
      const added = ch.kind === "replace" ? body + ch.oldText.length + 2 : body;
      if (ch.kind !== "delete" && a >= added && b <= added + ch.newText.length) return "ins";
    }
    return null;
  };
  const chip = (c: TexCmd, text: string, cls: string, title: string, onClick?: (view: EditorView) => void) => {
    if (delims.hits(c.start, c.end)) return;
    // a chip draws in its own colours: inside a suggestion it takes the suggestion's look
    const side = sideOf(c.start, c.end);
    if (side) cls += ` is-${side}`;
    if (touches(c.start, c.end)) addMark(c.start, c.end, ctx.mark("cm-lp-texsrc"));
    else replaceWith(c.start, c.end, Decoration.replace({ widget: new ChipTextWidget(text, cls, title, onClick) }));
  };

  for (const c of scan.commands) {
    if (scopedDeclarations.has(c.start) || !free(c.start, c.end) || code.hits(c.start, c.nameEnd) || math.hits(c.start, c.nameEnd) || delims.hits(c.start, c.nameEnd)) continue;
    const name = c.name;
    const touched = touches(c.start, c.end);
    const level = SECTION_LEVELS[name];

    if (level !== undefined) {
      const h = info.headings.find((x) => x.start === c.start);
      const title = c.args[1];
      if (!title) continue;
      if (!h) {
        // \paragraph: a bold run-in heading
        addMark(title.start, title.end, ctx.mark("cm-lp-strong cm-lp-runin"));
        around(c, title, touched);
        continue;
      }
      const line = doc.lineAt(c.start);
      if (doc.sliceString(line.from, c.start).trim()) continue;
      addLine(line.from, `cm-lp-h cm-lp-h${Math.min(h.level, 6)}`);
      if (!ro) out.push(Decoration.widget({ widget: new FoldWidget(isFolded(line.to)), side: -1 }).range(line.from));
      // numbers hold up to the first \input (a file put in there may hold sections of its own)
      const num = scan.docBegin !== null && c.start < firstInput ? info.numbers.headings[c.start] : undefined;
      if (!onLines(line.from, line.to)) {
        if (!around(c, title, false)) continue;
        if (num) out.push(Decoration.widget({ widget: new LabelWidget(num, "cm-lp-secnum"), side: 1 }).range(title.start));
      } else around(c, title, true);
      continue;
    }

    if (STYLE_CLASS[name] || info.views[name]?.kind === "style" || name === "textcolor" || name === "colorbox") {
      const arg = name === "textcolor" || name === "colorbox" ? c.args[2] : c.args[0];
      if (!arg) continue;
      let deco: Decoration;
      if (name === "textcolor" || name === "colorbox" || (info.views[name]?.kind === "style" && (info.views[name] as { color?: string }).color)) {
        const color = name === "textcolor" || name === "colorbox" ? texColor(c.args[1]?.text ?? "", c.args[0]?.text, info.colors) : (info.views[name] as { color?: string }).color!;
        if (!color || !CSS_COLOR.test(color)) continue;
        deco = Decoration.mark({ class: name === "colorbox" ? "cm-lp-colorbox" : "cm-lp-colored", attributes: { style: name === "colorbox" ? `background:color-mix(in srgb, ${color} 30%, transparent)` : `color:${color}` } });
      } else deco = ctx.mark(STYLE_CLASS[name] ?? (info.views[name] as { cls: string }).cls);
      if (arg.end > arg.start) out.push(deco.range(arg.start, arg.end));
      around(c, arg, touched);
      continue;
    }

    if (CITE.test(name)) {
      const arg = lastArg(c);
      if (!arg) continue;
      const keys = arg.text.split(",").map((s) => s.trim()).filter(Boolean);
      const hasBib = Object.keys(info.bib).length > 0;
      const { text, missing } = hasBib ? citeLabel(name, keys, info.bib) : { text: `[${keys.join(", ")}]`, missing: [] as string[] };
      chip(c, name === "nocite" ? "nocite" : text, `cm-lp-cite${missing.length ? " is-missing" : ""}`, "");
      continue;
    }

    if (REF.test(name)) {
      const arg = lastArg(c);
      if (!arg) continue;
      const key = arg.text.trim();
      const l = info.labels[key.split(",")[0].trim()];
      let text = l ? l.num : "??";
      if (name === "eqref") text = `(${text})`;
      else if (l && (name === "autoref" || name === "cref" || name === "Cref" || name === "vref")) text = `${KIND_WORD[l.kind] ?? ""} ${l.num}`.trim();
      else if (name === "pageref" || name === "cpageref") text = "p.";
      else if (name === "nameref") text = key;
      chip(c, text, `cm-lp-ref${l ? "" : " is-missing"}`, "");
      continue;
    }

    switch (name) {
      case "label":
        hideQuiet(c, LABEL_LINE);
        continue;
      case "footnote":
      case "footnotetext": {
        const arg = c.args[1];
        if (!arg) continue;
        footnotes++;
        if (delims.hits(c.start, arg.start) || delims.hits(arg.end, arg.close)) continue;
        addMark(arg.start, arg.end, ctx.mark("cm-lp-footnote"));
        if (touched) around(c, arg, true);
        else {
          replaceWith(c.start, arg.start, Decoration.replace({ widget: new TextWidget(String(footnotes), "cm-lp-fnmark", "Footnote") }));
          hideMd(arg.end, arg.close);
        }
        continue;
      }
      case "href": {
        const url = c.args[0];
        const text = c.args[1];
        if (!url || !text) continue;
        out.push(Decoration.mark({ class: "cm-lp-link", attributes: { "data-href": url.text } }).range(text.start, Math.max(text.start, text.end)));
        if (!touched && !delims.hits(c.start, text.start)) {
          hideMd(c.start, text.start);
          hideMd(text.end, text.close);
        } else addMark(c.start, text.start, ctx.mark("cm-lp-texsrc"));
        continue;
      }
      case "url":
      case "nolinkurl": {
        const url = c.args[0];
        if (!url) continue;
        out.push(Decoration.mark({ class: "cm-lp-link", attributes: { "data-href": url.text } }).range(url.start, Math.max(url.start, url.end)));
        around(c, url, touched);
        continue;
      }
      case "includegraphics":
      case "includesvg": {
        const file = c.args[name === "includegraphics" ? 1 : 1];
        if (!file || delims.hits(c.start, c.end)) continue;
        if (touched) {
          addMark(c.start, c.end, ctx.mark("cm-lp-texsrc"));
          continue;
        }
        const ref = name === "includesvg" && !/\.\w+$/.test(file.text) ? `${file.text.trim()}.svg` : file.text.trim();
        const lines = wholeLines(ctx, c.start, c.end);
        replaceWith(c.start, c.end, Decoration.replace({ widget: new ImageWidget(ref, ref, widthOf(c.args[0]?.text), `cm-lp-image cm-lp-teximage${lines ? " is-block" : ""}`) }));
        continue;
      }
      case "caption":
      case "captionof": {
        const arg = lastArg(c);
        if (!arg) continue;
        const cap = info.numbers.captions[c.start];
        const kind = cap ? cap.kind[0].toUpperCase() + cap.kind.slice(1) : name === "captionof" ? (c.args[0]?.text.trim() ?? "Figure") : "Caption";
        const labelText = cap ? (cap.num.startsWith("(") ? `${cap.num}` : `${kind} ${cap.num}:`) : `${kind}:`;
        addMark(arg.start, arg.end, ctx.mark("cm-lp-caption"));
        if (delims.hits(c.start, arg.start) || delims.hits(arg.end, arg.close)) continue;
        if (touched) around(c, arg, true);
        else {
          replaceWith(c.start, arg.start, Decoration.replace({ widget: new TextWidget(labelText, "cm-lp-caplabel") }));
          hideMd(arg.end, arg.close);
        }
        continue;
      }
      case "input":
      case "include":
      case "subfile": {
        const file = c.args[0]?.text.trim();
        if (!file) continue;
        chip(c, `↳ ${file}`, "cm-lp-inputchip", "");
        continue;
      }
      case "item": {
        const list = lists.filter((e) => e.start < c.start && c.start < e.end).sort((a, b) => b.start - a.start)[0];
        const depth = Math.min(5, Math.max(0, lists.filter((e) => e.start < c.start && c.start < e.end).length - 1));
        const line = doc.lineAt(c.start);
        const atStart = !doc.sliceString(line.from, c.start).trim();
        let marker: string | null = null;
        if (list?.name === "enumerate") {
          const k = (itemCount.get(list.start) ?? 0) + 1;
          itemCount.set(list.start, k);
          marker = `${k}.`;
        }
        if (atStart) addLine(line.from, `cm-lp-li cm-lp-li-${depth}${marker ? " cm-lp-li-ol" : ""}`);
        if (touched || delims.hits(c.start, c.end)) {
          addMark(c.start, c.end, ctx.mark("cm-lp-texsrc"));
          continue;
        }
        const end = c.end + (doc.sliceString(c.end, c.end + 1) === " " ? 1 : 0);
        if (atStart && !doc.sliceString(line.from, c.start).length) {
          // nothing before \item: its indent is the list's
        } else if (atStart) hideMd(line.from, c.start);
        const custom = c.args[0];
        const widget = custom
          ? new TextWidget(`${texTitle(custom.text, info.macros)} `, "cm-lp-itemlabel")
          : marker
            ? new LabelWidget(marker, "cm-lp-olnum")
            : new BulletWidget(depth);
        replaceWith(c.start, end, Decoration.replace({ widget }));
        continue;
      }
      case "bibitem": {
        const key = c.args[1]?.text.trim();
        const entry = key && Object.hasOwn(info.bib, key) ? info.bib[key] : undefined;
        if (entry?.type !== "bibitem" || delims.hits(c.start, c.end)) continue;
        if (touched) addMark(c.start, c.end, ctx.mark("cm-lp-texsrc"));
        else if (entry.label) {
          replaceWith(c.start, c.end, Decoration.replace({ widget: new LabelWidget(`[${entry.label}]`, "cm-lp-bibitem") }));
        } else hideMd(c.start, c.end);
        continue;
      }
      case "newblock":
        hideQuiet(c, /^\s*\\newblock\s*(%.*)?$/);
        continue;
      case "maketitle":
        // the title shows on the preamble card
        hideQuiet(c, /^\s*\\maketitle\s*(%.*)?$/);
        continue;
      case "appendix":
        chip(c, "Appendix", "cm-lp-appendixchip", "\\appendix: sections after this are lettered A, B, …");
        continue;
      case "bibliography":
      case "printbibliography": {
        const files = c.args[0]?.text ?? "";
        const n = Object.keys(info.bib).length;
        chip(c, `References${files ? ` · ${files}` : ""}${n ? ` · ${n} entries` : ""}`, "cm-lp-bibchip", "The bibliography prints here");
        continue;
      }
      case "ding":
        continue; // drawn as a special
      case "title":
      case "author":
      case "date":
        if (c.args[1] ?? c.args[0]) addMark(c.start, c.nameEnd, ctx.mark("cm-lp-texcmd"));
        continue;
    }

    if (LAYOUT.test(name) || (quietCmd(c) && quietLines.has(doc.lineAt(c.start).number))) {
      const line = doc.lineAt(c.start);
      if (quietLines.has(line.number)) {
        addLine(line.from, "cm-lp-quietline");
        if (!onLines(line.from, line.to)) hideMd(c.start, c.end);
        else addMark(c.start, c.end, ctx.mark("cm-lp-texlayout"));
      } else addMark(c.start, c.end, ctx.mark("cm-lp-texlayout"));
      continue;
    }

    const view = info.views[name];
    if (view && !TEX_SIG[name]) {
      if (delims.hits(c.start, c.end)) continue;
      let end = c.end;
      if (src.startsWith("{}", end)) end += 2;
      if (touches(c.start, end)) {
        addMark(c.start, end, ctx.mark("cm-lp-texsrc"));
        continue;
      }
      if (view.kind === "text") {
        if (view.text) replaceWith(c.start, end, Decoration.replace({ widget: new TextWidget(view.text, `cm-lp-macro ${view.cls}`) }));
        else hideMd(c.start, end);
      } else if (view.kind === "math") {
        replaceWith(c.start, end, Decoration.replace({ widget: new MathWidget(view.tex, false, false, info.katexMacros, info.macrosKey) }));
      }
      continue;
    }

    if (name in TEX_SYMBOLS && !TEX_SIG[name]) {
      let end = c.nameEnd;
      if (src.startsWith("{}", end)) end += 2;
      if (touches(c.start, end) || delims.hits(c.start, end)) continue;
      const text = TEX_SYMBOLS[name];
      if (text) replaceWith(c.start, end, Decoration.replace({ widget: new TextWidget(text, "cm-lp-texchar", `\\${name}`) }));
      else hideMd(c.start, end);
      continue;
    }

    // any other command: its name dimmed, its arguments read as text
    addMark(c.start, c.nameEnd + (c.star ? 1 : 0), ctx.mark("cm-lp-texcmd"));
  }

  // characters LaTeX prints differently from how they are typed
  for (const sp of scan.specials) {
    if (!free(sp.start, sp.end) || delims.hits(sp.start, sp.end) || code.hits(sp.start, sp.end) || math.hits(sp.start, sp.end)) continue;
    if (touches(sp.start, sp.end)) continue;
    switch (sp.kind) {
      case "hidden":
        hideMd(sp.start, sp.end);
        break;
      case "break":
        replaceWith(sp.start, sp.end, Decoration.replace({ widget: new TextWidget("↵", "cm-lp-texbreak", "\\\\ (line break)") }));
        break;
      case "nbsp":
        replaceWith(sp.start, sp.end, Decoration.replace({ widget: new TextWidget(" ", "cm-lp-nbsp", "~ (a space that never breaks)") }));
        break;
      default:
        replaceWith(sp.start, sp.end, Decoration.replace({ widget: new TextWidget(sp.text, sp.kind === "char" ? "cm-lp-texchar" : "") }));
    }
  }

  // blank lines read as paragraph spacing
  if (doc.lines < 20000) {
    for (let l = 1; l <= doc.lines; l++) {
      const line = doc.line(l);
      if ((line.length === 0 || /^[ \t]+$/.test(line.text)) && !code.hits(line.from, line.to + 1)) out.push(ctx.lineDeco("cm-lp-blank").range(line.from));
    }
  }
}
