/**
 * The page's commands by id: what the command palette lists, what a hint's or a question's
 * button runs, and what `redline ui run` asks an open page to do. The ids and labels come
 * from the registry in core/ui.ts; the page supplies what each one does (App registers
 * them), and extensions add their own under `ext.<extension>.<command>`.
 */
import { useSyncExternalStore } from "react";
import { UI_COMMANDS, parseAction, uiSetting, type UiCommand, type UiValue } from "../../core/index.ts";
import { chooseProfile, setSettings, type Settings } from "./settings.ts";

/** Every command of the registry; App must give each one a handler (checked by the type and a test). */
export const PAGE_COMMANDS = [
  "palette",
  "settings.open",
  "help.open",
  "export.open",
  "share.open",
  "files.open",
  "doc.save",
  "pdf.compile",
  "docx.apply",
  "docx.export",
  "panel.left.toggle",
  "panel.right.toggle",
  "budget.show",
  "review.show",
  "outline.collapse",
  "outline.expand",
  "markup.toggle",
  "review.next",
  "review.prev",
  "review.acceptAll",
  "review.rejectAll",
  "goto.line",
  "goto.section",
  "goto.change",
  "open",
] as const;

export type PageCommandId = (typeof PAGE_COMMANDS)[number];

/** `by`: who runs it, `user` for the person. */
export type Handler = (arg: string | undefined, by: string) => void | Promise<void>;

let page: Partial<Record<string, Handler>> = {};
const extra = new Map<string, { cmd: UiCommand; run: Handler }>();
let list: UiCommand[] = [...UI_COMMANDS];
const listeners = new Set<() => void>();
const changed = () => {
  list = [...UI_COMMANDS, ...[...extra.values()].map((e) => e.cmd)];
  listeners.forEach((l) => l());
};

export function registerPageCommands(map: Record<PageCommandId, Handler>): () => void {
  page = map;
  return () => {
    if (page === map) page = {};
  };
}

/** A command of an extension; returns how to take it away. */
export function registerExtraCommand(cmd: UiCommand, run: Handler): () => void {
  extra.set(cmd.id, { cmd, run });
  changed();
  return () => {
    if (extra.get(cmd.id)?.run === run) {
      extra.delete(cmd.id);
      changed();
    }
  };
}

export function commandList(): UiCommand[] {
  return list;
}

export function useCommands(): UiCommand[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    commandList,
  );
}

/** Run a command; false when no such command is here. */
export async function runCommand(id: string, arg: string | undefined, by = "user"): Promise<boolean> {
  const run = page[id] ?? extra.get(id)?.run;
  if (!run) return false;
  await run(arg, by);
  return true;
}

/** Settings by id as the page's fields. */
export function settingsPatch(values: Record<string, UiValue>): Partial<Settings> {
  const out: Record<string, UiValue> = {};
  for (const [id, v] of Object.entries(values)) {
    const s = uiSetting(id);
    if (s) out[s.field] = v;
  }
  return out as Partial<Settings>;
}

/**
 * Run an action from a hint or a question: `set KEY=VALUE...`, `profile NAME` or a command.
 * Whoever presses the button runs it (the person, usually).
 */
export async function runAction(src: string, by: string, path: string | null): Promise<void> {
  const r = parseAction(src);
  if (!r.ok) throw new Error(r.error);
  const a = r.action;
  if (a.kind === "set") setSettings(settingsPatch(a.values), { by, force: by !== "user" });
  else if (a.kind === "profile") {
    if (!path) throw new Error("no file is open");
    await chooseProfile(path, a.id === "auto" ? null : a.id, by);
  } else if (!(await runCommand(a.command, a.arg, by))) throw new Error(`no command ${a.command} in this page`);
}
