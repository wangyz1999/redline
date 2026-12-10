/**
 * Writing a Word file from its view: content only.
 *
 * Blocks of the edited view are aligned with the file's blocks; a block whose content is
 * unchanged keeps its XML byte for byte. A changed paragraph is rebuilt from its own runs:
 * text that stayed keeps its run's formatting, new text takes the formatting of the text
 * beside it, atoms and marks (bookmarks, comment ranges) are copied where their text went.
 * A new paragraph copies the properties of a paragraph with the same prefix (a `## ` line
 * becomes another Heading 2). Style changes in the view (a prefix, emphasis markers) are
 * not applied: they are reported, and the file keeps its styles.
 *
 * `applyView` writes the content as it reads; `exportTracked` writes the difference between
 * the file and the view as Word tracked changes, and the view's comments as Word comments.
 */
import { strToU8, zipSync } from "fflate";
import { diffSeq, tokenize } from "../diff.js";
import { cleanText, originalText, parse } from "../critic.js";
import { atomChar, isAtomChar, type DocxBlock, type DocxModel, type DocxPara, type Piece, type Wrap } from "./read.js";
import { blockView, isEmptyPara, paraContent, viewBlocks, type ViewBlock } from "./view.js";
import { escapeAttr, escapeXml } from "./xml.js";

export interface DocxWriteResult {
  bytes: Uint8Array;
  /** Paragraphs rebuilt, added and removed. */
  changed: number;
  added: number;
  removed: number;
  /** Things in the view that were not applied (style changes). */
  notes: string[];
}

export class DocxError extends Error {}

type Mark = "plain" | "ins" | "del";

interface Revision {
  author: string;
  date: string;
  next: () => number;
}

/** A comment thread to anchor in the content of a block: [from, to) in its content; one id per note. */
interface Anchor {
  ids: number[];
  from: number;
  to: number;
}

// ---------------------------------------------------------------- alignment

interface Shown {
  block: DocxBlock;
  view: string;
}

function shownBlocks(model: DocxModel): Shown[] {
  const out: Shown[] = [];
  for (const block of model.blocks) {
    const view = blockView(block);
    if (view !== null) out.push({ block, view });
  }
  return out;
}

const norm = (s: string) => s.replace(/[ \t]+$/gm, "").trim();

/** Pairs of (old index | null, new index | null): equal blocks matched, the rest paired in order. */
function align(a: string[], b: string[]): [number | null, number | null][] {
  const ops = diffSeq(a, b);
  const out: [number | null, number | null][] = [];
  let i = 0;
  let j = 0;
  for (let k = 0; k < ops.length; k++) {
    const op = ops[k];
    if (op.tag === "equal") {
      for (let x = 0; x < op.a.length; x++) out.push([i++, j++]);
      continue;
    }
    // a run of deletions and insertions between equal blocks: pair them in order
    let dels = 0;
    let ins = 0;
    while (k < ops.length && ops[k].tag !== "equal") {
      if (ops[k].tag === "delete") dels += ops[k].a.length;
      else ins += ops[k].b.length;
      k++;
    }
    k--;
    const pairs = Math.min(dels, ins);
    for (let x = 0; x < pairs; x++) out.push([i++, j++]);
    for (let x = pairs; x < dels; x++) out.push([i++, null]);
    for (let x = pairs; x < ins; x++) out.push([null, j++]);
  }
  return out;
}

// ---------------------------------------------------------------- paragraphs

interface Unit {
  ch: string;
  /** The piece the character comes from (or takes its formatting from). */
  piece: number;
  mark: Mark;
}

function textXml(text: string, del: boolean): string {
  let out = "";
  const tag = del ? "w:delText" : "w:t";
  for (const part of text.split(/(\n|\t)/)) {
    if (part === "\n") out += "<w:br/>";
    else if (part === "\t") out += "<w:tab/>";
    else if (part) out += `<${tag} xml:space="preserve">${escapeXml(part)}</${tag}>`;
  }
  return out;
}

/** Turn a run's XML into its deleted form (`w:t` → `w:delText`). */
function deletedRun(xml: string): string {
  return xml.replace(/<w:t(\s[^>]*)?>/g, "<w:delText$1>").replace(/<\/w:t>/g, "</w:delText>").replace(/<w:instrText(\s[^>]*)?>/g, "<w:delInstrText$1>").replace(/<\/w:instrText>/g, "</w:delInstrText>");
}

/** Add a revision mark to the paragraph mark: `<w:rPr><w:ins .../></w:rPr>` inside the pPr. */
function markParagraph(head: string, pPr: string, tag: "ins" | "del", rev: Revision): string {
  const mark = `<w:${tag} w:id="${rev.next()}" w:author="${escapeAttr(rev.author)}" w:date="${rev.date}"/>`;
  if (!pPr) return `${head}<w:pPr><w:rPr>${mark}</w:rPr></w:pPr>`;
  const at = head.length - pPr.length;
  let next: string;
  if (/<w:rPr>/.test(pPr)) next = pPr.replace(/<w:rPr>/, `<w:rPr>${mark}`);
  else {
    const before = /<w:sectPr[\s>]|<w:pPrChange[\s>]|<\/w:pPr>/.exec(pPr)!;
    next = `${pPr.slice(0, before.index)}<w:rPr>${mark}</w:rPr>${pPr.slice(before.index)}`;
  }
  return head.slice(0, at) + next;
}

/**
 * Rebuild a paragraph so its content reads `target`. With `rev`, what differs from the
 * paragraph's content is written as tracked changes; `anchors` place comments.
 */
function rebuildPara(p: DocxPara, target: string, rev: Revision | null, anchors: Anchor[] = []): string {
  const pieces = p.pieces;
  // the source as units: each character with its piece; atoms as one character
  const src: Unit[] = [];
  const marksAt = new Map<number, number[]>(); // source offset → mark pieces
  pieces.forEach((x, k) => {
    if (x.kind === "text") for (let i = 0; i < x.text.length; i++) src.push({ ch: x.text[i], piece: k, mark: "plain" });
    else if (x.kind === "atom") src.push({ ch: atomChar(x.id), piece: k, mark: "plain" });
    else {
      const list = marksAt.get(src.length) ?? [];
      list.push(k);
      marksAt.set(src.length, list);
    }
  });
  const sourceText = src.map((u) => u.ch).join("");
  const atomPiece = new Map<string, number>();
  pieces.forEach((x, k) => x.kind === "atom" && atomPiece.set(atomChar(x.id), k));
  for (const ch of target) {
    if (isAtomChar(ch) && !atomPiece.has(ch)) throw new DocxError(`⟦${ch.charCodeAt(0) - 0xe000}⟧ is not in this paragraph: images, fields and equations can't be moved between paragraphs`);
  }
  if (!rev) {
    for (const [ch] of atomPiece) if (!target.includes(ch)) throw new DocxError(`⟦${ch.charCodeAt(0) - 0xe000}⟧ was removed: delete images, fields and equations in Word`);
  }

  // diff by words, then lay out the result as units
  const ops = diffSeq(tokenize(sourceText), tokenize(target));
  const out: (Unit | { markPiece: number } | { anchor: number; end: boolean })[] = [];
  let si = 0;
  let ti = 0;
  const lastText = () => {
    for (let k = out.length - 1; k >= 0; k--) {
      const u = out[k] as Unit;
      if (u.ch !== undefined && pieces[u.piece].kind === "text") return u.piece;
    }
    return -1;
  };
  const nextText = () => {
    for (let k = si; k < src.length; k++) if (pieces[src[k].piece].kind === "text") return src[k].piece;
    return pieces.findIndex((x) => x.kind === "text");
  };
  const flushMarks = (upTo: number) => {
    for (const [at, list] of [...marksAt].sort((a, b) => a[0] - b[0])) {
      if (at > upTo) break;
      for (const k of list) out.push({ markPiece: k });
      marksAt.delete(at);
    }
  };
  const anchorEvents = (t: number) => {
    for (const a of anchors) if (a.from === t) for (const id of a.ids) out.push({ anchor: id, end: false });
    for (const a of anchors) if (a.to === t) for (const id of a.ids) out.push({ anchor: id, end: true });
  };
  for (const op of ops) {
    if (op.tag === "equal" || op.tag === "delete") {
      for (const tok of op.a) {
        for (let c = 0; c < tok.length; c++) {
          flushMarks(si);
          const u = src[si];
          if (op.tag === "equal") {
            anchorEvents(ti);
            out.push({ ...u });
            ti++;
          } else if (rev) out.push({ ...u, mark: "del" });
          si++;
        }
      }
      continue;
    }
    for (const tok of op.b) {
      for (let c = 0; c < tok.length; c++) {
        const ch = tok[c];
        anchorEvents(ti);
        if (isAtomChar(ch)) out.push({ ch, piece: atomPiece.get(ch)!, mark: rev ? "ins" : "plain" });
        else {
          const k = lastText();
          out.push({ ch, piece: k >= 0 ? k : nextText(), mark: rev ? "ins" : "plain" });
        }
        ti++;
      }
    }
  }
  flushMarks(Infinity);
  anchorEvents(ti);

  // group into runs: same piece and same mark; wrappers around consecutive runs that share them
  let body = "";
  let wraps: Wrap[] = [];
  let revOpen: Mark = "plain";
  const setWraps = (next: Wrap[]) => {
    let same = 0;
    while (same < wraps.length && same < next.length && wraps[same].key === next[same].key) same++;
    if (same < wraps.length || next.length > same) closeRev();
    for (let k = wraps.length - 1; k >= same; k--) body += wraps[k].close;
    for (let k = same; k < next.length; k++) body += next[k].open;
    wraps = next;
  };
  const closeRev = () => {
    if (revOpen !== "plain") body += `</w:${revOpen}>`;
    revOpen = "plain";
  };
  const openRev = (m: Mark) => {
    if (m === revOpen) return;
    closeRev();
    if (m !== "plain" && rev) body += `<w:${m} w:id="${rev.next()}" w:author="${escapeAttr(rev.author)}" w:date="${rev.date}">`;
    revOpen = m;
  };
  const defaultPiece = pieces.find((x) => x.kind === "text") as Extract<Piece, { kind: "text" }> | undefined;
  for (let k = 0; k < out.length; ) {
    const item = out[k];
    if ("markPiece" in item) {
      const m = pieces[item.markPiece] as Extract<Piece, { kind: "mark" }>;
      setWraps(m.wrap);
      closeRev();
      body += m.xml;
      k++;
      continue;
    }
    if ("anchor" in item) {
      setWraps([]);
      closeRev();
      body += item.end
        ? `<w:commentRangeEnd w:id="${item.anchor}"/><w:r><w:commentReference w:id="${item.anchor}"/></w:r>`
        : `<w:commentRangeStart w:id="${item.anchor}"/>`;
      k++;
      continue;
    }
    const piece = item.piece >= 0 ? pieces[item.piece] : undefined;
    if (piece?.kind === "atom") {
      setWraps(piece.wrap);
      openRev(item.mark);
      body += item.mark === "del" ? deletedRun(piece.xml) : piece.xml;
      k++;
      continue;
    }
    const tp = (piece ?? defaultPiece) as Extract<Piece, { kind: "text" }> | undefined;
    let text = "";
    let j = k;
    while (j < out.length) {
      const u = out[j] as Unit;
      if (u.ch === undefined || u.piece !== item.piece || u.mark !== item.mark || isAtomChar(u.ch)) break;
      text += u.ch;
      j++;
    }
    setWraps(tp?.wrap ?? []);
    openRev(item.mark);
    const open = `<w:r${tp?.runAttrs ? ` ${tp.runAttrs}` : ""}>`;
    body += `${open}${tp?.rPr ?? ""}${textXml(text, item.mark === "del")}</w:r>`;
    k = j;
  }
  setWraps([]);
  closeRev();
  return `${p.head}${body}</w:p>`;
}

/** A new paragraph: the properties of `like`, its first run's formatting, the text. */
function newPara(like: DocxPara | null, content: string, rev: Revision | null): string {
  if ([...content].some(isAtomChar)) throw new DocxError("a new paragraph can't hold ⟦…⟧ atoms: add images, fields and equations in Word");
  const pPr = like?.pPr ?? "";
  const first = like?.pieces.find((x) => x.kind === "text") as Extract<Piece, { kind: "text" }> | undefined;
  const rPr = first?.rPr ?? "";
  const head = `<w:p>${pPr}`;
  const run = `<w:r>${rPr}${textXml(content, false)}</w:r>`;
  if (!rev) return `${head}${run}</w:p>`;
  return `${markParagraph(head, pPr, "ins", rev)}<w:ins w:id="${rev.next()}" w:author="${escapeAttr(rev.author)}" w:date="${rev.date}">${run}</w:ins></w:p>`;
}

/** A paragraph removed with tracked changes: its runs deleted, its mark too. */
function deletedPara(p: DocxPara, rev: Revision): string {
  return rebuildPara({ ...p, head: markParagraph(p.head, p.pPr, "del", rev) }, "", rev);
}

// ---------------------------------------------------------------- the whole document

interface Edit {
  from: number;
  to: number;
  insert: string;
}

function hasCommentMarks(p: DocxPara): boolean {
  return p.pieces.some((x) => x.kind === "mark" && x.comment);
}

function exemplar(shown: Shown[], prefix: string, near: DocxPara | null): DocxPara | null {
  const trimmed = prefix.replace(/^[ \t]+/, "");
  for (const s of shown) if (s.block.kind === "para" && s.block.prefix.replace(/^[ \t]+/, "") === trimmed && !s.block.locked) return s.block;
  return near;
}

interface Plan {
  edits: Edit[];
  changed: number;
  added: number;
  removed: number;
  notes: string[];
}

function plan(model: DocxModel, blocks: ViewBlock[], rev: Revision | null, anchorsOf: (b: number) => Anchor[]): Plan {
  const shown = shownBlocks(model);
  const pairs = align(
    shown.map((s) => norm(s.view)),
    blocks.map((b) => norm(b.raw)),
  );
  const edits: Edit[] = [];
  const notes: string[] = [];
  let changed = 0;
  let added = 0;
  let removed = 0;
  let lastEnd = shown.length ? shown[0].block.start : model.xml.indexOf("<w:sectPr") >= 0 ? model.xml.lastIndexOf("<w:sectPr") : model.xml.indexOf("</w:body>");
  let lastPara: DocxPara | null = null;
  let pendingInsert = "";
  const flushInsert = () => {
    if (pendingInsert) edits.push({ from: lastEnd, to: lastEnd, insert: pendingInsert });
    pendingInsert = "";
  };

  const para = (old: DocxPara, content: string, anchors: Anchor[], where: string) => {
    const same = paraContent(old) === content;
    if (same && !anchors.length) return null;
    if (old.locked && !same) throw new DocxError(`${where}: ${old.locked}`);
    changed += same ? 0 : 1;
    return rebuildPara(old, content, rev, anchors);
  };

  for (const [oi, ni] of pairs) {
    const old = oi === null ? null : shown[oi];
    const nb = ni === null ? null : blocks[ni];
    const anchors = ni === null ? [] : anchorsOf(ni);
    const where = nb ? `"${nb.raw.slice(0, 40)}${nb.raw.length > 40 ? "…" : ""}"` : old ? `"${old.view.slice(0, 40)}"` : "";
    if (old && nb) {
      flushInsert();
      const b = old.block;
      if (b.kind === "para" && nb.kind === "para") {
        if (nb.prefix.trim() !== b.prefix.trim()) notes.push(`${where}: the paragraph style stays as in Word (change it there)`);
        const xml = para(b, nb.content, anchors, where);
        if (xml !== null) edits.push({ from: b.start, to: b.end, insert: xml });
        lastPara = b;
      } else if (b.kind === "table" && nb.kind === "table") {
        if (anchors.length) notes.push("comments inside tables are left out of the Word file");
        if (b.rows.length !== nb.cells.length || b.rows.some((r, k) => r.length !== nb.cells[k].length)) {
          throw new DocxError(`the table at ${where} has rows or columns added or removed: change its shape in Word`);
        }
        b.rows.forEach((r, ri) =>
          r.forEach((cell, ci) => {
            const next = nb.cells[ri][ci];
            const nonEmpty = cell.filter((p) => !isEmptyPara(p));
            const target = nonEmpty.length ? nonEmpty : cell.slice(0, 1);
            const contents = next.length === 1 && next[0] === "" ? target.map(() => "") : next;
            if (contents.length !== target.length) throw new DocxError(`a cell in the table at ${where} has paragraphs added or removed: do that in Word`);
            target.forEach((p, k) => {
              const xml = para(p, contents[k], [], where);
              if (xml !== null) edits.push({ from: p.start, to: p.end, insert: xml });
            });
          }),
        );
      } else if (nb.kind === "atom" && (b.kind === "atomblock" ? nb.id === b.id : b.kind === "para" && loneAtom(b) === nb.id)) {
        // unchanged: a block atom, or a paragraph that holds only this atom (a picture in line with text, on its own line)
        if (b.kind === "para") lastPara = b;
      } else {
        throw new DocxError(`${where} does not match the block in Word at its place: keep tables and ⟦…⟧ blocks as they are`);
      }
      lastEnd = b.end;
      continue;
    }
    if (old) {
      const b = old.block;
      if (b.kind !== "para") throw new DocxError(`a table or ⟦…⟧ block was removed (${where}): delete it in Word`);
      if (!rev && b.pieces.some((x) => x.kind === "atom")) throw new DocxError(`${where} holds ⟦…⟧ atoms: delete it in Word`);
      if (!rev && hasCommentMarks(b)) throw new DocxError(`${where} has Word comments on it: delete it in Word`);
      if (b.locked) throw new DocxError(`${where}: ${b.locked}`);
      flushInsert();
      edits.push({ from: b.start, to: b.end, insert: rev ? deletedPara(b, rev) : "" });
      removed++;
      lastEnd = b.end;
      lastPara = b;
      continue;
    }
    if (nb) {
      if (nb.kind !== "para") throw new DocxError(`${where}: new tables and ⟦…⟧ blocks can't be added: add them in Word`);
      const like = exemplar(shown, nb.prefix, lastPara);
      pendingInsert += newPara(like, nb.content, rev);
      added++;
    }
  }
  flushInsert();
  return { edits, changed, added, removed, notes: [...new Set(notes)] };
}

function splice(xml: string, edits: Edit[]): string {
  let out = xml;
  for (const e of [...edits].sort((a, b) => b.from - a.from || b.to - a.to)) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

function pack(model: DocxModel, replace: Record<string, string | Uint8Array>): Uint8Array {
  const files: Record<string, Uint8Array> = { ...model.files };
  for (const [name, data] of Object.entries(replace)) files[name] = typeof data === "string" ? strToU8(data) : data;
  // keep the original order of entries, [Content_Types].xml first as Word expects
  const ordered: Record<string, Uint8Array> = {};
  for (const name of Object.keys(model.files)) ordered[name] = files[name];
  for (const name of Object.keys(files)) if (!(name in ordered)) ordered[name] = files[name];
  return zipSync(ordered, { level: 6 });
}

/**
 * Write the view's accepted content into the file: what was accepted is plain text in the
 * view and goes in; suggestions still open stay out (and stay open in the view).
 */
/** The id of the one atom a paragraph holds, with no text beside it (the view shows it as a `⟦n⟧` line). */
function loneAtom(p: DocxPara): number | null {
  const shown = p.pieces.filter((x) => x.kind !== "mark" && !(x.kind === "text" && !x.text.trim()));
  return shown.length === 1 && shown[0].kind === "atom" ? shown[0].id : null;
}

export function applyView(model: DocxModel, view: string): DocxWriteResult {
  const p = plan(model, viewBlocks(originalText(view)), null, () => []);
  const xml = splice(model.xml, p.edits);
  return { bytes: pack(model, { "word/document.xml": xml }), changed: p.changed, added: p.added, removed: p.removed, notes: p.notes };
}

// ---------------------------------------------------------------- tracked changes and comments

const ANCHOR_BASE = 0xf000;
const ANCHORS = 1024;
const dropAnchors = (s: string) => [...s].filter((c) => c.charCodeAt(0) < ANCHOR_BASE || c.charCodeAt(0) >= ANCHOR_BASE + 2 * ANCHORS).join("");

/**
 * A copy of the file where the view's changes are Word tracked changes (against the file as
 * it is) and its comment threads are Word comments, replies threaded under them.
 */
export function exportTracked(model: DocxModel, view: string, opts: { author?: string; date?: string } = {}): DocxWriteResult {
  const author = opts.author ?? "redline";
  const date = (opts.date ?? new Date().toISOString()).replace(/\.\d+Z$/, "Z");
  let maxId = 0;
  for (const m of model.xml.matchAll(/w:id="(\d+)"/g)) maxId = Math.max(maxId, Number(m[1]));
  const comments = model.files["word/comments.xml"] ? new TextDecoder().decode(model.files["word/comments.xml"]) : null;
  if (comments) for (const m of comments.matchAll(/w:id="(\d+)"/g)) maxId = Math.max(maxId, Number(m[1]));
  let nextId = maxId + 1;
  const rev: Revision = { author, date, next: () => nextId++ };

  // comment threads: anchored with sentinels in the clean text, so their places survive cleaning
  const parsed = parse(view, "markdown");
  const threads: { ids: number[]; notes: { author: string; text: string }[] }[] = [];
  let marked = "";
  let at = 0;
  for (const c of parsed.changes) {
    const notes = c.notes.filter((n) => n.text.trim()).map((n) => ({ author: n.author ?? author, text: n.text.trim() }));
    if (!notes.length) continue;
    const k = threads.length;
    if (k >= ANCHORS) break;
    const s = String.fromCharCode(ANCHOR_BASE + 2 * k);
    const e = String.fromCharCode(ANCHOR_BASE + 2 * k + 1);
    threads.push({ ids: notes.map(() => nextId++), notes });
    marked += view.slice(at, c.start);
    const body = view.slice(c.start, c.bodyEnd);
    if (c.kind === "highlight") marked += s + c.oldText + e;
    else if (c.kind === "insert") marked += `{++${s}${c.newText}${e}++}`;
    else if (c.kind === "replace") marked += `{~~${c.oldText}~>${s}${c.newText}${e}~~}`;
    else if (c.kind === "delete") marked += s + e + body;
    else marked += s + e;
    at = c.end;
  }
  marked += view.slice(at);

  // per block of the clean text: its content and the comment anchors in it
  const clean = viewBlocks(cleanText(marked));
  const anchors: Anchor[][] = [];
  const blocks: ViewBlock[] = clean.map((b, bi) => {
    const list: Anchor[] = [];
    const strip = (s: string) => {
      let out = "";
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        const n = ch.charCodeAt(0);
        if (n >= ANCHOR_BASE && n < ANCHOR_BASE + 2 * ANCHORS) {
          const t = threads[(n - ANCHOR_BASE) >> 1];
          if ((n - ANCHOR_BASE) % 2 === 0) list.push({ ids: t.ids, from: out.length, to: out.length });
          else {
            const a = list.find((x) => x.ids === t.ids);
            if (a) a.to = out.length;
            else list.push({ ids: t.ids, from: 0, to: out.length });
          }
        } else out += ch;
      }
      return out;
    };
    let result: ViewBlock;
    if (b.kind === "para") result = { ...b, content: strip(b.content), raw: dropAnchors(b.raw) };
    else if (b.kind === "table") result = { ...b, cells: b.cells.map((r) => r.map((cell) => cell.map((p) => strip(p)))), raw: dropAnchors(b.raw) };
    else result = b;
    anchors[bi] = list;
    return result;
  });

  const p = plan(model, blocks, rev, (b) => anchors[b] ?? []);
  const xml = splice(model.xml, p.edits);
  const out: Record<string, string> = { "word/document.xml": xml };
  if (threads.length) Object.assign(out, commentParts(model, threads, date));
  return { bytes: pack(model, out), changed: p.changed, added: p.added, removed: p.removed, notes: p.notes };
}

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const W14 = "http://schemas.microsoft.com/office/word/2010/wordml";
const W15 = "http://schemas.microsoft.com/office/word/2012/wordml";

function commentParts(model: DocxModel, threads: { ids: number[]; notes: { author: string; text: string }[] }[], date: string): Record<string, string> {
  const dec = (name: string) => (model.files[name] ? new TextDecoder().decode(model.files[name]) : null);
  let paraSeed = 0x10000000;
  const items: string[] = [];
  const ex: string[] = [];
  for (const t of threads) {
    let parentPara: string | null = null;
    t.notes.forEach((n, k) => {
      // replies are comments of their own, anchored with the first, threaded by paraIdParent
      const id = t.ids[k];
      const para = (paraSeed++).toString(16).toUpperCase();
      const initials = n.author.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2).toUpperCase() || "R";
      const paras = n.text
        .split(/\n+/)
        .map((line, i) => `<w:p${i === 0 ? ` w14:paraId="${para}"` : ""}><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`)
        .join("");
      items.push(`<w:comment w:id="${id}" w:author="${escapeAttr(n.author)}" w:date="${date}" w:initials="${escapeAttr(initials)}">${paras}</w:comment>`);
      ex.push(`<w15:commentEx w15:paraId="${para}"${parentPara ? ` w15:paraIdParent="${parentPara}"` : ""} w15:done="0"/>`);
      if (k === 0) parentPara = para;
    });
  }
  const out: Record<string, string> = {};
  let comments = dec("word/comments.xml");
  if (comments) {
    if (!/xmlns:w14=/.test(comments)) comments = comments.replace(/<w:comments\b/, `<w:comments xmlns:w14="${W14}"`);
    comments = comments.replace(/<\/w:comments>\s*$/, `${items.join("")}</w:comments>`);
  } else {
    comments = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:comments xmlns:w="${W}" xmlns:w14="${W14}">${items.join("")}</w:comments>`;
  }
  out["word/comments.xml"] = comments;
  let extended = dec("word/commentsExtended.xml");
  if (extended) extended = extended.replace(/<\/w15:commentsEx>\s*$/, `${ex.join("")}</w15:commentsEx>`);
  else extended = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w15:commentsEx xmlns:w15="${W15}">${ex.join("")}</w15:commentsEx>`;
  out["word/commentsExtended.xml"] = extended;

  // content types and relationships, when the parts are new
  let types = dec("[Content_Types].xml") ?? "";
  const override = (part: string, type: string) => {
    if (!types.includes(`PartName="${part}"`)) types = types.replace(/<\/Types>\s*$/, `<Override PartName="${part}" ContentType="${type}"/></Types>`);
  };
  override("/word/comments.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml");
  override("/word/commentsExtended.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml");
  out["[Content_Types].xml"] = types;
  let rels = dec("word/_rels/document.xml.rels") ?? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
  let n = 1;
  const freeId = () => {
    while (rels.includes(`Id="rIdRl${n}"`)) n++;
    return `rIdRl${n++}`;
  };
  const rel = (target: string, type: string) => {
    if (!rels.includes(`Target="${target}"`)) rels = rels.replace(/<\/Relationships>\s*$/, `<Relationship Id="${freeId()}" Type="${type}" Target="${target}"/></Relationships>`);
  };
  rel("comments.xml", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments");
  rel("commentsExtended.xml", "http://schemas.microsoft.com/office/2011/relationships/commentsExtended");
  out["word/_rels/document.xml.rels"] = rels;
  return out;
}
