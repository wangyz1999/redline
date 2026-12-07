/**
 * Just enough XML for OOXML parts: elements with their source offsets, so a part can be
 * read as a tree and written back by splicing the source (what is not changed stays byte for
 * byte). No namespaces resolution: names keep their prefixes (`w:p`, `m:oMath`).
 */

export interface XNode {
  name: string;
  /** Offsets in the source: the `<` of the open tag, the end of the open tag, the `<` of the close tag, the end. */
  start: number;
  openEnd: number;
  closeStart: number;
  end: number;
  /** The raw attribute text of the open tag. */
  attrs: string;
  kids: XNode[];
  self: boolean;
}

const NAME = /[^\s/>]+/y;

/** Parse `src` into a tree under a virtual root. Throws on unbalanced tags. */
export function parseXml(src: string): XNode {
  const root: XNode = { name: "#root", start: 0, openEnd: 0, closeStart: src.length, end: src.length, attrs: "", kids: [], self: false };
  const stack: XNode[] = [root];
  let i = src.indexOf("<");
  while (i >= 0 && i < src.length) {
    if (src.startsWith("<?", i)) {
      i = src.indexOf("?>", i) + 2;
    } else if (src.startsWith("<!--", i)) {
      i = src.indexOf("-->", i) + 3;
    } else if (src.startsWith("<![CDATA[", i)) {
      i = src.indexOf("]]>", i) + 3;
    } else if (src.startsWith("<!", i)) {
      i = src.indexOf(">", i) + 1;
    } else if (src[i + 1] === "/") {
      const close = src.indexOf(">", i);
      const name = src.slice(i + 2, close).trim();
      const top = stack.pop()!;
      if (!top || top.name !== name) throw new Error(`unbalanced XML: </${name}> closes <${top?.name}>`);
      top.closeStart = i;
      top.end = close + 1;
      i = close + 1;
    } else {
      NAME.lastIndex = i + 1;
      const name = NAME.exec(src)![0];
      // find the end of the tag, skipping quoted attribute values
      let j = i + 1 + name.length;
      let quote = "";
      for (; j < src.length; j++) {
        const c = src[j];
        if (quote) {
          if (c === quote) quote = "";
        } else if (c === '"' || c === "'") quote = c;
        else if (c === ">") break;
      }
      const self = src[j - 1] === "/";
      const node: XNode = {
        name,
        start: i,
        openEnd: j + 1,
        closeStart: self ? j + 1 : -1,
        end: self ? j + 1 : -1,
        attrs: src.slice(i + 1 + name.length, self ? j - 1 : j).trim(),
        kids: [],
        self,
      };
      stack[stack.length - 1].kids.push(node);
      if (!self) stack.push(node);
      i = j + 1;
    }
    if (i <= 0) break;
    i = src.indexOf("<", i);
  }
  if (stack.length !== 1) throw new Error(`unbalanced XML: <${stack[stack.length - 1].name}> is not closed`);
  return root;
}

export function child(node: XNode, name: string): XNode | undefined {
  return node.kids.find((k) => k.name === name);
}

export function children(node: XNode, name: string): XNode[] {
  return node.kids.filter((k) => k.name === name);
}

/** Every descendant named `name`, in document order. */
export function descendants(node: XNode, name: string, out: XNode[] = []): XNode[] {
  for (const k of node.kids) {
    if (k.name === name) out.push(k);
    descendants(k, name, out);
  }
  return out;
}

export function attr(node: XNode, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(node.attrs);
  return m ? unescapeXml(m[2] ?? m[3] ?? "") : null;
}

/** The text between a node's tags, unescaped. */
export function textOf(src: string, node: XNode): string {
  return node.self ? "" : unescapeXml(src.slice(node.openEnd, node.closeStart));
}

export function slice(src: string, node: XNode): string {
  return src.slice(node.start, node.end);
}

export function unescapeXml(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_, e: string) =>
    e === "lt" ? "<" : e === "gt" ? ">" : e === "amp" ? "&" : e === "quot" ? '"' : e === "apos" ? "'" : String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)),
  );
}

export function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function escapeAttr(s: string): string {
  return escapeXml(s).replace(/"/g, "&quot;");
}
