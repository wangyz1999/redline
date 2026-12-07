/**
 * What a peek shows and where a go-to lands, read from an editor's state: bibliography links,
 * where a label or a macro is (this file or another file of the project), where a label is
 * referenced, and the headings of an included file.
 */
import type { EditorState } from "@codemirror/state";
import {
  labelTarget,
  macroDefs,
  refUses,
  scanTex,
  texHeadings,
  type BibEntry,
  type LabelKind,
  type LabelTarget,
  type MacroTable,
} from "../../core/index.ts";
import { texInfoField, texProjectField } from "../editor/texState.ts";
import { api } from "./api.ts";

const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
export const samePath = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && norm(a) === norm(b);

/** A place: in the open file (`file` null) or in another file of the project. */
export interface Loc {
  file: string | null;
  at: number;
}

/** The paper's links: DOI, arXiv, its URL. */
export function paperLinks(e: BibEntry | undefined): { label: string; href: string }[] {
  if (!e) return [];
  const out: { label: string; href: string }[] = [];
  if (e.doi) out.push({ label: "DOI", href: `https://doi.org/${e.doi}` });
  if (e.arxiv) out.push({ label: "arXiv", href: `https://arxiv.org/abs/${e.arxiv}` });
  if (e.url && !(e.arxiv && /arxiv\.org/i.test(e.url)) && !(e.doi && /doi\.org/i.test(e.url))) out.push({ label: "Link", href: e.url });
  return out;
}

export interface LabelLoc extends Loc {
  kind: LabelKind;
  num: string;
}

/** Where label `key` is defined: this file first (as edited), else the project's file for it. */
export function labelLoc(state: EditorState, key: string, docPath: string | null): LabelLoc | null {
  const info = state.field(texInfoField, false);
  if (!info) return null;
  const local = info.numbers.labels[key];
  const num = info.labels[key]?.num ?? local?.num ?? "?";
  if (local) return { file: null, at: local.at, kind: local.kind, num };
  const p = state.field(texProjectField, false)?.labels[key];
  // the project was read from disk: a label of this file that is gone from the editor is gone
  if (!p?.file || samePath(p.file, docPath)) return null;
  return { file: p.file, at: p.at, kind: p.kind, num };
}

/** Where macro `name` is defined. */
export function macroLoc(state: EditorState, name: string, docPath: string | null): Loc | null {
  const own = macroDefs(state.doc.toString())[name];
  if (own !== undefined) return { file: null, at: own };
  const p = state.field(texProjectField, false)?.macroDefs?.[name];
  if (!p || samePath(p.file, docPath)) return null;
  return { file: p.file, at: p.at };
}

/** Where label `key` is referenced: this file as edited, then the project's other files. */
export function labelUses(state: EditorState, key: string, docPath: string | null): Loc[] {
  const info = state.field(texInfoField, false);
  if (!info) return [];
  const local: Loc[] = (refUses(info.scan)[key] ?? []).map((at) => ({ file: null, at }));
  const project = state.field(texProjectField, false);
  const others = (project?.uses?.[key] ?? []).filter((u) => !samePath(u.file, docPath));
  return [...local, ...others];
}

/** A macro's definition as written, from its `\newcommand` to the end of its body. */
export function defSource(text: string, at: number): string {
  let depth = 0;
  let seen = false;
  let i = at;
  const end = Math.min(text.length, at + 800);
  for (; i < end; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "%") {
      const nl = text.indexOf("\n", i);
      i = nl < 0 ? end : nl - 1;
      continue;
    }
    if (ch === "{") {
      depth++;
      seen = true;
    } else if (ch === "}") {
      depth--;
      if (depth <= 0 && seen) {
        let j = i + 1;
        while (j < end && (text[j] === " " || text[j] === "\t")) j++;
        if (text[j] !== "{" && text[j] !== "[") {
          i++;
          break;
        }
      }
    } else if (ch === "\n" && depth <= 0 && seen) break;
  }
  return text.slice(at, i).trim();
}

/** The range to bring into view for a label: its float, equation or heading, else its line. */
export function labelLanding(state: EditorState, at: number, kind?: LabelKind): { from: number; to: number } {
  const info = state.field(texInfoField, false);
  const line = state.doc.lineAt(Math.min(at, state.doc.length));
  if (!info) return { from: line.from, to: line.to };
  const t = labelTarget(state.doc.toString(), info.scan, at, kind, info.macros);
  if (t.kind === "section") return { from: t.from, to: state.doc.lineAt(t.from).to };
  if (t.kind === "text") return { from: line.from, to: line.to };
  return { from: t.from, to: t.to };
}

const texts = new Map<string, Promise<string>>();
/** Another file's text, as on disk (cached while the page is open, refreshed after 20 s). */
export function fileText(path: string): Promise<string> {
  let p = texts.get(path);
  if (!p) {
    p = api.doc(path).then((d) => d.text);
    texts.set(path, p);
    setTimeout(() => texts.delete(path), 20000);
    p.catch(() => texts.delete(path));
  }
  return p;
}

/** What a label in another file points at. */
export async function remoteLabelTarget(file: string, at: number, kind: LabelKind, macros: MacroTable): Promise<{ text: string; target: LabelTarget }> {
  const text = await fileText(file);
  const scan = scanTex(text, undefined, macros);
  return { text, target: labelTarget(text, scan, at, kind, macros) };
}

/** The headings of a file (an `\input` one), for its peek. */
export async function fileHeadings(path: string, macros: MacroTable): Promise<{ level: number; title: string; at: number }[]> {
  const text = await fileText(path);
  const scan = scanTex(text, undefined, macros);
  return texHeadings(scan).map((h) => ({ level: h.level, title: h.title.text, at: h.start }));
}

/** The 1-based line of `at` in `text`, and that line from a few words before `at`. */
export function lineOf(text: string, at: number): { line: number; text: string } {
  const before = text.slice(0, at);
  const line = before.split("\n").length;
  const start = before.lastIndexOf("\n") + 1;
  const end = text.indexOf("\n", at);
  const rest = text.slice(at, end < 0 ? text.length : end);
  if (at - start <= 32) return { line, text: (text.slice(start, at) + rest).trim() };
  // start at a word boundary about 28 characters back
  const lead = text.slice(at - 28, at).replace(/^\S*\s+/, "");
  return { line, text: `… ${lead}${rest}`.trim() };
}
