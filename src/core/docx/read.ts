/**
 * A Word file read as blocks of text pieces, each piece knowing the XML it came from.
 *
 * What a person edits is text: runs (`w:r` with `w:t`, tabs, line breaks), inside links and
 * other wrappers. Everything else in a paragraph is an *atom* (an image, a field such as a
 * citation or a cross-reference, an equation, a footnote reference, a content control) that
 * the view shows as `⟦n:label⟧` and that is copied back byte for byte, or a *mark* (bookmarks,
 * comment ranges) that has no width and stays where its text goes. A paragraph with tracked
 * changes already in it is locked: it is shown as it reads now, and edits to it are refused.
 */
import { strFromU8, unzipSync } from "fflate";
import { attr, child, children, descendants, parseXml, slice, textOf, type XNode } from "./xml.js";

export interface Wrap {
  open: string;
  close: string;
  /** Identity: the same wrapper element in the source. */
  key: string;
}

export type Piece =
  | { kind: "text"; text: string; rPr: string; runAttrs: string; wrap: Wrap[]; bold: boolean; italic: boolean }
  | { kind: "atom"; id: number; xml: string; label: string; wrap: Wrap[] }
  | { kind: "mark"; xml: string; wrap: Wrap[]; comment: boolean };

export interface DocxPara {
  kind: "para";
  start: number;
  end: number;
  /** The open tag and the paragraph properties, copied into a rebuilt paragraph. */
  head: string;
  pPr: string;
  /** What the view puts before the text: `# `, `- `, `  1. `, `> ` or nothing. */
  prefix: string;
  pieces: Piece[];
  /** Why edits are refused (tracked changes inside), or null. */
  locked: string | null;
}

export interface DocxTable {
  kind: "table";
  start: number;
  end: number;
  /** rows → cells → paragraphs */
  rows: DocxPara[][][];
}

export interface DocxAtomBlock {
  kind: "atomblock";
  start: number;
  end: number;
  id: number;
  label: string;
}

export type DocxBlock = DocxPara | DocxTable | DocxAtomBlock;

export interface DocxAtom {
  id: number;
  label: string;
}

export interface DocxModel {
  files: Record<string, Uint8Array>;
  /** word/document.xml as text. */
  xml: string;
  /** Blocks of the body in order; empty paragraphs are kept but have no pieces. */
  blocks: DocxBlock[];
  atoms: DocxAtom[];
}

export const ATOM_BASE = 0xe000;
export const ATOM_MAX = 0x1000;
export const atomChar = (id: number) => String.fromCharCode(ATOM_BASE + id);
export const isAtomChar = (c: string) => {
  const n = c.charCodeAt(0);
  return n >= ATOM_BASE && n < ATOM_BASE + ATOM_MAX;
};

const WRAPPERS = new Set(["w:hyperlink", "w:smartTag", "w:customXml", "w:dir", "w:bdo"]);
const MARKS = new Set(["w:bookmarkStart", "w:bookmarkEnd", "w:commentRangeStart", "w:commentRangeEnd", "w:permStart", "w:permEnd", "w:moveFromRangeStart", "w:moveFromRangeEnd", "w:moveToRangeStart", "w:moveToRangeEnd"]);
const DROP = new Set(["w:proofErr", "w:lastRenderedPageBreak"]);
const REVISIONS = new Set(["w:ins", "w:del", "w:moveFrom", "w:moveTo"]);

function on(rPr: XNode | undefined, name: string): boolean {
  const n = rPr && child(rPr, name);
  if (!n) return false;
  const v = attr(n, "w:val");
  return v === null || !/^(0|false|off|none)$/i.test(v);
}

interface Styles {
  /** styleId → heading level (0 for Title), or a quote. */
  heading: Map<string, number>;
  quote: Set<string>;
  /** numId → is it a bullet list, per level. */
  bullets: Map<string, Map<string, boolean>>;
}

function readStyles(files: Record<string, Uint8Array>): Styles {
  const heading = new Map<string, number>();
  const quote = new Set<string>();
  const styles = files["word/styles.xml"];
  if (styles) {
    const src = strFromU8(styles);
    for (const s of descendants(parseXml(src), "w:style")) {
      const id = attr(s, "w:styleId");
      const nameNode = child(s, "w:name");
      const name = (nameNode && attr(nameNode, "w:val"))?.toLowerCase() ?? "";
      if (!id) continue;
      const h = /^heading\s*(\d)$/.exec(name);
      if (h) heading.set(id, Number(h[1]));
      else if (name === "title") heading.set(id, 0);
      else if (name === "quote" || name === "intense quote") quote.add(id);
    }
  }
  const bullets = new Map<string, Map<string, boolean>>();
  const numbering = files["word/numbering.xml"];
  if (numbering) {
    const src = strFromU8(numbering);
    const root = parseXml(src);
    const abstract = new Map<string, Map<string, boolean>>();
    for (const a of descendants(root, "w:abstractNum")) {
      const levels = new Map<string, boolean>();
      for (const l of children(a, "w:lvl")) {
        const fmt = child(l, "w:numFmt");
        levels.set(attr(l, "w:ilvl") ?? "0", (fmt && attr(fmt, "w:val")) === "bullet");
      }
      abstract.set(attr(a, "w:abstractNumId") ?? "", levels);
    }
    for (const n of descendants(root, "w:num")) {
      const a = child(n, "w:abstractNumId");
      const levels = a && abstract.get(attr(a, "w:val") ?? "");
      if (levels) bullets.set(attr(n, "w:numId") ?? "", levels);
    }
  }
  return { heading, quote, bullets };
}

function prefixOf(pPr: XNode | undefined, styles: Styles): string {
  if (!pPr) return "";
  const style = child(pPr, "w:pStyle");
  const id = style ? attr(style, "w:val") ?? "" : "";
  const numPr = child(pPr, "w:numPr");
  if (numPr) {
    const ilvl = child(numPr, "w:ilvl");
    const numId = child(numPr, "w:numId");
    const lvl = (ilvl && attr(ilvl, "w:val")) ?? "0";
    const nid = (numId && attr(numId, "w:val")) ?? "";
    if (nid && nid !== "0") {
      const bullet = styles.bullets.get(nid)?.get(lvl) ?? true;
      return `${"  ".repeat(Math.min(6, Number(lvl) || 0))}${bullet ? "- " : "1. "}`;
    }
  }
  const h = styles.heading.get(id);
  if (h !== undefined) return `${"#".repeat(Math.max(1, Math.min(6, h)))} `;
  if (styles.quote.has(id)) return "> ";
  return "";
}

/** A short label for an atom, from what it shows. */
function labelOf(src: string, node: XNode): string {
  const text = (n: XNode) => descendants(n, "w:t").map((t) => textOf(src, t)).join("").replace(/\s+/g, " ").trim();
  const short = (s: string) => (s.length > 28 ? `${s.slice(0, 27)}…` : s);
  const has = (name: string) => node.name === name || descendants(node, name).length > 0;
  if (has("w:drawing") || has("w:pict") || has("mc:AlternateContent")) {
    const pr = descendants(node, "wp:docPr")[0];
    const alt = pr ? (attr(pr, "descr") ?? attr(pr, "title") ?? "") : "";
    return alt ? `image ${short(alt)}` : "image";
  }
  if (has("w:footnoteReference")) return "footnote";
  if (has("w:endnoteReference")) return "endnote";
  if (node.name === "m:oMath" || node.name === "m:oMathPara" || has("m:oMath")) return "equation";
  if (has("w:object")) return "object";
  if (has("w:sym")) return "symbol";
  if (node.name === "w:sdt") return `control${text(node) ? ` ${short(text(node))}` : ""}`;
  if (node.name === "w:fldSimple") return `field ${short(text(node) || attr(node, "w:instr") || "")}`.trim();
  return node.name.replace(/^\w+:/, "");
}

export function readDocx(bytes: Uint8Array): DocxModel {
  const files = unzipSync(bytes);
  const doc = files["word/document.xml"];
  if (!doc) throw new Error("not a Word document: word/document.xml is missing");
  const xml = strFromU8(doc);
  const root = parseXml(xml);
  const body = descendants(root, "w:body")[0];
  if (!body) throw new Error("not a Word document: it has no body");
  const styles = readStyles(files);
  const atoms: DocxAtom[] = [];
  const newAtom = (label: string) => {
    const id = atoms.length;
    if (id >= ATOM_MAX) throw new Error("the document has too many images, fields and equations for redline");
    atoms.push({ id, label });
    return id;
  };
  /** A field that runs on from one paragraph into the next. */
  let openField = 0;

  const readPara = (p: XNode): DocxPara => {
    const pPrNode = child(p, "w:pPr");
    const pieces: Piece[] = [];
    let locked: string | null = null;
    // a complex field (fldChar begin … end) across runs: collected into one atom
    let field: { xml: string; result: string; separated: boolean; depth: number; wrap: Wrap[] } | null = null;
    if (openField > 0) locked = "a field runs into this paragraph";

    const endField = () => {
      if (!field) return;
      const label = `field${field.result.trim() ? ` ${field.result.trim().slice(0, 28)}` : ""}`;
      pieces.push({ kind: "atom", id: newAtom(label), xml: field.xml, label, wrap: field.wrap });
      field = null;
    };

    const run = (r: XNode, wrap: Wrap[], deleted: boolean) => {
      const rPrNode = child(r, "w:rPr");
      const rPr = rPrNode ? slice(xml, rPrNode) : "";
      const runAttrs = r.attrs;
      const open = `<w:r${runAttrs ? ` ${runAttrs}` : ""}>`;
      const runXml = (k: XNode) => `${open}${rPr}${slice(xml, k)}</w:r>`;
      const bold = on(rPrNode, "w:b");
      const italic = on(rPrNode, "w:i");
      const text = (t: string) => {
        if (deleted || !t) return;
        const last = pieces[pieces.length - 1];
        if (last?.kind === "text" && last.rPr === rPr && last.runAttrs === runAttrs && last.wrap === wrap) last.text += t;
        else pieces.push({ kind: "text", text: t, rPr, runAttrs, wrap, bold, italic });
      };
      const atom = (k: XNode, label = labelOf(xml, k)) => {
        if (!deleted) pieces.push({ kind: "atom", id: newAtom(label), xml: runXml(k), label, wrap });
      };
      for (const k of r.kids) {
        if (k.name === "w:rPr") continue;
        if (k.name === "w:fldChar") {
          const type = attr(k, "w:fldCharType");
          if (openField > 0) {
            // the rest of a field that began in an earlier paragraph
            if (type === "begin") openField++;
            else if (type === "end") openField--;
            continue;
          }
          if (type === "begin") {
            if (field) {
              field.depth++;
              field.xml += runXml(k);
            } else field = { xml: runXml(k), result: "", separated: false, depth: 0, wrap };
          } else if (field) {
            field.xml += runXml(k);
            if (type === "separate" && field.depth === 0) field.separated = true;
            else if (type === "end") {
              if (field.depth) field.depth--;
              else endField();
            }
          }
          continue;
        }
        if (openField > 0) continue;
        if (field) {
          field.xml += runXml(k);
          if (k.name === "w:t" && field.separated && field.depth === 0) field.result += textOf(xml, k);
          continue;
        }
        switch (k.name) {
          case "w:t":
            text(textOf(xml, k));
            break;
          case "w:delText":
          case "w:lastRenderedPageBreak":
            break;
          case "w:tab":
          case "w:ptab":
            text("\t");
            break;
          case "w:br": {
            const type = attr(k, "w:type");
            if (type === "page" || type === "column") atom(k, `${type} break`);
            else text("\n");
            break;
          }
          case "w:cr":
            text("\n");
            break;
          case "w:noBreakHyphen":
            text("\u2011");
            break;
          case "w:softHyphen":
            text("\u00ad");
            break;
          case "w:commentReference":
          case "w:annotationRef":
            if (!deleted) pieces.push({ kind: "mark", xml: runXml(k), wrap, comment: true });
            break;
          default:
            atom(k);
        }
      }
    };

    const walk = (nodes: XNode[], wrap: Wrap[], deleted: boolean) => {
      for (const k of nodes) {
        if (k.name === "w:pPr" || DROP.has(k.name)) continue;
        if (k.name === "w:r") run(k, wrap, deleted);
        else if (WRAPPERS.has(k.name)) {
          const w: Wrap = { open: xml.slice(k.start, k.openEnd), close: k.self ? "" : `</${k.name}>`, key: `${k.name}@${k.start}` };
          if (field) field.xml += xml.slice(k.start, k.openEnd);
          walk(k.kids, [...wrap, w], deleted);
          if (field && !k.self) field.xml += `</${k.name}>`;
        } else if (REVISIONS.has(k.name)) {
          locked = "it has tracked changes from Word: accept or reject them in Word first";
          walk(k.kids, wrap, deleted || k.name === "w:del" || k.name === "w:moveFrom");
        } else if (MARKS.has(k.name)) {
          if (field) field.xml += slice(xml, k);
          else pieces.push({ kind: "mark", xml: slice(xml, k), wrap, comment: k.name.startsWith("w:commentRange") });
        } else if (field) {
          field.xml += slice(xml, k);
        } else if (!deleted) {
          const label = labelOf(xml, k);
          pieces.push({ kind: "atom", id: newAtom(label), xml: slice(xml, k), label, wrap });
        }
      }
    };
    walk(p.kids, [], false);
    if (field) {
      // the field goes on into the next paragraph: this one is locked, and so are those up to its end
      locked = "a field runs across paragraphs here";
      endField();
      openField = 1;
    }
    return {
      kind: "para",
      start: p.start,
      end: p.end,
      head: xml.slice(p.start, pPrNode ? pPrNode.end : p.openEnd),
      pPr: pPrNode ? slice(xml, pPrNode) : "",
      prefix: prefixOf(pPrNode, styles),
      pieces,
      locked,
    };
  };

  const blocks: DocxBlock[] = [];
  for (const k of body.kids) {
    if (k.name === "w:p") blocks.push(readPara(k));
    else if (k.name === "w:tbl") {
      const rows = children(k, "w:tr");
      const simple =
        rows.length > 0 &&
        rows.every((r) => children(r, "w:tc").length === children(rows[0], "w:tc").length) &&
        rows.every((r) => r.kids.every((x) => x.name === "w:tc" || x.name === "w:trPr" || x.name === "w:tblPrEx" || MARKS.has(x.name))) &&
        descendants(k, "w:gridSpan").length === 0 &&
        descendants(k, "w:vMerge").length === 0 &&
        descendants(k, "w:tbl").length === 0 &&
        rows.every((r) => children(r, "w:tc").every((c) => c.kids.every((x) => x.name === "w:p" || x.name === "w:tcPr" || MARKS.has(x.name)) && children(c, "w:p").length > 0));
      if (simple && openField === 0) {
        blocks.push({ kind: "table", start: k.start, end: k.end, rows: rows.map((r) => children(r, "w:tc").map((c) => children(c, "w:p").map(readPara))) });
      } else {
        const text = descendants(k, "w:t").map((t) => textOf(xml, t)).join(" ").replace(/\s+/g, " ").trim();
        const label = `table${text ? ` ${text.slice(0, 28)}${text.length > 28 ? "…" : ""}` : ""}`;
        blocks.push({ kind: "atomblock", start: k.start, end: k.end, id: newAtom(label), label });
      }
    } else if (k.name === "w:sdt") {
      const label = labelOf(xml, k);
      blocks.push({ kind: "atomblock", start: k.start, end: k.end, id: newAtom(label), label });
    }
    // w:sectPr, body-level bookmarks and the like stay where they are
  }
  return { files, xml, blocks, atoms };
}
