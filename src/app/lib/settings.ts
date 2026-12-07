/**
 * Preferences of this browser, kept in localStorage: who "you" are in comment threads,
 * the theme, the reading typography and the layout of the panels.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";

export type Theme = "light" | "dark" | "system";
export type Mode = "editing" | "suggesting";
export type View = "document" | "split" | "markdown" | "pdf";
export type DocMode = "markup" | "final" | "original";
export type LeftTab = "outline" | "files" | "history";
export type RightTab = "review" | "budget";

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

export interface Settings {
  author: string;
  theme: Theme;
  readingFont: string;
  fontSize: number;
  lineHeight: number;
  measure: number;
  editorFont: string;
  editorFontSize: number;
  mode: Mode;
  view: View;
  docMode: DocMode;
  leftOpen: boolean;
  rightOpen: boolean;
  leftTab: LeftTab;
  rightTab: RightTab;
  split: number;
}

export const DEFAULTS: Settings = {
  author: "human",
  theme: "system",
  readingFont: "source-serif-4",
  fontSize: 18,
  lineHeight: 1.7,
  measure: 70,
  editorFont: "jetbrains-mono",
  editorFontSize: 13.5,
  mode: "editing",
  view: "document",
  docMode: "markup",
  leftOpen: true,
  rightOpen: true,
  leftTab: "outline",
  rightTab: "review",
  split: 0.5,
};

const KEY = "redline.settings";

function load(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { ...DEFAULTS, ...(raw && typeof raw === "object" ? raw : {}) };
  } catch {
    return { ...DEFAULTS };
  }
}

let current = load();
const listeners = new Set<() => void>();

export function getSettings(): Settings {
  return current;
}

export function setSettings(patch: Partial<Settings>): void {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // storage may be unavailable (private mode); the page still works for this session
  }
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const s = useSyncExternalStore(subscribe, getSettings);
  return [s, useCallback(setSettings, [])];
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
