/**
 * The markdown view of a Word file: what a person and an agent edit and review in redline.
 *
 * One block per paragraph, separated by blank lines. Headings, list items and quotes get the
 * markdown prefix of their style, bold and italic runs `**` and `*`, line breaks `<br>`,
 * atoms `⟦n:label⟧`, and a simple table becomes a pipe table (a cell's paragraphs joined by
 * `<br><br>`). Empty paragraphs are left out of the view and kept in the file.
 *
 * Reading the view back takes only the content: the prefix and the emphasis markers are
 * style, which Apply leaves as the file has it.
 */
import { atomChar, isAtomChar, type DocxBlock, type DocxModel, type DocxPara } from "./read.js";

const ESCAPE = /[\\*`⟦⟧|]/g;

function escapeText(s: string): string {
  return s.replace(ESCAPE, (c) => `\\${c}`);
}

/** A paragraph's text with atoms as private-use characters: what Apply compares. */
export function paraContent(p: DocxPara): string {
  return p.pieces.map((x) => (x.kind === "text" ? x.text : x.kind === "atom" ? atomChar(x.id) : "")).join("");
}

export function isEmptyPara(p: DocxPara): boolean {
  return !p.pieces.some((x) => x.kind !== "mark" && (x.kind === "atom" || x.text.trim()));
}

/** The inline markdown of a paragraph (no prefix). */
export function paraInline(p: DocxPara): string {
  const segs: { text: string; style: string; atom?: string }[] = [];
  for (const x of p.pieces) {
    if (x.kind === "mark") continue;
    if (x.kind === "atom") {
      segs.push({ text: "", style: "", atom: `⟦${x.id}:${x.label.replace(/[⟦⟧\n]/g, " ")}⟧` });
      continue;
    }
    const style = x.bold && x.italic ? "***" : x.bold ? "**" : x.italic ? "*" : "";
    const last = segs[segs.length - 1];
    if (last && !last.atom && last.style === style) last.text += x.text;
    else segs.push({ text: x.text, style });
  }
  const br = (t: string) => escapeText(t).replace(/\n/g, "<br>");
  return segs
    .map((x) => {
      if (x.atom) return x.atom;
      if (!x.style || !x.text.trim()) return br(x.text);
      // markers hug the text: spaces at the ends stay outside them
      const lead = /^\s*/.exec(x.text)![0];
      const trail = /\s*$/.exec(x.text)![0];
      return br(lead) + x.style + br(x.text.slice(lead.length, x.text.length - trail.length)) + x.style + br(trail);
    })
    .join("");
}

/** A paragraph that starts like a markdown block (`1. `, `# `, `- `) when it is not one. */
function escapeLead(inline: string): string {
  const m = /^([ \t]*)(\d+)([.)] )/.exec(inline);
  if (m) return `${m[1]}${m[2]}\\${m[3]}${inline.slice(m[0].length)}`;
  return inline.replace(/^([ \t]*)([#>\-+*] )/, "$1\\$2");
}

export function paraView(p: DocxPara): string {
  const inline = paraInline(p);
  return p.prefix + (PREFIX.test(inline) ? escapeLead(inline) : inline);
}

function tableView(rows: DocxPara[][][]): string {
  const cell = (paras: DocxPara[]) => paras.map((p) => paraInline(p)).join("<br><br>") || " ";
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const out = [line(rows[0].map(cell)), line(rows[0].map(() => "---"))];
  for (const r of rows.slice(1)) out.push(line(r.map(cell)));
  return out.join("\n");
}

/** The view of one block, or null for an empty paragraph (not shown). */
export function blockView(b: DocxBlock): string | null {
  if (b.kind === "para") return isEmptyPara(b) ? null : paraView(b);
  if (b.kind === "table") return tableView(b.rows);
  return `⟦${b.id}:${b.label}⟧`;
}

/** The whole view: every shown block, a blank line between. */
export function docxView(model: DocxModel): string {
  return `${model.blocks.map(blockView).filter((v): v is string => v !== null).join("\n\n")}\n`;
}

// ---------------------------------------------------------------- reading the view back

const PREFIX = /^(#{1,6} |> |[ \t]*(?:[-*+]|\d+[.)]) )/;

/**
 * The content of inline markdown: escapes resolved, emphasis markers dropped, `<br>` as a
 * line break, `⟦n…⟧` as the atom's character. `map[i]` is the content offset of raw offset i.
 */
export function inlineContent(raw: string): { text: string; map: number[] } {
  let text = "";
  const map: number[] = [];
  let i = 0;
  const at = () => map.push(text.length);
  while (i < raw.length) {
    const c = raw[i];
    if (c === "\\" && i + 1 < raw.length && /[\\*`⟦⟧|_#\-+>.[\]]/.test(raw[i + 1])) {
      at();
      at();
      text += raw[i + 1];
      i += 2;
      continue;
    }
    if (c === "⟦") {
      const end = raw.indexOf("⟧", i);
      const m = end > 0 ? /^⟦(\d+)(?::[^⟧]*)?⟧$/.exec(raw.slice(i, end + 1)) : null;
      if (m) {
        for (let k = i; k <= end; k++) at();
        text += atomChar(Number(m[1]));
        i = end + 1;
        continue;
      }
    }
    if (c === "<") {
      const m = /^<br\s*\/?>/i.exec(raw.slice(i, i + 6));
      if (m) {
        for (let k = 0; k < m[0].length; k++) at();
        text += "\n";
        i += m[0].length;
        continue;
      }
    }
    if (c === "*") {
      // a run of stars next to text is emphasis; one with spaces on both sides is a star
      let n = 0;
      while (raw[i + n] === "*") n++;
      const before = raw[i - 1] ?? " ";
      const after = raw[i + n] ?? " ";
      if (!(/\s/.test(before) && /\s/.test(after))) {
        for (let k = 0; k < n; k++) at();
        i += n;
        continue;
      }
    }
    at();
    text += c;
    i++;
  }
  map.push(text.length);
  return { text, map };
}

export type ViewBlock =
  | { kind: "para"; raw: string; prefix: string; content: string }
  | { kind: "table"; raw: string; cells: string[][][] }
  | { kind: "atom"; raw: string; id: number };

/** Split a cell on unescaped pipes. */
function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && i + 1 < s.length) {
      cur += s[i] + s[i + 1];
      i++;
    } else if (s[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else cur += s[i];
  }
  cells.push(cur.trim());
  return cells;
}

/** The blocks of a view (or of its clean or original text). */
export function viewBlocks(view: string): ViewBlock[] {
  const out: ViewBlock[] = [];
  for (const chunk of view.replace(/\r\n/g, "\n").split(/\n[ \t]*\n/)) {
    const raw = chunk.replace(/^\n+|\n+$/g, "");
    if (!raw.trim()) continue;
    const lines = raw.split("\n");
    if (lines.length >= 2 && lines.every((l) => l.trim().startsWith("|")) && /^\s*\|?\s*:?-{3,}/.test(lines[1])) {
      const rows = [lines[0], ...lines.slice(2)].map((l) => splitRow(l).map((c) => (c.trim() === "" ? [""] : c.split(/<br\s*\/?><br\s*\/?>/i).map((p) => inlineContent(p.trim()).text))));
      out.push({ kind: "table", raw, cells: rows });
      continue;
    }
    const atom = /^⟦(\d+)(?::[^⟧]*)?⟧$/.exec(raw.trim());
    if (atom && lines.length === 1) {
      out.push({ kind: "atom", raw, id: Number(atom[1]) });
      continue;
    }
    // a paragraph wrapped over lines reads as one line (a soft break is a space)
    const one = lines.map((l, k) => (k === 0 ? l : l.trim())).join(" ");
    const m = PREFIX.exec(one);
    const prefix = m ? m[0] : "";
    out.push({ kind: "para", raw, prefix, content: inlineContent(one.slice(prefix.length)).text });
  }
  return out;
}

export { isAtomChar };
