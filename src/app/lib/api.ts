/** Typed calls to the redline file API (see src/server/api.ts for the contract). */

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

export interface Session {
  initial: string | null;
  home: string;
  version: string;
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
  save: (path: string, text: string, baseVersion: string | null, reason: SaveReason, keepalive = false) =>
    call<{ version: string }>(`/api/doc?path=${q(path)}`, { ...json("PUT", { text, baseVersion, reason }), keepalive }),
  history: (path: string) => call<{ entries: HistoryEntry[] }>(`/api/history?path=${q(path)}`).then((r) => r.entries),
  historyEntry: (path: string, id: number) =>
    call<{ entry: HistoryEntry; text: string }>(`/api/history/entry?path=${q(path)}&id=${id}`),
  events: (path: string) => new EventSource(`/api/events?path=${q(path)}`),
};
