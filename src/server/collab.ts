/**
 * Shared documents on disk, used by the server (which checks every guest request against
 * them) and the CLI (which manages invitations without a page open):
 *
 *   collab/<key>.json       one shared file: its owner, the host's name, and the invitations
 *                           { path, host, owner, since, invites: Invite[] }
 *   collab/listen.json      where the guest port listens: { host, port, url }
 *   events/<key>.jsonl      what happened in the file (suggested, accepted, replied, ...), with who
 *   authors/<key>.json      who wrote each stretch of the text and who approved it
 *
 * An invitation is a random token the guest's link (or agent) carries. Only a hash of it is
 * stored; it names one file and one role, and stops working when revoked, when it expires,
 * or when sharing stops.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isRole, reviewEvents, updateAuthors, type Authors, type Lang, type ReviewEvent, type Role } from "../core/index.js";
import { HOME, fileKey, hashText, readJson, serial } from "./store.js";

const DIR = () => path.join(HOME, "collab");
const EVENTS = () => path.join(HOME, "events");
const AUTHORS = () => path.join(HOME, "authors");
const LISTEN = () => path.join(DIR(), "listen.json");
const shareFile = (file: string) => path.join(DIR(), `${hashText(fileKey(file))}.json`);

export const HOST = "host";
export const NAME = /^[A-Za-z0-9][\w.-]{0,39}$/;

export interface Invite {
  id: string;
  name: string;
  kind: "person" | "agent";
  role: Role;
  tokenHash: string;
  createdAt: string;
  createdBy: string;
  expiresAt: string | null;
  lastSeen?: string;
}

export interface Share {
  path: string;
  /** The host's name: what their page signs with. */
  host: string;
  /** "host", or the id of the invite that owns the document now. */
  owner: string;
  since: string;
  invites: Invite[];
}

export interface Listen {
  host: string;
  port: number;
  /** The address guests use, when it is not http://host:port (a tunnel or a proxy in front). */
  url?: string | null;
}

/** An invite as shown to the owner: no token, nothing secret. */
export type PublicInvite = Omit<Invite, "tokenHash">;

const now = () => new Date().toISOString();

async function writeAtomic(file: string, body: string) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, body, { mode: 0o600 });
  await rename(tmp, file);
}

const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function readShare(file: string): Promise<Share | null> {
  const s = await readJson<Share | null>(shareFile(file), null);
  return s && Array.isArray(s.invites) ? s : null;
}

async function writeShare(s: Share) {
  await writeAtomic(shareFile(s.path), `${JSON.stringify(s, null, 1)}\n`);
}

export async function listShares(): Promise<Share[]> {
  let names: string[] = [];
  try {
    names = (await readdir(DIR())).filter((n) => n.endsWith(".json") && n !== "listen.json");
  } catch {
    return [];
  }
  const out: Share[] = [];
  for (const n of names) {
    const s = await readJson<Share | null>(path.join(DIR(), n), null);
    if (s && Array.isArray(s.invites)) out.push(s);
  }
  return out;
}

/** The address an invitation link starts with. */
export const guestBase = (l: Listen) => (l.url ? l.url.replace(/\/+$/, "") : `http://${l.host.includes(":") ? `[${l.host}]` : l.host}:${l.port}`);

export const readListen = () => readJson<Listen | null>(LISTEN(), null);
export const writeListen = (l: Listen) => writeAtomic(LISTEN(), `${JSON.stringify(l, null, 1)}\n`);

/** Share a file: the host owns it until they hand it over. Sharing again keeps the invitations. */
export async function startShare(file: string, host: string): Promise<Share> {
  if (!NAME.test(host)) throw new Error(`a name is letters, digits, ., - and _ (got ${host})`);
  return serial(shareFile(file), async () => {
    const was = await readShare(file);
    const s: Share = was ?? { path: path.resolve(file), host, owner: HOST, since: now(), invites: [] };
    s.host = host;
    await writeShare(s);
    return s;
  });
}

/** Stop sharing: every invitation ends, and the host owns the file again. */
export async function stopShare(file: string): Promise<Share | null> {
  return serial(shareFile(file), async () => {
    const s = await readShare(file);
    if (!s) return null;
    await rm(shareFile(file), { force: true });
    for (const i of s.invites) await rm(path.join(HOME, "people", i.id), { recursive: true, force: true });
    return s;
  });
}

async function update<T>(file: string, fn: (s: Share) => T | Promise<T>): Promise<T> {
  return serial(shareFile(file), async () => {
    const s = await readShare(file);
    if (!s) throw new Error("this file is not shared: run `redline share FILE` first");
    const r = await fn(s);
    await writeShare(s);
    return r;
  });
}

const DURATION = /^(\d+)\s*(m|h|d|w)$/;

/** When an invitation made now ends: "7d", "12h", "never". */
export function expiry(spec: string | undefined, from = Date.now()): string | null {
  if (!spec || spec === "never") return null;
  const m = DURATION.exec(spec.trim());
  if (!m) throw new Error(`--expires is like 30m, 12h, 7d, 2w or never (got ${spec})`);
  const ms = { m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3 }[m[2] as "m" | "h" | "d" | "w"];
  return new Date(from + Number(m[1]) * ms).toISOString();
}

/** Invite someone: the token comes back once; only its hash is kept. */
export async function createInvite(file: string, opts: { name: string; role: Role; kind: "person" | "agent"; expires?: string; by: string }): Promise<{ invite: PublicInvite; token: string }> {
  if (!NAME.test(opts.name)) throw new Error(`a name is letters, digits, ., - and _ (got ${opts.name})`);
  if (!isRole(opts.role)) throw new Error(`a role is view, comment, suggest or edit (got ${opts.role})`);
  const expiresAt = expiry(opts.expires ?? "7d");
  const token = randomBytes(32).toString("base64url");
  const invite: Invite = {
    id: randomBytes(6).toString("hex"),
    name: opts.name,
    kind: opts.kind,
    role: opts.role,
    tokenHash: tokenHash(token),
    createdAt: now(),
    createdBy: opts.by,
    expiresAt,
  };
  await update(file, (s) => {
    if (opts.name === s.host || s.invites.some((i) => i.name === opts.name)) throw new Error(`${opts.name} is already in this document; pick another name or change their role`);
    s.invites.push(invite);
  });
  return { invite: publicInvite(invite), token };
}

export const publicInvite = ({ tokenHash: _t, ...rest }: Invite): PublicInvite => rest;

function byName(s: Share, name: string): Invite {
  const i = s.invites.find((x) => x.name === name || x.id === name);
  if (!i) throw new Error(`nobody called ${name} in this document`);
  return i;
}

export async function setRole(file: string, name: string, role: Role): Promise<PublicInvite> {
  if (!isRole(role)) throw new Error(`a role is view, comment, suggest or edit (got ${role})`);
  return update(file, (s) => {
    const i = byName(s, name);
    i.role = role;
    return publicInvite(i);
  });
}

export async function revokeInvite(file: string, name: string): Promise<PublicInvite> {
  const r = await update(file, (s) => {
    const i = byName(s, name);
    s.invites = s.invites.filter((x) => x !== i);
    if (s.owner === i.id) s.owner = HOST;
    return publicInvite(i);
  });
  await rm(path.join(HOME, "people", r.id), { recursive: true, force: true });
  return r;
}

/** Hand the document to someone invited (they get edit too), or back to the host. */
export async function transferOwner(file: string, name: string): Promise<{ owner: string; name: string }> {
  return update(file, (s) => {
    if (name === HOST || name === s.host) {
      s.owner = HOST;
      return { owner: HOST, name: s.host };
    }
    const i = byName(s, name);
    if (i.kind === "agent") throw new Error("an agent cannot own a document");
    s.owner = i.id;
    i.role = "edit";
    return { owner: i.id, name: i.name };
  });
}

export const ownerName = (s: Share) => (s.owner === HOST ? s.host : (s.invites.find((i) => i.id === s.owner)?.name ?? s.host));

const expired = (i: Invite, t = Date.now()) => !!i.expiresAt && Date.parse(i.expiresAt) <= t;

/** The share and invitation a token opens, if it still does. */
export async function findToken(token: string): Promise<{ share: Share; invite: Invite } | null> {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  const want = Buffer.from(tokenHash(token), "hex");
  for (const share of await listShares()) {
    for (const invite of share.invites) {
      const have = Buffer.from(invite.tokenHash, "hex");
      if (have.length === want.length && timingSafeEqual(have, want) && !expired(invite)) return { share, invite };
    }
  }
  return null;
}

/** Note that an invitation was used (at most once a minute). */
export async function touchInvite(file: string, id: string): Promise<void> {
  const fresh = (i: Invite | undefined) => !i || (!!i.lastSeen && Date.now() - Date.parse(i.lastSeen) <= 60e3);
  // most requests change nothing, and write nothing (a write tells every page of the file)
  if (fresh((await readShare(file))?.invites.find((x) => x.id === id))) return;
  await update(file, (s) => {
    const i = s.invites.find((x) => x.id === id);
    if (!fresh(i)) i!.lastSeen = now();
  }).catch(() => undefined);
}

// ---------------------------------------------------------------- what happened, and who wrote what

export interface LoggedEvent {
  seq: number;
  at: string;
  /** Who saved the change; null for an edit outside redline. */
  by: string | null;
  event: ReviewEvent;
}

const eventsFile = (file: string) => path.join(EVENTS(), `${hashText(fileKey(file))}.jsonl`);
const authorsFile = (file: string) => path.join(AUTHORS(), `${hashText(fileKey(file))}.json`);

interface AuthorsRecord {
  version: string;
  text: string;
  authors: Authors;
}

async function readEventsRaw(file: string): Promise<LoggedEvent[]> {
  let raw = "";
  try {
    raw = await readFile(eventsFile(file), "utf8");
  } catch {
    return [];
  }
  const out: LoggedEvent[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as LoggedEvent);
    } catch {
      // a torn line is skipped
    }
  }
  return out;
}

/** Events after `since` (a seq), oldest first. */
export async function readEvents(file: string, since = 0): Promise<LoggedEvent[]> {
  return (await readEventsRaw(file)).filter((e) => e.seq > since);
}

/**
 * Record a save: what it did (events) and who wrote what (authors). `by` is who saved it
 * (null when nobody knows: the file changed on disk). Safe to call twice with the same text.
 */
export async function recordWrite(file: string, before: string, after: string, by: string | null, lang: Lang): Promise<LoggedEvent[]> {
  if (before === after) return [];
  return serial(`record:${fileKey(file)}`, async () => {
    const at = now();
    // authors: catch up with edits made while nothing was watching, then this one
    const rec = await readJson<AuthorsRecord | null>(authorsFile(file), null);
    const version = hashText(after);
    if (rec?.version === version) return [];
    let authors = rec?.authors ?? null;
    if (rec && rec.text !== before) authors = updateAuthors(rec.text, before, authors, null, at, lang);
    authors = updateAuthors(before, after, authors, by, at, lang);
    await writeAtomic(authorsFile(file), JSON.stringify({ version, text: after, authors } satisfies AuthorsRecord));
    // events
    const events = reviewEvents(before, after, lang);
    if (!events.length) return [];
    const last = (await readEventsRaw(file)).at(-1)?.seq ?? 0;
    const logged = events.map((event, k) => ({ seq: last + k + 1, at, by, event }));
    await mkdir(EVENTS(), { recursive: true });
    await appendFile(eventsFile(file), logged.map((e) => JSON.stringify(e)).join("\n") + "\n");
    return logged;
  });
}

/** Who wrote the current text: the record mapped onto `text` when it is behind. */
export async function readAuthors(file: string, text: string, lang: Lang): Promise<Authors | null> {
  const rec = await readJson<AuthorsRecord | null>(authorsFile(file), null);
  if (!rec) return null;
  if (rec.text === text) return rec.authors;
  return updateAuthors(rec.text, text, rec.authors, null, now(), lang);
}
