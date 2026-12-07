/**
 * Extensions in the page: JavaScript under ~/.redline/extensions/<id>, loaded only once the
 * person turned it on (for exactly the files they agreed to: a change turns it off again on
 * the server). `activate(redline)` gets the API below (`redline ext docs` prints it); anything
 * it throws turns the extension off and says so.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { cleanText, docStats, formatOf, langOf, parse, uiSetting, type UiExtension, type UiValue } from "../../core/index.ts";
import { controller } from "../state/controller.ts";
import { registerExtraCommand } from "./commands.ts";
import { getSettings } from "./settings.ts";
import { toast } from "./toast.ts";

export const EXT_API_VERSION = "1";

type Cleanup = void | (() => void);

export interface ExtPanel {
  key: string;
  ext: string;
  title: string;
  side: "left" | "right";
  render: (el: HTMLElement) => Cleanup;
}

export interface ExtStatus {
  key: string;
  ext: string;
  render: (el: HTMLElement) => Cleanup;
}

let panels: ExtPanel[] = [];
let statuses: ExtStatus[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useExtPanels = () => useSyncExternalStore(subscribe, () => panels);
export const useExtStatuses = () => useSyncExternalStore(subscribe, () => statuses);

interface Loaded {
  hash: string;
  cleanups: (() => void)[];
  failed: boolean;
}

const loaded = new Map<string, Loaded>();
/** `id|hash` that failed here: not loaded again until its files change. */
const failed = new Set<string>();

/** Events extensions listen to. */
type ExtEvent = "change" | "open" | "select";
const handlers: Record<ExtEvent, Set<() => void>> = { change: new Set(), open: new Set(), select: new Set() };
let lastText = controller.getSnapshot().text;
let lastPath = controller.getSnapshot().path;
let lastActive = controller.getSnapshot().active;
let changeTimer: ReturnType<typeof setTimeout> | null = null;
controller.subscribe(() => {
  const s = controller.getSnapshot();
  if (s.path !== lastPath) {
    lastPath = s.path;
    lastText = s.text;
    handlers.open.forEach((f) => f());
  } else if (s.text !== lastText) {
    lastText = s.text;
    if (changeTimer) clearTimeout(changeTimer);
    changeTimer = setTimeout(() => handlers.change.forEach((f) => f()), 150);
  }
  if (s.active !== lastActive) {
    lastActive = s.active;
    handlers.select.forEach((f) => f());
  }
});

function fail(id: string, err: unknown) {
  const l = loaded.get(id);
  if (!l || l.failed) return;
  l.failed = true;
  failed.add(`${id}|${l.hash}`);
  const message = err instanceof Error ? err.message : String(err);
  console.error(`redline extension ${id}:`, err);
  unload(id);
  void fetch("/api/ext/disable", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, error: message }) });
  toast({ tone: "error", title: `Extension ${id} stopped`, body: message, timeout: 9000 });
}

/** Call an extension's function, turning the extension off when it throws. */
function guard<A extends unknown[], R>(id: string, fn: (...a: A) => R): (...a: A) => R | undefined {
  return (...a: A) => {
    try {
      const r = fn(...a);
      if (r instanceof Promise) r.catch((e) => fail(id, e));
      return r;
    } catch (e) {
      fail(id, e);
      return undefined;
    }
  };
}

const cleanKey = (s: string) => {
  if (typeof s !== "string" || !/^[\w-]{1,40}$/.test(s)) throw new Error(`ids are letters, digits, - and _ (got ${String(s)})`);
  return s;
};

function apiFor(ext: UiExtension, l: Loaded) {
  const own = (cleanup: () => void) => {
    l.cleanups.push(cleanup);
    return cleanup;
  };
  const snap = () => controller.getSnapshot();
  const lang = () => langOf(snap().path);
  return Object.freeze({
    version: EXT_API_VERSION,
    id: ext.id,
    doc: Object.freeze({
      get path() {
        return snap().path;
      },
      get format() {
        return formatOf(snap().path);
      },
      text: () => snap().text,
      parse: () => parse(snap().text, lang()),
      stats: () => docStats(snap().text, {}, lang()),
      clean: () => cleanText(snap().text, lang()),
      selection: () => {
        const r = controller.docView.state.selection.main;
        return { from: r.from, to: r.to };
      },
    }),
    on(event: ExtEvent, fn: () => void) {
      if (!handlers[event]) throw new Error(`no event ${event}: change, open or select`);
      const f = guard(ext.id, fn);
      handlers[event].add(f);
      return own(() => handlers[event].delete(f));
    },
    panels: Object.freeze({
      register(p: { id: string; title: string; side?: "left" | "right"; render: (el: HTMLElement) => Cleanup }) {
        if (typeof p?.render !== "function") throw new Error("a panel needs render(el)");
        const panel: ExtPanel = { key: `${ext.id}.${cleanKey(p.id)}`, ext: ext.id, title: String(p.title ?? p.id).slice(0, 24), side: p.side === "left" ? "left" : "right", render: guard(ext.id, p.render) as ExtPanel["render"] };
        panels = [...panels.filter((x) => x.key !== panel.key), panel];
        emit();
        return own(() => {
          panels = panels.filter((x) => x !== panel);
          emit();
        });
      },
    }),
    commands: Object.freeze({
      register(c: { id: string; label: string; description?: string; run: (arg?: string) => unknown }) {
        if (typeof c?.run !== "function") throw new Error("a command needs run()");
        const id = `ext.${ext.id}.${cleanKey(c.id)}`;
        const run = guard(ext.id, c.run);
        return own(registerExtraCommand({ id, label: String(c.label ?? c.id), group: "Page", description: String(c.description ?? `${ext.name}: ${c.label ?? c.id}`) }, (arg) => void run(arg)));
      },
    }),
    status: Object.freeze({
      register(s: { id: string; render: (el: HTMLElement) => Cleanup }) {
        if (typeof s?.render !== "function") throw new Error("a status item needs render(el)");
        const item: ExtStatus = { key: `${ext.id}.${cleanKey(s.id)}`, ext: ext.id, render: guard(ext.id, s.render) as ExtStatus["render"] };
        statuses = [...statuses.filter((x) => x.key !== item.key), item];
        emit();
        return own(() => {
          statuses = statuses.filter((x) => x !== item);
          emit();
        });
      },
    }),
    /** Replace [from, to) as a suggestion signed by the extension, whatever the mode. */
    edit(from: number, to: number, text: string) {
      const n = snap().text.length;
      if (!(Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to >= from && to <= n)) throw new Error(`edit(from, to, text): 0 <= from <= to <= ${n}`);
      controller.suggestAs(from, to, String(text), ext.id);
    },
    toast(text: string) {
      toast({ tone: "info", title: String(text).slice(0, 200), body: ext.name });
    },
    setting(id: string): UiValue | undefined {
      const s = uiSetting(id);
      return s ? (getSettings()[s.field] as UiValue) : undefined;
    },
  });
}

function unload(id: string) {
  const l = loaded.get(id);
  if (!l) return;
  for (const c of l.cleanups.splice(0).reverse()) {
    try {
      c();
    } catch (e) {
      console.error(`redline extension ${id}: cleanup`, e);
    }
  }
  document.querySelectorAll(`link[data-ext="${CSS.escape(id)}"]`).forEach((n) => n.remove());
  loaded.delete(id);
}

async function load(ext: UiExtension) {
  const l: Loaded = { hash: ext.hash, cleanups: [], failed: false };
  loaded.set(ext.id, l);
  const base = `/api/ext/${encodeURIComponent(ext.id)}/`;
  try {
    if (ext.style) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = `${base}${ext.style}?h=${ext.hash}`;
      link.dataset.ext = ext.id;
      document.head.append(link);
    }
    const mod = (await import(/* @vite-ignore */ `${base}${ext.main}?h=${ext.hash}`)) as { activate?: (api: unknown) => unknown; deactivate?: () => void };
    if (loaded.get(ext.id) !== l) return;
    if (typeof mod.activate !== "function") throw new Error(`${ext.main} exports no activate(redline)`);
    const ret = await mod.activate(apiFor(ext, l));
    if (typeof ret === "function") l.cleanups.unshift(ret as () => void);
    if (typeof mod.deactivate === "function") l.cleanups.unshift(mod.deactivate);
  } catch (e) {
    fail(ext.id, e);
  }
}

/** Load the extensions that are on, and unload the rest. */
export function syncExtensions(list: UiExtension[]) {
  const on = new Map(list.filter((e) => e.state === "on").map((e) => [e.id, e]));
  for (const [id, l] of loaded) if (on.get(id)?.hash !== l.hash) unload(id);
  for (const [id, e] of on) if (!loaded.has(id) && !failed.has(`${id}|${e.hash}`)) void load(e);
}

/** Where an extension draws: a panel or a status item. */
export function useExtMount(render: (el: HTMLElement) => Cleanup) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const cleanup = render(el);
    return () => {
      if (typeof cleanup === "function") {
        try {
          cleanup();
        } catch (e) {
          console.error(e);
        }
      }
      el.replaceChildren();
    };
  }, [render]);
  return ref;
}
