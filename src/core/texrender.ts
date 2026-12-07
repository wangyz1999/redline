/**
 * Clean LaTeX (no CriticMarkup) as a small tree of what it prints: text, styles, math,
 * citations, references, footnotes. The page renders the tree to HTML where it cannot edit
 * in place (table cells, captions in cards, the title); counting renders it to plain text.
 *
 * User macros are expanded by substituting their arguments, a few levels deep, so
 * `\newcommand{\model}{\textsc{Atlas}\xspace}` reads as "Atlas" in small capitals.
 */
import { DINGS, MATH_ENVS, TEX_SIG, TEX_SYMBOLS, VERBATIM_ENVS, readGroup, texColor, type MacroDef, type MacroTable } from "./tex.js";

export type TexStyle = "b" | "i" | "tt" | "sc" | "u" | "s" | "sup" | "sub" | "sf" | "rm" | "color";

export type TexNode =
  | { t: "text"; s: string }
  | { t: "style"; style: TexStyle; color?: string; kids: TexNode[] }
  | { t: "math"; tex: string; display: boolean }
  | { t: "cite"; cmd: string; keys: string[] }
  | { t: "ref"; cmd: string; key: string }
  | { t: "foot"; kids: TexNode[] }
  | { t: "link"; url: string; kids: TexNode[] }
  | { t: "br" };

export const STYLE_CMDS: Record<string, TexStyle> = {
  textbf: "b",
  textit: "i",
  emph: "i",
  textsl: "i",
  texttt: "tt",
  textsc: "sc",
  textsf: "sf",
  textrm: "rm",
  textup: "rm",
  textmd: "rm",
  textnormal: "rm",
  underline: "u",
  uline: "u",
  sout: "s",
  st: "s",
  textsuperscript: "sup",
  textsubscript: "sub",
};

const DECLARATIONS: Record<string, TexStyle> = {
  bf: "b",
  bfseries: "b",
  it: "i",
  itshape: "i",
  em: "i",
  sl: "i",
  slshape: "i",
  tt: "tt",
  ttfamily: "tt",
  sc: "sc",
  scshape: "sc",
  sffamily: "sf",
  sf: "sf",
};

const CITE = /^(cite|citep|citet|citealp|citealt|citeauthor|citeyear|citeyearpar|citenum|parencite|textcite|autocite|footcite)$/;
const REF = /^(ref|eqref|autoref|cref|Cref|cpageref|pageref|nameref|vref)$/;
/** Commands whose arguments print nothing. */
const SILENT = /^(label|vspace|hspace|setlength|addtolength|setcounter|addtocounter|usepackage|documentclass|RequirePackage|definecolor|graphicspath|newcolumntype|arrayrulecolor|rowcolor|cellcolor|columncolor|hypersetup|bibliographystyle|bibliography|addbibresource|nocite|newcommand|renewcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|newenvironment|renewenvironment|newtheorem|includegraphics|includesvg|includepdf|input|include|subfile|includeonly|phantom|vphantom|footnotemark|color|def|maketitle|tableofcontents|printbibliography|appendix|caption|captionof|thanks|bibitem|todo|marginpar)$/;

export interface InlineOptions {
  macros?: MacroTable;
  colors?: Record<string, string>;
  /** What to do with figure and table environments: keep only their captions, or drop them. */
  floats?: "caption" | "drop";
  /** Keep footnote text. */
  footnotes?: boolean;
}

const FLOATS = /^(figure|table|wrapfigure|wraptable|algorithm)\*?$/;
const DROP_ENVS = /^(tabular\*?|tabularx|tabulary|longtable|array|algorithmic|tikzpicture|thebibliography|filecontents\*?)$/;

function substitute(def: MacroDef, args: string[]): string {
  return def.body.replace(/#(\d)/g, (_, d) => args[Number(d) - 1] ?? "");
}

/** Parse clean LaTeX into print nodes. */
export function texInline(src: string, opts: InlineOptions = {}, depth = 0): TexNode[] {
  const out: TexNode[] = [];
  const macros = opts.macros ?? {};
  const n = src.length;
  let buf = "";
  const flush = () => {
    if (buf) out.push({ t: "text", s: buf });
    buf = "";
  };
  const push = (node: TexNode) => {
    flush();
    out.push(node);
  };
  const sub = (s: string) => (depth > 12 ? [{ t: "text", s } as TexNode] : texInline(s, opts, depth + 1));

  /** Read arguments by signature from `j`; returns their texts and the end. */
  const readArgs = (j: number, sig: string): { star: boolean; args: (string | null)[]; end: number } => {
    let star = false;
    const args: (string | null)[] = [];
    for (const ch of sig) {
      if (ch === "s") {
        if (src[j] === "*") {
          star = true;
          j++;
        }
        continue;
      }
      let k = j;
      while (k < n && (src[k] === " " || src[k] === "\t" || (src[k] === "\n" && ch !== "o" && ch !== "O"))) k++;
      if (ch === "o" || ch === "O") {
        if (src[k] === "[") {
          let d = 0;
          let p = k + 1;
          for (; p < n; p++) {
            if (src[p] === "{") d++;
            else if (src[p] === "}") d--;
            else if (src[p] === "]" && d <= 0) break;
          }
          if (p < n) {
            args.push(src.slice(k + 1, p));
            j = p + 1;
            continue;
          }
        }
        args.push(null);
        continue;
      }
      if (ch === "c" && src[k] === "\\") {
        const m = /^\\([a-zA-Z@]+|.)/.exec(src.slice(k));
        if (m) {
          args.push(m[0]);
          j = k + m[0].length;
          continue;
        }
      }
      if (src[k] === "{") {
        const close = readGroup(src, k, ch === "v");
        if (close > 0) {
          args.push(src.slice(k + 1, close - 1));
          j = close;
          continue;
        }
      }
      // a single token as the argument (`\textbf x`)
      if (ch === "m" && k < n && !/[\s}\]]/.test(src[k])) {
        const m = /^\\[a-zA-Z]+|^./.exec(src.slice(k))!;
        args.push(m[0]);
        j = k + m[0].length;
        continue;
      }
      args.push(null);
    }
    return { star, args, end: j };
  };

  let i = 0;
  while (i < n) {
    const ch = src[i];
    if (ch === "%") {
      const nl = src.indexOf("\n", i);
      i = nl < 0 ? n : nl + 1;
      // a comment eats the line break too, as in TeX
      continue;
    }
    if (ch === "{") {
      const close = readGroup(src, i);
      if (close < 0) {
        i++;
        continue;
      }
      let inner = src.slice(i + 1, close - 1);
      const decl = /^\s*\\([a-zA-Z]+)\b\s*/.exec(inner);
      if (decl && DECLARATIONS[decl[1]]) {
        inner = inner.slice(decl[0].length);
        push({ t: "style", style: DECLARATIONS[decl[1]], kids: sub(inner) });
      } else if (decl && decl[1] === "color") {
        const g = /^\s*\\color\s*\{([^}]*)\}\s*/.exec(inner);
        if (g) push({ t: "style", style: "color", color: opts.colors?.[g[1].trim()] ?? g[1].trim(), kids: sub(inner.slice(g[0].length)) });
        else for (const k of sub(inner)) push(k);
      } else for (const k of sub(inner)) push(k);
      i = close;
      continue;
    }
    if (ch === "}") {
      i++;
      continue;
    }
    if (ch === "$") {
      const display = src[i + 1] === "$";
      const open = i + (display ? 2 : 1);
      let p = open;
      for (; p < n; p++) {
        if (src[p] === "\\") {
          p++;
          continue;
        }
        if (src.startsWith(display ? "$$" : "$", p)) break;
      }
      if (p >= n) {
        buf += "$";
        i++;
        continue;
      }
      push({ t: "math", tex: src.slice(open, p), display });
      i = p + (display ? 2 : 1);
      continue;
    }
    if (ch === "~") {
      buf += " ";
      i++;
      continue;
    }
    if (ch === "`") {
      if (src[i + 1] === "`") {
        buf += "“";
        i += 2;
      } else {
        buf += "‘";
        i++;
      }
      continue;
    }
    if (ch === "'" && src[i + 1] === "'") {
      buf += "”";
      i += 2;
      continue;
    }
    if (ch === "-" && src[i + 1] === "-") {
      if (src[i + 2] === "-") {
        buf += "—";
        i += 3;
      } else {
        buf += "–";
        i += 2;
      }
      continue;
    }
    if (ch === "&") {
      buf += " ";
      i++;
      continue;
    }
    if (ch !== "\\") {
      buf += ch;
      i++;
      continue;
    }
    // a command
    const c1 = src[i + 1] ?? "";
    if (!/[a-zA-Z]/.test(c1)) {
      if (c1 === "\\") {
        let j = i + 2;
        if (src[j] === "*") j++;
        if (src[j] === "[") {
          const close = src.indexOf("]", j);
          if (close > 0) j = close + 1;
        }
        push({ t: "br" });
        i = j;
        continue;
      }
      if (c1 === "(" || c1 === "[") {
        const close = src.indexOf(c1 === "(" ? "\\)" : "\\]", i + 2);
        if (close > 0) {
          push({ t: "math", tex: src.slice(i + 2, close), display: c1 === "[" });
          i = close + 2;
          continue;
        }
      }
      if ("%&_#${}".includes(c1)) buf += c1;
      else if (c1 === ",") buf += " ";
      else if (c1 === ";" || c1 === ":" || c1 === " " || c1 === "\n") buf += " ";
      else if ("'`^\"~=.".includes(c1)) {
        // accent: \"o, \'{e}
        const acc: Record<string, string> = { "'": "́", "`": "̀", "^": "̂", '"': "̈", "~": "̃", "=": "̄", ".": "̇" };
        let j = i + 2;
        let base = src[j] ?? "";
        if (base === "{") {
          const close = readGroup(src, j);
          base = close > 0 ? src.slice(j + 1, close - 1).replace(/^\\i$/, "i") : "";
          j = close > 0 ? close : j + 1;
        } else j++;
        buf += (base + acc[c1]).normalize("NFC");
        i = j;
        continue;
      }
      i += 2;
      continue;
    }
    let nameEnd = i + 1;
    while (nameEnd < n && /[a-zA-Z]/.test(src[nameEnd])) nameEnd++;
    const name = src.slice(i + 1, nameEnd);
    if (name === "begin") {
      const m = /^\s*\{([^}]*)\}/.exec(src.slice(nameEnd));
      if (!m) {
        i = nameEnd;
        continue;
      }
      const env = m[1].trim();
      const bodyStart = nameEnd + m[0].length;
      const endTag = `\\end{${env}}`;
      // nested environments of the same name
      let at = bodyStart;
      let d = 1;
      let close = -1;
      while (at < n) {
        const b = src.indexOf(`\\begin{${env}}`, at);
        const e = src.indexOf(endTag, at);
        if (e < 0) break;
        if (b >= 0 && b < e) {
          d++;
          at = b + 1;
          continue;
        }
        if (--d === 0) {
          close = e;
          break;
        }
        at = e + 1;
      }
      const bodyEnd = close < 0 ? n : close;
      const after = close < 0 ? n : close + endTag.length;
      let body = src.slice(bodyStart, bodyEnd);
      if (MATH_ENVS.has(env)) {
        push({ t: "math", tex: body, display: true });
      } else if (VERBATIM_ENVS.has(env)) {
        buf += body;
      } else if (FLOATS.test(env)) {
        if (opts.floats !== "drop") {
          for (const cap of body.matchAll(/\\caption\*?\s*(\[[^\]]*\])?\s*\{/g)) {
            const g = readGroup(body, cap.index! + cap[0].length - 1);
            if (g > 0) {
              for (const k of sub(body.slice(cap.index! + cap[0].length, g - 1))) push(k);
              push({ t: "br" });
            }
          }
        }
      } else if (!DROP_ENVS.test(env)) {
        // skip the environment's own arguments, then its body prints
        body = body.replace(/^\s*(\[[^\]]*\])?(\{[^}]*\})*/, (s) => (/^(itemize|enumerate|description|abstract|center|quote|quotation|document)$/.test(env) ? s.replace(/\[[^\]]*\]/, "") : ""));
        push({ t: "br" });
        for (const k of sub(body)) push(k);
        push({ t: "br" });
      }
      i = after;
      continue;
    }
    if (name === "end") {
      const m = /^\s*\{[^}]*\}/.exec(src.slice(nameEnd));
      i = nameEnd + (m ? m[0].length : 0);
      continue;
    }
    if (name === "verb") {
      const delim = src[nameEnd];
      const close = delim ? src.indexOf(delim, nameEnd + 1) : -1;
      if (close > 0) {
        push({ t: "style", style: "tt", kids: [{ t: "text", s: src.slice(nameEnd + 1, close) }] });
        i = close + 1;
        continue;
      }
    }
    const def = macros[name];
    if (def && !TEX_SIG[name]) {
      const sig = def.args === 0 ? "" : (def.opt !== undefined ? "O" : "m") + "m".repeat(def.args - 1);
      const r = readArgs(nameEnd, sig);
      if (def.op) {
        push({ t: "math", tex: `\\operatorname{${def.body}}`, display: false });
      } else {
        const args = r.args.map((a, k) => a ?? (k === 0 && def.opt !== undefined ? def.opt : ""));
        for (const k of sub(substitute(def, args))) push(k);
      }
      i = r.end;
      continue;
    }
    if (name in TEX_SYMBOLS && !TEX_SIG[name]) {
      buf += TEX_SYMBOLS[name];
      i = nameEnd;
      if (src[i] === "{" && src[i + 1] === "}") i += 2; // `\LaTeX{}`
      continue;
    }
    const sig = TEX_SIG[name];
    if (sig === undefined) {
      // unknown command: drop the name, keep what follows (its arguments print as text)
      i = nameEnd;
      while (src[i] === " " && i === nameEnd) i++;
      continue;
    }
    const r = readArgs(nameEnd, sig);
    const a = r.args;
    i = r.end;
    if (STYLE_CMDS[name]) {
      push({ t: "style", style: STYLE_CMDS[name], kids: sub(a[0] ?? "") });
    } else if (CITE.test(name)) {
      const keys = (a[a.length - 1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      push({ t: "cite", cmd: name, keys });
    } else if (REF.test(name)) {
      push({ t: "ref", cmd: name, key: (a[a.length - 1] ?? "").trim() });
    } else if (name === "footnote" || name === "footnotetext") {
      if (opts.footnotes !== false) push({ t: "foot", kids: sub(a[1] ?? "") });
    } else if (name === "href") {
      push({ t: "link", url: a[0] ?? "", kids: sub(a[1] ?? "") });
    } else if (name === "url" || name === "nolinkurl" || name === "path") {
      push({ t: "link", url: a[0] ?? "", kids: [{ t: "text", s: a[0] ?? "" }] });
    } else if (name === "textcolor" || name === "colorbox") {
      const color = texColor(a[1] ?? "", a[0] ?? undefined, opts.colors ?? {}) ?? undefined;
      push({ t: "style", style: "color", color, kids: sub(a[2] ?? "") });
    } else if (name === "ding") {
      buf += DINGS[(a[0] ?? "").trim()] ?? "•";
    } else if (name === "ensuremath") {
      push({ t: "math", tex: a[0] ?? "", display: false });
    } else if (name === "item") {
      push({ t: "br" });
      buf += a[0] !== null && a[0] !== undefined ? `${a[0]} ` : "• ";
    } else if (SILENT.test(name)) {
      // prints nothing
    } else if (name === "multicolumn") {
      for (const k of sub(a[2] ?? "")) push(k);
    } else if (name === "multirow") {
      for (const k of sub(a[4] ?? "")) push(k);
    } else if (name === "resizebox" || name === "scalebox" || name === "rotatebox" || name === "raisebox") {
      for (const k of sub(a[a.length - 1] ?? "")) push(k);
    } else if (/^(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)$/.test(name)) {
      push({ t: "br" });
      for (const k of sub(a[1] ?? "")) push(k);
      push({ t: "br" });
    } else {
      // any other known command with text arguments: print them
      const letters = sig.replace(/s/g, "");
      a.forEach((x, k) => {
        if (x !== null && (letters[k] === "m" || letters[k] === "O")) for (const node of sub(x)) push(node);
      });
    }
  }
  flush();
  return out;
}

/** Print nodes as plain text. Math prints as its TeX; citations and references as markers. */
export function plainOf(nodes: TexNode[], opts: { cites?: "drop" | "key"; math?: "tex" | "dollar" } = {}): string {
  let s = "";
  for (const node of nodes) {
    switch (node.t) {
      case "text":
        s += node.s;
        break;
      case "style":
      case "link":
        s += plainOf(node.kids, opts);
        break;
      case "foot":
        s += ` ${plainOf(node.kids, opts)}`;
        break;
      case "math":
        s += opts.math === "dollar" ? `$${node.tex.trim()}$` : node.tex.trim();
        break;
      case "cite":
        if (opts.cites === "key") s += `[${node.keys.join(", ")}]`;
        break;
      case "ref":
        s += "?";
        break;
      case "br":
        s += "\n";
        break;
    }
  }
  return s;
}

/** A one-line plain title (outline, section names). */
export function texTitle(src: string, macros?: MacroTable): string {
  return plainOf(texInline(src, { macros, footnotes: false }), { math: "tex" }).replace(/\s+/g, " ").trim();
}

/**
 * The prose of a LaTeX source as plain text, for counting: the body only (the preamble and
 * what follows `\end{document}` dropped), floats reduced to their captions, tables and
 * algorithms dropped, math kept as its TeX in dollars.
 */
export function texToPlain(src: string, macros?: MacroTable): string {
  let body = src;
  const b = /\\begin\s*\{document\}/.exec(body);
  if (b) body = body.slice(b.index + b[0].length);
  const e = /\\end\s*\{document\}/.exec(body);
  if (e) body = body.slice(0, e.index);
  const text = plainOf(texInline(body, { macros, floats: "caption" }), { math: "dollar" });
  return text
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
