/**
 * The page's settings and commands, in one registry shared by the page, the server and the
 * CLI. The Settings dialog, the command palette, `redline ui schema` and `redline ui
 * set|run` are all built from it, so whatever a person can change in the page an agent
 * can change from its terminal, under the same id.
 *
 * Values come in layers, later ones winning:
 *
 *   default     the registry's default
 *   profile     the setup picked for the file (core/profiles.ts)
 *   global      ~/.redline/ui/settings.json, the person's preferences
 *   file        ~/.redline/ui/files/<key>.json, this file only
 *
 * Each stored value remembers who set it (`user`, or an agent's name) so an agent can tell
 * the person's own choices from its own and leave the former alone.
 */

export type UiValue = string | number | boolean;
/** Where a value is stored: for every file, for one file, or for this session only (the server's memory). */
export type UiScope = "global" | "file" | "session";
export type UiSource = "default" | "profile" | "global" | "file" | "session";

export const READING_FONT_IDS = [
  "source-serif-4",
  "literata",
  "newsreader",
  "lora",
  "eb-garamond",
  "crimson-pro",
  "fraunces",
  "inter",
  "ibm-plex-sans",
  "atkinson",
  "geist",
] as const;
export const EDITOR_FONT_IDS = ["jetbrains-mono", "system-mono", "inter", "source-serif-4"] as const;

/** The page's settings as one flat object (what `useSettings` gives the components). */
export interface PageSettings {
  author: string;
  theme: "light" | "dark" | "system";
  readingFont: string;
  fontSize: number;
  lineHeight: number;
  measure: number;
  editorFont: string;
  editorFontSize: number;
  mode: "editing" | "suggesting";
  view: "document" | "split" | "markdown" | "pdf";
  docMode: "markup" | "final" | "original";
  leftOpen: boolean;
  rightOpen: boolean;
  leftTab: "outline" | "files" | "history";
  rightTab: "review" | "budget";
  split: number;
  budgetPanel: "auto" | "show" | "hide";
  tips: boolean;
  authors: boolean;
}

export interface UiSetting {
  /** Dotted id used by the CLI, profiles and the files under ~/.redline/ui. */
  id: string;
  /** The field of PageSettings it sets. */
  field: keyof PageSettings;
  type: "enum" | "number" | "boolean" | "string";
  values?: readonly string[];
  min?: number;
  max?: number;
  default: UiValue;
  /** Where a change goes when no scope is given: the person's preferences, or the open file. */
  scope: UiScope;
  group: "Appearance" | "Reading" | "Source" | "Layout" | "Review" | "Assistant";
  label: string;
  description: string;
  /** Labels for enum values, when they differ from the value. */
  valueLabels?: Record<string, string>;
}

export const UI_SETTINGS: readonly UiSetting[] = [
  { id: "author", field: "author", type: "string", default: "human", scope: "global", group: "Review", label: "Your name", description: "The name your comments and suggestions are signed with (letters, digits, . _ -)." },
  { id: "theme", field: "theme", type: "enum", values: ["light", "dark", "system"], default: "system", scope: "global", group: "Appearance", label: "Theme", description: "Light, dark, or follow the system." },
  { id: "reading.font", field: "readingFont", type: "enum", values: READING_FONT_IDS, default: "source-serif-4", scope: "global", group: "Reading", label: "Reading font", description: "The typeface of the document view." },
  { id: "reading.size", field: "fontSize", type: "number", min: 14, max: 24, default: 18, scope: "global", group: "Reading", label: "Text size", description: "Font size of the document view, in pixels." },
  { id: "reading.lineHeight", field: "lineHeight", type: "number", min: 1.35, max: 2.1, default: 1.7, scope: "global", group: "Reading", label: "Line height", description: "Line height of the document view, as a multiple of the font size." },
  { id: "reading.measure", field: "measure", type: "number", min: 48, max: 110, default: 70, scope: "global", group: "Reading", label: "Text width", description: "Width of the document column, in characters." },
  { id: "editor.font", field: "editorFont", type: "enum", values: EDITOR_FONT_IDS, default: "jetbrains-mono", scope: "global", group: "Source", label: "Source font", description: "The typeface of the source view." },
  { id: "editor.size", field: "editorFontSize", type: "number", min: 11, max: 18, default: 13.5, scope: "global", group: "Source", label: "Source text size", description: "Font size of the source view, in pixels." },
  { id: "mode", field: "mode", type: "enum", values: ["editing", "suggesting"], default: "editing", scope: "global", group: "Review", label: "Mode", description: "Editing changes the text directly; Suggesting records every edit as a suggestion." },
  { id: "view", field: "view", type: "enum", values: ["document", "split", "markdown", "pdf"], valueLabels: { markdown: "source" }, default: "document", scope: "file", group: "Layout", label: "View", description: "Document, document and source side by side, source only, or document and PDF (LaTeX, Typst)." },
  { id: "review.authors", field: "authors", type: "boolean", default: false, scope: "global", group: "Review", label: "Who wrote it", description: "Mark the text by who wrote it and who approved it, from the saves redline saw." },
  { id: "doc.mode", field: "docMode", type: "enum", values: ["markup", "final", "original"], default: "markup", scope: "file", group: "Review", label: "Show", description: "The text with its markup, as if every suggestion were accepted (final), or rejected (original)." },
  { id: "panel.left.open", field: "leftOpen", type: "boolean", default: true, scope: "global", group: "Layout", label: "Left panel", description: "Show the outline, files and history panel." },
  { id: "panel.right.open", field: "rightOpen", type: "boolean", default: true, scope: "global", group: "Layout", label: "Right panel", description: "Show the review and budget panel." },
  { id: "panel.left.tab", field: "leftTab", type: "enum", values: ["outline", "files", "history"], default: "outline", scope: "file", group: "Layout", label: "Left panel tab", description: "Which tab of the left panel is showing." },
  { id: "panel.right.tab", field: "rightTab", type: "enum", values: ["review", "budget"], default: "review", scope: "file", group: "Layout", label: "Right panel tab", description: "Which tab of the right panel is showing." },
  { id: "split", field: "split", type: "number", min: 0.25, max: 0.75, default: 0.5, scope: "global", group: "Layout", label: "Split", description: "The share of the width the document takes in the split and PDF views." },
  { id: "budget.panel", field: "budgetPanel", type: "enum", values: ["auto", "show", "hide"], default: "auto", scope: "file", group: "Layout", label: "Budget panel", description: "auto shows the character budget when the profile wants it or the file sets a limit." },
  { id: "tips.enabled", field: "tips", type: "boolean", default: true, scope: "global", group: "Assistant", label: "Tips", description: "Show an occasional tip about what the page can do for this kind of document." },
];

const BY_ID = new Map(UI_SETTINGS.map((s) => [s.id, s]));
const BY_FIELD = new Map(UI_SETTINGS.map((s) => [s.field, s]));

export function uiSetting(id: string): UiSetting | undefined {
  return BY_ID.get(id);
}

export function settingOfField(field: keyof PageSettings): UiSetting {
  return BY_FIELD.get(field)!;
}

export const PAGE_DEFAULTS: PageSettings = Object.fromEntries(UI_SETTINGS.map((s) => [s.field, s.default])) as unknown as PageSettings;

/** Turn a value from the CLI or a hand-edited file into the setting's type, or say why not. */
export function coerce(id: string, raw: unknown): { ok: true; value: UiValue } | { ok: false; error: string } {
  const s = BY_ID.get(id);
  if (!s) {
    const near = UI_SETTINGS.filter((x) => x.id.includes(id) || id.includes(x.id.split(".").pop()!)).map((x) => x.id);
    return { ok: false, error: `no setting ${id}${near.length ? ` (did you mean ${near.join(", ")}?)` : ""}; see \`redline ui schema\`` };
  }
  switch (s.type) {
    case "boolean": {
      if (typeof raw === "boolean") return { ok: true, value: raw };
      const t = String(raw).toLowerCase();
      if (["true", "on", "yes", "1", "show"].includes(t)) return { ok: true, value: true };
      if (["false", "off", "no", "0", "hide"].includes(t)) return { ok: true, value: false };
      return { ok: false, error: `${id} is on or off (true/false), not ${String(raw)}` };
    }
    case "number": {
      const n = typeof raw === "number" ? raw : Number(String(raw).replace(/(px|ch)$/, ""));
      if (!Number.isFinite(n)) return { ok: false, error: `${id} is a number, not ${String(raw)}` };
      if ((s.min !== undefined && n < s.min) || (s.max !== undefined && n > s.max)) return { ok: false, error: `${id} is between ${s.min} and ${s.max}` };
      return { ok: true, value: n };
    }
    case "enum": {
      const t = String(raw).toLowerCase();
      const hit = s.values!.find((v) => v === t) ?? Object.entries(s.valueLabels ?? {}).find(([, l]) => l === t)?.[0];
      if (!hit) return { ok: false, error: `${id} is one of ${s.values!.map((v) => s.valueLabels?.[v] ?? v).join(", ")}` };
      return { ok: true, value: hit };
    }
    default: {
      const t = String(raw).trim();
      if (id === "author" && !/^[\w.-]{1,40}$/.test(t)) return { ok: false, error: "author is letters, digits, . _ - (up to 40)" };
      return { ok: true, value: t };
    }
  }
}

/** How a value reads to a person: enum labels, units. */
export function showValue(id: string, value: UiValue): string {
  const s = BY_ID.get(id);
  if (!s) return String(value);
  if (s.type === "boolean") return value ? "on" : "off";
  if (s.type === "enum") return s.valueLabels?.[String(value)] ?? String(value);
  return String(value);
}

/** Who set a stored value, and when. */
export interface UiMeta {
  by: string;
  at: string;
}

/** One stored layer: values by id, with who set each. */
export interface UiLayer {
  values: Record<string, UiValue>;
  meta?: Record<string, UiMeta>;
}

export interface Resolved {
  value: UiValue;
  source: UiSource;
  by?: string;
  at?: string;
}

/** Layer the values: default, then the profile, then global, then this file, then this session. Bad stored values are skipped. */
export function resolveUi(layers: { profile?: Record<string, UiValue> | null; global?: UiLayer | null; file?: UiLayer | null; session?: UiLayer | null }): Record<string, Resolved> {
  const out: Record<string, Resolved> = {};
  for (const s of UI_SETTINGS) {
    let r: Resolved = { value: s.default, source: "default" };
    const p = layers.profile?.[s.id];
    if (p !== undefined) {
      const c = coerce(s.id, p);
      if (c.ok) r = { value: c.value, source: "profile" };
    }
    for (const source of ["global", "file", "session"] as const) {
      const layer = layers[source];
      const v = layer?.values?.[s.id];
      if (v === undefined) continue;
      const c = coerce(s.id, v);
      if (c.ok) r = { value: c.value, source, ...(layer!.meta?.[s.id] ?? {}) };
    }
    out[s.id] = r;
  }
  return out;
}

/** The resolved values as the flat object the page uses. */
export function pageSettings(resolved: Record<string, Resolved>): PageSettings {
  const out: Record<string, UiValue> = { ...(PAGE_DEFAULTS as unknown as Record<string, UiValue>) };
  for (const s of UI_SETTINGS) if (resolved[s.id]) out[s.field] = resolved[s.id].value;
  return out as unknown as PageSettings;
}

// ---------------------------------------------------------------- commands

export interface UiCommand {
  id: string;
  label: string;
  group: "View" | "Panels" | "Review" | "Document" | "Go to" | "Page";
  description: string;
  /** What the command takes, if anything (`redline ui run ID ARG`). */
  arg?: string;
  /** Shortcut shown in the palette. */
  keys?: string;
  /**
   * The person's own actions: they change the document or write a file outside the page,
   * so an agent cannot run them through `redline ui run` (it has its own commands for the
   * document, and the person decides when the Word file changes).
   */
  personOnly?: boolean;
}

export const UI_COMMANDS: readonly UiCommand[] = [
  { id: "palette", label: "Command palette", group: "Page", description: "Search every command, setting and profile.", keys: "Ctrl+Shift+P" },
  { id: "settings.open", label: "Settings", group: "Page", description: "Open the Settings dialog." },
  { id: "help.open", label: "Help", group: "Page", description: "Shortcuts and the markup cheat sheet.", keys: "?" },
  { id: "export.open", label: "Export…", group: "Document", description: "Open the Export dialog." },
  { id: "share.open", label: "Share…", group: "Document", description: "Invite people and agents to this document and set what each may do.", personOnly: true },
  { id: "files.open", label: "Open a file…", group: "Document", description: "Show the files tab with its search." },
  { id: "doc.save", label: "Save now", group: "Document", description: "Write pending edits to disk.", keys: "Ctrl+S" },
  { id: "pdf.compile", label: "Compile the PDF", group: "Document", description: "Build the PDF (LaTeX, Typst) and show it beside the document." },
  { id: "docx.apply", label: "Apply to Word", group: "Document", description: "Write the accepted text into the .docx.", personOnly: true },
  { id: "docx.export", label: "Export with tracked changes", group: "Document", description: "Download a copy of the .docx with the changes tracked." },
  { id: "panel.left.toggle", label: "Toggle the left panel", group: "Panels", description: "Show or hide outline, files and history.", keys: "Ctrl+Shift+B" },
  { id: "panel.right.toggle", label: "Toggle the right panel", group: "Panels", description: "Show or hide review and budget.", keys: "Ctrl+." },
  { id: "budget.show", label: "Show the budget", group: "Panels", description: "Open the budget tab (shows the budget panel for this file)." },
  { id: "review.show", label: "Show the review", group: "Panels", description: "Open the review tab." },
  { id: "outline.collapse", label: "Collapse all sections", group: "View", description: "Fold every section of the document." },
  { id: "outline.expand", label: "Expand all sections", group: "View", description: "Unfold every section." },
  { id: "markup.toggle", label: "Show or hide markup", group: "View", description: "Show the CriticMarkup delimiters in the document view." },
  { id: "review.next", label: "Next item", group: "Review", description: "Select the next suggestion or comment.", keys: "j" },
  { id: "review.prev", label: "Previous item", group: "Review", description: "Select the previous suggestion or comment.", keys: "k" },
  { id: "review.acceptAll", label: "Accept all suggestions", group: "Review", description: "Accept every open suggestion.", personOnly: true },
  { id: "review.rejectAll", label: "Reject all suggestions", group: "Review", description: "Reject every open suggestion.", personOnly: true },
  { id: "goto.line", label: "Go to line", group: "Go to", description: "Scroll the document to a line.", arg: "LINE" },
  { id: "goto.section", label: "Go to section", group: "Go to", description: "Scroll to a section by number (from `redline count`) or title.", arg: "SECTION" },
  { id: "goto.change", label: "Go to a change", group: "Go to", description: "Select a suggestion or comment by id (from `redline list`).", arg: "ID" },
  { id: "open", label: "Open a file", group: "Document", description: "Open another file in the page.", arg: "PATH" },
];

export function uiCommand(id: string): UiCommand | undefined {
  return UI_COMMANDS.find((c) => c.id === id);
}

/**
 * An action carried by a hint or a question: `set KEY=VALUE...`, `profile NAME`, or a
 * command id with its argument. Returns null when it names nothing known.
 */
export type UiAction =
  | { kind: "set"; values: Record<string, UiValue> }
  | { kind: "profile"; id: string }
  | { kind: "run"; command: string; arg?: string };

export function parseAction(src: string): { ok: true; action: UiAction } | { ok: false; error: string } {
  const t = src.trim();
  const [head, ...rest] = t.split(/\s+/);
  if (head === "set") {
    const values: Record<string, UiValue> = {};
    for (const pair of rest) {
      const eq = pair.indexOf("=");
      if (eq < 1) return { ok: false, error: `expected KEY=VALUE, got ${pair}` };
      const c = coerce(pair.slice(0, eq), pair.slice(eq + 1));
      if (!c.ok) return c;
      values[pair.slice(0, eq)] = c.value;
    }
    if (!Object.keys(values).length) return { ok: false, error: "set needs KEY=VALUE" };
    return { ok: true, action: { kind: "set", values } };
  }
  if (head === "profile") {
    if (!rest[0]) return { ok: false, error: "profile needs a name" };
    return { ok: true, action: { kind: "profile", id: rest[0] } };
  }
  const cmd = uiCommand(head) ?? (head.startsWith("ext.") ? ({ id: head } as UiCommand) : undefined);
  if (!cmd) return { ok: false, error: `no command ${head}; actions are \`set KEY=VALUE\`, \`profile NAME\` or a command from \`redline ui schema\`` };
  return { ok: true, action: { kind: "run", command: cmd.id, ...(rest.length ? { arg: rest.join(" ") } : {}) } };
}
