/**
 * Turn a CriticMarkup source into markdown a renderer can take, with each change marked by
 * private-use sentinel characters that survive markdown rendering untouched.
 *
 * After rendering, the view walks the text nodes and wraps every run between an opening
 * and a closing sentinel (see `scanSentinels`). Because the sentinels are plain characters,
 * a change may cross paragraphs, list items or table cells and still be wrapped piece by
 * piece, which inline HTML tags inserted before rendering could not do.
 *
 *   open   = OPEN  part digits MID     part: DEL | INS | MARK
 *   close  = CLOSE
 *   note   = NOTE  digits MID           (a comment thread anchor, rendered as a chip)
 */
import { parse, type Parsed } from "./critic.js";

export const OPEN = "";
export const MID = "";
export const CLOSE = "";
export const NOTE = "";
export const DEL = "";
export const INS = "";
export const MARK = "";
const DIGIT0 = 0xe010;

export type Part = "del" | "ins" | "mark";
const PART_CHAR: Record<Part, string> = { del: DEL, ins: INS, mark: MARK };

const encodeId = (id: number) =>
  String(id)
    .split("")
    .map((d) => String.fromCharCode(DIGIT0 + Number(d)))
    .join("");

/** A block marker at the start of a line: heading, list item, quote. */
const BLOCK = /^[ \t]{0,3}(?:#{1,6}[ \t]+|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d{1,9}[.)][ \t]+|>[ \t]?)+/;

function wrap(part: Part, id: number, content: string, atLineStart: boolean, skipPrefix = ""): string {
  const lead = /^\n*/.exec(content)![0];
  const trail = /\n*$/.exec(content.slice(lead.length))![0];
  let core = content.slice(lead.length, content.length - trail.length);
  const open = OPEN + PART_CHAR[part] + encodeId(id) + MID;
  // Whole table rows (a row line break sits inside the markup): keep the outer pipes
  // outside the sentinels so the row still parses as cells.
  if ((atLineStart || lead) && /^[ 	]*|/.test(core) && /|[ 	]*$/.test(core)) {
    const a = core.indexOf("|") + 1;
    const b = core.lastIndexOf("|");
    if (b > a) return lead + core.slice(0, a) + open + core.slice(a, b) + CLOSE + core.slice(b) + trail;
  }
  let prefix = "";
  if (skipPrefix && core.startsWith(skipPrefix)) core = core.slice(skipPrefix.length);
  else if (atLineStart || lead) prefix = BLOCK.exec(core)?.[0] ?? "";
  core = core.slice(prefix.length);
  if (!core) core = "¶";
  return lead + prefix + open + core + CLOSE + trail;
}

function blockPrefix(content: string, atLineStart: boolean): string {
  const lead = /^\n*/.exec(content)![0];
  return atLineStart || lead ? BLOCK.exec(content.slice(lead.length))?.[0] ?? "" : "";
}

export function toRenderSource(src: string, parsed: Parsed = parse(src)): string {
  let out = "";
  for (const seg of parsed.segments) {
    if (seg.type === "text") {
      out += seg.text;
      continue;
    }
    const c = seg.change;
    const atLineStart = c.start === 0 || src[c.start - 1] === "\n";
    switch (c.kind) {
      case "insert":
        out += wrap("ins", c.id, c.newText, atLineStart);
        break;
      case "delete":
        out += wrap("del", c.id, c.oldText, atLineStart);
        break;
      case "highlight":
        out += wrap("mark", c.id, c.oldText, atLineStart);
        break;
      case "replace": {
        const prefix = blockPrefix(c.oldText, atLineStart);
        out += wrap("del", c.id, c.oldText, atLineStart);
        out += wrap("ins", c.id, c.newText, false, prefix);
        break;
      }
      case "comment":
        break;
    }
    if (c.notes.length) out += NOTE + encodeId(c.id) + MID;
  }
  return out;
}

export type SentinelPiece =
  | { type: "text"; text: string; part: Part | null; id: number | null }
  | { type: "note"; id: number };

/**
 * Split one text node's content into pieces, carrying the open part across calls through
 * `state` so a change that spans several nodes is wrapped in each of them.
 */
export function scanSentinels(
  text: string,
  state: { part: Part | null; id: number | null },
): SentinelPiece[] {
  const out: SentinelPiece[] = [];
  let buf = "";
  const flush = () => {
    if (buf) out.push({ type: "text", text: buf, part: state.part, id: state.id });
    buf = "";
  };
  const readId = (from: number): [number, number] => {
    let k = from;
    let id = 0;
    while (k < text.length && text.charCodeAt(k) >= DIGIT0 && text.charCodeAt(k) <= DIGIT0 + 9) {
      id = id * 10 + (text.charCodeAt(k) - DIGIT0);
      k++;
    }
    return [id, text[k] === MID ? k + 1 : k];
  };
  for (let i = 0; i < text.length; ) {
    const ch = text[i];
    if (ch === OPEN) {
      flush();
      const p = text[i + 1];
      const [id, next] = readId(i + 2);
      state.part = p === DEL ? "del" : p === INS ? "ins" : "mark";
      state.id = id;
      i = next;
    } else if (ch === CLOSE) {
      flush();
      state.part = null;
      state.id = null;
      i++;
    } else if (ch === NOTE) {
      flush();
      const [id, next] = readId(i + 1);
      out.push({ type: "note", id });
      i = next;
    } else {
      buf += ch;
      i++;
    }
  }
  flush();
  return out;
}

/** Remove every sentinel, e.g. from text copied out of the rendered view. */
export function stripSentinels(text: string): string {
  return text.replace(/[][-]?[-]*?|[-]*/g, "");
}
