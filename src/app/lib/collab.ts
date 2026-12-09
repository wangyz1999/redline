/**
 * The page's side of sharing: who this page is (the host, or a guest with a role), joining
 * from an invitation link, the shared document's people and presence, and the calls the
 * Share dialog makes. Nothing here runs for a file that is not shared, beyond one request.
 */
import { useSyncExternalStore } from "react";
import { can, personSlot, type Role } from "../../core/index.ts";
import { ApiError } from "./api.ts";

export interface Guest {
  name: string;
  kind: "person" | "agent";
  role: Role;
  owner: boolean;
  host: string;
}

export interface Person {
  name: string;
  kind: "person" | "agent";
  role: Role;
  owner: boolean;
  id?: string;
  expiresAt?: string | null;
  lastSeen?: string | null;
}

export interface Presence {
  id: string;
  name: string;
  kind: "person" | "agent";
  role: string;
  host: boolean;
  at: number;
  section?: string | null;
  from?: number;
  to?: number;
  active?: string | null;
  /** The version of the text `from`/`to` count in. */
  version?: string;
}

export interface CollabInfo {
  shared: boolean;
  host: string | null;
  owner: string | null;
  me: { name: string | null; kind: string; role: Role; owner: boolean; host: boolean };
  people: Person[];
  url: string | null;
  presence: Presence[];
}

/** One id per page, so the server does not echo a page's own saves back to it. */
export const clientId = (() => {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
})();

let guest: Guest | null = null;
let info: CollabInfo | null = null;
let presence: Presence[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const setGuest = (g: Guest | null) => {
  guest = g;
  emit();
};
export const getGuest = () => guest;

/** What this page may do: the host edits; a guest has their invitation's role. */
export const myRole = (): Role => (guest ? (guest.owner ? "edit" : guest.role) : "edit");
export const may = (action: "comment" | "suggest" | "edit" | "decide") => can(myRole(), action);

/** Join from an invitation link (`#join=TOKEN`): the server sets a cookie, the token leaves the URL. */
export async function joinFromLink(): Promise<string | null> {
  const m = /[#&]join=([\w-]{20,100})/.exec(location.hash);
  if (!m) return null;
  history.replaceState(null, "", location.pathname + location.search);
  const res = await fetch("/api/join", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: m[1] }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return body?.error ?? "this invitation does not work";
  return null;
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body?.error ?? res.statusText, body);
  return body as T;
}
const post = <T>(url: string, body: unknown) => call<T>(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const q = encodeURIComponent;

export const collabApi = {
  info: (path: string) => call<CollabInfo>(`/api/collab?path=${q(path)}`),
  share: (path: string, as: string) => post<{ url: string }>("/api/collab/share", { path, as }),
  stop: (path: string) => post("/api/collab/stop", { path }),
  invite: (path: string, name: string, role: Role, kind: "person" | "agent", expires: string) =>
    post<{ token: string; url?: string; link?: string }>("/api/collab/invite", { path, name, role, kind, expires }),
  role: (path: string, name: string, role: Role) => post("/api/collab/role", { path, name, role }),
  revoke: (path: string, name: string) => post("/api/collab/revoke", { path, name }),
  transfer: (path: string, to: string) => post("/api/collab/transfer", { path, to }),
  authors: (path: string) => call<{ version: string; spans: AuthorSpan[] }>(`/api/authors?path=${q(path)}`),
};

export interface AuthorSpan {
  from: number;
  to: number;
  by: string | null;
  at?: string;
  approvedBy?: string;
  approvedAt?: string;
}

// ---------------------------------------------------------------- the shared document's state

let loadedFor: string | null = null;
let seq = 0;

/** Read who is in the document (again): on open, and when the server says it changed. */
export async function refreshCollab(path: string | null) {
  const mine = ++seq;
  loadedFor = path;
  if (!path) {
    info = null;
    presence = [];
    updateRoster();
    return emit();
  }
  try {
    const next = await collabApi.info(path);
    if (mine !== seq) return;
    info = next;
    presence = next.presence;
    if (guest && next.me) guest = { ...guest, role: next.me.role, owner: next.me.owner };
  } catch {
    if (mine !== seq) return;
    info = null;
  }
  updateRoster();
  emit();
}

export const setPresence = (list: Presence[]) => {
  presence = list;
  updateRoster();
  emit();
};

const snapshot = () => ({ info, presence, guest });
let last = snapshot();
function current() {
  if (last.info !== info || last.presence !== presence || last.guest !== guest) last = snapshot();
  return last;
}

export function useCollab() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    current,
    current,
  );
}

export const collabPath = () => loadedFor;

/** A person (not an agent) in the shared document, by name: their notes read as a person's. */
export function isPersonInShare(name: string): boolean {
  if (!info?.shared) return false;
  const n = name.toLowerCase();
  if (info.host?.toLowerCase() === n) return true;
  return info.people.some((p) => p.kind === "person" && p.name.toLowerCase() === n);
}
export const isShared = () => !!info?.shared;

// ---------------------------------------------------------------- telling others where this page is

let presenceTimer: ReturnType<typeof setTimeout> | null = null;
let lastSent = "";

/** Where this page's cursor is (sent at most every 300 ms, and only for a shared document). */
export function sendPresence(path: string, at: () => { from: number; to: number; section: string | null; active: string | null; name: string; version: string }) {
  if (!info?.shared) return;
  if (presenceTimer) clearTimeout(presenceTimer);
  presenceTimer = setTimeout(() => {
    const body = JSON.stringify({ path, client: clientId, ...at() });
    if (body === lastSent) return;
    lastSent = body;
    void fetch("/api/presence", { method: "POST", headers: { "content-type": "application/json" }, body }).catch(() => undefined);
  }, 300);
}

// ---------------------------------------------------------------- one colour per person

/** The shared document's people in a fixed order: the host, the invited, then anyone else here. */
let roster: string[] = [];
let rosterKey = "";
function updateRoster() {
  const names = info?.shared ? [info.host ?? "", ...info.people.map((p) => p.name), ...presence.map((p) => p.name)] : [];
  const list = [...new Set(names.map((n) => n.toLowerCase()).filter(Boolean))];
  const key = list.join(" ");
  if (key === rosterKey) return;
  rosterKey = key;
  roster = list;
}
/** Changes when the colours do (someone joined or left the shared document). */
export const colorsKey = () => rosterKey;

/**
 * A person's colour (a CSS value for light and dark themes): the same for their cursor, their
 * avatar and the text they wrote, and different for each person in a shared document.
 */
export function personColor(name: string): string {
  return `var(--person-${personSlot(name, roster)})`;
}

/** `personColor`, for a component that should follow when the colours change. */
export function usePersonColor(): (name: string) => string {
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    colorsKey,
    colorsKey,
  );
  return personColor;
}
