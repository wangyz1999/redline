/**
 * What redline remembers between sessions, kept under `~/.redline` (or `$REDLINE_HOME`):
 *
 *   recent.json                    files opened, newest first
 *   history/<key>/index.json       one entry per saved version of a file
 *   history/<key>/<id>.md          the text of that version
 *
 * A version is saved when a file is opened, when it changes on disk (an agent edited it),
 * and when a decision is made in the page. Typing in the page is coalesced into one entry
 * per few minutes, so history reads as rounds of review rather than keystrokes.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { docStats, langOf } from "../core/index.js";

// absolute: tools run in the build folder (synctex) would read a relative path against it
export const HOME = path.resolve(process.env.REDLINE_HOME ?? path.join(homedir(), ".redline"));
const RECENT_MAX = 40;
const HISTORY_MAX = 300;
const COALESCE_MS = 5 * 60 * 1000;

export interface RecentEntry {
  path: string;
  openedAt: string;
}

export type HistorySource = "open" | "disk" | "ui";

export interface HistoryEntry {
  id: number;
  at: string;
  source: HistorySource;
  /** What the page did: edit, accept, reject, accept-all, reject-all, comment, restore, convert, settings. */
  reason?: string;
  chars: number;
  pending: number;
  comments: number;
  hash: string;
}

/** Case-insensitive on Windows, so one file is one key however its path was typed. */
export function fileKey(p: string): string {
  const abs = path.resolve(p);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

export function hashText(text: string): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 16);
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

export async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value, null, 1));
}

// One writer at a time per store file, so concurrent requests cannot interleave a
// read-modify-write and drop an entry.
const locks = new Map<string, Promise<unknown>>();
export function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(
    key,
    next.catch(() => undefined),
  );
  return next;
}

const RECENT = () => path.join(HOME, "recent.json");

export function listRecent(): Promise<RecentEntry[]> {
  return readJson<RecentEntry[]>(RECENT(), []);
}

export function touchRecent(file: string): Promise<void> {
  return serial("recent", async () => {
    const key = fileKey(file);
    const list = (await listRecent()).filter((r) => fileKey(r.path) !== key);
    list.unshift({ path: path.resolve(file), openedAt: new Date().toISOString() });
    await writeJson(RECENT(), list.slice(0, RECENT_MAX));
  });
}

export function forgetRecent(file: string): Promise<void> {
  return serial("recent", async () => {
    const key = fileKey(file);
    await writeJson(
      RECENT(),
      (await listRecent()).filter((r) => fileKey(r.path) !== key),
    );
  });
}

const histDir = (file: string) => path.join(HOME, "history", hashText(fileKey(file)));

export function listHistory(file: string): Promise<HistoryEntry[]> {
  return readJson<HistoryEntry[]>(path.join(histDir(file), "index.json"), []);
}

export async function readVersion(file: string, id: number): Promise<string | null> {
  try {
    return await readFile(path.join(histDir(file), `${id}.md`), "utf8");
  } catch {
    return null;
  }
}

/** Save a version unless it equals the last one. Returns true when the history changed. */
export function snapshot(file: string, text: string, source: HistorySource, reason?: string): Promise<boolean> {
  const dir = histDir(file);
  return serial(dir, async () => {
    const index = await listHistory(file);
    const hash = hashText(text);
    const last = index[index.length - 1];
    if (last?.hash === hash) return false;
    const stats = docStats(text, {}, langOf(file));
    const entry: HistoryEntry = {
      id: last ? last.id + 1 : 1,
      at: new Date().toISOString(),
      source,
      reason,
      chars: stats.clean.chars,
      pending: stats.pending,
      comments: stats.comments,
      hash,
    };
    const coalesce =
      source === "ui" &&
      reason === "edit" &&
      last?.source === "ui" &&
      last.reason === "edit" &&
      Date.now() - Date.parse(last.at) < COALESCE_MS;
    if (coalesce) {
      entry.id = last.id;
      index[index.length - 1] = entry;
    } else index.push(entry);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, `${entry.id}.md`), text);
    await writeFile(path.join(dir, "meta.json"), JSON.stringify({ path: path.resolve(file) }));
    await writeJson(path.join(dir, "index.json"), index.slice(-HISTORY_MAX));
    return true;
  });
}
