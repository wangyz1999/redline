/**
 * The page's settings: who "you" are in comment threads, the theme, the reading typography
 * and the layout of the panels. They live on disk under ~/.redline/ui (server/ui.ts), so an
 * agent can change them too (`redline ui set`); the page reads them resolved for the open
 * file, writes the person's changes back, and follows changes made elsewhere live.
 * localStorage only caches the last values for the first paint.
 *
 * A change an agent makes shows a toast naming it, with Undo.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  PAGE_DEFAULTS,
  UI_SETTINGS,
  settingOfField,
  showValue,
  uiSetting,
  type PageSettings,
  type Resolved,
  type UiScope,
  type UiState,
  type UiValue,
} from "../../core/index.ts";
import { toast } from "./toast.ts";

export type Settings = PageSettings;
export type Theme = Settings["theme"];
export type Mode = Settings["mode"];
export type View = Settings["view"];
export type DocMode = Settings["docMode"];
export type LeftTab = Settings["leftTab"];
export type RightTab = Settings["rightTab"];

export interface FontOption {
  id: string;
  label: string;
  family: string;
  kind: "serif" | "sans" | "mono";
}

export const READING_FONTS: FontOption[] = [
  { id: "source-serif-4", label: "Source Serif 4", family: "'Source Serif 4 Variable', Georgia, serif", kind: "serif" },
  { id: "literata", label: "Literata", family: "'Literata Variable', Georgia, serif", kind: "serif" },
  { id: "newsreader", label: "Newsreader", family: "'Newsreader Variable', Georgia, serif", kind: "serif" },
  { id: "lora", label: "Lora", family: "'Lora Variable', Georgia, serif", kind: "serif" },
  { id: "eb-garamond", label: "EB Garamond", family: "'EB Garamond Variable', Garamond, serif", kind: "serif" },
  { id: "crimson-pro", label: "Crimson Pro", family: "'Crimson Pro Variable', Georgia, serif", kind: "serif" },
  { id: "fraunces", label: "Fraunces", family: "'Fraunces Variable', Georgia, serif", kind: "serif" },
  { id: "inter", label: "Inter", family: "'Inter Variable', system-ui, sans-serif", kind: "sans" },
  { id: "ibm-plex-sans", label: "IBM Plex Sans", family: "'IBM Plex Sans Variable', system-ui, sans-serif", kind: "sans" },
  {
    id: "atkinson",
    label: "Atkinson Hyperlegible Next",
    family: "'Atkinson Hyperlegible Next Variable', system-ui, sans-serif",
    kind: "sans",
  },
  { id: "geist", label: "Geist", family: "'Geist Variable', system-ui, sans-serif", kind: "sans" },
];

export const EDITOR_FONTS: FontOption[] = [
  { id: "jetbrains-mono", label: "JetBrains Mono", family: "'JetBrains Mono Variable', ui-monospace, monospace", kind: "mono" },
  { id: "system-mono", label: "System monospace", family: "ui-monospace, 'Cascadia Code', Consolas, monospace", kind: "mono" },
  { id: "inter", label: "Inter", family: "'Inter Variable', system-ui, sans-serif", kind: "sans" },
  { id: "source-serif-4", label: "Source Serif 4", family: "'Source Serif 4 Variable', Georgia, serif", kind: "serif" },
];

export const DEFAULTS: Settings = PAGE_DEFAULTS;

const KEY = "redline.settings";
const MIGRATED = "redline.settings.server";

function load(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { ...DEFAULTS, ...(raw && typeof raw === "object" ? raw : {}) };
  } catch {
    return { ...DEFAULTS };
  }
}

function cache() {
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // storage may be unavailable (private mode); the page still works for this session
  }
}

let current = load();
let ui: UiState | null = null;
let uiPath: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function getSettings(): Settings {
  return current;
}

export function getUi(): UiState | null {
  return ui;
}

// ---------------------------------------------------------------- writing

interface Pending {
  value: UiValue;
  by: string;
  force: boolean;
  /** The file open when it changed: a per-file value belongs to it. */
  path: string | null;
}

/** Changes made here and not yet written, by setting id: they win over what the server last said. */
const pending = new Map<string, Pending>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

async function patch(body: { path: string | null; scope?: UiScope | "auto"; set?: Record<string, UiValue>; unset?: string[]; by: string; force?: boolean }) {
  const res = await fetch("/api/ui", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText);
}

async function flush() {
  flushTimer = null;
  const batch = [...pending.entries()];
  const groups = new Map<string, Pending & { set: Record<string, UiValue> }>();
  for (const [id, p] of batch) {
    const k = `${p.by}|${p.force}|${p.path}`;
    if (!groups.has(k)) groups.set(k, { ...p, set: {} });
    groups.get(k)!.set[id] = p.value;
  }
  for (const g of groups.values()) {
    try {
      await patch({ path: g.path, scope: "auto", set: g.set, by: g.by, force: g.force });
    } catch (err) {
      console.warn("redline: could not save settings", err);
    }
  }
  // what changed again meanwhile stays for the next write
  for (const [id, p] of batch) if (pending.get(id) === p) pending.delete(id);
}

/**
 * Change settings. The person's changes are the default; `by` attributes a change to an agent
 * (a command it ran), shown with a toast like its other changes.
 */
export function setSettings(patchIn: Partial<Settings>, opts: { by?: string; force?: boolean } = {}): void {
  const next = { ...current, ...patchIn };
  const changed = (Object.keys(patchIn) as (keyof Settings)[]).filter((k) => current[k] !== next[k]);
  if (!changed.length) return;
  current = next;
  cache();
  emit();
  for (const field of changed) {
    const s = settingOfField(field);
    if (s) pending.set(s.id, { value: next[field] as UiValue, by: opts.by ?? "user", force: !!opts.force, path: uiPath });
  }
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => void flush(), 220);
}

// ---------------------------------------------------------------- reading

let loadSeq = 0;
/** The file the last load asked for (it may still be on its way). */
let wanted: string | null = null;
/** `id|at` of agent changes already announced. */
const seen = new Set<string>();

/** Bring the values in from before the page kept them on disk (once). */
async function migrate(state: UiState): Promise<boolean> {
  try {
    if (localStorage.getItem(MIGRATED)) return false;
    localStorage.setItem(MIGRATED, "1");
  } catch {
    return false;
  }
  if (UI_SETTINGS.some((s) => state.values[s.id]?.source === "global")) return false;
  const old = load();
  const set: Record<string, UiValue> = {};
  for (const s of UI_SETTINGS) if (old[s.field] !== DEFAULTS[s.field] && s.scope === "global") set[s.id] = old[s.field] as UiValue;
  if (!Object.keys(set).length) return false;
  await patch({ path: null, scope: "global", set, by: "user" }).catch(() => undefined);
  return true;
}

/** Read the setup for the open file (`fresh`: pick the profile again, as when a file opens). */
export async function loadUi(path: string | null, fresh = false): Promise<void> {
  const seq = ++loadSeq;
  wanted = path;
  const q = path ? `?path=${encodeURIComponent(path)}${fresh ? "&fresh=1" : ""}` : "";
  let next: UiState | null = await fetch(`/api/ui${q}`)
    .then((r) => (r.ok ? (r.json() as Promise<UiState>) : null))
    .catch(() => null);
  if (!next || seq !== loadSeq) return;
  if (!ui && (await migrate(next))) {
    next = await fetch(`/api/ui${q}`)
      .then((r) => (r.ok ? (r.json() as Promise<UiState>) : null))
      .catch(() => null);
    if (!next || seq !== loadSeq) return;
  }
  const prev = uiPath === path ? ui : null;
  if (!prev) for (const [id, r] of Object.entries(next.values)) if (r.at) seen.add(`${id}|${r.at}`);
  ui = next;
  uiPath = path;
  const s = { ...next.settings } as Record<string, UiValue>;
  for (const [id, p] of pending) {
    const def = uiSetting(id);
    if (def && (p.path === path || def.scope === "global")) s[def.field] = p.value;
  }
  current = s as unknown as Settings;
  cache();
  emit();
  if (prev) announce(prev, next, path);
}

// ---------------------------------------------------------------- what agents change

interface AgentChange {
  id: string;
  from: Resolved;
  to: Resolved;
}

const label = (id: string) => uiSetting(id)?.label ?? id;

/** The panels, said as a person would: "closed the left panel", not "Left panel to off". */
const PANELS: Record<string, string> = { "panel.left.open": "left", "panel.right.open": "right" };

/** A value as a person reads it: a font by its name, not its id. */
function say(id: string, value: UiValue): string {
  const fonts = id === "reading.font" ? READING_FONTS : id === "editor.font" ? EDITOR_FONTS : null;
  return fonts?.find((f) => f.id === value)?.label ?? showValue(id, value);
}

function announce(prev: UiState, next: UiState, path: string | null) {
  const byAgent = new Map<string, AgentChange[]>();
  for (const s of UI_SETTINGS) {
    const from = prev.values[s.id];
    const to = next.values[s.id];
    if (!from || !to || from.value === to.value || !to.by || to.by === "user") continue;
    const key = `${s.id}|${to.at}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!byAgent.has(to.by)) byAgent.set(to.by, []);
    byAgent.get(to.by)!.push({ id: s.id, from, to });
  }
  const p = next.profile;
  const profileBy = p && p.how === "chosen" && p.by && p.by !== "user" && prev.profile?.id !== p.id ? p.by : null;
  const prevChoice = prev.profile?.how === "chosen" ? prev.profile.id : null;
  if (profileBy && !byAgent.has(profileBy)) byAgent.set(profileBy, []);
  for (const [by, changes] of byAgent) {
    const toggles = changes.filter((c) => PANELS[c.id]);
    const parts = changes.filter((c) => !PANELS[c.id]).map((c) => `${label(c.id)} to ${say(c.id, c.to.value)}`);
    if (by === profileBy) parts.unshift(`the profile to ${p!.label}`);
    const did = parts.length ? [`changed ${parts.join(", ")}`] : [];
    for (const open of [false, true]) {
      const sides = toggles.filter((c) => !!c.to.value === open).map((c) => PANELS[c.id]);
      if (sides.length) did.push(`${open ? "opened" : "closed"} ${sides.length > 1 ? "both panels" : `the ${sides[0]} panel`}`);
    }
    toast({
      tone: "agent",
      who: by,
      title: `@${by} ${did.join(" and ")}`,
      actions: [{ label: "Undo", run: () => void undo(changes, by === profileBy ? { to: prevChoice } : null, path) }],
      timeout: 9000,
    });
  }
}

const RANK: Record<Resolved["source"], number> = { default: 0, profile: 1, global: 2, file: 3, session: 4 };

/** Put back what an agent changed; the result counts as the person's choice. */
async function undo(changes: AgentChange[], profile: { to: string | null } | null, path: string | null) {
  try {
    for (const scope of ["global", "file", "session"] as const) {
      const set: Record<string, UiValue> = {};
      for (const c of changes) {
        // the old value goes back where the agent wrote, as the person's: it does not come back on its own
        const where = RANK[c.to.source] > RANK[c.from.source] ? c.to.source : c.from.source;
        if (where === scope) set[c.id] = c.from.value;
      }
      if (Object.keys(set).length) await patch({ path, scope, set, by: "user" });
    }
    if (profile && path) await chooseProfile(path, profile.to);
  } catch (err) {
    toast({ tone: "error", title: "Could not undo", body: String((err as Error).message ?? err) });
  }
}

/** Choose the file's profile (null: automatic). */
export async function chooseProfile(path: string, id: string | null, by = "user"): Promise<void> {
  const res = await fetch("/api/ui/profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, id, by, force: by !== "user" }) });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText);
  await loadUi(path);
}

// ---------------------------------------------------------------- live

export interface RunEvent {
  command: string;
  arg?: string;
  by: string;
}

const runListeners = new Set<(e: RunEvent) => void>();
let es: EventSource | null = null;
let reloadTimer: ReturnType<typeof setTimeout> | null = null;

/** Follow changes to the setup made elsewhere (the CLI, a hand edit) and commands agents run. */
export function connectUi(): () => void {
  if (es) return () => undefined;
  es = new EventSource("/api/ui/events");
  const reload = () => {
    if (reloadTimer) clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => void loadUi(wanted), 30);
  };
  es.addEventListener("ui", reload);
  es.addEventListener("open", reload);
  es.addEventListener("run", (e) => {
    try {
      const data = JSON.parse((e as MessageEvent).data) as RunEvent;
      runListeners.forEach((l) => l(data));
    } catch {
      // ignore a malformed event
    }
  });
  return () => {
    es?.close();
    es = null;
  };
}

export function onRun(fn: (e: RunEvent) => void): () => void {
  runListeners.add(fn);
  return () => runListeners.delete(fn);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const s = useSyncExternalStore(subscribe, getSettings);
  return [s, useCallback((p: Partial<Settings>) => setSettings(p), [])];
}

export function useUi(): UiState | null {
  return useSyncExternalStore(subscribe, getUi);
}

export function fontFamily(list: FontOption[], id: string): string {
  return (list.find((f) => f.id === id) ?? list[0]).family;
}

/** Resolve "system" to the scheme the OS prefers. */
export function useResolvedTheme(theme: Theme): "light" | "dark" {
  const dark = useSyncExternalStore(
    (l) => {
      const mq = matchMedia("(prefers-color-scheme: dark)");
      mq.addEventListener("change", l);
      return () => mq.removeEventListener("change", l);
    },
    () => matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const resolved = theme === "system" ? (dark ? "dark" : "light") : theme;
  useEffect(() => {
    document.documentElement.dataset.theme = resolved;
  }, [resolved]);
  return resolved;
}

/** Per-file UI state (collapsed sections) kept apart from the settings. */
export function loadFileState<T>(kind: string, path: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`redline.${kind}:${path.toLowerCase()}`);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function saveFileState(kind: string, path: string, value: unknown): void {
  try {
    localStorage.setItem(`redline.${kind}:${path.toLowerCase()}`, JSON.stringify(value));
  } catch {
    // ignore
  }
}
