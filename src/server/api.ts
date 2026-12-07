/**
 * The HTTP API between the page and the files on disk. Connect-style, so the same handler
 * runs inside the Vite dev server and inside the standalone `redline` server.
 *
 *   GET    /api/session                         { initial, home, version }
 *   GET    /api/recent                          { files: RecentFile[] }
 *   DELETE /api/recent?path=                    forget one recent file
 *   POST   /api/open            {path}          Doc; adds it to recent files
 *   GET    /api/doc?path=                       Doc
 *   PUT    /api/doc?path=       {text, baseVersion, reason}
 *                                              { version } | 409 { error: "conflict", doc }
 *   GET    /api/events?path=                    server-sent events: "doc" (Doc), "history", "missing"
 *   GET    /api/history?path=                   { entries: HistoryEntry[] } newest first
 *   GET    /api/history/entry?path=&id=         { entry, text }
 *   GET    /api/asset?doc=&ref=                 an image the document includes (relative to it,
 *                                              or for LaTeX to its project and graphics path)
 *   POST   /api/asset?doc=&name=   <bytes>      save a pasted image under images/ { ref }
 *   GET    /api/tex/project?path=               TexProject: root, macros, labels, bibliography
 *   POST   /api/tex/compile?path=&mode=         CompileResult (mode: clean | tracked)
 *   GET    /api/tex/pdf?path=&mode=             the last PDF built
 *   POST   /api/docx/apply?path=                write the working copy's accepted content
 *                                              into the .docx { changed, added, removed, notes, backup }
 *   GET    /api/docx/export?path=&author=       a copy with tracked changes and comments (.docx)
 *   POST   /api/docx/reload?path=               start the working copy again from the .docx
 *
 * A Word file is served as its working copy (server/docx.ts): the Doc's text is that
 * markdown, `docx` says where it lives, and writes go to it, never to the .docx.
 *
 * Paths are absolute. Text crosses the API with LF line breaks and no BOM; a file that had
 * CRLF or a BOM gets them back when written. Only markdown, LaTeX and text files are
 * served as documents, images only through /api/asset, and
 * only to requests addressed to localhost, so a web page elsewhere cannot reach the API
 * through DNS rebinding.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { watch, type FSWatcher } from "chokidar";
import { DOC_EXTENSIONS, DocxError, docStats, formatOf, hasPdf, isDocPath, langOf, type Format } from "../core/index.js";
import { applyDocx, DocxConflict, ensureWork, exportDocx, reloadDocx, workPath, type DocxState } from "./docx.js";
import { builtPdf, compileTex, IMAGE_TYPES, readProject, resolveAsset, saveAsset, syncTexView } from "./tex.js";
import {
  HOME,
  fileKey,
  forgetRecent,
  hashText,
  listHistory,
  listRecent,
  readVersion,
  snapshot,
  touchRecent,
} from "./store.js";

export const VERSION = "0.1.0";

export interface Doc {
  path: string;
  name: string;
  text: string;
  version: string;
  eol: "lf" | "crlf";
  mtime: number;
  format: Format;
  /** A Word file: its working copy, and the view of the .docx at the last read or Apply. */
  docx?: DocxState;
}

/** The file that holds a document's text: a Word file's working copy, else the file itself. */
async function textFile(file: string): Promise<string> {
  return formatOf(file) === "docx" ? workPath(file) : file;
}

export interface RecentFile {
  path: string;
  name: string;
  dir: string;
  openedAt: string;
  exists: boolean;
  pending: number;
  comments: number;
  chars: number;
}

interface Raw {
  text: string;
  eol: "lf" | "crlf";
  bom: boolean;
  mtime: number;
}

async function readRaw(file: string): Promise<Raw> {
  const [buf, st] = await Promise.all([readFile(file, "utf8"), stat(file)]);
  const bom = buf.startsWith("﻿");
  const body = bom ? buf.slice(1) : buf;
  return { text: body.replace(/\r\n/g, "\n"), eol: body.includes("\r\n") ? "crlf" : "lf", bom, mtime: st.mtimeMs };
}

async function readDoc(file: string): Promise<Doc> {
  const format = formatOf(file);
  const docx = format === "docx" ? await ensureWork(file) : undefined;
  const raw = await readRaw(docx ? docx.work : file);
  return {
    path: path.resolve(file),
    name: path.basename(file),
    text: raw.text,
    version: hashText(raw.text),
    eol: raw.eol,
    mtime: raw.mtime,
    format,
    ...(docx ? { docx } : {}),
  };
}

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function checkPath(p: string | null | undefined): string {
  if (!p) throw new HttpError(400, "path is required");
  if (!path.isAbsolute(p)) throw new HttpError(400, "path must be absolute");
  const abs = path.resolve(p);
  if (!isDocPath(abs)) throw new HttpError(415, `only ${DOC_EXTENSIONS.join(", ")} files can be opened`);
  return abs;
}

function checkTex(p: string | null | undefined): string {
  const abs = checkPath(p);
  if (langOf(abs) !== "latex") throw new HttpError(415, "only .tex files have a LaTeX project");
  return abs;
}

/** A file that builds to a PDF: LaTeX or Typst. */
function checkPdf(p: string | null | undefined): string {
  const abs = checkPath(p);
  if (!hasPdf(formatOf(abs))) throw new HttpError(415, "only .tex and .typ files build a PDF");
  return abs;
}

async function readBytes(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 20 * 1024 * 1024) throw new HttpError(413, "body too large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks = [await readBytes(req)];
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "body is not JSON");
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/** A file being watched for the pages that have it open. */
interface Watched {
  file: string;
  version: string;
  clients: Set<ServerResponse>;
  watcher: FSWatcher;
}

export interface ApiOptions {
  /** The file to show when the page opens without one. */
  initial?: string | null;
}

export function createApi(options: ApiOptions = {}) {
  const watched = new Map<string, Watched>();

  const broadcast = (w: Watched, event: string, data: unknown) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of w.clients) res.write(msg);
  };

  const onDisk = async (w: Watched) => {
    let doc: Doc;
    try {
      doc = await readDoc(w.file);
    } catch {
      return broadcast(w, "missing", { path: w.file });
    }
    if (doc.version === w.version) return;
    w.version = doc.version;
    if (await snapshot(w.file, doc.text, "disk")) broadcast(w, "history", { path: w.file });
    broadcast(w, "doc", doc);
  };

  const subscribe = async (file: string, res: ServerResponse) => {
    const key = fileKey(file);
    let w = watched.get(key);
    if (!w) {
      const doc = await readDoc(file);
      const watcher = watch(await textFile(file), {
        ignoreInitial: true,
        awaitWriteFinish: { stabilityThreshold: 60, pollInterval: 20 },
      });
      const entry: Watched = { file, version: doc.version, clients: new Set(), watcher };
      watcher.on("change", () => void onDisk(entry));
      watcher.on("add", () => void onDisk(entry));
      watcher.on("unlink", () => broadcast(entry, "missing", { path: file }));
      watched.set(key, entry);
      w = entry;
    }
    const entry = w;
    entry.clients.add(res);
    res.on("close", () => {
      entry.clients.delete(res);
      if (!entry.clients.size) {
        void entry.watcher.close();
        watched.delete(key);
      }
    });
  };

  const recentFiles = async (): Promise<RecentFile[]> =>
    Promise.all(
      (await listRecent()).map(async (r) => {
        const base = {
          path: r.path,
          name: path.basename(r.path),
          dir: path.dirname(r.path),
          openedAt: r.openedAt,
        };
        try {
          const { text } = await readRaw(await textFile(r.path));
          const s = docStats(text, {}, langOf(r.path));
          return { ...base, exists: true, pending: s.pending, comments: s.comments, chars: s.clean.chars };
        } catch {
          return { ...base, exists: false, pending: 0, comments: 0, chars: 0 };
        }
      }),
    );

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const route = `${req.method} ${url.pathname}`;
    const q = (k: string) => url.searchParams.get(k);

    switch (route) {
      case "GET /api/session":
        return send(res, 200, {
          initial: options.initial ? path.resolve(options.initial) : null,
          home: HOME,
          version: VERSION,
        });

      case "GET /api/recent":
        return send(res, 200, { files: await recentFiles() });

      case "DELETE /api/recent":
        await forgetRecent(checkPath(q("path")));
        return send(res, 200, { ok: true });

      case "POST /api/open": {
        const file = checkPath((await readBody(req)).path);
        const doc = await readDoc(file).catch(() => {
          throw new HttpError(404, `cannot read ${file}`);
        });
        await touchRecent(file);
        await snapshot(file, doc.text, "open");
        return send(res, 200, doc);
      }

      case "GET /api/doc": {
        const file = checkPath(q("path"));
        return send(
          res,
          200,
          await readDoc(file).catch(() => {
            throw new HttpError(404, `cannot read ${file}`);
          }),
        );
      }

      case "PUT /api/doc": {
        const file = checkPath(q("path"));
        const body = await readBody(req);
        if (typeof body.text !== "string") throw new HttpError(400, "text is required");
        const text = body.text.replace(/\r\n/g, "\n");
        const target = await textFile(file);
        let raw: Raw | null = null;
        try {
          raw = await readRaw(target);
        } catch {
          raw = null; // a missing file is created
        }
        if (raw && body.baseVersion && hashText(raw.text) !== body.baseVersion) {
          return send(res, 409, { error: "conflict", doc: await readDoc(file) });
        }
        const version = hashText(text);
        const w = watched.get(fileKey(file));
        if (w) w.version = version; // the watcher will see our own write and skip it
        const eol = raw?.eol ?? "lf";
        const out = (raw?.bom ? "﻿" : "") + (eol === "crlf" ? text.replace(/\n/g, "\r\n") : text);
        await writeFile(target, out, "utf8");
        const changed = await snapshot(file, text, "ui", typeof body.reason === "string" ? body.reason : "edit");
        if (w && changed) broadcast(w, "history", { path: file });
        return send(res, 200, { version });
      }

      case "GET /api/events": {
        const file = checkPath(q("path"));
        const doc = await readDoc(file).catch(() => {
          throw new HttpError(404, `cannot read ${file}`);
        });
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-store",
          connection: "keep-alive",
        });
        res.write(`event: doc\ndata: ${JSON.stringify(doc)}\n\n`);
        const ping = setInterval(() => res.write(": ping\n\n"), 25000);
        res.on("close", () => clearInterval(ping));
        await subscribe(file, res);
        return;
      }

      case "GET /api/history": {
        const file = checkPath(q("path"));
        return send(res, 200, { entries: (await listHistory(file)).reverse() });
      }

      case "GET /api/history/entry": {
        const file = checkPath(q("path"));
        const id = Number(q("id"));
        const entry = (await listHistory(file)).find((e) => e.id === id);
        const text = entry ? await readVersion(file, id) : null;
        if (!entry || text === null) throw new HttpError(404, `no version ${id}`);
        return send(res, 200, { entry, text });
      }

      case "GET /api/asset": {
        const doc = checkPath(q("doc"));
        const ref = q("ref");
        if (!ref) throw new HttpError(400, "ref is required");
        const file = await resolveAsset(doc, ref);
        if (!file) throw new HttpError(404, `no image ${ref}`);
        const type = IMAGE_TYPES[path.extname(file).toLowerCase()];
        if (!type) throw new HttpError(415, "not an image");
        const data = await readFile(file);
        res.writeHead(200, { "content-type": type, "cache-control": "no-cache", "x-content-type-options": "nosniff" });
        res.end(data);
        return;
      }

      case "POST /api/asset": {
        const doc = checkPath(q("doc"));
        const name = q("name") ?? "image.png";
        const ref = await saveAsset(doc, name, await readBytes(req)).catch((err: Error) => {
          throw new HttpError(400, err.message);
        });
        return send(res, 200, { ref });
      }

      case "GET /api/tex/project": {
        const file = checkTex(q("path"));
        return send(res, 200, await readProject(file));
      }

      case "POST /api/tex/compile": {
        const file = checkPdf(q("path"));
        const mode = q("mode") === "tracked" ? "tracked" : "clean";
        try {
          return send(res, 200, await compileTex(file, mode));
        } catch (err) {
          throw new HttpError(422, err instanceof Error ? err.message : String(err));
        }
      }

      case "GET /api/tex/synctex": {
        const file = checkPdf(q("path"));
        const line = Number(q("line"));
        if (!Number.isFinite(line) || line < 1) throw new HttpError(400, "line must be a positive number");
        try {
          return send(res, 200, { at: await syncTexView(file, line, q("mode") === "tracked" ? "tracked" : "clean") });
        } catch (err) {
          throw new HttpError(422, err instanceof Error ? err.message : String(err));
        }
      }

      case "GET /api/tex/pdf": {
        const file = checkPdf(q("path"));
        const pdf = await builtPdf(file, q("mode") === "tracked" ? "tracked" : "clean");
        if (!pdf) throw new HttpError(404, "no PDF built yet");
        const data = await readFile(pdf);
        res.writeHead(200, { "content-type": "application/pdf", "cache-control": "no-store", "content-length": data.length });
        res.end(data);
        return;
      }

      case "POST /api/docx/apply":
      case "GET /api/docx/export":
      case "POST /api/docx/reload": {
        const file = checkPath(q("path"));
        if (formatOf(file) !== "docx") throw new HttpError(415, "only .docx files");
        try {
          if (route === "POST /api/docx/apply") {
            const r = await applyDocx(file);
            const w = watched.get(fileKey(file));
            if (w) broadcast(w, "doc", await readDoc(file));
            return send(res, 200, r);
          }
          if (route === "POST /api/docx/reload") {
            const before = await readRaw(workPath(file)).catch(() => null);
            if (before) await snapshot(file, before.text, "ui", "reload");
            await reloadDocx(file);
            const doc = await readDoc(file);
            const w = watched.get(fileKey(file));
            if (w) {
              w.version = doc.version;
              broadcast(w, "doc", doc);
            }
            return send(res, 200, doc);
          }
          const { bytes, notes } = await exportDocx(file, q("author") || "redline");
          const name = `${path.basename(file, path.extname(file))} (tracked).docx`;
          res.writeHead(200, {
            "content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
            "x-redline-notes": encodeURIComponent(notes.join("\n")),
            "cache-control": "no-store",
            "content-length": bytes.length,
          });
          res.end(Buffer.from(bytes));
          return;
        } catch (err) {
          if (err instanceof DocxConflict) throw new HttpError(409, err.message);
          if (err instanceof DocxError) throw new HttpError(422, err.message);
          throw err;
        }
      }

      default:
        throw new HttpError(404, `no route ${route}`);
    }
  }

  return function middleware(req: IncomingMessage, res: ServerResponse, next?: () => void) {
    if (!req.url?.startsWith("/api/")) return next ? next() : send(res, 404, { error: "not found" });
    if (!LOCAL_HOST.test(req.headers.host ?? "")) return send(res, 403, { error: "localhost only" });
    handle(req, res).catch((err: unknown) => {
      if (res.headersSent) return res.end();
      const status = err instanceof HttpError ? err.status : 500;
      send(res, status, { error: err instanceof Error ? err.message : String(err) });
    });
  };
}
