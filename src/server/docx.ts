/**
 * Word files on disk. The `.docx` is never edited in place: redline keeps a markdown view of
 * it, the *working copy*, under `~/.redline/work/<key>/`, and that is the file the page and
 * agents edit (suggestions and comments in CriticMarkup, like any markdown file).
 *
 *   <name>.md       the working copy
 *   base.md         the view of the .docx as redline last read or wrote it
 *   backups/*.docx  the .docx as it was before each Apply
 *
 * Apply writes the accepted content of the working copy into the .docx (content only, see
 * core/docx/write.ts), after checking that the .docx has not changed in Word since and that
 * the written file reads back as the view. Export writes a copy with tracked changes.
 */
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { applyView, docxView, exportTracked, originalText, readDocx, viewBlocks } from "../core/index.js";
import { HOME } from "./store.js";

export function workDir(file: string): string {
  const abs = path.resolve(file);
  const key = createHash("sha1").update(process.platform === "win32" ? abs.toLowerCase() : abs).digest("hex").slice(0, 12);
  return path.join(HOME, "work", `${path.basename(abs, path.extname(abs))}-${key}`);
}

/** The working copy: the text the page and agents edit for this Word file. */
export function workPath(file: string): string {
  return path.join(workDir(file), `${path.basename(file)}.md`);
}

const basePath = (file: string) => path.join(workDir(file), "base.md");
const readOr = (file: string, fallback: string | null) => readFile(file, "utf8").then((t) => t, () => fallback);

async function sourceView(file: string): Promise<string> {
  return docxView(readDocx(new Uint8Array(await readFile(file))));
}

export interface DocxState {
  /** The working copy's path. */
  work: string;
  /** The view of the .docx when redline last read or wrote it. */
  base: string;
  /** The .docx changed in Word since then (and the working copy has edits of its own). */
  stale: boolean;
}

/**
 * Make sure the working copy exists and follows the .docx: created on first open, refreshed
 * when the .docx changed in Word and the working copy has no edits of its own.
 */
export async function ensureWork(file: string): Promise<DocxState> {
  const work = workPath(file);
  const current = await sourceView(file);
  const base = await readOr(basePath(file), null);
  const text = await readOr(work, null);
  await mkdir(workDir(file), { recursive: true });
  if (text === null || base === null || (current !== base && text === base)) {
    await writeFile(basePath(file), current);
    await writeFile(work, current);
    return { work, base: current, stale: false };
  }
  return { work, base, stale: current !== base };
}

export class DocxConflict extends Error {}

export interface ApplyResult {
  changed: number;
  added: number;
  removed: number;
  notes: string[];
  backup: string | null;
}

/** Write the working copy's accepted content into the .docx. */
export async function applyDocx(file: string): Promise<ApplyResult> {
  const bytes = new Uint8Array(await readFile(file));
  const model = readDocx(bytes);
  const current = docxView(model);
  const base = await readOr(basePath(file), current);
  if (current !== base) throw new DocxConflict("the Word file changed since redline read it: reload it from Word first (your edits stay in History)");
  const work = await readFile(workPath(file), "utf8");
  const result = applyView(model, work);
  const summary = { changed: result.changed, added: result.added, removed: result.removed, notes: result.notes };
  if (summary.changed + summary.added + summary.removed === 0) return { ...summary, backup: null };
  // the file written must read back as the view's content, or nothing is written
  const back = viewBlocks(docxView(readDocx(result.bytes)));
  const want = viewBlocks(originalText(work));
  const content = (b: (typeof back)[number]) => (b.kind === "para" ? b.content : b.kind === "table" ? JSON.stringify(b.cells) : `atom ${b.id}`);
  if (back.length !== want.length || back.some((b, k) => content(b) !== content(want[k]))) {
    throw new Error("the Word file did not read back as the view, so it was not written: report this, with the file if you can");
  }
  const dir = path.join(workDir(file), "backups");
  await mkdir(dir, { recursive: true });
  const st = await stat(file);
  const backup = path.join(dir, `${new Date(st.mtimeMs).toISOString().replace(/[:.]/g, "-")}.docx`);
  await copyFile(file, backup);
  const old = (await readdir(dir)).filter((n) => n.endsWith(".docx")).sort();
  for (const n of old.slice(0, Math.max(0, old.length - 20))) await rm(path.join(dir, n), { force: true });
  await writeFile(file, result.bytes);
  await writeFile(basePath(file), docxView(readDocx(result.bytes)));
  return { ...summary, backup };
}

/** A copy of the .docx with the working copy's changes as tracked changes and its threads as comments. */
export async function exportDocx(file: string, author = "redline"): Promise<{ bytes: Uint8Array; notes: string[] }> {
  const model = readDocx(new Uint8Array(await readFile(file)));
  const work = await readFile(workPath(file), "utf8");
  const r = exportTracked(model, work, { author });
  return { bytes: r.bytes, notes: r.notes };
}

/** Start the working copy again from the .docx (the old one is kept by the caller in History). */
export async function reloadDocx(file: string): Promise<string> {
  const current = await sourceView(file);
  await mkdir(workDir(file), { recursive: true });
  await writeFile(basePath(file), current);
  await writeFile(workPath(file), current);
  return current;
}
