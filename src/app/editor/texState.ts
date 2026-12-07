/**
 * What the editors know about the document's language, and for LaTeX what the live preview
 * draws from: the scan of the text, the macros and colors it can use (its own and those of
 * the project's root file), the numbers of its sections, floats and equations, and the
 * project's labels and bibliography fetched from the server.
 */
import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import {
  harvestColors,
  harvestMacros,
  numberTex,
  parseTexBib,
  scanTex,
  texHeadings,
  texInline,
  type BibEntry,
  type MacroDef,
  type MacroTable,
  type TexHeading,
  type TexLabel,
  type TexNumbers,
  type TexScan,
} from "../../core/index.ts";
import { criticField } from "./critic.ts";
import { docLang } from "./langFacet.ts";

export { docLang };

/** The LaTeX project as the server reads it from disk (see src/server/tex.ts). */
export interface TexProject {
  root: string;
  rootDir: string;
  files: string[];
  macros: MacroTable;
  colors: Record<string, string>;
  /** Every label of the project, with the file it is in. */
  labels: Record<string, TexLabel>;
  bib: Record<string, BibEntry>;
  /** Where each macro is defined. */
  macroDefs: Record<string, { file: string; at: number }>;
  /** Where each label is referenced. */
  uses: Record<string, { file: string; at: number }[]>;
  graphicspath: string[];
  program: string | null;
}

export const setTexProject = StateEffect.define<TexProject | null>();

export const texProjectField = StateField.define<TexProject | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setTexProject)) value = e.value;
    return value;
  },
});

/** How the page shows a user macro. */
export type MacroView =
  | { kind: "text"; text: string; cls: string }
  | { kind: "math"; tex: string }
  | { kind: "style"; cls: string; color?: string };

export interface TexInfo {
  scan: TexScan;
  macros: MacroTable;
  colors: Record<string, string>;
  numbers: TexNumbers;
  headings: TexHeading[];
  /** Label key to what `\ref` prints, project labels merged with the file's own. */
  labels: TexNumbers["labels"];
  bib: Record<string, BibEntry>;
  /** Heading numbers are right only when the file holds the whole document. */
  selfContained: boolean;
  katexMacros: Record<string, string>;
  /** A stable key of katexMacros, for widget equality. */
  macrosKey: string;
  views: Record<string, MacroView>;
}

const STYLE_CLASS: Record<string, string> = {
  textbf: "cm-lp-strong",
  textit: "cm-lp-em",
  emph: "cm-lp-em",
  textsl: "cm-lp-em",
  texttt: "cm-lp-code",
  textsc: "cm-lp-sc",
  underline: "cm-lp-underline",
  uline: "cm-lp-underline",
  sout: "cm-lp-strike",
  st: "cm-lp-strike",
  textsf: "cm-lp-sf",
};
export { STYLE_CLASS };

const KATEX_DEFAULTS: Record<string, string> = {
  "\\xspace": "",
  "\\ensuremath": "#1",
  "\\bm": "\\boldsymbol{#1}",
  "\\mathbbm": "\\mathbb{#1}",
  "\\textsc": "\\text{#1}",
  "\\coloneqq": "\\mathrel{:=}",
  "\\eqqcolon": "\\mathrel{=:}",
  "\\nicefrac": "{#1}/{#2}",
  "\\xspace ": "",
};

export function katexMacros(macros: MacroTable): Record<string, string> {
  const out: Record<string, string> = { ...KATEX_DEFAULTS };
  for (const def of Object.values(macros)) {
    if (def.opt !== undefined) continue; // KaTeX macros have no optional arguments
    out[`\\${def.name}`] = def.op ? `\\operatorname${def.star ? "*" : ""}{${def.body}}` : def.body;
  }
  return out;
}

/** Classify a macro: plain text it prints, math, or a style wrapper around its one argument. */
export function macroView(def: MacroDef, colors: Record<string, string>, macros: MacroTable): MacroView | null {
  if (def.op) return { kind: "math", tex: `\\operatorname${def.star ? "*" : ""}{${def.body}}` };
  const body = def.body.trim();
  if (def.args === 1) {
    const m = /^\\(textbf|textit|emph|texttt|textsc|underline|uline|sout|textsf)\s*\{\s*#1\s*\}$/.exec(body);
    if (m) return { kind: "style", cls: STYLE_CLASS[m[1]] };
    const c = /^(?:\\textcolor\s*\{([^}]+)\}\s*\{\s*#1\s*\}|\{\s*\\color\s*\{([^}]+)\}\s*#1\s*\})$/.exec(body);
    if (c) {
      const name = (c[1] ?? c[2]).trim();
      return { kind: "style", cls: "cm-lp-colored", color: colors[name] ?? name };
    }
    return null;
  }
  if (def.args !== 0) return null;
  if (/^\$[^$]+\$$/.test(body)) return { kind: "math", tex: body.slice(1, -1) };
  if (/^\\ensuremath\s*\{/.test(body)) return { kind: "math", tex: body.replace(/^\\ensuremath\s*\{([^]*)\}$/, "$1") };
  const nodes = texInline(body, { macros: { ...macros, [def.name]: { ...def, body: "" } }, colors });
  let cls = "";
  let text = "";
  const walk = (ns: typeof nodes): boolean => {
    for (const n of ns) {
      if (n.t === "text") text += n.s;
      else if (n.t === "style") {
        if (n.style === "sc") cls = "cm-lp-sc";
        else if (n.style === "b") cls = "cm-lp-strong";
        else if (n.style === "i") cls = "cm-lp-em";
        else if (n.style === "tt") cls = "cm-lp-code";
        if (!walk(n.kids)) return false;
      } else if (n.t === "math") {
        return false;
      } else return false;
    }
    return true;
  };
  if (!walk(nodes)) return null;
  if (!text.trim()) return { kind: "text", text: "", cls: "" };
  return { kind: "text", text, cls };
}

let lastPreamble = "";
let lastHarvest: { macros: MacroTable; colors: Record<string, string> } = { macros: {}, colors: {} };

function compute(state: EditorState): TexInfo {
  const parsed = state.field(criticField).parsed;
  const src = parsed.src;
  const project = state.field(texProjectField, false) ?? null;
  // definitions sit in the preamble (or anywhere in a section file); harvest only when it changed
  const cut = src.search(/\\begin\s*\{document\}/);
  const preamble = cut < 0 ? src : src.slice(0, cut);
  if (preamble !== lastPreamble) {
    lastPreamble = preamble;
    lastHarvest = { macros: harvestMacros(preamble), colors: harvestColors(preamble) };
  }
  const macros: MacroTable = { ...(project?.macros ?? {}), ...lastHarvest.macros };
  const colors = { ...(project?.colors ?? {}), ...lastHarvest.colors };
  const scan = scanTex(src, parsed, macros);
  const numbers = numberTex(src, scan);
  const hasInputs = scan.commands.some((c) => c.name === "input" || c.name === "include" || c.name === "subfile");
  const selfContained = scan.docBegin !== null && !hasInputs;
  const labels = selfContained ? { ...(project?.labels ?? {}), ...numbers.labels } : { ...numbers.labels, ...(project?.labels ?? {}) };
  const projectBib = Object.entries(project?.bib ?? {}).filter(([, entry]) => !(selfContained && entry.type === "bibitem" && entry.file === project?.root));
  const bib = { ...Object.fromEntries(projectBib), ...parseTexBib(src, scan, macros) };
  const km = katexMacros(macros);
  const views: Record<string, MacroView> = {};
  for (const def of Object.values(macros)) {
    const v = macroView(def, colors, macros);
    if (v) views[def.name] = v;
  }
  return {
    scan,
    macros,
    colors,
    numbers,
    headings: texHeadings(scan),
    labels,
    bib,
    selfContained,
    katexMacros: km,
    macrosKey: JSON.stringify(km),
    views,
  };
}

export const texInfoField = StateField.define<TexInfo | null>({
  create: (state) => (state.facet(docLang) === "latex" ? compute(state) : null),
  update(value, tr) {
    if (tr.state.facet(docLang) !== "latex") return null;
    if (!value || tr.docChanged || tr.effects.some((e) => e.is(setTexProject)) || tr.reconfigured) return compute(tr.state);
    return value;
  },
});

/** Blocks whose source the user explicitly opened. */
export const toggleTexBlock = StateEffect.define<string>();
export const dismissTexBlocks = StateEffect.define<readonly string[]>();

export const texOpenField = StateField.define<{ opened: ReadonlySet<string>; dismissed: ReadonlySet<string> }>({
  create: () => ({ opened: new Set(), dismissed: new Set() }),
  update(value, tr) {
    const moved = tr.selection && !tr.newSelection.eq(tr.startState.selection);
    let next = moved && value.dismissed.size ? { ...value, dismissed: new Set<string>() } : value;
    for (const e of tr.effects) {
      if (e.is(toggleTexBlock)) {
        const opened = new Set(next.opened);
        if (!opened.delete(e.value)) opened.add(e.value);
        next = { ...next, opened };
      } else if (e.is(dismissTexBlocks)) {
        const opened = new Set(next.opened);
        const dismissed = new Set(next.dismissed);
        for (const key of e.value) {
          opened.delete(key);
          dismissed.add(key);
        }
        next = { opened, dismissed };
      }
    }
    return next;
  },
});
