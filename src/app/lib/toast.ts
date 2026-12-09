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
  /** A toast with the same key replaces the one before it instead of stacking. */
  key?: string;
}

let toasts: Toast[] = [];
let next = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function toast(t: Omit<Toast, "id">): number {
  const id = next++;
  const rest = t.key ? toasts.filter((o) => o.key !== t.key) : toasts;
  toasts = [...rest.slice(-3), { ...t, id }];
  emit();
  const ms = t.timeout ?? 4500;
  if (ms) setTimeout(() => dismiss(id), ms);
  return id;
}

export function dismiss(id: number): void {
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
