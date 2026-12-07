/**
 * Clean LaTeX as HTML, for what the page shows but does not edit in place: a table drawn
 * from its `tabular`, the title in the preamble card. Built on the core's print tree
 * (`texInline`), with math through KaTeX and citations and references labelled.
 */
import { citeLabel, parse, readGroup, texInline, type BibEntry, type MacroTable, type TexNode, type TexNumbers } from "../../core/index.ts";
import { renderTex } from "../editor/widgets.ts";

export interface TexHtmlContext {
  macros: MacroTable;
  colors: Record<string, string>;
  katexMacros: Record<string, string>;
  macrosKey: string;
  labels: TexNumbers["labels"];
  bib: Record<string, BibEntry>;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const TAG: Record<string, [string, string]> = {
  b: ["<b>", "</b>"],
  i: ["<i>", "</i>"],
  tt: ['<code class="cm-lp-code">', "</code>"],
  sc: ['<span class="cm-lp-sc">', "</span>"],
  u: ["<u>", "</u>"],
  s: ["<s>", "</s>"],
  sup: ["<sup>", "</sup>"],
  sub: ["<sub>", "</sub>"],
  sf: ['<span class="cm-lp-sf">', "</span>"],
  rm: ["<span>", "</span>"],
};

const CSS_COLOR = /^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([^)]*\)|hsla?\([^)]*\))$/i;

export function nodesHtml(nodes: TexNode[], ctx: TexHtmlContext): string {
  let out = "";
  for (const n of nodes) {
    switch (n.t) {
      case "text":
        out += esc(n.s);
        break;
      case "style":
        if (n.style === "color") {
          const c = n.color && CSS_COLOR.test(n.color) ? n.color : "";
          out += `<span class="cm-lp-colored"${c ? ` style="color:${c}"` : ""}>${nodesHtml(n.kids, ctx)}</span>`;
        } else {
          const [a, b] = TAG[n.style] ?? ["<span>", "</span>"];
          out += a + nodesHtml(n.kids, ctx) + b;
        }
        break;
      case "math":
        out += renderTex(n.tex.trim(), n.display, ctx.katexMacros, ctx.macrosKey);
        break;
      case "cite": {
        const has = Object.keys(ctx.bib).length > 0;
        const { text, missing } = has ? citeLabel(n.cmd, n.keys, ctx.bib) : { text: `[${n.keys.join(", ")}]`, missing: [] };
        out += `<span class="cm-lp-cite${missing.length ? " is-missing" : ""}">${esc(text)}</span>`;
        break;
      }
      case "ref": {
        const l = ctx.labels[n.key];
        out += `<span class="cm-lp-ref${l ? "" : " is-missing"}">${esc(l ? (n.cmd === "eqref" ? `(${l.num})` : l.num) : "??")}</span>`;
        break;
      }
      case "foot":
        out += `<sup class="cm-lp-fnmark">*</sup>`;
        break;
      case "link":
        out += /^https?:\/\//i.test(n.url) ? `<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${nodesHtml(n.kids, ctx)}</a>` : nodesHtml(n.kids, ctx);
        break;
      case "br":
        out += "<br>";
        break;
    }
  }
  return out;
}

export function texHtml(src: string, ctx: TexHtmlContext): string {
  return nodesHtml(texInline(src, { macros: ctx.macros, colors: ctx.colors, floats: "drop" }), ctx);
}

/** Split at top-level separators: `\\` (rows) or `&` (cells), skipping groups and escapes. */
function splitTop(s: string, sep: "row" | "cell"): string[] {
  const out: string[] = [];
  let depth = 0;
  let last = 0;
  let math = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "%") {
      const nl = s.indexOf("\n", i);
      i = nl < 0 ? s.length : nl;
      continue;
    }
    if (ch === "\\") {
      if (sep === "row" && s[i + 1] === "\\" && depth === 0 && !math) {
        out.push(s.slice(last, i));
        let j = i + 2;
        if (s[j] === "*") j++;
        const opt = /^\s*\[[^\]]*\]/.exec(s.slice(j));
        if (opt) j += opt[0].length;
        last = j;
        i = j - 1;
        continue;
      }
      i++;
      continue;
    }
    if (ch === "$") math = !math;
    else if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (ch === "&" && sep === "cell" && depth === 0 && !math) {
      out.push(s.slice(last, i));
      last = i + 1;
    }
  }
  out.push(s.slice(last));
  return out;
}

/** Column alignments from a tabular column spec (`l|c|r`, `p{3cm}`, `*{3}{c}`, `@{}`, `>{..}`). */
export function colAligns(spec: string): string[] {
  const out: string[] = [];
  let s = spec.replace(/\*\s*\{(\d+)\}\s*\{([^{}]*)\}/g, (_, n, x) => x.repeat(Number(n)));
  s = s.replace(/[@!<>]\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "l" || ch === "L") out.push("left");
    else if (ch === "c" || ch === "C" || ch === "S") out.push("center");
    else if (ch === "r" || ch === "R") out.push("right");
    else if (ch === "p" || ch === "m" || ch === "b" || ch === "X") {
      out.push("left");
      if (s[i + 1] === "{") {
        const close = readGroup(s, i + 1);
        if (close > 0) i = close - 1;
      }
    }
  }
  return out;
}

const RULES = /\\(hline|toprule|midrule|bottomrule|cmidrule|cline|addlinespace|specialrule|morecmidrules|endhead|endfirsthead|endfoot|endlastfoot|hdashline|Xhline)\b(\s*\([^)]*\))?(\s*\[[^\]]*\])?(\s*\{[^}]*\})*/g;

/** A tabular body as an HTML table (rules become borders, `\multicolumn` a colspan). */
export function tabularHtml(body: string, spec: string, ctx: TexHtmlContext): string {
  const aligns = colAligns(spec);
  const rows = splitTop(body, "row");
  let html = '<table class="cm-lp-textable"><tbody>';
  let ruleAbove = false;
  let count = 0;
  for (const raw of rows) {
    let row = raw;
    const hadRule = RULES.test(row);
    RULES.lastIndex = 0;
    row = row.replace(RULES, "");
    let bg = "";
    row = row.replace(/\\rowcolor\s*(\[[^\]]*\])?\s*\{([^}]*)\}/g, (_, _m, c) => {
      bg = ctx.colors[c.trim()] ?? c.trim();
      return "";
    });
    if (!row.replace(/%.*$/gm, "").trim()) {
      if (hadRule) ruleAbove = true;
      continue;
    }
    const cls = [ruleAbove || (hadRule && /^\s*\\(hline|toprule|midrule)/.test(raw)) ? "rule-above" : ""].filter(Boolean).join(" ");
    ruleAbove = false;
    html += `<tr${cls ? ` class="${cls}"` : ""}${bg && CSS_COLOR.test(bg) ? ` style="background:color-mix(in srgb, ${bg} 22%, transparent)"` : ""}>`;
    let col = 0;
    for (const cellRaw of splitTop(row, "cell")) {
      let cell = cellRaw.trim();
      let span = 1;
      let align = aligns[col] ?? "left";
      let cellBg = "";
      cell = cell.replace(/\\cellcolor\s*(\[[^\]]*\])?\s*\{([^}]*)\}/g, (_, _m, c) => {
        cellBg = ctx.colors[c.trim()] ?? c.trim();
        return "";
      });
      const mc = /^\\multicolumn\s*\{(\d+)\}\s*\{([^}]*)\}\s*\{/.exec(cell);
      if (mc) {
        span = Number(mc[1]);
        align = colAligns(mc[2])[0] ?? align;
        const close = readGroup(cell, mc[0].length - 1);
        cell = close > 0 ? cell.slice(mc[0].length, close - 1) + cell.slice(close) : cell;
      }
      const style = [`text-align:${align}`, cellBg && CSS_COLOR.test(cellBg) ? `background:color-mix(in srgb, ${cellBg} 30%, transparent)` : ""].filter(Boolean).join(";");
      html += `<td${span > 1 ? ` colspan="${span}"` : ""} style="${style}">${texHtml(cell, ctx)}</td>`;
      col += span;
    }
    html += "</tr>";
    count++;
  }
  html += "</tbody></table>";
  return count ? html : "";
}

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * A LaTeX table cell's source as HTML, CriticMarkup included. `idAt(localOffset)` gives the
 * document-wide id of the change starting there, so marks in a cell link to their cards.
 */
export function texCellHtml(raw: string, ctx: TexHtmlContext, idAt: (local: number) => number | undefined = () => undefined): string {
  const { segments } = parse(raw, "latex");
  let html = "";
  for (const seg of segments) {
    if (seg.type === "text") {
      html += texHtml(seg.text, ctx);
      continue;
    }
    const c = seg.change;
    const id = idAt(c.start);
    const attr = id === undefined ? "" : ` data-change-id="${id}"`;
    const part = (tag: string, cls: string, text: string) => (text ? `<${tag} class="${cls}"${attr}>${texHtml(text, ctx)}</${tag}>` : "");
    if (c.kind === "insert") html += part("ins", "cm-lp-ins", c.newText);
    else if (c.kind === "delete") html += part("del", "cm-lp-del", c.oldText);
    else if (c.kind === "replace") html += part("del", "cm-lp-del", c.oldText) + part("ins", "cm-lp-ins", c.newText);
    else if (c.kind === "highlight") html += part("mark", "cm-lp-mark", c.oldText);
    const thread = c.notes.filter((n) => n.text.trim());
    if (thread.length) html += `<span class="cm-lp-chip mini"${attr} title="${escAttr(thread.map((n) => n.text).join("\n"))}">${thread.length}</span>`;
  }
  return html;
}
