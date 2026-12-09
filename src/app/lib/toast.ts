import { useSyncExternalStore } from "react";

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: number;
  tone: "info" | "agent" | "success" | "warn" | "error";
  title: string;
  body?: string;
  actions?: ToastAction[];
  /** ms; 0 keeps it until dismissed. */
  timeout?: number;
  /** A toast with the same key updates the one on screen in place (same spot, timer restarted). */
  key?: string;
  /** Whose news it is: the toast shows their avatar (an agent's mark, a person's initial). */
  who?: string;
}

let toasts: Toast[] = [];
let next = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const timers = new Map<number, ReturnType<typeof setTimeout>>();

export function toast(t: Omit<Toast, "id">): number {
  const same = t.key ? toasts.find((o) => o.key === t.key) : undefined;
  const id = same?.id ?? next++;
  toasts = same ? toasts.map((o) => (o.id === id ? { ...t, id } : o)) : [...toasts.slice(-3), { ...t, id }];
  emit();
  clearTimeout(timers.get(id));
  const ms = t.timeout ?? 4500;
  if (ms) timers.set(id, setTimeout(() => dismiss(id), ms));
  return id;
}

/** The keyed toast on screen, if any. */
export function keyed(key: string): Toast | undefined {
  return toasts.find((t) => t.key === key);
}

export function dismiss(id: number): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

/** The toasts on screen, oldest first. */
export function currentToasts(): readonly Toast[] {
  return toasts;
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => toasts,
  );
}
