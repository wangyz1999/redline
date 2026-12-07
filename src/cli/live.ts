/**
 * Where the CLI reads and writes a document: the file on disk, through the running redline
 * server when there is one (so the open pages follow at once and the save is recorded with
 * who made it), or a shared document on someone else's machine when REDLINE_URL and
 * REDLINE_TOKEN are set (an agent invited to it).
 */
import path from "node:path";
import { langOf, type Lang } from "../core/index.js";
import { recordWrite } from "../server/collab.js";
import { HOME, hashText } from "../server/store.js";
import { readServerInfo } from "../server/ui.js";
import { fail, readText, writeText } from "./args.js";

export interface Live {
  port: number;
  /** Pages listening for the setup. */
  pages: number;
}

/** The running redline server for this ~/.redline, if any. */
export async function liveServer(): Promise<Live | null> {
  const info = await readServerInfo();
  if (!info?.port) return null;
  try {
    const r = await fetch(`http://127.0.0.1:${info.port}/api/session`, { signal: AbortSignal.timeout(800) });
    const s = (await r.json()) as { version?: unknown; home?: string; pages?: number };
    if (!r.ok || typeof s.version !== "string") return null;
    if (s.home && path.resolve(s.home) !== HOME) return null;
    return { port: info.port, pages: s.pages ?? 0 };
  } catch {
    return null;
  }
}

async function call<T>(url: string, method: string, body: unknown, headers: Record<string, string> = {}, onError?: (status: number, j: any) => void): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, {
      method,
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (err) {
    fail(`cannot reach ${new URL(url).host}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const j = (await r.json().catch(() => ({}))) as any;
  if (!r.ok) {
    onError?.(r.status, j);
    fail(j.error ?? `${method} ${new URL(url).pathname}: ${r.status}`);
  }
  return j as T;
}

export const callLive = <T>(live: Live, method: string, route: string, body?: unknown, onError?: (status: number, j: any) => void) =>
  call<T>(`http://127.0.0.1:${live.port}${route}`, method, body, {}, onError);

export const postLive = <T>(live: Live, route: string, body: unknown) => callLive<T>(live, "POST", route, body);

// ---------------------------------------------------------------- a shared document elsewhere

export interface Remote {
  url: string;
  token: string;
}

/** REDLINE_URL and REDLINE_TOKEN: the CLI works on the document that invitation opens. */
export function remote(): Remote | null {
  const url = process.env.REDLINE_URL?.trim();
  const token = process.env.REDLINE_TOKEN?.trim();
  if (!url && !token) return null;
  if (!url || !token) fail("set both REDLINE_URL and REDLINE_TOKEN (from `redline invite FILE NAME --agent`)");
  if (!/^https?:\/\//.test(url)) fail("REDLINE_URL is the address from the invitation, like http://192.168.1.20:4748");
  return { url: url.replace(/\/+$/, ""), token };
}

export function callRemote<T>(r: Remote, method: string, route: string, body?: unknown, onError?: (status: number, j: any) => void): Promise<T> {
  return call<T>(`${r.url}${route}`, method, body, { authorization: `Bearer ${r.token}` }, (status, j) => {
    onError?.(status, j);
    if (status === 401) fail("the invitation does not work: it was revoked, it expired, or sharing stopped");
  });
}

// ---------------------------------------------------------------- read and save a document

export interface Loaded {
  /** The file the text is in (a Word file's working copy). */
  file: string;
  /** The document as the page names it. */
  doc: string;
  text: string;
  crlf: boolean;
  lang: Lang;
  version: string;
  remote: Remote | null;
}

export async function load(file: string | undefined): Promise<Loaded> {
  const r = remote();
  if (r) {
    const d = await callRemote<{ path: string; text: string; version: string }>(r, "GET", "/api/doc");
    return { file: d.path, doc: d.path, text: d.text, crlf: false, lang: langOf(d.path), version: d.version, remote: r };
  }
  const t = await readText(file);
  return { ...t, doc: path.resolve(file!), version: hashText(t.text), remote: null };
}

const stale = (status: number) => {
  if (status === 409) fail("the document changed in the same place meanwhile: read it again and redo the edit");
};

/**
 * Save `next` over what `load` read, as `by`. Changes made meanwhile elsewhere in the file
 * are kept (the server merges); a clash in the same place fails.
 */
export async function save(d: Loaded, next: string, o: { by: string; reason?: string; section?: string | null }): Promise<{ merged: boolean }> {
  if (next === d.text) return { merged: false };
  const body = { text: next, baseVersion: d.version, by: o.by, reason: o.reason ?? "agent", agent: true, ...(o.section ? { section: o.section } : {}) };
  if (d.remote) return { merged: !!(await callRemote<{ merged?: boolean }>(d.remote, "PUT", "/api/doc", body, stale)).merged };
  const live = await liveServer();
  if (live) return { merged: !!(await callLive<{ merged?: boolean }>(live, "PUT", `/api/doc?path=${encodeURIComponent(d.doc)}`, body, stale)).merged };
  await writeText(d.file, next, d.crlf);
  await recordWrite(d.doc, d.text, next, o.by, d.lang).catch(() => undefined);
  return { merged: false };
}
