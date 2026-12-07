/**
 * The page's setup as the server sends it (`GET /api/ui`) and the CLI reads it: shared types
 * only, so the page, the server and the CLI agree on one shape.
 */
import type { Detection, Profile, Tip } from "./profiles.js";
import type { PageSettings, Resolved, UiCommand, UiSetting } from "./ui.js";

export interface InboxItem {
  id: string;
  kind: "hint" | "question";
  text: string;
  by: string;
  at: string;
  /** Shown only while this file is open. */
  file?: string;
  /** A hint's buttons. */
  actions?: { label: string; command: string }[];
  /** A question's answers; a choice without a command only tells the agent. */
  choices?: { label: string; command?: string }[];
  default?: string;
  expires?: string;
  answer?: { label: string; at: string; by: string };
  dismissed?: string;
}

export interface UiExtension {
  id: string;
  name: string;
  version: string;
  description: string;
  main: string;
  style?: string;
  dir: string;
  hash: string;
  /** on: runs in the page; new or changed: waits for the person; off: turned off. */
  state: "on" | "new" | "changed" | "off";
  error?: string;
  /** An agent asked the person to turn it on (`redline ext enable`); only the person can. */
  requested?: { by: string; at: string };
}

export interface PageReport {
  at: string;
  path: string | null;
  profile: string | null;
  view: string;
  panels: { left: boolean; right: boolean; leftTab: string; rightTab: string; budget: boolean };
  theme: string;
  mode: string;
  docMode: string;
  [k: string]: unknown;
}

export interface UiState {
  schema: { settings: readonly UiSetting[]; commands: readonly UiCommand[] };
  values: Record<string, Resolved>;
  settings: PageSettings;
  profiles: { id: string; label: string; description?: string; source?: string }[];
  profile: { id: string; label: string; how: "chosen" | "file" | "detected"; reasons: string[]; by?: string; panels?: Profile["panels"] } | null;
  detection: Detection | null;
  budget: boolean;
  tips: Tip[];
  css: string;
  extensions: UiExtension[];
  inbox: InboxItem[];
  errors: string[];
}
