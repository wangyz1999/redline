/**
 * The HTTP API between the page and the files on disk. Connect-style, so the same handler
 * runs inside the Vite dev server and inside the standalone `redline` server.
 *
 *   GET    /api/session                         { initial, home, version, pages }
 *   GET    /api/recent                          { files: RecentFile[] }
 *   DELETE /api/recent?path=                    forget one recent file
 *   POST   /api/open            {path}          Doc; adds it to recent files
 *   GET    /api/doc?path=                       Doc
 *   PUT    /api/doc?path=       {text, baseVersion, reason, by, client, agent, caret: {from, to}}
 *                                              { version } | { version, text, merged } when
 *                                              changes since baseVersion were merged in |
 *                                              409 { error: "conflict", doc } | 403 (the role)
 *   GET    /api/events?path=&client=            server-sent events: "doc" (Doc, with `by`), "history", "missing",
 *                                              "presence" (Presence[]), "collab" (who is in it changed)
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
 * The page's setup (server/ui.ts; core/ui.ts for the registry):
 *
 *   GET    /api/ui?path=&fresh=1                UiState: values with sources, profile and why,
 *                                              budget panel, tips, CSS, extensions, inbox
 *   PATCH  /api/ui              {path?, scope?, set, unset, by, force}   scope global | file | auto
 *                                              (auto: each setting's own scope) { changes };
 *                                              409 { owned } when an agent would change what
 *                                              the person set (force: the person asked)
 *   POST   /api/ui/profile      {path, id, by, force}  choose a profile for the file (null: automatic)
 *   POST   /api/ui/run          {command, arg, by}   the open pages run a command
 *   POST   /api/ui/report       {...}           the page says what it shows (ui/page.json)
 *   POST   /api/ui/hint         {text, actions, file, by}
 *   POST   /api/ui/ask          {text, choices, default, file, by}
 *   POST   /api/ui/answer       {id, label}     { item }
 *   POST   /api/ui/dismiss      {id}
 *   GET    /api/ui/events                       server-sent events: "ui" {what}, "run" {command, arg, by}
 *   POST   /api/ext/enable      {id}            /api/ext/disable {id, error}; the page's, for the person
 *   POST   /api/ext/request     {id, by}        an agent asks the person to turn one on
 *   GET    /api/ext/<id>/<file>                 a file of an extension that is on
 *
 * Sharing (server/collab.ts; core/collab.ts for roles, refs and events):
 *
 *   GET    /api/collab?path=                    { shared, host, owner, me, people, url, presence }
 *   POST   /api/collab/share    {path, as, host?, port?, url?}   start the guest port { url }
 *   POST   /api/collab/invite   {path, name, role, kind, expires}   { invite, token, link? }
 *   POST   /api/collab/role|revoke|transfer|stop   {path, name|to}   the owner's (the host may
 *                                              always stop sharing or take the file back)
 *   GET    /api/collab/events?path=&since=&wait=   { events, last }: what happened, with who
 *   GET    /api/authors?path=                   { version, spans, totals }: who wrote, who approved
 *   POST   /api/presence        {path, client, from, to, section, active, version}
 *
 * The guest port (`api.guest`) answers only requests with an invitation (the cookie
 * `POST /api/join {token}` sets, or `Authorization: Bearer`), only routes in GUEST_ROUTES,
 * only for the shared file, and checks every write against the role.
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
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { watch, type FSWatcher } from "chokidar";
import {
  authorSpans,
  authorTotals,
  DOC_EXTENSIONS,
  DocxError,
  docStats,
  formatOf,
  hasPdf,
  isDocPath,
  isRole,
  langOf,
  merge3,
  uiCommand,
  uiSetting,
  writeRefusal,
  type Actor,
  type Detection,
  type Format,
  type UiScope,
} from "../core/index.js";
import {
  createInvite,
  findToken,
  guestBase,
  HOST,
  listShares,
  ownerName,
  readAuthors,
  readEvents,
  readListen,
  readShare,
  recordWrite,
  revokeInvite,
  setRole,
  startShare,
  stopShare,
  touchInvite,
  transferOwner,
  type Invite,
  type Listen,
  type Share,
} from "./collab.js";
import { PresenceBoard } from "./presence.js";
import { applyDocx, DocxConflict, ensureWork, exportDocx, reloadDocx, workPath, type DocxState } from "./docx.js";
import { builtPdf, compileTex, IMAGE_TYPES, readProject, resolveAsset, saveAsset, syncTexView } from "./tex.js";
import {
  addHint,
  addQuestion,
  answerItem,
  asPerson,
  dismissItem,
  dropSession,
  EXT_DIR,
  extensionFile,
  markServer,
  patchUi,
  PROFILES_DIR,
  requestExtension,
  setExtension,
  setProfile,
  UI_DIR,
  uiState,
  USER_CSS,
  writeReport,
  type Change as UiChange,
} from "./ui.js";
import {
  HOME,
  fileKey,
  forgetRecent,
  hashText,
  listHistory,
  listRecent,
  readVersion,
  serial,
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
  /** On the event stream: who saved this version through redline; null for an edit outside it. */
  by?: string | null;
  /** That save was an agent's. */
  agent?: boolean;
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
    /** More fields for the JSON body. */
    public extra?: Record<string, unknown>,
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
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * A request another site's page sent through the person's browser: browsers name the page's
 * origin on cross-origin requests (even no-cors ones a plain form can make), so anything not
 * from a local page is refused. The CLI sends no Origin.
 */
export function crossSite(headers: IncomingMessage["headers"]): boolean {
  const origin = headers.origin;
  if (origin !== undefined && (Array.isArray(origin) || !LOCAL_ORIGIN.test(origin))) return true;
  return headers["sec-fetch-site"] === "cross-site";
}

/** A file being watched for the pages that have it open. */
interface Watched {
  file: string;
  version: string;
  /** The text at `version`: what the next change is measured against. */
  text: string;
  /** Each page's event stream: the page's id and whose page it is ("host" or an invite). */
  clients: Map<ServerResponse, { client: string | null; key: string }>;
  watcher: FSWatcher;
}

/** Who is asking: the host (anything local), or someone a link let in, for one file only. */
export type Principal = { kind: "host" } | { kind: "guest"; share: Share; invite: Invite; file: string; owner: boolean };

export interface ApiOptions {
  /** The file to show when the page opens without one. */
  initial?: string | null;
  /** Start the guest port for shared files (the standalone server can, the dev server cannot). */
  startGuests?: (o?: { host?: string | null; port?: number | null; url?: string | null }) => Promise<Listen>;
  /** Close it: nothing is shared any more. */
  stopGuests?: () => Promise<void>;
}

class Conflict extends Error {
  constructor(public doc: Doc) {
    super("conflict");
  }
}

/** What a link lets a guest reach: the shared file and its own setup, nothing else. */
const GUEST_ROUTES = new Set([
  "GET /api/session",
  "GET /api/doc",
  "PUT /api/doc",
  "GET /api/events",
  "GET /api/asset",
  "GET /api/tex/project",
  "GET /api/tex/pdf",
  "GET /api/ui",
  "PATCH /api/ui",
  "POST /api/ui/run",
  "POST /api/ui/report",
  "POST /api/ui/hint",
  "POST /api/ui/ask",
  "POST /api/ui/answer",
  "POST /api/ui/dismiss",
  "GET /api/ui/events",
  "GET /api/collab",
  "POST /api/collab/invite",
  "POST /api/collab/role",
  "POST /api/collab/revoke",
  "POST /api/collab/transfer",
  "POST /api/collab/stop",
  "GET /api/collab/events",
  "GET /api/authors",
  "POST /api/presence",
]);

const COOKIE = "redline_guest";

/** Write to an event stream unless it has ended (a revoked guest's, a closed tab's). */
function sse(res: ServerResponse, msg: string) {
  if (!res.writableEnded && !res.destroyed) res.write(msg);
}

function cookie(req: IncomingMessage, name: string): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

/** The token a guest request carries: the page's cookie, or an agent's bearer header. */
function guestToken(req: IncomingMessage): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.startsWith("Bearer ")) return auth.slice(7).trim();
  return cookie(req, COOKIE);
}

/** Hosts a guest request may be addressed to (DNS rebinding aside, a link names one of these). */
function guestHosts(l: Listen): Set<string> {
  const out = new Set([`${l.host.includes(":") ? `[${l.host}]` : l.host}:${l.port}`.toLowerCase()]);
  if (l.host === "127.0.0.1") out.add(`localhost:${l.port}`);
  if (l.url) {
    try {
      out.add(new URL(l.url).host.toLowerCase());
    } catch {
      // a bad url is ignored; links use host:port then
    }
  }
  return out;
}

export function createApi(options: ApiOptions = {}) {
  markServer();
  const watched = new Map<string, Watched>();
  if (options.startGuests) queueMicrotask(() => void watchCollab());

  // ---- recent versions of every file served, so a save from an older one can be merged
  const versions = new Map<string, string>();
  const remember = (text: string) => {
    const v = hashText(text);
    versions.delete(v);
    versions.set(v, text);
    if (versions.size > 400) versions.delete(versions.keys().next().value!);
    return v;
  };
  const loadDoc = async (file: string) => {
    const doc = await readDoc(file);
    remember(doc.text);
    return doc;
  };

  // ---- the page's setup: pages listening (per person), and the files that make it up
  const uiClients = new Map<string, Set<ServerResponse>>();
  const uiSet = (key: string) => {
    let set = uiClients.get(key);
    if (!set) uiClients.set(key, (set = new Set()));
    return set;
  };
  const detections = new Map<string, Detection>();
  let uiWatcher: FSWatcher | null = null;
  let pendingWhat = new Set<string>();
  let uiTimer: ReturnType<typeof setTimeout> | null = null;
  const uiBroadcast = (event: string, data: unknown, key = "host") => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of uiClients.get(key) ?? []) sse(res, msg);
  };
  const onUiFile = (p: string) => {
    const rel = path.relative(HOME, p).replace(/\\/g, "/");
    if (/\.tmp$|^ui\/(page\.json|log\.jsonl)$/.test(rel)) return;
    pendingWhat.add(rel.startsWith("ui/inbox") ? "inbox" : rel.startsWith("ui/") ? "settings" : rel.startsWith("profiles") ? "profiles" : rel.startsWith("extensions") ? "extensions" : "css");
    if (uiTimer) clearTimeout(uiTimer);
    uiTimer = setTimeout(() => {
      uiBroadcast("ui", { what: [...pendingWhat] });
      pendingWhat = new Set();
    }, 80);
  };
  const watchUi = () => {
    if (uiWatcher) return;
    uiWatcher = watch([UI_DIR(), PROFILES_DIR(), USER_CSS(), EXT_DIR()], { ignoreInitial: true, awaitWriteFinish: { stabilityThreshold: 40, pollInterval: 20 } });
    uiWatcher.on("all", (_e, p) => onUiFile(p));
  };
  const textOf = async (file: string) => (await readRaw(await textFile(file)).catch(() => null))?.text ?? null;
  const uiFor = async (file: string | null, fresh: boolean) => {
    const text = file ? await textOf(file) : null;
    const key = file ? fileKey(file) : "";
    const state = await uiState(file, text, fresh ? null : detections.get(key));
    if (file && state.detection) detections.set(key, state.detection);
    return state;
  };
  const by = (v: unknown) => (typeof v === "string" && /^[\w.-]{1,40}$/.test(v) ? v : "agent");

  const broadcast = (w: Watched, event: string, data: unknown, skip?: string | null) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const [res, viewer] of w.clients) if (!skip || viewer.client !== skip) sse(res, msg);
  };
  const toFile = (file: string, event: string, data: unknown) => {
    const w = watched.get(fileKey(file));
    if (w) broadcast(w, event, data);
  };

  // ---- who is here, and the agents waiting to hear what happened
  const presence = new PresenceBoard((file, list) => toFile(file, "presence", list));
  const waiters = new Map<string, Set<() => void>>();
  const wake = (file: string) => {
    const set = waiters.get(fileKey(file));
    if (!set) return;
    waiters.delete(fileKey(file));
    for (const f of set) f();
  };

  // ---- shared files: a change to collab/ tells their pages, and ends the streams of anyone removed
  let collabWatcher: FSWatcher | null = null;
  const watchCollab = async () => {
    if (collabWatcher) return;
    await mkdir(path.join(HOME, "collab"), { recursive: true });
    collabWatcher = watch(path.join(HOME, "collab"), { ignoreInitial: true, awaitWriteFinish: { stabilityThreshold: 40, pollInterval: 20 } });
    collabWatcher.on("all", () => void onCollab());
  };
  const onCollab = async () => {
    const shares = await listShares();
    if (!shares.length) void options.stopGuests?.();
    for (const w of watched.values()) {
      const share = await readShare(w.file);
      const ids = new Set(share?.invites.map((i) => i.id) ?? []);
      for (const [res, viewer] of w.clients) {
        if (viewer.key === "host" || ids.has(viewer.key)) continue;
        w.clients.delete(res);
        res.end();
      }
      broadcast(w, "collab", { shared: !!share });
    }
    for (const [key, set] of uiClients) {
      if (key === "host") continue;
      const alive = shares.some((s) => s.invites.some((i) => i.id === key));
      if (!alive) {
        for (const res of set) res.end();
        uiClients.delete(key);
        dropSession(key);
      }
    }
  };

  const onDisk = async (w: Watched) => {
    let doc: Doc;
    try {
      doc = await loadDoc(w.file);
    } catch {
      return broadcast(w, "missing", { path: w.file });
    }
    if (doc.version === w.version) return;
    const before = w.text;
    w.version = doc.version;
    w.text = doc.text;
    // an edit outside redline: nobody to name (suggestions keep the author they are signed with)
    await recordWrite(w.file, before, doc.text, null, langOf(w.file)).catch(() => undefined);
    if (await snapshot(w.file, doc.text, "disk")) broadcast(w, "history", { path: w.file });
    broadcast(w, "doc", { ...doc, by: null });
    wake(w.file);
  };

  const subscribe = async (file: string, res: ServerResponse, viewer: { client: string | null; key: string }) => {
    const key = fileKey(file);
    let w = watched.get(key);
    if (!w) {
      const doc = await loadDoc(file);
      const watcher = watch(await textFile(file), {
        ignoreInitial: true,
        awaitWriteFinish: { stabilityThreshold: 60, pollInterval: 20 },
      });
      const entry: Watched = { file, version: doc.version, text: doc.text, clients: new Map(), watcher };
      watcher.on("change", () => void onDisk(entry));
      watcher.on("add", () => void onDisk(entry));
      watcher.on("unlink", () => broadcast(entry, "missing", { path: file }));
      watched.set(key, entry);
      w = entry;
    }
    const entry = w;
    entry.clients.set(res, viewer);
    sse(res, `event: presence\ndata: ${JSON.stringify(presence.list(file))}\n\n`);
    res.on("close", () => {
      entry.clients.delete(res);
      if (viewer.client) presence.remove(file, viewer.client);
      if (!entry.clients.size) {
        void entry.watcher.close();
        watched.delete(key);
      }
    });
  };

  /**
   * Write a document. A save from an older version is merged with what changed since (409
   * when both changed the same text); `actor` is checked against what they may change; the
   * save is recorded (events, who wrote what) and every other page of the file hears of it.
   */
  const writeDoc = (file: string, text: string, o: { base?: string | null; by: string | null; reason: string; actor?: Actor; client?: string | null; agent?: boolean }) =>
    serial(`doc:${fileKey(file)}`, async () => {
      const lang = langOf(file);
      const target = await textFile(file);
      const raw = await readRaw(target).catch(() => null); // a missing file is created
      const current = raw?.text ?? null;
      let next = text.replace(/\r\n/g, "\n");
      let merged = false;
      if (current !== null && o.base && hashText(current) !== o.base) {
        const base = versions.get(o.base);
        if (base === undefined) throw new Conflict(await loadDoc(file));
        const why = o.actor && writeRefusal(base, next, o.actor, lang);
        if (why) throw new HttpError(403, why);
        const m = merge3(base, next, current);
        if (m === null) throw new Conflict(await loadDoc(file));
        merged = m !== next;
        next = m;
      } else if (o.actor && current !== null) {
        const why = writeRefusal(current, next, o.actor, lang);
        if (why) throw new HttpError(403, why);
      }
      const version = remember(next);
      if (next === current) return { version, text: next, merged };
      const w = watched.get(fileKey(file));
      if (w) {
        w.version = version; // the watcher will see our own write and skip it
        w.text = next;
      }
      const eol = raw?.eol ?? "lf";
      await writeFile(target, (raw?.bom ? "﻿" : "") + (eol === "crlf" ? next.replace(/\n/g, "\r\n") : next), "utf8");
      // an agent's save reads in History as before, when agents only wrote the file
      const changed = await snapshot(file, next, o.agent ? "disk" : "ui", o.reason);
      if (current !== null) await recordWrite(file, current, next, o.by, lang).catch(() => undefined);
      if (w) {
        if (changed) broadcast(w, "history", { path: file });
        broadcast(w, "doc", { ...(await loadDoc(file)), by: o.by, ...(o.agent ? { agent: true } : {}) }, o.client);
      }
      wake(file);
      return { version, text: next, merged };
    });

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

  async function handle(req: IncomingMessage, res: ServerResponse, who: Principal): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const route = `${req.method} ${url.pathname}`;
    const q = (k: string) => url.searchParams.get(k);
    const guest = who.kind === "guest" ? who : null;
    if (guest && !GUEST_ROUTES.has(route)) throw new HttpError(403, "this link opens one document");
    /** A path from the request: for a guest, only the shared file. */
    const own = (p: string | null | undefined): string => {
      if (!guest) return checkPath(p);
      if (p && fileKey(path.resolve(p)) !== fileKey(guest.file)) throw new HttpError(403, "this link opens one document");
      return guest.file;
    };
    const personKey = guest ? guest.invite.id : "host";
    /** Who is acting on a shared file: a guest by their invitation, the host by the name they give. */
    const actorFor = async (file: string, name: string): Promise<{ actor: Actor | undefined; share: Share | null }> => {
      const share = await readShare(file);
      if (guest) return { actor: { name: guest.invite.name, role: guest.owner ? "edit" : guest.invite.role, owner: guest.owner }, share };
      // the host may do anything; only the owner's rules hold once the host gave the document away
      if (!share || share.owner === HOST) return { actor: undefined, share };
      return { actor: { name, role: "edit", owner: false }, share };
    };
    const signer = (v: unknown) => (guest ? guest.invite.name : by(v));

    switch (route) {
      case "GET /api/session":
        if (guest) {
          return send(res, 200, {
            initial: guest.file,
            home: null,
            version: VERSION,
            pages: uiClients.get(personKey)?.size ?? 0,
            guest: { name: guest.invite.name, kind: guest.invite.kind, role: guest.owner ? "edit" : guest.invite.role, owner: guest.owner, host: guest.share.host },
          });
        }
        return send(res, 200, {
          initial: options.initial ? path.resolve(options.initial) : null,
          home: HOME,
          version: VERSION,
          // pages listening for the setup (open tabs), so the CLI knows whether `ui run` lands
          pages: uiClients.get("host")?.size ?? 0,
        });

      case "GET /api/recent":
        return send(res, 200, { files: await recentFiles() });

      case "DELETE /api/recent":
        await forgetRecent(checkPath(q("path")));
        return send(res, 200, { ok: true });

      case "POST /api/open": {
        const file = checkPath((await readBody(req)).path);
        detections.delete(fileKey(file)); // opening a file picks its setup again
        const doc = await loadDoc(file).catch(() => {
          throw new HttpError(404, `cannot read ${file}`);
        });
        await touchRecent(file);
        await snapshot(file, doc.text, "open");
        return send(res, 200, doc);
      }

      case "GET /api/doc": {
        const file = own(q("path"));
        return send(
          res,
          200,
          await loadDoc(file).catch(() => {
            throw new HttpError(404, `cannot read ${file}`);
          }),
        );
      }

      case "PUT /api/doc": {
        const file = own(q("path"));
        const body = await readBody(req);
        if (typeof body.text !== "string") throw new HttpError(400, "text is required");
        const name = signer(body.by);
        const { actor } = await actorFor(file, name);
        try {
          const r = await writeDoc(file, body.text, {
            base: typeof body.baseVersion === "string" ? body.baseVersion : null,
            by: guest || typeof body.by === "string" ? name : null,
            reason: typeof body.reason === "string" ? body.reason : "edit",
            actor,
            client: typeof body.client === "string" ? body.client : null,
            agent: body.agent === true || guest?.invite.kind === "agent",
          });
          if (body.agent === true || guest?.invite.kind === "agent") presence.agent(file, name, actor?.role ?? "edit", !guest, typeof body.section === "string" ? body.section.slice(0, 120) : undefined);
          // the caret the page saved with, counted in the text it sent (not in a merge of it)
          const caret = body.caret as { from?: unknown; to?: unknown } | undefined;
          const pos = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= body.text.length;
          if (!r.merged && caret && pos(caret.from) && pos(caret.to) && typeof body.client === "string")
            presence.move(file, body.client, { from: caret.from as number, to: caret.to as number, version: r.version }, (p) => (guest ? !p.host && p.name === guest.invite.name : p.host));
          return send(res, 200, r.merged ? { version: r.version, text: r.text, merged: true } : { version: r.version });
        } catch (err) {
          if (err instanceof Conflict) return send(res, 409, { error: "conflict", doc: err.doc });
          throw err;
        }
      }

      case "GET /api/events": {
        const file = own(q("path"));
        const doc = await loadDoc(file).catch(() => {
          throw new HttpError(404, `cannot read ${file}`);
        });
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-store",
          connection: "keep-alive",
        });
        res.write(`event: doc\ndata: ${JSON.stringify(doc)}\n\n`);
        const ping = setInterval(() => sse(res, ": ping\n\n"), 25000);
        res.on("close", () => clearInterval(ping));
        const client = q("client");
        await subscribe(file, res, { client: client && /^[\w-]{4,64}$/.test(client) ? client : null, key: personKey });
        void watchCollab();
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
        const doc = own(q("doc"));
        const ref = q("ref");
        if (!ref) throw new HttpError(400, "ref is required");
        const file = await resolveAsset(doc, ref);
        if (!file) throw new HttpError(404, `no image ${ref}`);
        // a guest sees images in the document's folder (or its LaTeX project), nothing else on the machine
        if (guest) {
          const roots = [path.dirname(guest.file)];
          const project = langOf(guest.file) === "latex" ? await readProject(guest.file).catch(() => null) : null;
          if (project) roots.push(project.rootDir);
          const real = await realpath(file).catch(() => "");
          const inside = await Promise.all(
            roots.map(async (r) => {
              const root = await realpath(r).catch(() => r);
              return real.startsWith(root + path.sep);
            }),
          );
          if (!inside.some(Boolean)) throw new HttpError(404, `no image ${ref}`);
        }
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
        const file = checkTex(own(q("path")));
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
        const file = checkPdf(own(q("path")));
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
            if (w) broadcast(w, "doc", await loadDoc(file));
            return send(res, 200, r);
          }
          if (route === "POST /api/docx/reload") {
            const before = await readRaw(workPath(file)).catch(() => null);
            if (before) await snapshot(file, before.text, "ui", "reload");
            await reloadDocx(file);
            const doc = await loadDoc(file);
            const w = watched.get(fileKey(file));
            if (w) {
              w.version = doc.version;
              w.text = doc.text;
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

      case "GET /api/ui": {
        const file = q("path") ? own(q("path")) : guest ? guest.file : null;
        return send(res, 200, await uiFor(file, q("fresh") === "1"));
      }

      case "PATCH /api/ui": {
        const body = await readBody(req);
        const file = body.path ? own(body.path) : guest ? guest.file : null;
        const who = guest && body.by !== "user" ? guest.invite.name : by(body.by);
        const set: Record<string, unknown> = body.set && typeof body.set === "object" ? body.set : {};
        const unset: string[] = Array.isArray(body.unset) ? body.unset : [];
        // a guest's name is their invitation's
        if (guest && "author" in set) delete set.author;
        const scopeOf = (id: string): UiScope =>
          body.scope === "global" || body.scope === "file" || body.scope === "session" ? body.scope : uiSetting(id)?.scope === "file" && file ? "file" : "global";
        const changes: UiChange[] = [];
        for (const scope of ["global", "file", "session"] as const) {
          const s = Object.fromEntries(Object.entries(set).filter(([id]) => scopeOf(id) === scope));
          const u = unset.filter((id) => scopeOf(id) === scope);
          if (!Object.keys(s).length && !u.length) continue;
          const r = await patchUi({ scope, file, set: s, unset: u, by: who, force: body.force === true });
          if (!r.ok) throw new HttpError(r.owned ? 409 : 400, r.error, r.owned ? { owned: r.owned } : undefined);
          changes.push(...r.changes);
        }
        // the file watcher tells the host's pages of stored changes; a guest's, and session values, are told here
        if (changes.length && (guest || scopeOf(changes[0].id) === "session" || changes.some((c) => scopeOf(c.id) === "session"))) uiBroadcast("ui", { what: ["settings"] }, personKey);
        return send(res, 200, { changes });
      }

      case "POST /api/ui/profile": {
        const body = await readBody(req);
        const file = checkPath(body.path);
        const r = await setProfile(file, typeof body.id === "string" && body.id !== "auto" ? body.id : null, by(body.by), body.force === true);
        if (!r.ok) throw new HttpError(409, r.error);
        return send(res, 200, r);
      }

      case "POST /api/ui/run": {
        const body = await readBody(req);
        const command = String(body.command ?? "");
        const cmd = uiCommand(command);
        if (!cmd && !command.startsWith("ext.")) throw new HttpError(404, `no command ${command}; see \`redline ui schema\``);
        if (cmd?.personOnly && body.by !== "user") throw new HttpError(403, `${command} is for the person to run in the page`);
        const pages = uiClients.get(personKey)?.size ?? 0;
        if (!pages) throw new HttpError(409, "no page is open: run `redline FILE` to open one");
        uiBroadcast("run", { command, ...(body.arg !== undefined ? { arg: String(body.arg) } : {}), by: guest ? guest.invite.name : by(body.by) }, personKey);
        return send(res, 200, { delivered: pages });
      }

      case "POST /api/ui/report": {
        const body = await readBody(req);
        await writeReport(body);
        return send(res, 200, { ok: true });
      }

      case "POST /api/ui/hint":
      case "POST /api/ui/ask": {
        const body = await readBody(req);
        const file = body.file ? own(body.file) : guest ? guest.file : null;
        const name = guest ? guest.invite.name : by(body.by);
        const r =
          route === "POST /api/ui/hint"
            ? await addHint({ text: String(body.text ?? ""), by: name, file, actions: Array.isArray(body.actions) ? body.actions : [] })
            : await addQuestion({
                text: String(body.text ?? ""),
                by: name,
                file,
                choices: Array.isArray(body.choices) ? body.choices : [],
                default: body.default,
                ttlMs: typeof body.ttlMs === "number" && body.ttlMs > 0 ? body.ttlMs : undefined,
              });
        if (!r.ok) throw new HttpError(400, r.error);
        if (guest) uiBroadcast("ui", { what: ["inbox"] }, personKey);
        return send(res, 200, r.item);
      }

      case "POST /api/ui/answer": {
        const body = await readBody(req);
        const item = await answerItem(String(body.id ?? ""), String(body.label ?? ""));
        if (!item) throw new HttpError(404, "no open question with that id and choice");
        if (guest) uiBroadcast("ui", { what: ["inbox"] }, personKey);
        return send(res, 200, { item });
      }

      case "POST /api/ui/dismiss": {
        const body = await readBody(req);
        const ok = await dismissItem(String(body.id ?? ""));
        if (guest) uiBroadcast("ui", { what: ["inbox"] }, personKey);
        return send(res, 200, { ok });
      }

      case "GET /api/ui/events": {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-store",
          connection: "keep-alive",
        });
        res.write(": ok\n\n");
        const set = uiSet(personKey);
        set.add(res);
        if (!guest) watchUi();
        const ping = setInterval(() => sse(res, ": ping\n\n"), 25000);
        res.on("close", () => {
          clearInterval(ping);
          set.delete(res);
          if (!uiClients.get("host")?.size && uiWatcher) {
            void uiWatcher.close();
            uiWatcher = null;
          }
        });
        return;
      }

      case "POST /api/ext/enable":
      case "POST /api/ext/disable": {
        const body = await readBody(req);
        const ext = await setExtension(String(body.id ?? ""), route === "POST /api/ext/enable", typeof body.error === "string" ? body.error.slice(0, 500) : undefined);
        if (!ext) throw new HttpError(404, `no extension ${body.id}`);
        return send(res, 200, ext);
      }

      case "POST /api/ext/request": {
        const body = await readBody(req);
        const ext = await requestExtension(String(body.id ?? ""), by(body.by));
        if (!ext) throw new HttpError(404, `no extension ${body.id}`);
        return send(res, 200, ext);
      }

      // ---- sharing: invitations, roles and ownership (core/collab.ts, server/collab.ts)

      case "GET /api/collab": {
        const file = own(q("path"));
        const share = await readShare(file);
        const owner = share ? (guest ? guest.owner : share.owner === HOST) : true;
        return send(res, 200, {
          shared: !!share,
          host: share?.host ?? null,
          owner: share ? ownerName(share) : null,
          me: guest
            ? { name: guest.invite.name, kind: guest.invite.kind, role: guest.owner ? "edit" : guest.invite.role, owner: guest.owner, host: false }
            : { name: share?.host ?? null, kind: "person", role: "edit", owner, host: true },
          // names and roles for everyone; when invitations end only for the owner
          people: (share?.invites ?? []).map((i) => ({
            name: i.name,
            kind: i.kind,
            role: i.role,
            owner: share!.owner === i.id,
            ...(owner ? { id: i.id, expiresAt: i.expiresAt, lastSeen: i.lastSeen ?? null, createdAt: i.createdAt } : {}),
          })),
          url: owner && share && !guest ? await readListen().then((l) => (l ? guestBase(l) : null)) : null,
          presence: presence.list(file),
        });
      }

      case "POST /api/collab/share": {
        const body = await readBody(req);
        const file = checkPath(body.path);
        if (!options.startGuests) throw new HttpError(501, "sharing needs the redline server (run `redline FILE`), not the dev server");
        const was = await readShare(file);
        const share = await startShare(file, by(body.as ?? body.by ?? "human"));
        const str = (v: unknown) => (typeof v === "string" && v ? v : null);
        if (body.url && !/^https?:\/\/[^\s/]+\/?$/.test(String(body.url))) throw new HttpError(400, "--url is the address guests open, like https://host.example:8443");
        const listen = await options.startGuests({ host: str(body.host), port: typeof body.port === "number" ? body.port : null, url: body.url === undefined ? undefined : str(body.url) }).catch(async (err: Error) => {
          if (!was) await stopShare(file);
          throw new HttpError(400, err.message);
        });
        void watchCollab();
        toFile(file, "collab", { shared: true });
        return send(res, 200, { shared: true, url: guestBase(listen), host: share.host, owner: ownerName(share) });
      }

      case "POST /api/collab/stop":
      case "POST /api/collab/invite":
      case "POST /api/collab/role":
      case "POST /api/collab/revoke":
      case "POST /api/collab/transfer": {
        const body = await readBody(req);
        const file = own(body.path);
        const share = await readShare(file);
        if (!share) throw new HttpError(404, "this file is not shared");
        const isOwner = guest ? guest.owner : share.owner === HOST;
        // the host can always stop sharing or take the document back: it is their file
        const hostMay = !guest && (route === "POST /api/collab/stop" || (route === "POST /api/collab/transfer" && (body.to === HOST || body.to === share.host)));
        if (!isOwner && !hostMay) throw new HttpError(403, `only the owner (${ownerName(share)}) manages who is in this document`);
        try {
          let out: unknown;
          if (route === "POST /api/collab/stop") out = { stopped: !!(await stopShare(file)) };
          else if (route === "POST /api/collab/invite") {
            const kind = body.kind === "agent" ? "agent" : "person";
            const role = isRole(body.role) ? body.role : kind === "agent" ? "suggest" : "comment";
            const r = await createInvite(file, { name: String(body.name ?? ""), role, kind, expires: typeof body.expires === "string" ? body.expires : undefined, by: guest ? guest.invite.name : share.host });
            const listen = await readListen();
            const base = listen ? guestBase(listen) : null;
            out = { invite: r.invite, token: r.token, ...(base ? { url: base, link: `${base}/#join=${r.token}` } : {}) };
          } else if (route === "POST /api/collab/role") out = await setRole(file, String(body.name ?? ""), body.role);
          else if (route === "POST /api/collab/revoke") out = await revokeInvite(file, String(body.name ?? ""));
          else out = await transferOwner(file, String(body.to ?? ""));
          await onCollab();
          return send(res, 200, out);
        } catch (err) {
          if (err instanceof HttpError) throw err;
          throw new HttpError(400, err instanceof Error ? err.message : String(err));
        }
      }

      // ---- agents: what happened since they last looked

      case "GET /api/collab/events": {
        const file = own(q("path"));
        const since = Number(q("since") ?? 0) || 0;
        const wait = Math.min(60, Math.max(0, Number(q("wait") ?? 0) || 0));
        let events = await readEvents(file, since);
        if (!events.length && wait) {
          await new Promise<void>((resolve) => {
            const key = fileKey(file);
            let set = waiters.get(key);
            if (!set) waiters.set(key, (set = new Set()));
            const done = () => {
              clearTimeout(timer);
              resolve();
            };
            const timer = setTimeout(() => {
              waiters.get(key)?.delete(done);
              resolve();
            }, wait * 1000);
            set.add(done);
            res.on("close", done);
          });
          events = await readEvents(file, since);
        }
        const last = events.at(-1)?.seq ?? since;
        return send(res, 200, { events, last });
      }

      case "GET /api/authors": {
        const file = own(q("path"));
        const doc = await loadDoc(file);
        const authors = await readAuthors(file, doc.text, langOf(file));
        if (!authors) return send(res, 200, { version: doc.version, spans: [], totals: [] });
        return send(res, 200, {
          version: doc.version,
          spans: authorSpans(authors).map((s) => ({ from: s.from, to: s.to, ...s.attribution })),
          totals: authorTotals(authors),
        });
      }

      case "POST /api/presence": {
        const body = await readBody(req);
        const file = own(body.path);
        const client = String(body.client ?? "");
        if (!/^[\w-]{4,64}$/.test(client)) throw new HttpError(400, "client is required");
        const num = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined);
        const share = guest ? guest.share : await readShare(file);
        presence.set(file, {
          id: client,
          name: guest ? guest.invite.name : by(body.name ?? share?.host ?? "human"),
          kind: guest?.invite.kind ?? "person",
          role: guest ? (guest.owner ? "edit" : guest.invite.role) : "edit",
          host: !guest,
          at: Date.now(),
          section: typeof body.section === "string" ? body.section.slice(0, 120) : null,
          from: num(body.from),
          to: num(body.to),
          active: typeof body.active === "string" ? body.active.slice(0, 20) : null,
          version: typeof body.version === "string" ? body.version.slice(0, 80) : undefined,
        });
        return send(res, 200, { ok: true });
      }

      default:
        if (req.method === "GET" && url.pathname.startsWith("/api/ext/")) {
          const [id, ...rest] = url.pathname.slice("/api/ext/".length).split("/").map(decodeURIComponent);
          const hit = id && rest.length ? await extensionFile(id, rest.join("/")) : null;
          if (!hit) throw new HttpError(404, "no such file in an extension that is on");
          const ext = path.extname(hit.file).toLowerCase();
          const type = ext === ".js" || ext === ".mjs" ? "text/javascript; charset=utf-8" : ext === ".css" ? "text/css; charset=utf-8" : ext === ".json" ? "application/json; charset=utf-8" : (IMAGE_TYPES[ext] ?? "text/plain; charset=utf-8");
          const data = await readFile(hit.file).catch(() => null);
          if (!data) throw new HttpError(404, "no such file in an extension that is on");
          res.writeHead(200, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
          res.end(data);
          return;
        }
        throw new HttpError(404, `no route ${route}`);
    }
  }

  const fail = (res: ServerResponse) => (err: unknown) => {
    if (res.headersSent) return res.end();
    const status = err instanceof HttpError ? err.status : 500;
    send(res, status, { ...(err instanceof HttpError ? err.extra : {}), error: err instanceof Error ? err.message : String(err) });
  };

  function middleware(req: IncomingMessage, res: ServerResponse, next?: () => void) {
    if (!req.url?.startsWith("/api/")) return next ? next() : send(res, 404, { error: "not found" });
    if (!LOCAL_HOST.test(req.headers.host ?? "")) return send(res, 403, { error: "localhost only" });
    if (crossSite(req.headers)) return send(res, 403, { error: "requests from other sites are refused" });
    handle(req, res, { kind: "host" }).catch(fail(res));
  }

  // ---- the guest port: every request carries an invitation (a cookie, or an agent's bearer token)

  const failures = new Map<string, { n: number; until: number }>();
  const tooMany = (ip: string) => {
    const f = failures.get(ip);
    return !!f && f.until > Date.now() && f.n >= 20;
  };
  const failed = (ip: string) => {
    const f = failures.get(ip);
    if (!f || f.until < Date.now()) failures.set(ip, { n: 1, until: Date.now() + 10 * 60e3 });
    else f.n++;
  };

  /** A request on the guest port (`listen` is where it listens). Static files go to `next`. */
  async function guestApi(req: IncomingMessage, res: ServerResponse, listen: Listen, next: () => void) {
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("x-frame-options", "DENY");
    res.setHeader("content-security-policy", "frame-ancestors 'none'");
    const hosts = guestHosts(listen);
    if (!hosts.has(String(req.headers.host ?? "").toLowerCase())) return send(res, 403, { error: "unknown host" });
    const origin = req.headers.origin;
    if (origin !== undefined) {
      let ok = false;
      try {
        ok = !Array.isArray(origin) && hosts.has(new URL(origin).host.toLowerCase());
      } catch {
        ok = false;
      }
      if (!ok) return send(res, 403, { error: "requests from other sites are refused" });
    }
    if (req.headers["sec-fetch-site"] === "cross-site") return send(res, 403, { error: "requests from other sites are refused" });
    if (!req.url?.startsWith("/api/")) return next();
    const ip = req.socket.remoteAddress ?? "";
    if (tooMany(ip)) return send(res, 429, { error: "too many attempts; wait a few minutes" });
    const url = new URL(req.url, "http://guest");
    const secure = (listen.url ?? "").startsWith("https:");
    const clear = `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`;
    if (req.method === "POST" && url.pathname === "/api/join") {
      const body = await readBody(req).catch(() => ({}));
      const hit = await findToken(String(body.token ?? ""));
      if (!hit) {
        failed(ip);
        return send(res, 401, { error: "this invitation does not work: it ended, or the link is wrong" });
      }
      const age = hit.invite.expiresAt ? Math.max(0, Math.floor((Date.parse(hit.invite.expiresAt) - Date.now()) / 1000)) : 60 * 60 * 24 * 365;
      res.setHeader("set-cookie", `${COOKIE}=${encodeURIComponent(String(body.token))}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? "; Secure" : ""}`);
      return send(res, 200, { ok: true, path: hit.share.path, name: hit.invite.name, role: hit.invite.role });
    }
    if (req.method === "POST" && url.pathname === "/api/leave") {
      res.setHeader("set-cookie", clear);
      return send(res, 200, { ok: true });
    }
    const token = guestToken(req);
    const hit = token ? await findToken(token) : null;
    if (!hit) {
      if (token) {
        failed(ip);
        res.setHeader("set-cookie", clear);
      }
      return send(res, 401, { error: "an invitation is needed: open the link you were sent" });
    }
    void touchInvite(hit.share.path, hit.invite.id);
    const who: Principal = { kind: "guest", share: hit.share, invite: hit.invite, file: hit.share.path, owner: hit.share.owner === hit.invite.id };
    await asPerson(hit.invite.id, () => handle(req, res, who)).catch(fail(res));
  }

  return Object.assign(middleware, { guest: guestApi });
}
