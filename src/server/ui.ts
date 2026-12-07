/**
 * The page's setup on disk, shared by the server (which watches it and tells open pages) and
 * the CLI (which edits it, so an agent can change the page without a page open):
 *
 *   ui/settings.json          the person's preferences: { values, meta: { id: { by, at } } }
 *   ui/files/<key>.json       one file's values and chosen profile: { path, profile, values, meta }
 *   ui/inbox.json             hints and questions from agents, and their answers
 *   ui/log.jsonl              every change: when, who, what
 *   ui/page.json              what the open page shows (it reports itself)
 *   ui/extensions.json        which extensions the person enabled, by content hash
 *   profiles/<id>.json        profiles of the person's own (core/profiles.ts)
 *   user.css                  CSS added to every page
 *   extensions/<id>/          extensions: extension.json, index.js, style.css
 *   server.json               the running server's port, for the CLI
 *
 * Editing these files by hand works the same as the CLI: the server notices.
 *
 * Someone invited to a shared document has a setup of their own: the same files under
 * people/<invite id>/ (their requests run `asPerson`), and no extensions or user.css (those
 * are the host's). Settings for this session only live in the server's memory, per person.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  allProfiles,
  budgetVisible,
  chooseProfile,
  coerce,
  formatOf,
  pageSettings,
  parseAction,
  profileTips,
  readConfig,
  resolveUi,
  UI_COMMANDS,
  UI_SETTINGS,
  validateProfile,
  type Detection,
  type InboxItem,
  type PageReport,
  type Profile,
  type UiExtension,
  type UiLayer,
  type UiScope,
  type UiState,
  type UiValue,
} from "../core/index.js";
import { HOME, fileKey, hashText, readJson, serial } from "./store.js";

interface Person {
  /** Where their setup lives. */
  root: string;
  /** Their session settings' key. */
  key: string;
  guest: boolean;
}

const person = new AsyncLocalStorage<Person>();
const root = () => person.getStore()?.root ?? HOME;

/** Run `fn` with the setup of someone invited to a document (`id`: their invite). */
export function asPerson<T>(id: string, fn: () => Promise<T>): Promise<T> {
  return person.run({ root: path.join(HOME, "people", id), key: id, guest: true }, fn);
}

export const UI_DIR = () => path.join(root(), "ui");
const SETTINGS = () => path.join(UI_DIR(), "settings.json");
const FILES = () => path.join(UI_DIR(), "files");
const INBOX = () => path.join(UI_DIR(), "inbox.json");
const LOG = () => path.join(UI_DIR(), "log.jsonl");
const PAGE = () => path.join(UI_DIR(), "page.json");
const EXT_STATE = () => path.join(UI_DIR(), "extensions.json");
export const PROFILES_DIR = () => path.join(HOME, "profiles");
export const USER_CSS = () => path.join(HOME, "user.css");
export const EXT_DIR = () => path.join(HOME, "extensions");
const SERVER = () => path.join(HOME, "server.json");

/** Write through a temporary file, so a watcher never reads half a file. */
async function writeAtomic(file: string, body: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, body);
  await rename(tmp, file);
}

const writeJsonAtomic = (file: string, value: unknown) => writeAtomic(file, `${JSON.stringify(value, null, 1)}\n`);

const now = () => new Date().toISOString();

// ---------------------------------------------------------------- layers

export interface FileLayer extends UiLayer {
  path: string;
  profile?: string | null;
  profileBy?: string;
}

const fileLayerPath = (file: string) => path.join(FILES(), `${hashText(fileKey(file))}.json`);

export async function readGlobal(): Promise<UiLayer> {
  const raw = await readJson<Partial<UiLayer>>(SETTINGS(), {});
  return { values: raw.values ?? {}, meta: raw.meta ?? {} };
}

export async function readFileLayer(file: string): Promise<FileLayer> {
  const raw = await readJson<Partial<FileLayer>>(fileLayerPath(file), {});
  return { path: path.resolve(file), values: raw.values ?? {}, meta: raw.meta ?? {}, profile: raw.profile ?? null, ...(raw.profileBy ? { profileBy: raw.profileBy } : {}) };
}

async function log(entry: Record<string, unknown>): Promise<void> {
  await mkdir(UI_DIR(), { recursive: true });
  await appendFile(LOG(), `${JSON.stringify({ at: now(), ...entry })}\n`);
}

export interface Change {
  id: string;
  from: UiValue | undefined;
  to: UiValue | undefined;
}

export interface Patch {
  scope: UiScope;
  file?: string | null;
  set?: Record<string, unknown>;
  unset?: string[];
  by: string;
  /** An agent changing what the person set (only when the person asked it to). */
  force?: boolean;
}

export const isPerson = (by: string | undefined) => by === "user";

let inServer = false;
/** This process is the server (session settings can live here). */
export function markServer() {
  inServer = true;
}

/** Settings for this session only, per person (the host is "host"). */
const sessions = new Map<string, UiLayer>();
const sessionLayer = () => {
  const key = person.getStore()?.key ?? "host";
  let layer = sessions.get(key);
  if (!layer) sessions.set(key, (layer = { values: {}, meta: {} }));
  return layer;
};

/** Forget one person's session settings (their invite ended). */
export function dropSession(id: string) {
  sessions.delete(id);
}

/**
 * Change stored values. Every value is checked first; nothing is written when one is bad, or
 * when an agent would change a value the person set (unless `force`: the person asked).
 */
export async function patchUi(p: Patch): Promise<{ ok: true; changes: Change[] } | { ok: false; error: string; owned?: string[] }> {
  if (p.scope === "file" && !p.file) return { ok: false, error: "a file is needed for file scope" };
  if (p.scope === "session" && !inServer) return { ok: false, error: "session settings live in the running server: open the page first (redline FILE)" };
  const set: Record<string, UiValue> = {};
  for (const [id, raw] of Object.entries(p.set ?? {})) {
    const c = coerce(id, raw);
    if (!c.ok) return c;
    set[id] = c.value;
  }
  for (const id of p.unset ?? []) if (!UI_SETTINGS.some((s) => s.id === id)) return { ok: false, error: `no setting ${id}` };
  const target = p.scope === "session" ? "session" : p.scope === "file" ? fileLayerPath(p.file!) : SETTINGS();
  const global = p.scope === "file" && !isPerson(p.by) && !p.force ? await readGlobal() : null;
  const r = await serial(target, async () => {
    const layer: UiLayer & Partial<FileLayer> = p.scope === "session" ? sessionLayer() : p.scope === "file" ? await readFileLayer(p.file!) : await readGlobal();
    const out: Change[] = [];
    const meta = (layer.meta ??= {});
    if (!isPerson(p.by) && !p.force) {
      const owned = [...Object.entries(set).filter(([id, v]) => layer.values[id] !== v).map(([id]) => id), ...(p.unset ?? []).filter((id) => layer.values[id] !== undefined)].filter(
        (id) => isPerson(meta[id]?.by),
      );
      // a value for this file would hide the person's own preference just the same
      if (p.scope === "file" && global)
        for (const [id, v] of Object.entries(set))
          if (layer.values[id] === undefined && global.values[id] !== undefined && global.values[id] !== v && isPerson(global.meta?.[id]?.by) && !owned.includes(id)) owned.push(id);
      if (owned.length) return { owned, changes: [] as Change[] };
    }
    for (const [id, v] of Object.entries(set)) {
      // the same value again changes nothing, except that the person can adopt an agent's value
      if (layer.values[id] === v && (meta[id]?.by === p.by || !isPerson(p.by))) continue;
      out.push({ id, from: layer.values[id], to: v });
      layer.values[id] = v;
      meta[id] = { by: p.by, at: now() };
    }
    for (const id of p.unset ?? []) {
      if (layer.values[id] === undefined) continue;
      out.push({ id, from: layer.values[id], to: undefined });
      delete layer.values[id];
      delete meta[id];
    }
    if (out.length && p.scope !== "session") await writeJsonAtomic(target, layer);
    return { owned: null, changes: out };
  });
  if (r.owned) return { ok: false, owned: r.owned, error: `the person set ${r.owned.join(", ")}; change ${r.owned.length > 1 ? "them" : "it"} only when they ask (--force)` };
  const { changes } = r;
  if (changes.length) await log({ by: p.by, what: "settings", scope: p.scope, ...(p.file ? { file: path.resolve(p.file) } : {}), changes });
  return { ok: true, changes };
}

/**
 * Choose a profile for a file (null: back to automatic). An agent does not replace the
 * person's choice unless `force`; a profile that does not exist is refused.
 */
export async function setProfile(file: string, id: string | null, by: string, force = false): Promise<{ ok: true; from: string | null; changed: boolean } | { ok: false; error: string }> {
  if (id) {
    const known = allProfiles((await userProfiles()).profiles).map((p) => p.id);
    if (!known.includes(id)) return { ok: false, error: `no profile ${id}; profiles: ${known.join(", ")}` };
  }
  const target = fileLayerPath(file);
  const r = await serial(target, async () => {
    const layer = await readFileLayer(file);
    const from = layer.profile ?? null;
    if (from === id) return { from, changed: false };
    if (!isPerson(by) && !force && from && isPerson(layer.profileBy)) return { error: `the person chose the ${from} profile for this file; change it only when they ask (--force)` };
    layer.profile = id;
    if (id) layer.profileBy = by;
    else delete layer.profileBy;
    await writeJsonAtomic(target, layer);
    return { from, changed: true };
  });
  if ("error" in r) return { ok: false, error: r.error! };
  if (r.changed) await log({ by, what: "profile", file: path.resolve(file), from: r.from ?? "auto", profile: id ?? "auto" });
  return { ok: true, from: r.from, changed: r.changed };
}

// ---------------------------------------------------------------- profiles and CSS

export async function userProfiles(): Promise<{ profiles: Profile[]; errors: string[] }> {
  const profiles: Profile[] = [];
  const errors: string[] = [];
  let names: string[] = [];
  try {
    names = (await readdir(PROFILES_DIR())).filter((n) => n.endsWith(".json")).sort();
  } catch {
    return { profiles, errors };
  }
  for (const n of names) {
    const file = path.join(PROFILES_DIR(), n);
    try {
      const v = validateProfile(JSON.parse(await readFile(file, "utf8")), file);
      if (v.ok) {
        profiles.push(v.profile);
        for (const w of v.warnings) errors.push(`${n}: ${w}`);
      } else errors.push(`${n}: ${v.error}`);
    } catch (err) {
      errors.push(`${n}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { profiles, errors };
}

export async function readUserCss(): Promise<string> {
  return readFile(USER_CSS(), "utf8").catch(() => "");
}

// ---------------------------------------------------------------- inbox

const INBOX_MAX = 100;
const QUESTION_TTL = 24 * 3600 * 1000;

/** The inbox, with questions past their time answered by their default. */
export async function readInbox(): Promise<InboxItem[]> {
  const items = await readJson<{ items?: InboxItem[] }>(INBOX(), {});
  const t = Date.now();
  return (items.items ?? []).map((it) =>
    it.kind === "question" && !it.answer && !it.dismissed && it.expires && Date.parse(it.expires) < t
      ? { ...it, answer: { label: it.default ?? "", at: it.expires, by: "default" } }
      : it,
  );
}

async function editInbox<T>(fn: (items: InboxItem[]) => T): Promise<T> {
  return serial(INBOX(), async () => {
    const items = await readInbox();
    const r = fn(items);
    await writeJsonAtomic(INBOX(), { items: items.slice(-INBOX_MAX) });
    return r;
  });
}

const newId = () => (Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 5)).toLowerCase();

function checkActions(list: { label: string; command?: string }[]): string | null {
  for (const a of list) {
    if (!a.label?.trim()) return "every choice needs a label";
    if (a.command) {
      const r = parseAction(a.command);
      if (!r.ok) return `${a.label}: ${r.error}`;
    }
  }
  return null;
}

export async function addHint(h: { text: string; by: string; file?: string | null; actions?: { label: string; command: string }[] }): Promise<{ ok: true; item: InboxItem } | { ok: false; error: string }> {
  if (!h.text?.trim()) return { ok: false, error: "a hint needs text" };
  const bad = checkActions(h.actions ?? []);
  if (bad) return { ok: false, error: bad };
  const item: InboxItem = { id: newId(), kind: "hint", text: h.text.trim(), by: h.by, at: now(), ...(h.file ? { file: path.resolve(h.file) } : {}), ...(h.actions?.length ? { actions: h.actions } : {}) };
  // one hint per agent at a time: a new one replaces the last unseen one
  await editInbox((items) => {
    for (const it of items) if (it.kind === "hint" && it.by === h.by && !it.dismissed) it.dismissed = item.at;
    items.push(item);
  });
  await log({ by: h.by, what: "hint", id: item.id, text: item.text });
  return { ok: true, item };
}

export async function addQuestion(q: {
  text: string;
  by: string;
  file?: string | null;
  choices: { label: string; command?: string }[];
  default?: string;
  ttlMs?: number;
}): Promise<{ ok: true; item: InboxItem } | { ok: false; error: string }> {
  if (!q.text?.trim()) return { ok: false, error: "a question needs text" };
  if (q.choices.length < 2) return { ok: false, error: "a question needs at least two choices (--choice LABEL[=COMMAND])" };
  const bad = checkActions(q.choices);
  if (bad) return { ok: false, error: bad };
  const def = q.default ?? q.choices[q.choices.length - 1].label;
  if (!q.choices.some((c) => c.label === def)) return { ok: false, error: `the default ${def} is not one of the choices` };
  const at = now();
  const item: InboxItem = {
    id: newId(),
    kind: "question",
    text: q.text.trim(),
    by: q.by,
    at,
    ...(q.file ? { file: path.resolve(q.file) } : {}),
    choices: q.choices,
    default: def,
    expires: new Date(Date.now() + (q.ttlMs ?? QUESTION_TTL)).toISOString(),
  };
  await editInbox((items) => void items.push(item));
  await log({ by: q.by, what: "question", id: item.id, text: item.text });
  return { ok: true, item };
}

/** Record an answer; returns the item (its chosen command is for the page to run). */
export async function answerItem(id: string, label: string, by = "user"): Promise<InboxItem | null> {
  const item = await editInbox((items) => {
    const it = items.find((x) => x.id === id);
    if (!it || it.answer || !it.choices?.some((c) => c.label === label)) return null;
    it.answer = { label, at: now(), by };
    return it;
  });
  if (item) await log({ by, what: "answer", id, label });
  return item;
}

export async function dismissItem(id: string, by = "user"): Promise<boolean> {
  const ok = await editInbox((items) => {
    const it = items.find((x) => x.id === id);
    if (!it || it.dismissed) return false;
    it.dismissed = now();
    return true;
  });
  if (ok) await log({ by, what: "dismiss", id });
  return ok;
}

/** What the page shows: open hints and questions for this file or for any file. */
export function liveItems(items: InboxItem[], file?: string | null): InboxItem[] {
  const key = file ? fileKey(file) : null;
  return items.filter((it) => !it.dismissed && !it.answer && (!it.file || (key && fileKey(it.file) === key)));
}

// ---------------------------------------------------------------- extensions

export type Extension = UiExtension;

interface ExtState {
  [id: string]: { hash: string; enabled: boolean; at: string; error?: string; requested?: { by: string; at: string } };
}

const readExtState = () => readJson<ExtState>(EXT_STATE(), {});

export async function listExtensions(): Promise<Extension[]> {
  let dirs: string[] = [];
  try {
    dirs = (await readdir(EXT_DIR(), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {
    return [];
  }
  const state = await readExtState();
  const out: Extension[] = [];
  for (const id of dirs) {
    const dir = path.join(EXT_DIR(), id);
    let manifest: Record<string, unknown> = {};
    let error: string | undefined;
    let raw = "";
    try {
      raw = await readFile(path.join(dir, "extension.json"), "utf8");
      manifest = JSON.parse(raw);
    } catch (err) {
      error = `extension.json: ${err instanceof Error ? err.message : String(err)}`;
    }
    const main = typeof manifest.main === "string" ? manifest.main : "index.js";
    const style = typeof manifest.style === "string" ? manifest.style : undefined;
    const h = createHash("sha1").update(raw);
    for (const f of [main, style]) if (f) h.update(await readFile(path.join(dir, f), "utf8").catch(() => ""));
    const hash = h.digest("hex").slice(0, 16);
    const s = state[id];
    const st: Extension["state"] = !s?.hash ? "new" : s.hash !== hash ? (s.enabled ? "changed" : "off") : s.enabled ? "on" : "off";
    out.push({
      id,
      name: typeof manifest.name === "string" ? manifest.name : id,
      version: typeof manifest.version === "string" ? manifest.version : "0.0.0",
      description: typeof manifest.description === "string" ? manifest.description : "",
      main,
      ...(style ? { style } : {}),
      dir,
      hash,
      state: error ? "off" : st,
      ...(error || s?.error ? { error: error ?? s?.error } : {}),
      ...(s?.requested && st !== "on" && !error ? { requested: s.requested } : {}),
    });
  }
  return out;
}

/** Turn an extension on (for its current content) or off. Only the person turns one on. */
export async function setExtension(id: string, enabled: boolean, error?: string, by = "user"): Promise<Extension | null> {
  const ext = (await listExtensions()).find((e) => e.id === id);
  if (!ext) return null;
  await serial(EXT_STATE(), async () => {
    const state = await readExtState();
    state[id] = { hash: ext.hash, enabled, at: now(), ...(error ? { error } : {}) };
    await writeJsonAtomic(EXT_STATE(), state);
  });
  await log({ by, what: enabled ? "ext-enable" : "ext-disable", id, ...(error ? { error } : {}) });
  const { requested: _, ...rest } = ext;
  return { ...rest, state: enabled ? "on" : "off", ...(error ? { error } : {}) };
}

/** Ask the person to turn an extension on: the page shows the request; nothing runs until they agree. */
export async function requestExtension(id: string, by: string): Promise<Extension | null> {
  const ext = (await listExtensions()).find((e) => e.id === id);
  if (!ext) return null;
  if (ext.state === "on") return ext;
  const requested = { by, at: now() };
  await serial(EXT_STATE(), async () => {
    const state = await readExtState();
    // keeps the stored hash, so a request never turns anything on by itself
    state[id] = { ...(state[id] ?? { hash: "", enabled: false, at: requested.at }), requested };
    await writeJsonAtomic(EXT_STATE(), state);
  });
  await log({ by, what: "ext-request", id });
  return { ...ext, requested };
}

/** A file of an extension that is on, or null. */
export async function extensionFile(id: string, rel: string): Promise<{ file: string } | null> {
  const ext = (await listExtensions()).find((e) => e.id === id);
  if (!ext || ext.state !== "on") return null;
  const file = path.resolve(ext.dir, rel);
  if (!file.startsWith(ext.dir + path.sep)) return null;
  return { file };
}

// ---------------------------------------------------------------- the page and the server

export async function writeReport(r: Omit<PageReport, "at">): Promise<void> {
  await writeJsonAtomic(PAGE(), { ...r, at: now() });
}

export async function readReport(): Promise<PageReport | null> {
  return readJson<PageReport | null>(PAGE(), null);
}

export async function writeServerInfo(port: number): Promise<void> {
  await writeJsonAtomic(SERVER(), { port, pid: process.pid, at: now() });
}

export async function readServerInfo(): Promise<{ port: number; pid: number } | null> {
  return readJson<{ port: number; pid: number } | null>(SERVER(), null);
}

// ---------------------------------------------------------------- everything at once

/**
 * The page's setup for a file (or for no file): values with their sources, the profile and
 * why, whether the budget panel shows, CSS, extensions and the inbox. `text` is the file's
 * text for detection; `detected` reuses an earlier detection, so the setup does not change
 * while the person types.
 */
export async function uiState(file: string | null, text: string | null, detected?: Detection | null): Promise<UiState> {
  const guest = !!person.getStore()?.guest;
  const [global, layer, user, css, extensions, inbox] = await Promise.all([
    readGlobal(),
    file ? readFileLayer(file) : Promise.resolve(null),
    userProfiles(),
    guest ? Promise.resolve("") : readUserCss(),
    guest ? Promise.resolve([]) : listExtensions(),
    readInbox(),
  ]);
  const profiles = allProfiles(user.profiles);
  let profile: UiState["profile"] = null;
  let active: Profile | null = null;
  let detection: Detection | null = null;
  if (file && text !== null) {
    const choice = chooseProfile(file, text, profiles, layer?.profile);
    detection = detected && choice.how === "detected" ? detected : choice.detection;
    active = choice.how === "detected" ? (profiles.find((p) => p.id === detection!.id) ?? choice.profile) : choice.profile;
    const reasons = choice.how === "detected" ? detection.reasons : choice.reasons;
    profile = {
      id: active.id,
      label: active.label,
      how: choice.how,
      reasons,
      ...(choice.how === "chosen" && layer?.profileBy ? { by: layer.profileBy } : {}),
      ...(active.panels ? { panels: active.panels } : {}),
    };
  }
  const values = resolveUi({ profile: active?.settings ?? null, global, file: layer, session: inServer ? sessionLayer() : null });
  const limit = file && text !== null ? readConfig(text).config.limit : null;
  return {
    schema: { settings: UI_SETTINGS, commands: UI_COMMANDS },
    values,
    settings: pageSettings(values),
    profiles: profiles.map((p) => ({ id: p.id, label: p.label, ...(p.description ? { description: p.description } : {}), ...(p.source ? { source: p.source } : {}) })),
    profile,
    detection,
    budget: budgetVisible(String(values["budget.panel"].value), active, limit),
    tips: profileTips(active),
    css: [css, active?.css ?? ""].filter(Boolean).join("\n"),
    extensions,
    inbox: liveItems(inbox, file),
    errors: user.errors,
  };
}

export { formatOf };
export type { InboxItem, PageReport, UiState };
