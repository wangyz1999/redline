/**
 * LaTeX projects on disk: which file is the root a section file belongs to, what the
 * project defines (macros, colors, labels, bibliography) so the page can draw references
 * and citations, the images it includes, and a PDF of the clean text.
 *
 * The PDF is built from a mirror of the project under `~/.redline/build/<key>/`, where
 * every `.tex` file is written with all suggestions accepted (or, on request, with them
 * as tracked changes through the `changes` package). The user's folder is never written,
 * and auxiliary files stay in the mirror, so later builds are incremental.
 *
 * A Typst file builds the same way: its folder is mirrored with every `.typ` file clean, and
 * `typst compile` runs in the mirror.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  cleanText,
  formatOf,
  harvestColors,
  harvestMacros,
  isTexRoot,
  macroDefs,
  numberTex,
  parseBib,
  parseTexBib,
  refUses,
  scanTex,
  texBibFiles,
  texGraphicsPath,
  texInputs,
  texMagic,
  toChangesLatex,
  withChangesPackage,
  type BibEntry,
  type MacroTable,
  type TexLabel,
} from "../core/index.js";
import { HOME } from "./store.js";

const readText = async (file: string) => (await readFile(file, "utf8")).replace(/^﻿/, "").replace(/\r\n/g, "\n");
const exists = async (file: string) => stat(file).then((s) => s.isFile(), () => false);
const withTex = (p: string) => (path.extname(p) ? p : `${p}.tex`);

// ---------------------------------------------------------------- root

/**
 * The file LaTeX compiles for `file`: itself when it has `\documentclass`, the file named by
 * a `% !TEX root` comment, or a file with `\documentclass` nearby (the same folder or up to
 * two above) that inputs it.
 */
export async function findTexRoot(file: string): Promise<string | null> {
  const src = await readText(file).catch(() => "");
  if (isTexRoot(src)) return file;
  const magic = texMagic(src).root;
  if (magic) {
    const r = path.resolve(path.dirname(file), withTex(magic));
    if (await exists(r)) return r;
  }
  let dir = path.dirname(file);
  for (let up = 0; up < 3; up++) {
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names.filter((n) => /\.tex$/i.test(n))) {
      const cand = path.join(dir, name);
      if (path.resolve(cand) === path.resolve(file)) continue;
      const text = await readText(cand).catch(() => "");
      if (!isTexRoot(text)) continue;
      const rel = path.relative(dir, file).replace(/\\/g, "/").replace(/\.tex$/i, "");
      const inputs = texInputs(scanTex(text)).map((x) => x.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\.tex$/i, ""));
      if (inputs.includes(rel)) return cand;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

// ---------------------------------------------------------------- project

/** A place in one of the project's files. */
export interface TexLoc {
  file: string;
  at: number;
}

export interface TexProject {
  root: string;
  rootDir: string;
  /** The root and every file it inputs, in reading order. */
  files: string[];
  macros: MacroTable;
  colors: Record<string, string>;
  /** Every label, with the file it is in. */
  labels: Record<string, TexLabel>;
  bib: Record<string, BibEntry>;
  /** Where each macro is defined. */
  macroDefs: Record<string, TexLoc>;
  /** Where each label is referenced. */
  uses: Record<string, TexLoc[]>;
  graphicspath: string[];
  program: string | null;
}

/** A run of one file's text in the assembled project. */
interface Piece {
  file: string;
  /** Where the run starts in its file. */
  offset: number;
  text: string;
}

/** The root with every `\input` file put in place, as LaTeX reads it, as runs of the files. */
async function assemble(file: string, rootDir: string, files: string[], pieces: Piece[], depth = 0): Promise<void> {
  const text = await readText(file).catch(() => "");
  files.push(file);
  if (depth > 8) {
    pieces.push({ file, offset: 0, text });
    return;
  }
  const scan = scanTex(text);
  let last = 0;
  for (const c of scan.commands) {
    if (!(c.name === "input" || c.name === "include" || c.name === "subfile") || !c.args[0]) continue;
    const target = path.resolve(rootDir, withTex(c.args[0].text.trim()));
    if (files.some((f) => path.resolve(f) === target)) continue;
    pieces.push({ file, offset: last, text: text.slice(last, c.start) });
    await assemble(target, rootDir, files, pieces, depth + 1);
    last = c.end;
  }
  pieces.push({ file, offset: last, text: text.slice(last) });
}

/** Map offsets in the assembled text back to their files. */
function locator(pieces: Piece[]): (pos: number) => TexLoc {
  const starts: number[] = [];
  let n = 0;
  for (const p of pieces) {
    starts.push(n);
    n += p.text.length;
  }
  return (pos) => {
    let lo = 0;
    let hi = pieces.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    const p = pieces[lo];
    return { file: p.file, at: p.offset + Math.min(pos - starts[lo], p.text.length) };
  };
}

const projectCache = new Map<string, { sig: string; project: TexProject }>();

async function signature(files: string[]): Promise<string> {
  const parts = await Promise.all(files.map((f) => stat(f).then((s) => `${f}:${s.mtimeMs}:${s.size}`, () => `${f}:-`)));
  return parts.join("|");
}

export async function readProject(file: string): Promise<TexProject> {
  const root = (await findTexRoot(file)) ?? file;
  const cached = projectCache.get(root);
  if (cached && cached.sig === (await signature(cached.project.files.concat(bibPaths(cached.project))))) return cached.project;
  const rootDir = path.dirname(root);
  const files: string[] = [];
  const pieces: Piece[] = [];
  await assemble(root, rootDir, files, pieces);
  const full = pieces.map((p) => p.text).join("");
  const locate = locator(pieces);
  const macros = harvestMacros(full);
  const scan = scanTex(full, undefined, macros);
  const labels: Record<string, TexLabel> = {};
  for (const [key, l] of Object.entries(numberTex(full, scan).labels)) labels[key] = { ...l, ...locate(l.at) };
  const uses: Record<string, TexLoc[]> = {};
  for (const [key, list] of Object.entries(refUses(scan))) uses[key] = list.map(locate);
  const defs: Record<string, TexLoc> = {};
  for (const [name, at] of Object.entries(macroDefs(full))) defs[name] = locate(at);
  const bibFiles = texBibFiles(scan).map((b) => path.resolve(rootDir, b));
  const bib: Record<string, BibEntry> = Object.create(null);
  for (const b of bibFiles) {
    for (const e of Object.values(parseBib(await readText(b).catch(() => "")))) bib[e.key] = { ...e, file: b };
  }
  for (const entry of Object.values(parseTexBib(full, scan, macros))) {
    bib[entry.key] = { ...entry, ...locate(entry.at) };
  }
  const project: TexProject = {
    root,
    rootDir,
    files,
    macros,
    colors: harvestColors(full),
    labels,
    bib,
    macroDefs: defs,
    uses,
    graphicspath: texGraphicsPath(scan),
    program: texMagic(await readText(root).catch(() => "")).program ?? null,
  };
  (project as TexProject & { bibFiles: string[] }).bibFiles = bibFiles;
  projectCache.set(root, { sig: await signature(files.concat(bibFiles)), project });
  return project;
}

const bibPaths = (p: TexProject) => (p as TexProject & { bibFiles?: string[] }).bibFiles ?? [];

// ---------------------------------------------------------------- images

export const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".pdf": "application/pdf",
};
/** The order pdfLaTeX tries extensions in when `\includegraphics` names none. */
const TEX_EXTS = [".pdf", ".png", ".jpg", ".jpeg", ".PDF", ".PNG", ".JPG", ".JPEG"];

/** The image file `ref` names from `doc`: next to it, or for LaTeX in the project and its graphics path. */
export async function resolveAsset(doc: string, ref: string): Promise<string | null> {
  const clean = decodeURIComponent(ref.split(/[?#]/)[0]);
  const bases = [path.dirname(doc)];
  if (/\.tex$/i.test(doc)) {
    const project = await readProject(doc).catch(() => null);
    if (project) {
      bases.push(project.rootDir);
      for (const g of project.graphicspath) bases.push(path.resolve(project.rootDir, g));
    }
  }
  const tries: string[] = [];
  for (const base of path.isAbsolute(clean) ? [""] : bases) {
    const p = path.resolve(base || "/", clean);
    if (path.extname(p) && IMAGE_TYPES[path.extname(p).toLowerCase()]) tries.push(p);
    else for (const ext of TEX_EXTS) tries.push(p + ext);
  }
  for (const t of tries) if (await exists(t)) return t;
  return null;
}

/** Save pasted or dropped image bytes next to the document, under `images/`. Returns the path to write in the document. */
export async function saveAsset(doc: string, name: string, data: Buffer): Promise<string> {
  const ext = path.extname(name).toLowerCase();
  if (!IMAGE_TYPES[ext] || ext === ".pdf") throw new Error(`not an image: ${name}`);
  const stem = path.basename(name, path.extname(name)).replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "image";
  const dir = path.join(path.dirname(doc), "images");
  await mkdir(dir, { recursive: true });
  let file = path.join(dir, stem + ext);
  for (let k = 2; await exists(file); k++) file = path.join(dir, `${stem}-${k}${ext}`);
  await writeFile(file, data);
  return path.relative(path.dirname(doc), file).replace(/\\/g, "/");
}

// ---------------------------------------------------------------- compile

export type CompileMode = "clean" | "tracked";

export interface CompileError {
  /** The source file (in the user's folder), or null when the log names none. */
  file: string | null;
  line: number | null;
  message: string;
}

export interface CompileResult {
  ok: boolean;
  root: string;
  pdf: boolean;
  engine: string;
  ms: number;
  errors: CompileError[];
  undefinedRefs: string[];
  undefinedCites: string[];
  /** The end of the log, for when nothing above explains a failure. */
  logTail: string;
}

const AUX = /\.(aux|log|out|toc|lof|lot|fls|fdb_latexmk|synctex\.gz|synctex|blg|bcf|run\.xml|nav|snm|vrb|xdv|dvi|idx|ilg|ind|glo|gls|glg|ist|loa|thm)$/i;
const SKIP_DIRS = new Set(["node_modules", "__pycache__", "venv", ".venv"]);

export function buildDir(root: string): string {
  const key = createHash("sha1").update(path.resolve(root).toLowerCase()).digest("hex").slice(0, 12);
  return path.join(HOME, "build", `${path.basename(root, path.extname(root))}-${key}`);
}

/** Copy the project into the build folder: `.tex` files transformed, other files only when changed. */
async function mirror(rootDir: string, root: string, build: string, mode: CompileMode): Promise<void> {
  const job = path.basename(root, path.extname(root));
  let files = 0;
  let bytes = 0;
  const walk = async (dir: string, depth: number) => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
      const src = path.join(dir, e.name);
      const rel = path.relative(rootDir, src);
      const dest = path.join(build, rel);
      if (e.isDirectory()) {
        if (depth < 8 && path.resolve(src) !== path.resolve(path.join(HOME))) await walk(src, depth + 1);
        continue;
      }
      if (!e.isFile()) continue;
      if (++files > 20000) throw new Error("the project folder has too many files to mirror");
      const top = depth === 0;
      if (top && (AUX.test(e.name) || e.name === `${job}.pdf`)) continue;
      await mkdir(path.dirname(dest), { recursive: true });
      if (/\.typ$/i.test(e.name)) {
        const out = cleanText(await readText(src), "typst");
        const prev = await readFile(dest, "utf8").catch(() => null);
        if (prev !== out) await writeFile(dest, out);
        continue;
      }
      if (/\.tex$/i.test(e.name)) {
        const text = await readText(src);
        let out = mode === "tracked" ? toChangesLatex(text) : cleanText(text, "latex");
        if (mode === "tracked" && path.resolve(src) === path.resolve(root)) out = withChangesPackage(out);
        const prev = await readFile(dest, "utf8").catch(() => null);
        if (prev !== out) await writeFile(dest, out);
        continue;
      }
      const [s, d] = await Promise.all([stat(src), stat(dest).catch(() => null)]);
      if (top && /\.bbl$/i.test(e.name) && d) continue; // the build makes its own once it has run
      if (d && d.size === s.size && Math.abs(d.mtimeMs - s.mtimeMs) < 2) continue;
      bytes += s.size;
      if (bytes > 2 * 1024 ** 3) throw new Error("the project folder is too large to mirror (over 2 GB)");
      await copyFile(src, dest);
      await utimes(dest, s.atime, s.mtime).catch(() => undefined);
    }
  };
  await mkdir(build, { recursive: true });
  await walk(rootDir, 0);
}

let latexmk: boolean | null = null;

function run(cmd: string, args: string[], cwd: string, timeoutMs: number): Promise<{ code: number | null; out: string; missing?: boolean }> {
  return new Promise((resolve) => {
    let out = "";
    let child: ChildProcess;
    try {
      child = spawn(cmd, args, { cwd, windowsHide: true, detached: process.platform !== "win32" });
    } catch {
      return resolve({ code: null, out: "", missing: true });
    }
    const timer = setTimeout(() => {
      if (process.platform === "win32" && child.pid) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      else if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }
      out += `\n[redline] stopped after ${Math.round(timeoutMs / 1000)} s`;
    }, timeoutMs);
    child.stdout?.on("data", (d: Buffer) => (out = (out + d.toString("utf8")).slice(-200000)));
    child.stderr?.on("data", (d: Buffer) => (out = (out + d.toString("utf8")).slice(-200000)));
    child.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      resolve({ code: null, out, missing: err.code === "ENOENT" });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out });
    });
  });
}

/** Errors and undefined references from a LaTeX log. */
export function readLog(log: string, build: string, rootDir: string): Pick<CompileResult, "errors" | "undefinedRefs" | "undefinedCites"> {
  const errors: CompileError[] = [];
  const seen = new Set<string>();
  const lines = log.split(/\r?\n/);
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k];
    const m = /^(.*?\.(?:tex|sty|cls|bbl)):(\d+): (.*)$/.exec(l);
    let err: CompileError | null = null;
    if (m) {
      const abs = path.resolve(build, m[1]);
      const rel = path.relative(build, abs);
      const file = rel.startsWith("..") ? abs : path.join(rootDir, rel);
      err = { file, line: Number(m[2]), message: m[3].trim() };
    } else if (l.startsWith("! ")) {
      const ln = lines.slice(k, k + 12).map((x) => /^l\.(\d+)/.exec(x)).find(Boolean);
      err = { file: null, line: ln ? Number(ln[1]) : null, message: l.slice(2).trim() };
    }
    if (!err) continue;
    // a message continues on the next lines until a blank one
    if (/[^.]$/.test(err.message) && lines[k + 1] && !lines[k + 1].startsWith("l.") && lines[k + 1].length > 0 && lines[k + 1].length < 80) {
      err.message += ` ${lines[k + 1].trim()}`;
    }
    const key = `${err.file}:${err.line}:${err.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    errors.push(err);
    if (errors.length >= 50) break;
  }
  const refs = new Set<string>();
  const cites = new Set<string>();
  for (const m of log.matchAll(/Reference [`'"]([^'"`]+)['"] on page/g)) refs.add(m[1]);
  for (const m of log.matchAll(/Citation [`'"]([^'"`]+)['"] on page/g)) cites.add(m[1]);
  for (const m of log.matchAll(/Citation '([^']+)' on page/g)) cites.add(m[1]);
  return { errors, undefinedRefs: [...refs], undefinedCites: [...cites] };
}

const running = new Map<string, Promise<CompileResult>>();

/** Build the PDF of the project `file` belongs to. One build per project at a time. */
export function compileTex(file: string, mode: CompileMode = "clean"): Promise<CompileResult> {
  const key = `${path.resolve(file).toLowerCase()}`;
  const busy = running.get(key);
  if (busy) return busy;
  const p = doCompile(file, mode).finally(() => running.delete(key));
  running.set(key, p);
  return p;
}

/** Typst's short diagnostics: `file:line:col: error: message`. */
export function readTypstLog(out: string, build: string, rootDir: string): CompileError[] {
  const errors: CompileError[] = [];
  for (const m of out.matchAll(/^(.+?):(\d+):(\d+): error: (.+)$/gm)) {
    const abs = path.resolve(build, m[1]);
    const rel = path.relative(build, abs);
    errors.push({ file: rel.startsWith("..") ? abs : path.join(rootDir, rel), line: Number(m[2]), message: m[4].trim() });
    if (errors.length >= 50) break;
  }
  if (!errors.length) for (const m of out.matchAll(/^error: (.+)$/gm)) errors.push({ file: null, line: null, message: m[1].trim() });
  return errors;
}

async function doCompileTypst(file: string, mode: CompileMode): Promise<CompileResult> {
  if (mode === "tracked") throw new Error("Typst has no tracked-changes PDF: build the clean one");
  const t0 = Date.now();
  const root = path.resolve(file);
  const rootDir = path.dirname(root);
  const build = buildDir(root);
  await mirror(rootDir, root, build, "clean");
  const job = path.basename(root, path.extname(root));
  const pdfPath = path.join(build, `${job}.pdf`);
  const r = await run("typst", ["compile", "--diagnostic-format", "short", "--root", build, path.basename(root), `${job}.pdf`], build, 120000);
  if (r.missing) throw new Error("typst was not found: install it (https://github.com/typst/typst) and put it on PATH");
  const after = await stat(pdfPath).then((s) => s.mtimeMs, () => 0);
  const errors = r.code === 0 ? [] : readTypstLog(r.out, build, rootDir);
  if (r.code !== 0 && !errors.length) errors.push({ file: null, line: null, message: r.out.trim().split("\n").pop() || "typst failed" });
  return {
    ok: r.code === 0 && after > 0,
    root,
    pdf: after > 0,
    engine: "typst",
    ms: Date.now() - t0,
    errors,
    undefinedRefs: [],
    undefinedCites: [],
    logTail: r.out.split(/\r?\n/).slice(-40).join("\n"),
  };
}

async function doCompile(file: string, mode: CompileMode): Promise<CompileResult> {
  if (formatOf(file) === "typst") return doCompileTypst(file, mode);
  const t0 = Date.now();
  const root = await findTexRoot(file);
  if (!root) throw new Error("no root file found: this file has no \\documentclass, no `% !TEX root` comment, and no file nearby inputs it");
  const rootDir = path.dirname(root);
  const build = buildDir(root) + (mode === "tracked" ? "-tracked" : "");
  await mirror(rootDir, root, build, mode);
  const job = path.basename(root, path.extname(root));
  const program = texMagic(await readText(root)).program ?? "pdflatex";
  const engine = /^(xelatex|lualatex|pdflatex|latex)$/.test(program) ? program : "pdflatex";
  const pdfPath = path.join(build, `${job}.pdf`);
  const before = await stat(pdfPath).then((s) => s.mtimeMs, () => 0);
  const limit = 240000;
  let used = engine;
  let out = "";
  if (latexmk !== false) {
    const flag = engine === "xelatex" ? "-xelatex" : engine === "lualatex" ? "-lualatex" : "-pdf";
    const r = await run("latexmk", [flag, "-synctex=1", "-interaction=nonstopmode", "-file-line-error", "-f", `${job}.tex`], build, limit);
    if (r.missing) latexmk = false;
    else {
      latexmk = true;
      used = `latexmk (${engine})`;
      out = r.out;
    }
  }
  if (latexmk === false) {
    const pass = () => run(engine, ["-synctex=1", "-interaction=nonstopmode", "-file-line-error", `${job}.tex`], build, limit / 4);
    const first = await pass();
    if (first.missing) throw new Error(`${engine} was not found: install a TeX distribution (TeX Live or MiKTeX) and put it on PATH`);
    out = first.out;
    const aux = await readFile(path.join(build, `${job}.aux`), "utf8").catch(() => "");
    if (/\\bibdata/.test(aux)) out += (await run("bibtex", [job], build, limit / 4)).out;
    else if (await exists(path.join(build, `${job}.bcf`))) out += (await run("biber", [job], build, limit / 4)).out;
    await pass();
    out += (await pass()).out;
  }
  const log = await readFile(path.join(build, `${job}.log`), "latin1").catch(() => out);
  const after = await stat(pdfPath).then((s) => s.mtimeMs, () => 0);
  const parsed = readLog(log, build, rootDir);
  return {
    ok: parsed.errors.length === 0 && after > 0,
    root,
    pdf: after > 0,
    engine: used,
    ms: Date.now() - t0,
    ...parsed,
    logTail: (after > before ? log : out || log).split(/\r?\n/).slice(-40).join("\n"),
  };
}

/** The last PDF built for `file`'s project, or null. */
export async function builtPdf(file: string, mode: CompileMode = "clean"): Promise<string | null> {
  const root = formatOf(file) === "typst" ? path.resolve(file) : ((await findTexRoot(file)) ?? file);
  const pdf = path.join(buildDir(root) + (mode === "tracked" ? "-tracked" : ""), `${path.basename(root, path.extname(root))}.pdf`);
  return (await exists(pdf)) ? pdf : null;
}

/**
 * Where line `line` of `file` (counted in its clean text, which the PDF is built from) lands in
 * the last PDF built: the page and the point, in PDF points from the page's top left.
 */
export async function syncTexView(file: string, line: number, mode: CompileMode = "clean"): Promise<{ page: number; x: number; y: number } | null> {
  if (formatOf(file) === "typst") return null;
  const root = (await findTexRoot(file)) ?? file;
  const build = buildDir(root) + (mode === "tracked" ? "-tracked" : "");
  const pdf = path.join(build, `${path.basename(root, path.extname(root))}.pdf`);
  if (!(await exists(pdf))) return null;
  const input = path.join(build, path.relative(path.dirname(root), file));
  const r = await run("synctex", ["view", "-i", `${Math.max(1, Math.round(line))}:0:${input}`, "-o", pdf], build, 15000);
  if (r.missing) throw new Error("synctex was not found: it comes with TeX Live and MiKTeX");
  const page = /^Page:(\d+)/m.exec(r.out);
  if (!page) return null;
  const num = (k: string) => Number(new RegExp(`^${k}:([\\d.-]+)`, "m").exec(r.out)?.[1] ?? 0);
  return { page: Number(page[1]), x: num("x"), y: num("y") };
}
