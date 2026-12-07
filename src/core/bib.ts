/**
 * BibTeX, just enough to label citations the way an author-year style prints them:
 * `\citet{wang2025}` reads "Wang et al. (2025)" and `\citep` "(Wang et al., 2025)".
 */
import { cleanText } from "./critic.js";
import { scanTex, type MacroTable, type TexScan } from "./tex.js";
import { texTitle } from "./texrender.js";

export interface BibEntry {
  key: string;
  type: string;
  /** Last names (or the organization) of the authors, else of the editors. */
  authors: string[];
  year: string;
  title: string;
  /** Full names, "First Last", as the entry gives them. */
  names?: string[];
  /** Journal, proceedings, publisher or school. */
  venue?: string;
  doi?: string;
  url?: string;
  /** The arXiv identifier, when the entry has one. */
  arxiv?: string;
  /** An explicit or automatically numbered label from a LaTeX bibliography. */
  label?: string;
  /** Plain text of a manually formatted bibliography entry. */
  text?: string;
  /** Offset of the entry's opening command or `@` in its file. */
  at?: number;
  /** The source file, for the bibliography of a project. */
  file?: string;
}

/** Read the value of a field at `i`: `{..}`, `".."`, a number, or a string macro; joined with `#`. */
function readValue(src: string, i: number): { value: string; end: number } {
  let value = "";
  for (;;) {
    while (/\s/.test(src[i] ?? "")) i++;
    const ch = src[i];
    if (ch === "{") {
      let depth = 0;
      let k = i;
      for (; k < src.length; k++) {
        if (src[k] === "\\") {
          k++;
          continue;
        }
        if (src[k] === "{") depth++;
        else if (src[k] === "}" && --depth === 0) break;
      }
      value += src.slice(i + 1, k);
      i = k + 1;
    } else if (ch === '"') {
      let depth = 0;
      let k = i + 1;
      for (; k < src.length; k++) {
        if (src[k] === "\\") {
          k++;
          continue;
        }
        if (src[k] === "{") depth++;
        else if (src[k] === "}") depth--;
        else if (src[k] === '"' && depth === 0) break;
      }
      value += src.slice(i + 1, k);
      i = k + 1;
    } else {
      const m = /^[^,}#\s]+/.exec(src.slice(i));
      if (!m) break;
      value += m[0];
      i += m[0].length;
    }
    while (/\s/.test(src[i] ?? "")) i++;
    if (src[i] !== "#") break;
    i++;
  }
  return { value, end: i };
}

const plain = (s: string) => texTitle(s).replace(/[{}]/g, "").trim();

/** Last name of one BibTeX name ("Last, First", "First von Last", "{Org Name}"). */
function lastName(name: string): string {
  const n = name.trim();
  if (/^\{[^{}]*\}$/.test(n)) return plain(n);
  if (n.includes(",")) return plain(n.split(",")[0]);
  // split on spaces outside braces
  const words: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of n) {
    if (ch === "{") depth++;
    if (ch === "}") depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (cur) words.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) words.push(cur);
  if (!words.length) return "";
  // "von" particles stay with the last name
  let k = words.length - 1;
  while (k > 0 && /^[a-z]/.test(words[k - 1])) k--;
  return plain(words.slice(k).join(" "));
}

/** "Last, First" or "First Last" as "First Last". */
function fullName(name: string): string {
  const n = name.trim();
  if (/^\{[^{}]*\}$/.test(n)) return plain(n);
  if (n.includes(",")) {
    const [last, ...rest] = n.split(",");
    return plain(`${rest.join(" ").trim()} ${last}`);
  }
  return plain(n);
}

function splitNames(field: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < field.length; i++) {
    if (field[i] === "{") depth++;
    else if (field[i] === "}") depth--;
    else if (depth === 0 && /^\s+and\s+/i.test(field.slice(i)) && /\s/.test(field[i])) {
      const m = /^\s+and\s+/i.exec(field.slice(i))!;
      out.push(field.slice(last, i));
      i += m[0].length - 1;
      last = i + 1;
    }
  }
  out.push(field.slice(last));
  return out.map((s) => s.trim()).filter(Boolean);
}

export function parseBib(src: string): Record<string, BibEntry> {
  const out: Record<string, BibEntry> = {};
  const re = /@(\w+)\s*[({]\s*([^,\s]+)\s*,/g;
  for (const m of src.matchAll(re)) {
    const type = m[1].toLowerCase();
    if (type === "string" || type === "comment" || type === "preamble") continue;
    const key = m[2];
    const fields: Record<string, string> = {};
    let i = m.index! + m[0].length;
    for (;;) {
      while (/[\s,]/.test(src[i] ?? "")) i++;
      if (i >= src.length || src[i] === "}" || src[i] === ")" || src[i] === "@") break;
      const f = /^([\w-]+)\s*=\s*/.exec(src.slice(i));
      if (!f) break;
      i += f[0].length;
      const { value, end } = readValue(src, i);
      fields[f[1].toLowerCase()] = value;
      i = end;
    }
    const people = fields.author ?? fields.editor ?? "";
    const year = (fields.year ?? fields.date ?? "").match(/\d{4}/)?.[0] ?? "";
    const names = splitNames(people);
    const entry: BibEntry = { key, type, authors: names.map(lastName).filter(Boolean), year, title: plain(fields.title ?? "") };
    const full = names.map(fullName).filter((x) => x && x.toLowerCase() !== "others");
    if (full.length) entry.names = full;
    const venue = fields.journal ?? fields.journaltitle ?? fields.booktitle ?? fields.publisher ?? fields.school ?? fields.institution ?? fields.howpublished;
    if (venue && plain(venue)) entry.venue = plain(venue);
    const doi = fields.doi?.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
    if (doi) entry.doi = doi;
    const url = fields.url?.trim();
    if (url && /^https?:\/\//i.test(url)) entry.url = url;
    const arxiv =
      (/arxiv/i.test(fields.archiveprefix ?? fields.eprinttype ?? "") ? fields.eprint?.trim() : undefined) ??
      /arxiv[:\s]*(\d{4}\.\d{4,5}(v\d+)?)/i.exec(`${fields.journal ?? ""} ${fields.volume ?? ""} ${fields.note ?? ""} ${url ?? ""}`)?.[1] ??
      /arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/i.exec(url ?? "")?.[1];
    if (arxiv) entry.arxiv = arxiv.replace(/^arxiv:/i, "");
    entry.at = m.index!;
    out[key] = entry;
  }
  return out;
}

/** Read the entries of each LaTeX `thebibliography` in document order. */
export function parseTexBib(src: string, scan: TexScan = scanTex(src), macros?: MacroTable): Record<string, BibEntry & { at: number }> {
  const envs = scan.envs.filter((e) => e.name === "thebibliography");
  if (!envs.length) return {};
  const items = scan.commands.filter((c) => c.name === "bibitem" && c.args[1]?.text.trim());
  const out: [string, BibEntry & { at: number }][] = [];
  for (const env of envs) {
    const entries = items.filter((c) => c.start >= env.beginEnd && c.start < env.endStart);
    let number = 0;
    for (const [i, c] of entries.entries()) {
      const key = c.args[1]!.text.trim();
      const optional = c.args[0] ? texTitle(c.args[0].text, macros) : "";
      // Natbib uses `[Short authors(year)Long authors]` for author–year citations.
      const authorYear = /^(.+?)\s*\((\d{4}[a-z]?)\)/i.exec(optional);
      const body = src.slice(c.end, entries[i + 1]?.start ?? env.endStart);
      const entry: BibEntry & { at: number } = {
        key,
        type: "bibitem",
        authors: authorYear ? [authorYear[1].trim()] : [],
        year: authorYear?.[2] ?? "",
        title: "",
        text: texTitle(cleanText(body, "latex"), macros),
        at: c.start,
      };
      if (!authorYear) entry.label = optional || String(++number);
      out.push([key, entry]);
    }
  }
  return Object.fromEntries(out);
}

/** "Wang", "Wang and Lee", "Wang et al." */
export function authorLabel(e: BibEntry): string {
  const a = e.authors.filter((x) => x.toLowerCase() !== "others");
  if (!a.length) return e.title ? e.title.split(/\s+/).slice(0, 3).join(" ") : e.key;
  if (a.length === 1) return e.authors.length > 1 ? `${a[0]} et al.` : a[0];
  if (a.length === 2 && e.authors.length === 2) return `${a[0]} and ${a[1]}`;
  return `${a[0]} et al.`;
}

/** How a citation command prints its keys, given the entries known (unknown keys print as `?key`). */
export function citeLabel(cmd: string, keys: string[], bib: Record<string, BibEntry>): { text: string; missing: string[] } {
  const missing = keys.filter((k) => !Object.hasOwn(bib, k));
  const labels = keys.map((k) => Object.hasOwn(bib, k) ? bib[k].label : undefined);
  const labeled = labels.filter((label) => label !== undefined);
  if (labeled.length && labeled.length + missing.length === keys.length) {
    const text = labels.map((label, i) => label ?? `?${keys[i]}`).join(", ");
    return { text: /^(citealp|citealt|citenum)$/.test(cmd) ? text : `[${text}]`, missing };
  }
  const one = (k: string, form: "t" | "p" | "author" | "year") => {
    if (!Object.hasOwn(bib, k)) return `?${k}`;
    const e = bib[k];
    if (e.label) return e.label;
    const who = authorLabel(e);
    const year = e.year || "n.d.";
    if (form === "author") return who;
    if (form === "year") return year;
    return form === "t" ? `${who} (${year})` : `${who}, ${year}`;
  };
  let text: string;
  switch (cmd) {
    case "citet":
    case "textcite":
      text = keys.map((k) => one(k, "t")).join("; ");
      break;
    case "citeauthor":
      text = keys.map((k) => one(k, "author")).join("; ");
      break;
    case "citeyear":
      text = keys.map((k) => one(k, "year")).join(", ");
      break;
    case "citeyearpar":
      text = `(${keys.map((k) => one(k, "year")).join(", ")})`;
      break;
    case "citealp":
    case "citealt":
      text = keys.map((k) => one(k, "p")).join("; ");
      break;
    default:
      text = `(${keys.map((k) => one(k, "p")).join("; ")})`;
  }
  return { text, missing };
}
