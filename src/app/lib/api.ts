/** Typed calls to the redline file API (see src/server/api.ts for the contract). */
import type { TexProject } from "../editor/texState.ts";

export interface Doc {
  path: string;
  name: string;
  text: string;
  version: string;
  eol: "lf" | "crlf";
  mtime: number;
  format?: string;
  /** A Word file: where its working copy is, the view of the .docx last read or written, and whether Word changed it since. */
  docx?: DocxInfo;
  /** On the event stream: who saved this version through redline; null for an edit outside it (unknown when absent). */
  by?: string | null;
  /** That save was an agent's. */
  agent?: boolean;
}

export interface DocxInfo {
  work: string;
  base: string;
  stale: boolean;
}

export interface DocxApplied {
  changed: number;
  added: number;
  removed: number;
  notes: string[];
  backup: string | null;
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

export interface HistoryEntry {
  id: number;
  at: string;
  source: "open" | "disk" | "ui";
  reason?: string;
  chars: number;
  pending: number;
  comments: number;
  hash: string;
}

export interface CompileResult {
  ok: boolean;
  root: string;
  /** A PDF came out (LaTeX writes one past most errors). */
  pdf: boolean;
  engine: string;
  ms: number;
  errors: { file: string | null; line: number | null; message: string }[];
  undefinedRefs: string[];
  undefinedCites: string[];
  logTail: string;
}

export type CompileMode = "clean" | "tracked";

export interface Session {
  initial: string | null;
  /** null for a guest. */
  home: string | null;
  version: string;
  /** Set when this page came in through an invitation. */
  guest?: import("./collab.ts").Guest;
}

export type SaveReason =
  | "edit"
  | "accept"
  | "reject"
  | "accept-all"
  | "reject-all"
  | "comment"
  | "restore"
  | "convert"
  | "settings"
  | "format";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body: any,
  ) {
    super(message);
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body?.error ?? res.statusText, body);
  return body as T;
}

const q = (path: string) => encodeURIComponent(path);
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  session: () => call<Session>("/api/session"),
  recent: () => call<{ files: RecentFile[] }>("/api/recent").then((r) => r.files),
  forget: (path: string) => call<{ ok: true }>(`/api/recent?path=${q(path)}`, { method: "DELETE" }),
  open: (path: string) => call<Doc>("/api/open", json("POST", { path })),
  doc: (path: string) => call<Doc>(`/api/doc?path=${q(path)}`),
  /** Save; `merged` (with the text) when changes made meanwhile were merged in. */
  /** `caret`: where this page's cursor is in `text`, for the others in a shared document. */
  save: (path: string, text: string, baseVersion: string | null, reason: SaveReason, o: { by: string; client: string; keepalive?: boolean; caret?: { from: number; to: number } }) =>
    call<{ version: string; text?: string; merged?: boolean }>(`/api/doc?path=${q(path)}`, {
      ...json("PUT", { text, baseVersion, reason, by: o.by, client: o.client, caret: o.caret }),
      keepalive: !!o.keepalive,
    }),
  history: (path: string) => call<{ entries: HistoryEntry[] }>(`/api/history?path=${q(path)}`).then((r) => r.entries),
  historyEntry: (path: string, id: number) =>
    call<{ entry: HistoryEntry; text: string }>(`/api/history/entry?path=${q(path)}&id=${id}`),
  events: (path: string, client: string) => new EventSource(`/api/events?path=${q(path)}&client=${client}`),
  texProject: (path: string) => call<TexProject>(`/api/tex/project?path=${q(path)}`),
  /** Compile the LaTeX project the file belongs to (422 when it cannot be built at all, such as no TeX installed). */
  compile: (path: string, mode: CompileMode) => call<CompileResult>(`/api/tex/compile?path=${q(path)}&mode=${mode}`, { method: "POST" }),
  /** Where line `line` of the file's clean text lands in the last PDF built (null: nowhere). */
  synctex: (path: string, line: number, mode: CompileMode = "clean") =>
    call<{ at: { page: number; x: number; y: number } | null }>(`/api/tex/synctex?path=${q(path)}&line=${line}&mode=${mode}`).then((r) => r.at),
  pdfUrl: (path: string, mode: CompileMode, stamp: number) => `/api/tex/pdf?path=${q(path)}&mode=${mode}&t=${stamp}`,
  docxApply: (path: string) => call<DocxApplied>(`/api/docx/apply?path=${q(path)}`, { method: "POST" }),
  docxReload: (path: string) => call<Doc>(`/api/docx/reload?path=${q(path)}`, { method: "POST" }),
  docxExportUrl: (path: string, author: string) => `/api/docx/export?path=${q(path)}&author=${q(author)}`,
  uploadAsset: (doc: string, name: string, data: Blob) =>
    call<{ ref: string }>(`/api/asset?doc=${q(doc)}&name=${q(name)}`, { method: "POST", body: data, headers: { "content-type": data.type || "application/octet-stream" } }),
};
