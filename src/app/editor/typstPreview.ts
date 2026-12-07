/**
 * Live preview of a Typst file, the counterpart of texPreview.ts: the `.typ` text stays what
 * the editor edits, and decorations hide its syntax except around the cursor.
 *
 * Prose reads as a document: headings, strong and emphasized text, lists, links. Code that
 * only sets things up (`#set`, `#show`, `#let`, `#import` at the top) folds into one card that
 * opens on a click, runs of commented-out lines likewise; other code stays visible but quiet.
 * Math keeps its Typst source (it is not LaTeX, so KaTeX cannot draw it) in a math tint.
 *
 * Runs in two steps around the CriticMarkup layer (livePreview.ts): `typstBlocks` before it,
 * `typstInline` after it.
 */
import { Decoration } from "@codemirror/view";
import { readConfig, scanTypst, type TypstToken } from "../../core/index.ts";
import { fmt } from "../lib/util.ts";
import type { LPContext } from "./livePreview.ts";
import { isOpen, openAt } from "./openBlocks.ts";
import { BlockWidget, BulletWidget, FenceWidget, FoldWidget, LabelWidget, SettingsWidget } from "./widgets.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Tokens per document, computed once per text. */
let cache: { src: string; tokens: TypstToken[] } | null = null;
function tokensOf(src: string): TypstToken[] {
  if (cache?.src !== src) cache = { src, tokens: scanTypst(src) };
  return cache.tokens;
}

export function typstBlocks(ctx: LPContext) {
  const { state, doc, src, parsed, replaceWith, quiet } = ctx;
  const tokens = tokensOf(src);
  const crosses = (a: number, b: number) => parsed.changes.some((c) => c.start < b && c.end > a);
  const cursorIn = (a: number, b: number) => !quiet && state.selection.ranges.some((r) => r.head >= a && r.head <= b);
  const block = (kind: string, a: number, b: number, html: string, cls: string, title: string): boolean => {
    if (isOpen(state, kind, a, b) || crosses(a, b) || cursorIn(a, b) || b <= a) return false;
    const len = b - a;
    const widget = new BlockWidget(`${kind}:${len}`, html, cls, title, (view, from) => openAt(view, kind, from, len));
    replaceWith(a, b, Decoration.replace({ widget, block: true }));
    return true;
  };
  const cfg = readConfig(src);
  const cfgLine = cfg.range && /^\s*\/\//.test(src.slice(cfg.range[0], cfg.range[1])) ? doc.lineAt(cfg.range[0]).number : -1;

  // the setup at the top: statements, comments and blank lines before the first prose (the
  // settings line, drawn on its own, may come first)
  let start = -1;
  let end = 0;
  let any = false;
  for (let l = 1; l <= doc.lines; l++) {
    const line = doc.line(l);
    const text = line.text.trim();
    if (l === cfgLine) {
      if (start >= 0) break;
      continue;
    }
    if (!text) continue;
    if (start < 0) start = line.from;
    const tok = tokens.find((t) => t.from >= line.from && t.from <= line.from + (line.text.length - line.text.trimStart().length));
    if (tok?.kind === "code" && tok.statement) {
      any = true;
      const last = doc.lineAt(Math.max(tok.from, tok.to - 1));
      end = last.to;
      l = last.number;
      continue;
    }
    if (tok?.kind === "comment") {
      const last = doc.lineAt(Math.max(tok.from, tok.to - 1));
      end = last.to;
      l = last.number;
      continue;
    }
    break;
  }
  if (any && end > start && start >= 0) {
    if (!block("preamble", start, end, "", "cm-lp-preamble is-empty", "Setup")) {
      ctx.linesOf(start, end, "cm-lp-texsrc-line");
      ctx.code.add(start, end);
    }
  }

  // runs of two or more commented-out lines
  const full = tokens.filter((t) => t.kind === "comment" && t.from >= end && /^\s*$/.test(src.slice(doc.lineAt(t.from).from, t.from)));
  let run: TypstToken[] = [];
  const flush = () => {
    if (run.length >= 2 || (run.length === 1 && doc.lineAt(run[0].to).number > doc.lineAt(run[0].from).number)) {
      const a = doc.lineAt(run[0].from).from;
      const b = run[run.length - 1].to;
      const first = src.slice(run[0].from, run[0].to).replace(/^(\/\/+|\/\*)\s*/, "").split("\n")[0].slice(0, 80);
      const n = doc.lineAt(b).number - doc.lineAt(a).number + 1;
      block("comments", a, b, `<span class="cm-lp-pre-k">// ${n}</span><span class="cm-lp-cm-first">${esc(first)}</span>`, "cm-lp-commentrun", "Commented out");
    }
    run = [];
  };
  for (const c of full) {
    if (doc.lineAt(c.from).number === cfgLine) continue;
    const prev = run.length ? doc.lineAt(run[run.length - 1].to).number : -2;
    if (doc.lineAt(c.from).number !== prev + 1) flush();
    run.push(c);
  }
  flush();

  // the settings comment
  if (cfgLine > 0) {
    const line = doc.line(cfgLine);
    const inside = !quiet && state.selection.ranges.some((r) => r.to >= line.from && r.from <= line.to);
    if (!inside && ctx.free(line.from, line.to)) {
      const { limit, sections, unit } = cfg.config;
      const parts = [limit ? `Limit ${fmt(limit)} ${unit === "words" ? "words" : "chars"} per ${sections === "none" ? "document" : "section"}` : "No limit"];
      if (sections !== "none") parts.push(`Sections ${sections.toUpperCase()}`);
      replaceWith(line.from, line.to, Decoration.replace({ widget: new SettingsWidget(parts.join(" · ")) }));
    } else ctx.addLine(line.from, "cm-lp-html-line");
  }

  // raw blocks
  for (const t of tokens) {
    if (t.kind !== "raw" || !t.block || ctx.replaced.hits(t.from, t.to)) continue;
    const first = doc.lineAt(t.from);
    const last = doc.lineAt(t.to);
    const inside = ctx.touches(t.from, t.to);
    ctx.linesOf(t.from, t.to, (_l, isFirst, isLast) => `cm-lp-codeblock${isFirst ? " cm-lp-codeblock-first" : ""}${isLast ? " cm-lp-codeblock-last" : ""}`);
    ctx.code.add(t.from, t.to);
    if (!inside && last.number > first.number && first.from === t.from) {
      replaceWith(first.from, first.to, Decoration.replace({ widget: new FenceWidget(t.name ?? "") }));
      if (/^\s*`{3,}\s*$/.test(last.text)) ctx.hideMd(last.from, last.to);
    }
  }
}

export function typstInline(ctx: LPContext) {
  const { doc, src, out, ro, addMark, hideMd, touches, onLines, free, replaceWith, mark } = ctx;
  const tokens = tokensOf(src);
  const visit = (list: TypstToken[], depth: number) => {
    for (const t of list) {
      if (ctx.replaced.contains(t.from, t.to) && t.to > t.from) continue;
      if (ctx.code.contains(t.from, t.to) && t.kind !== "code") continue;
      switch (t.kind) {
        case "heading": {
          const line = doc.lineAt(t.from);
          ctx.addLine(line.from, `cm-lp-h cm-lp-h${Math.min(t.level ?? 1, 4)}`);
          if (!ro && depth === 0) out.push(Decoration.widget({ widget: new FoldWidget(ctx.isFolded(line.to)), side: -1 }).range(line.from));
          if (!onLines(t.from, t.to)) hideMd(t.from, t.to);
          else addMark(t.from, t.to, mark("cm-lp-mdmark"));
          break;
        }
        case "strong":
        case "emph": {
          const close = t.close!;
          addMark(t.from, t.to, mark(t.kind === "strong" ? "cm-lp-strong" : "cm-lp-em"));
          if (!touches(t.from, t.to)) {
            hideMd(t.from, t.from + 1);
            hideMd(close, close + 1);
          }
          break;
        }
        case "raw": {
          if (t.block) break;
          let n = 0;
          while (src[t.from + n] === "`") n++;
          addMark(t.from, t.to, mark("cm-lp-code"));
          if (!touches(t.from, t.to) && t.to - t.from > 2 * n) {
            hideMd(t.from, t.from + n);
            hideMd(t.to - n, t.to);
          }
          break;
        }
        case "math":
          if (t.block) ctx.linesOf(t.from, t.to, "cm-lp-mathsrc-line");
          else addMark(t.from, t.to, mark("cm-lp-mathsrc"));
          ctx.math.add(t.from, t.to);
          break;
        case "comment":
          addMark(t.from, t.to, mark("cm-lp-texcomment"));
          break;
        case "label":
          if (!touches(t.from, t.to)) hideMd(t.from, t.to);
          else addMark(t.from, t.to, mark("cm-lp-texsrc"));
          break;
        case "ref":
          addMark(t.from, t.to, mark("cm-lp-ref"));
          break;
        case "url":
          addMark(t.from, t.to, Decoration.mark({ class: "cm-lp-link", attributes: { "data-href": src.slice(t.from, t.to) } }));
          break;
        case "escape":
          if (!touches(t.from, t.to)) hideMd(t.from, t.from + 1);
          break;
        case "list": {
          const line = doc.lineAt(t.from);
          const indent = t.from - line.from;
          const depthOf = Math.min(5, Math.floor(indent / 2));
          ctx.addLine(line.from, `cm-lp-li cm-lp-li-${depthOf}${t.level === 2 ? " cm-lp-li-ol" : ""}`);
          if (!touches(line.from, t.to) && free(t.from, t.to)) {
            if (indent > 0) hideMd(line.from, t.from);
            const widget = t.level === 1 ? new BulletWidget(depthOf) : t.level === 2 ? new LabelWidget("•", "cm-lp-olnum") : null;
            if (widget) replaceWith(t.from, t.to, Decoration.replace({ widget }));
            else hideMd(t.from, t.to);
          } else addMark(t.from, t.to, mark("cm-lp-mdmark"));
          break;
        }
        case "code":
          code(t, depth);
          break;
      }
    }
  };

  /** A call: links and emphasis read as such, other calls stay as quiet source around their content. */
  const code = (t: TypstToken, depth: number) => {
    if (!free(t.from, t.to)) return;
    const blocks = t.blocks ?? [];
    if (t.statement) {
      const a = doc.lineAt(t.from);
      if (a.from === t.from || !src.slice(a.from, t.from).trim()) ctx.linesOf(t.from, t.to, "cm-lp-texsrc-line");
      else addMark(t.from, t.to, mark("cm-lp-texsrc"));
      ctx.code.add(t.from, t.to);
      return;
    }
    const near = touches(t.from, t.to);
    const style: Record<string, string> = { strong: "cm-lp-strong", emph: "cm-lp-em", underline: "cm-lp-underline", strike: "cm-lp-strike", smallcaps: "cm-lp-sc", highlight: "cm-lp-mark", footnote: "cm-lp-footnote" };
    const last = blocks[blocks.length - 1];
    // `#name(...)[content]` with one trailing content block: hide the head, show the content
    const trailing = last && src[last[1]] === "]" && last[1] + 1 === t.to;
    if (trailing && (t.name === "link" || style[t.name ?? ""])) {
      const [a, b] = last;
      if (t.name === "link") {
        const href = /^#link\(\s*"([^"]*)"/.exec(src.slice(t.from, a))?.[1] ?? "";
        addMark(a, b, Decoration.mark({ class: "cm-lp-link", attributes: { "data-href": href } }));
      } else addMark(a, b, mark(style[t.name!]));
      if (!near) {
        hideMd(t.from, a);
        hideMd(b, t.to);
      } else {
        addMark(t.from, a, mark("cm-lp-texsrc"));
        addMark(b, t.to, mark("cm-lp-texsrc"));
      }
    } else {
      // the code around the content blocks stays visible, quietly
      let at = t.from;
      for (const [a, b] of blocks) {
        if (a > at) addMark(at, a, mark("cm-lp-texsrc"));
        at = b;
      }
      if (t.to > at) addMark(at, t.to, mark("cm-lp-texsrc"));
    }
    if (t.children) visit(t.children, depth + 1);
  };

  visit(tokens, 0);
}
