/**
 * The page's setup from the terminal: what the page shows, the settings and commands it has,
 * profiles, hints and questions, and `redline context`, everything an agent needs at the
 * start of a turn.
 *
 * Reads and writes go to the files under ~/.redline (server/ui.ts), so they work without a
 * page open; an open page watches those files and follows. Only `ui run` needs a page.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  FORMAT_LABEL,
  UI_COMMANDS,
  UI_SETTINGS,
  amount,
  coerce,
  docStats,
  formatOf,
  isDocPath,
  isSuggestion,
  langOf,
  parse,
  readConfig,
  showValue,
  uiCommand,
  uiSetting,
  updateConfig,
  type Change,
  type Resolved,
  type UiScope,
  type UiValue,
} from "../core/index.js";
import { ownerName, readEvents, readShare } from "../server/collab.js";
import { ensureWork } from "../server/docx.js";
import {
  addHint,
  addQuestion,
  patchUi,
  readInbox,
  readReport,
  setProfile,
  uiState,
  type Change as UiChange,
  type InboxItem,
  type PageReport,
  type UiState,
} from "../server/ui.js";
import { fail, flag, readText, type Args } from "./args.js";
import { callLive, callRemote, liveServer, load, postLive, remote, save, type Live } from "./live.js";

// ---------------------------------------------------------------- helpers

/** Who is acting: --as NAME, else $REDLINE_AGENT, else "agent". */
export function actor(a: Args): string {
  const by = flag(a, "as") ?? process.env.REDLINE_AGENT ?? "agent";
  if (!/^[\w.-]{1,40}$/.test(by)) fail("--as is a name: letters, digits, . _ -");
  return by;
}

/** What the open page reported, when a page is open. */
async function openPage(live: Live | null): Promise<PageReport | null> {
  if (!live?.pages) return null;
  return readReport();
}

function docFile(p: string): string {
  const abs = path.resolve(p);
  if (!existsSync(abs)) fail(`no such file: ${abs}`);
  if (!isDocPath(abs)) fail(`redline does not open ${path.basename(abs)}`);
  return abs;
}

/** --file, else the file the open page shows, else none. */
function targetFile(a: Args, report: PageReport | null): string | null {
  const f = flag(a, "file");
  if (f) return docFile(f);
  return report?.path ?? null;
}

/** The text detection reads (a Word file's working copy). */
async function textFor(file: string): Promise<string | null> {
  try {
    const src = formatOf(file) === "docx" ? (await ensureWork(file)).work : file;
    return (await readFile(src, "utf8")).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  } catch {
    return null;
  }
}

async function stateFor(file: string | null): Promise<UiState> {
  return uiState(file, file ? await textFor(file) : null);
}

export function ago(at: string | undefined): string {
  if (!at) return "";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

const json = (v: unknown) => console.log(JSON.stringify(v, null, 2));
const quote = (s: string, n = 50) => {
  const one = s.replace(/\s+/g, " ").trim();
  return `"${one.length > n ? `${one.slice(0, n - 1)}…` : one}"`;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Where a value came from, in words: `this file, @claude 2 min ago`. */
function provenance(r: Resolved, me = "user"): string {
  const where = r.source === "file" ? "this file" : r.source === "global" ? "global" : r.source;
  if (!r.by) return where;
  const who = r.by === "user" ? "the person's" : r.by === me ? "you" : `@${r.by}`;
  return `${where}, ${who}${r.at ? ` ${ago(r.at)}` : ""}`;
}

/** The values that differ from the defaults, with where each came from. */
function setValues(state: UiState) {
  return UI_SETTINGS.filter((s) => state.values[s.id] && state.values[s.id].source !== "default").map((s) => ({ id: s.id, ...state.values[s.id], person: state.values[s.id].by === "user" }));
}

function pairs(list: string[], what: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of list) {
    const eq = p.indexOf("=");
    if (eq < 1) fail(`${what}: expected KEY=VALUE, got ${p}`);
    out[p.slice(0, eq).trim()] = p.slice(eq + 1);
  }
  return out;
}

// ---------------------------------------------------------------- redline ui

export async function cmdUi(a: Args) {
  switch (a.pos[1]) {
    case undefined:
      return uiShow(a);
    case "schema":
      return uiSchema(a);
    case "set":
      return uiSet(a);
    case "unset":
      return uiUnset(a);
    case "run":
      return uiRun(a);
    case "profile":
      return uiProfile(a);
    case "profiles":
      return uiProfiles(a);
    default:
      fail(`no ui command ${a.pos[1]}; see \`redline help\``);
  }
}

async function uiShow(a: Args) {
  const live = await liveServer();
  const report = await openPage(live);
  const file = targetFile(a, report);
  const state = await stateFor(file);
  const shown = report && file && report.path === file ? report : null;
  if (a.flags.json) {
    return json({
      page: { open: !!live?.pages, pages: live?.pages ?? 0, report },
      file,
      profile: state.profile,
      budget: state.budget,
      settings: state.settings,
      values: state.values,
      inbox: state.inbox,
      errors: state.errors,
    });
  }
  const lines: string[] = [];
  if (!live) lines.push("page      not open (no redline server); this is what it would show");
  else if (!live.pages) lines.push(`page      not open (server on port ${live.port}); this is what it would show`);
  else if (!shown) lines.push(`page      open on ${report?.path ?? "no file"}${file ? `; ${path.basename(file)} would show:` : ""}`);
  else lines.push(`page      open on ${file} (reported ${ago(report!.at)})`);
  if (file && !shown && !lines[0].includes(file)) lines.push(`file      ${file}`);
  const s = state.settings;
  const v = shown?.view ?? s.view;
  if (state.profile) lines.push(`profile   ${state.profile.label} (${state.profile.id}): ${state.profile.how}${state.profile.reasons.length ? `, ${state.profile.reasons.join("; ")}` : ""}`);
  lines.push(`view      ${showValue("view", v)}, showing ${shown?.docMode ?? s.docMode}, ${shown?.mode ?? s.mode}`);
  const p = shown?.panels ?? { left: s.leftOpen, right: s.rightOpen, leftTab: s.leftTab, rightTab: s.rightTab, budget: state.budget };
  lines.push(`panels    left ${p.left ? `open (${p.leftTab})` : "closed"}, right ${p.right ? `open (${p.rightTab})` : "closed"}, budget tab ${p.budget ? "shown" : "hidden"}`);
  lines.push(`theme     ${shown?.theme ?? s.theme}`);
  const set = setValues(state);
  if (set.length) {
    lines.push("set");
    for (const x of set) lines.push(`  ${`${x.id}=${showValue(x.id, x.value)}`.padEnd(28)} ${provenance(x)}`);
  }
  if (state.inbox.length) lines.push(`inbox     ${state.inbox.map((it) => `${it.kind} ${it.id} ${quote(it.text, 40)}`).join("; ")}`);
  for (const e of state.errors) lines.push(`error     ${e}`);
  console.log(lines.join("\n"));
}

function range(s: (typeof UI_SETTINGS)[number]): string {
  if (s.type === "enum") return s.values!.map((v) => s.valueLabels?.[v] ?? v).join(" | ");
  if (s.type === "number") return `${s.min}–${s.max}`;
  if (s.type === "boolean") return "on | off";
  return "text";
}

async function uiSchema(a: Args) {
  if (a.flags.json) return json({ settings: UI_SETTINGS, commands: UI_COMMANDS });
  const out = ["Settings: redline ui set KEY=VALUE (per-file ones apply to one file)"];
  let group = "";
  for (const s of UI_SETTINGS) {
    if (s.group !== group) out.push(`  ${(group = s.group)}`);
    const r = range(s);
    out.push(`    ${s.id.padEnd(18)} ${(r.length > 30 ? "(below)" : r).padEnd(30)} ${String(showValue(s.id, s.default)).padEnd(15)} ${s.scope === "file" ? "per file" : "global  "}  ${s.description}`);
    if (r.length > 30) out.push(`${"".padEnd(23)}${r}`);
  }
  out.push("", "Commands: redline ui run ID [ARG] (needs an open page)");
  group = "";
  for (const c of UI_COMMANDS) {
    if (c.group !== group) out.push(`  ${(group = c.group)}`);
    out.push(`    ${`${c.id}${c.arg ? ` ${c.arg}` : ""}`.padEnd(22)} ${c.description}${c.personOnly ? " (the person runs it)" : ""}`);
  }
  console.log(out.join("\n"));
}

/** Which layer each setting goes to: --scope, else the setting's own scope. */
function scopes(a: Args, ids: string[], file: string | null): Record<UiScope, string[]> {
  const forced = flag(a, "scope");
  if (forced && forced !== "global" && forced !== "file" && forced !== "session") fail("--scope is global, file or session");
  const out: Record<UiScope, string[]> = { global: [], file: [], session: [] };
  for (const id of ids) {
    const s = uiSetting(id);
    if (!s) {
      const c = coerce(id, "");
      fail(c.ok ? `no setting ${id}` : c.error);
    }
    const scope = (forced as UiScope | undefined) ?? s.scope;
    if (scope === "file" && !file) fail(`${id} is set per file: give --file FILE (or --scope global)`);
    out[scope].push(id);
  }
  return out;
}

async function after(changed: number) {
  if (remote()) return console.log(changed ? "done" : "nothing changed");
  const live = await liveServer();
  if (!changed) console.log("nothing changed");
  else console.log(live?.pages ? "the page follows now" : "the page picks this up when it opens");
}

async function uiSet(a: Args) {
  const raw = pairs(a.pos.slice(2), "ui set");
  if (!Object.keys(raw).length) fail("redline ui set KEY=VALUE... (see `redline ui schema`)");
  for (const [id, v] of Object.entries(raw)) {
    const c = coerce(id, v);
    if (!c.ok) fail(c.error);
  }
  const r = remote();
  const live = r ? null : await liveServer();
  const file = r ? null : targetFile(a, await openPage(live));
  const by = actor(a);
  const groups = scopes(a, Object.keys(raw), r ? "shared" : file);
  let n = 0;
  for (const scope of ["global", "file", "session"] as const) {
    if (!groups[scope].length) continue;
    const set = Object.fromEntries(groups[scope].map((id) => [id, raw[id]]));
    const changes = await patchSome(a, scope, file, live, { set }, by);
    for (const c of changes) console.log(`${c.id}: ${c.from === undefined ? "(unset)" : showValue(c.id, c.from)} -> ${showValue(c.id, c.to!)}  (${where(scope, file)})`);
    n += changes.length;
  }
  await after(n);
}

const where = (scope: UiScope, file: string | null) => (scope === "file" ? (file ? path.basename(file) : "this document") : scope === "session" ? "this session" : "global");

/**
 * Change settings in one layer: on disk, or through the server for the session layer (it
 * lives in the server) and for a shared document elsewhere.
 */
async function patchSome(a: Args, scope: UiScope, file: string | null, live: Live | null, what: { set?: Record<string, string>; unset?: string[] }, by: string) {
  const force = !!a.flags.force;
  const r = remote();
  if (r) return (await callRemote<{ changes: UiChange[] }>(r, "PATCH", "/api/ui", { scope, ...what, by, force })).changes;
  if (scope === "session") {
    if (!live) fail("--scope session needs the page open: it lasts until redline stops");
    return (await callLive<{ changes: UiChange[] }>(live, "PATCH", "/api/ui", { scope, path: file, ...what, by, force })).changes;
  }
  const p = await patchUi({ scope, file, ...what, by, force });
  if (!p.ok) fail(p.error);
  return p.changes;
}

async function uiUnset(a: Args) {
  const ids = a.pos.slice(2);
  if (!ids.length) fail("redline ui unset KEY...");
  const r = remote();
  const live = r ? null : await liveServer();
  const file = r ? null : targetFile(a, await openPage(live));
  const groups = scopes(a, ids, r ? "shared" : file);
  let n = 0;
  for (const scope of ["global", "file", "session"] as const) {
    if (!groups[scope].length) continue;
    const changes = await patchSome(a, scope, file, live, { unset: groups[scope] }, actor(a));
    for (const c of changes) console.log(`${c.id}: ${showValue(c.id, c.from!)} -> (unset)  (${where(scope, file)})`);
    n += changes.length;
  }
  await after(n);
}

async function uiRun(a: Args) {
  const id = a.pos[2] ?? fail("redline ui run COMMAND [ARG] (see `redline ui schema`)");
  const cmd = uiCommand(id);
  if (!cmd && !id.startsWith("ext.")) fail(`no command ${id}; see \`redline ui schema\``);
  if (cmd?.personOnly) fail(`${id} is for the person to run in the page`);
  const arg = a.pos.slice(3).join(" ");
  if (cmd?.arg && !arg) fail(`${id} takes ${cmd.arg}`);
  const body = { command: id, ...(arg ? { arg } : {}), by: actor(a) };
  const rm = remote();
  let r: { delivered: number };
  if (rm) r = await callRemote<{ delivered: number }>(rm, "POST", "/api/ui/run", body);
  else {
    const live = await liveServer();
    if (!live) fail("no redline server is running: `redline FILE` opens the page");
    if (!live.pages) fail("no page is open: `redline FILE` opens it");
    r = await postLive<{ delivered: number }>(live, "/api/ui/run", body);
  }
  console.log(`sent ${id}${arg ? ` ${arg}` : ""} to ${plural(r.delivered, "page")}`);
}

async function uiProfile(a: Args) {
  const live = await liveServer();
  const report = await openPage(live);
  // `ui profile NAME FILE` reads as well as --file
  const posFile = a.pos.slice(2).find((p) => isDocPath(p));
  const file = posFile ? docFile(posFile) : targetFile(a, report);
  const name = a.pos.slice(2).find((p) => p !== posFile);
  if (!file) fail("give the file: --file FILE");
  if (!name) {
    const state = await stateFor(file);
    if (a.flags.json) return json({ profile: state.profile, detection: state.detection });
    const pr = state.profile!;
    console.log(`${pr.label} (${pr.id}): ${pr.how}${pr.by ? ` by ${pr.by === "user" ? "the person" : `@${pr.by}`}` : ""}${pr.reasons.length ? `, ${pr.reasons.join("; ")}` : ""}`);
    const others = (state.detection?.ranking ?? []).filter((r) => r.id !== pr.id).slice(0, 4);
    if (others.length) console.log(`also scored: ${others.map((r) => `${r.id} ${r.score}`).join(", ")}`);
    return;
  }
  const id = name === "auto" ? null : name;
  const r = await setProfile(file, id, actor(a), !!a.flags.force);
  if (!r.ok) fail(r.error);
  if (!r.changed) return console.log(`${path.basename(file)} already uses ${id ?? "automatic"} profile choice`);
  console.log(`${path.basename(file)}: profile ${r.from ?? "auto"} -> ${id ?? "auto"}`);
  await after(1);
}

async function uiProfiles(a: Args) {
  const live = await liveServer();
  const file = targetFile(a, await openPage(live));
  const state = await stateFor(file);
  if (a.flags.json) return json({ profiles: state.profiles, active: state.profile?.id ?? null, errors: state.errors });
  for (const p of state.profiles) {
    const on = state.profile?.id === p.id ? "*" : " ";
    console.log(`${on} ${p.id.padEnd(12)} ${p.label.padEnd(16)} ${p.source === "built-in" ? "built-in" : (p.source ?? "")}${p.description ? `  ${p.description}` : ""}`);
  }
  for (const e of state.errors) console.log(`error: ${e}`);
}

// ---------------------------------------------------------------- redline context

/** Who made a change: the author of its first signed note. */
const authorOf = (c: Change) => c.notes.find((n) => n.author)?.author;

/** Who is in a shared document, from `GET /api/collab`. */
interface Collab {
  shared: boolean;
  owner: string | null;
  me: { name: string | null; kind: string; role: string; owner: boolean; host: boolean };
  people: { name: string; kind: string; role: string; owner: boolean }[];
}

function collabRow(c: { owner: string | null; host?: string | null; people: Collab["people"] }, last: number): string {
  const people = c.people.map((p) => `@${p.name} ${p.role}${p.kind === "agent" ? " (agent)" : ""}`).join(", ");
  return `owner @${c.owner}${people ? `; with ${people}` : ""}; events up to ${last} (redline events FILE --since ${last})`;
}

/** `context` for a shared document elsewhere (REDLINE_URL): what this invitation sees. */
async function remoteContext(a: Args, r: NonNullable<ReturnType<typeof remote>>) {
  const d = await load(undefined);
  const [state, collab, ev] = await Promise.all([
    callRemote<UiState>(r, "GET", "/api/ui"),
    callRemote<Collab>(r, "GET", "/api/collab"),
    callRemote<{ last: number }>(r, "GET", "/api/collab/events?since=0"),
  ]);
  const { changes } = parse(d.text, d.lang);
  const stats = docStats(d.text, {}, d.lang);
  const suggestions = changes.filter(isSuggestion);
  const values = setValues(state);
  const out = {
    file: d.doc,
    lang: d.lang,
    remote: r.url,
    you: collab.me,
    review: { suggestions: suggestions.length, threads: changes.length - suggestions.length },
    config: { ...readConfig(d.text).config, sections: stats.config.sections },
    shared: { owner: collab.owner, people: collab.people, lastEvent: ev.last },
    settings: values,
    inbox: state.inbox,
  };
  if (a.flags.json) return json(out);
  const L: string[] = [];
  const row = (k: string, v: string) => L.push(`${k.padEnd(10)}${v}`);
  row(path.basename(d.doc), `shared from ${r.url}; you are @${collab.me.name} (${collab.me.role})`);
  row("review", `${plural(suggestions.length, "suggestion")}, ${plural(changes.length - suggestions.length, "comment thread")}`);
  const limit = stats.config.limit;
  if (limit) {
    const over = stats.sections.filter((s) => s.over).map((s, k) => `${k + 1}. ${quote(s.title, 30)} over`);
    row("budget", over.length ? over.join("; ") : `every section within ${limit} ${stats.config.unit}`);
  }
  row("shared", collabRow(collab, ev.last));
  if (values.length) row("settings", values.map((x) => `${x.id}=${showValue(x.id, x.value)}`).join("; "));
  console.log(L.join("\n"));
}

export async function cmdContext(a: Args) {
  const rm = remote();
  if (rm) return remoteContext(a, rm);
  const file = docFile(a.pos[1] ?? fail("redline context FILE"));
  const format = formatOf(file);
  const lang = langOf(file);
  const { file: editPath, text } = await readText(file);
  const live = await liveServer();
  const [report, state, inbox, share, events] = await Promise.all([openPage(live), uiState(file, text), readInbox(), readShare(file), readEvents(file)]);
  const lastEvent = events.at(-1)?.seq ?? 0;
  const shared = share
    ? { owner: ownerName(share), host: share.host, people: share.invites.map((i) => ({ name: i.name, kind: i.kind, role: i.role, owner: share.owner === i.id })), lastEvent }
    : null;
  const me = actor(a);
  const person = String(state.settings.author || "human").toLowerCase();
  const { changes } = parse(text, lang);
  const stats = docStats(text, {}, lang);

  const suggestions = changes.filter(isSuggestion);
  const byAuthor: Record<string, number> = {};
  for (const c of suggestions) {
    const who = authorOf(c) ?? "unsigned";
    byAuthor[who] = (byAuthor[who] ?? 0) + 1;
  }
  const threads = changes.filter((c) => !isSuggestion(c));
  // the person spoke last: a comment or a reply under a suggestion waits for an answer
  const waiting = changes
    .filter((c) => {
      const last = [...c.notes].reverse().find((n) => n.text.trim());
      return !!last && (last.author ?? person).toLowerCase() === person;
    })
    .map((c) => ({ id: c.id, line: c.line, kind: c.kind, text: [...c.notes].reverse().find((n) => n.text.trim())!.text }));

  const unit = stats.config.unit;
  const limit = stats.config.limit;
  const sections = stats.sections.map((s, k) => ({ n: k + 1, title: s.title, line: s.line, counted: amount(s.counted, unit), pending: s.pending, over: s.over }));
  const cutoff = Date.now() - 3 * 86400_000;
  const key = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);
  const forHere = (it: InboxItem) => !it.file || key(it.file) === key(file);
  // answered, expired (the default), or dismissed by the person (the default stands too)
  const answered = inbox
    .filter((it) => it.kind === "question" && (it.answer || it.dismissed) && forHere(it))
    .map((it) => ({
      id: it.id,
      text: it.text,
      by: it.by,
      answer: it.answer?.label ?? it.default ?? "",
      byDefault: !it.answer || it.answer.by === "default",
      dismissed: !it.answer,
      at: it.answer?.at ?? it.dismissed!,
    }))
    .filter((x) => Date.parse(x.at) > cutoff)
    .sort((x, y) => Date.parse(y.at) - Date.parse(x.at))
    .slice(0, 5);
  const here = !!report && report.path === file;
  const values = setValues(state);

  const out = {
    file,
    format,
    lang,
    edit: editPath,
    ...(format === "docx" ? { docx: { work: editPath, note: "edit the working copy; the person applies it to the .docx" } } : {}),
    review: { suggestions: suggestions.length, byAuthor, threads: threads.length, waiting },
    config: { ...readConfig(text).config, sections: stats.config.sections },
    budget: limit ? { limit, unit, sections } : null,
    profile: state.profile ? { ...state.profile, ranking: state.detection?.ranking.slice(0, 5) ?? [] } : null,
    page: live?.pages ? { open: true, here, ...(report ? { report } : {}) } : { open: false, server: !!live },
    settings: values,
    budgetPanel: state.budget,
    inbox: { open: state.inbox, answered },
    extensions: state.extensions.map((e) => ({ id: e.id, name: e.name, state: e.state, ...(e.error ? { error: e.error } : {}) })),
    ...(shared ? { shared } : {}),
    ...(lastEvent ? { lastEvent } : {}),
    errors: state.errors,
  };
  if (a.flags.json) return json(out);

  const L: string[] = [];
  const row = (k: string, v: string) => L.push(`${k.padEnd(10)}${v}`);
  row(path.basename(file), `${FORMAT_LABEL[format]}${format === "docx" ? `; edit the working copy ${editPath} (the person applies it to the .docx)` : ""}`);
  const auth = Object.entries(byAuthor).map(([w, n]) => `${w === "unsigned" ? w : `@${w}`} ${n}`).join(", ");
  row("review", `${plural(suggestions.length, "suggestion")}${auth ? ` (${auth})` : ""}, ${plural(threads.length, "comment thread")}`);
  for (const w of waiting.slice(0, 8)) row("", `#${w.id} line ${w.line} waits for a reply: ${quote(w.text, 60)}`);
  if (waiting.length > 8) row("", `and ${waiting.length - 8} more (redline list)`);
  const c = out.config;
  const cfg = [limit ? `limit=${limit}` : null, unit !== "chars" ? `unit=${unit}` : null, `sections=${c.sections}`, c.compact !== "off" ? `compact=${c.compact}` : null, c.profile ? `profile=${c.profile}` : null].filter(Boolean);
  row("config", `${cfg.join(" ")}  (redline config FILE KEY=VALUE)`);
  if (limit) {
    const over = sections.filter((s) => s.over);
    row("budget", over.length ? over.map((s) => `${s.n}. ${quote(s.title, 30)} ${s.counted}/${limit} over`).join("; ") : `every section within ${limit} ${unit}`);
  }
  if (state.profile) row("profile", `${state.profile.label} (${state.profile.id}): ${state.profile.how}${state.profile.reasons.length ? `, ${state.profile.reasons.join("; ")}` : ""}`);
  if (!live?.pages) row("page", "not open");
  else if (!here) row("page", `open on ${report?.path ?? "no file"}`);
  else {
    const r = report!;
    row("page", `open here: ${showValue("view", r.view)} view, ${r.docMode}, ${r.mode}; right panel ${r.panels.right ? r.panels.rightTab : "closed"}; ${r.theme} theme (${ago(r.at)})`);
  }
  if (values.length) row("settings", values.map((x) => `${x.id}=${showValue(x.id, x.value)} (${provenance(x, me)})`).join("; "));
  row("", `budget tab ${state.budget ? "shown" : "hidden"}`);
  for (const it of state.inbox) row("inbox", `${it.kind} ${it.id} by @${it.by}: ${quote(it.text, 60)}${it.kind === "question" ? ` (default ${it.default}, until ${it.expires?.slice(0, 16).replace("T", " ")})` : ""}`);
  for (const x of answered) row("answered", `${x.id} ${quote(x.text, 40)} -> ${x.answer}${x.dismissed ? " (dismissed: the default stands)" : x.byDefault ? " (no answer: the default)" : ""}, ${ago(x.at)}`);
  for (const e of out.extensions) row("extension", `${e.id} ${e.state}${e.error ? `: ${e.error}` : ""}`);
  if (shared) row("shared", collabRow(shared, lastEvent));
  for (const e of state.errors) row("error", e);
  console.log(L.join("\n"));
}

// ---------------------------------------------------------------- hints and questions

function fileFlag(a: Args): string | null {
  const f = flag(a, "file");
  return f ? docFile(f) : null;
}

function parseTtl(s: string | undefined): number | undefined {
  if (!s) return undefined;
  const m = /^(\d+(?:\.\d+)?)\s*(s|m|min|h|d)?$/i.exec(s.trim());
  if (!m) fail("--ttl is a duration: 90s, 30m, 2h, 1d");
  const n = Number(m[1]);
  const unit = (m[2] ?? "m").toLowerCase();
  return n * (unit === "s" ? 1000 : unit === "h" ? 3600_000 : unit === "d" ? 86400_000 : 60_000);
}

export async function cmdHint(a: Args) {
  const text = a.pos.slice(1).join(" ").trim();
  if (!text) fail('redline hint TEXT [--action LABEL=COMMAND] [--file FILE]');
  const actions = (a.lists.action ?? []).map((x) => {
    const eq = x.indexOf("=");
    if (eq < 1) fail(`--action is LABEL=COMMAND, got ${x}`);
    return { label: x.slice(0, eq).trim(), command: x.slice(eq + 1).trim() };
  });
  const rm = remote();
  if (rm) {
    const item = await callRemote<InboxItem>(rm, "POST", "/api/ui/hint", { text, by: actor(a), actions });
    return console.log(`hint ${item.id} sent`);
  }
  const r = await addHint({ text, by: actor(a), file: fileFlag(a), actions });
  if (!r.ok) fail(r.error);
  const live = await liveServer();
  console.log(`hint ${r.item.id} ${live?.pages ? "is in the page" : "shows when the page opens"}`);
}

export async function cmdAsk(a: Args) {
  const text = a.pos.slice(1).join(" ").trim();
  if (!text) fail("redline ask QUESTION --choice LABEL[=COMMAND]... [--default LABEL] [--file FILE]");
  const choices = (a.lists.choice ?? []).map((x) => {
    const eq = x.indexOf("=");
    return eq < 0 ? { label: x.trim() } : { label: x.slice(0, eq).trim(), command: x.slice(eq + 1).trim() };
  });
  const rm = remote();
  const q = { text, by: actor(a), choices, default: flag(a, "default"), ttlMs: parseTtl(flag(a, "ttl")) };
  let item: InboxItem;
  if (rm) item = await callRemote<InboxItem>(rm, "POST", "/api/ui/ask", q);
  else {
    const r = await addQuestion({ ...q, file: fileFlag(a) });
    if (!r.ok) fail(r.error);
    item = r.item;
  }
  const until = new Date(item.expires!);
  console.log(
    `question ${item.id}: unanswered by ${until.toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}, "${item.default}" stands; \`redline context FILE\` shows the answer`,
  );
}

// ---------------------------------------------------------------- redline config

export async function cmdConfig(a: Args) {
  const d = await load(a.pos[1]);
  const { doc: file, text } = d;
  const set = pairs(a.pos.slice(2), "config");
  if (!Object.keys(set).length) {
    const { config, range } = readConfig(text);
    const parts = Object.entries(config).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => `${k}=${v as UiValue}`);
    return console.log(`${parts.join(" ")}${range ? "" : "  (no settings comment: these are the defaults)"}`);
  }
  const r = updateConfig(text, formatOf(file), set);
  if (!r.ok) fail(r.error);
  await save(d, r.text, { by: actor(a), reason: "settings" });
  const { range } = readConfig(r.text);
  console.log(range ? r.text.slice(range[0], range[1]).trim() : "settings comment removed");
}
