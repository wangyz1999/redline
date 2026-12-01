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
 *
 * Paths are absolute. Text crosses the API with LF line breaks and no BOM; a file that had
 * CRLF or a BOM gets them back when written. Only markdown and text files are served, and
 * only to requests addressed to localhost, so a web page elsewhere cannot reach the API
 * through DNS rebinding.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { watch, type FSWatcher } from "chokidar";
import { docStats } from "../core/index.js";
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
const EXTENSIONS = new Set([".md", ".markdown", ".mdx", ".txt"]);

export interface Doc {
  path: string;
  name: string;
  text: string;
  version: string;
  eol: "lf" | "crlf";
  mtime: number;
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
  const raw = await readRaw(file);
  return {
    path: path.resolve(file),
    name: path.basename(file),
    text: raw.text,
    version: hashText(raw.text),
    eol: raw.eol,
    mtime: raw.mtime,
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
  if (!EXTENSIONS.has(path.extname(abs).toLowerCase())) {
    throw new HttpError(415, `only ${[...EXTENSIONS].join(", ")} files can be opened`);
  }
  return abs;
}

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 20 * 1024 * 1024) throw new HttpError(413, "body too large");
    chunks.push(chunk as Buffer);
  }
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
      const watcher = watch(file, {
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
          const { text } = await readRaw(r.path);
          const s = docStats(text);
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
        let raw: Raw | null = null;
        try {
          raw = await readRaw(file);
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
        await writeFile(file, out, "utf8");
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
