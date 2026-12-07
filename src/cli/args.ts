/** Argument parsing and file reading shared by the CLI's commands. */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { formatOf, langOf, type Lang } from "../core/index.js";
import { ensureWork } from "../server/docx.js";

export interface Args {
  pos: string[];
  flags: Record<string, string | true>;
  /** Flags that repeat (`--choice A --choice B`), in order. */
  lists: Record<string, string[]>;
}

const VALUED = new Set(["port", "limit", "eol", "sections", "as", "compact", "unit", "o", "out", "file", "scope", "default", "ttl", "action", "choice", "quote", "section", "with", "note", "role", "expires", "since", "wait", "host", "url", "name"]);
const REPEATED = new Set(["action", "choice"]);

export function parseArgs(argv: string[]): Args {
  const pos: string[] = [];
  const flags: Record<string, string | true> = {};
  const lists: Record<string, string[]> = {};
  const put = (k: string, v: string | true) => {
    if (REPEATED.has(k) && typeof v === "string") (lists[k] ??= []).push(v);
    else flags[k] = v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-o" && i + 1 < argv.length) flags.o = argv[++i];
    else if (a === "--") {
      pos.push(...argv.slice(i + 1));
      break;
    } else if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const k = eq < 0 ? a.slice(2) : a.slice(2, eq);
      if (eq >= 0) put(k, a.slice(eq + 1));
      else if (VALUED.has(k) && i + 1 < argv.length) put(k, argv[++i]);
      else put(k, true);
    } else pos.push(a);
  }
  return { pos, flags, lists };
}

export function fail(msg: string): never {
  process.stderr.write(`redline: ${msg}\n`);
  process.exit(1);
}

/** A string flag, or undefined. */
export const flag = (a: Args, k: string): string | undefined => (typeof a.flags[k] === "string" ? (a.flags[k] as string) : undefined);

export async function readText(file: string | undefined): Promise<{ file: string; text: string; crlf: boolean; lang: Lang }> {
  if (!file) fail("a file is required");
  let abs = path.resolve(file);
  // a Word file is read and written through its working copy, never in place
  if (formatOf(abs) === "docx") abs = (await ensureWork(abs).catch((e: Error) => fail(`cannot read ${abs}: ${e.message}`))).work;
  let raw: string;
  try {
    raw = await readFile(abs, "utf8");
  } catch {
    fail(`cannot read ${abs}`);
  }
  const body = raw.replace(/^\uFEFF/, "");
  return { file: abs, text: body.replace(/\r\n/g, "\n"), crlf: body.includes("\r\n"), lang: langOf(abs) };
}

export async function writeText(file: string, text: string, crlf: boolean): Promise<void> {
  await writeFile(file, crlf ? text.replace(/\n/g, "\r\n") : text, "utf8");
}
