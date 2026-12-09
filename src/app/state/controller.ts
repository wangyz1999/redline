/**
 * The open file: three CodeMirror views over one text, live sync with the file on disk,
 * saving, and every action the page can take. React reads it through `useDoc()`.
 *
 * The document view owns the text and the undo history. The source view mirrors it change
 * for change (edits made there are forwarded to the document view, so they are undoable
 * too). Every page action is an editor transaction, so Ctrl+Z undoes it; remote updates
 * are applied as minimal transactions outside the history, so the cursor stays put.
 */
import { isolateHistory, redo, undo } from "@codemirror/commands";
import { foldEffect, foldable, foldedRanges, unfoldAll, unfoldEffect } from "@codemirror/language";
import { EditorSelection, EditorState, Transaction, type StateEffect, type TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useSyncExternalStore } from "react";
import {
  accept,
  addComment,
  applyToSource,
  cellRange,
  changeAt,
  cleanLine,
  cleanText,
  convertLegacy,
  diffToCritic,
  editNote,
  emptyTable,
  escapeCell,
  findTables,
  formatTable,
  formatOf,
  langOf,
  diffEdits,
  macroDefs,
  mapPos,
  merge3,
  originalText,
  parse,
  reject,
  parseTabular,
  removeNote,
  reply,
  resolve,
  setCellEdit,
  suggestRowDelete,
  tableOpEdits,
  suggestRowInsert,
  writeConfig,
  type Config,
  type Format,
  type Lang,
  type TexTableOp,
} from "../../core/index.ts";
import { api, ApiError, type Doc, type DocxInfo, type SaveReason } from "../lib/api.ts";
import { clientId, collabApi, colorsKey, getGuest, isShared, may, myRole, personColor, refreshCollab, sendPresence, setPresence, type Presence } from "../lib/collab.ts";
import { peerWrote, placePeers, setAuthored, setPeers } from "../editor/presence.ts";
import { describeSummary, summarizeRemote, type RemoteSummary } from "../lib/changes.ts";
import {
  insertBlock,
  setColor,
  toggleInline,
  toggleLines,
  wrapLink,
  type FormatResult,
  type InlineFormat,
  type LineFormat,
} from "../lib/format.ts";
import { labelLanding, labelLoc, labelUses, macroLoc, paperLinks, samePath } from "../lib/peeks.ts";
import { assetUrl, forgetImages, setAssetDoc } from "../lib/pdfimage.ts";
import { getSettings, loadFileState, saveFileState } from "../lib/settings.ts";
import { texFigure, texInsertEnv, texSetColor, texTable, texToggleInline, texToggleLines, texWrapLink, type TexLine } from "../lib/texformat.ts";
import { typstCodeBlock, typstFigure, typstMathBlock, typstSetColor, typstTable, typstToggleInline, typstToggleLines, typstWrapLink, type TypstLine } from "../lib/typstformat.ts";
import { minimalChanges } from "../lib/textdiff.ts";
import { toast } from "../lib/toast.ts";
import { basename } from "../lib/util.ts";
import { setActive, setFresh } from "../editor/critic.ts";
import { widgetHost, type TableAction } from "../editor/host.ts";
import { openAt } from "../editor/openBlocks.ts";
import { flashLines, headingForAnchor, keyAt, targetRect, type PeekTarget } from "../editor/peek.ts";
import { resolveInput } from "../editor/texPreview.ts";
import { setTexProject, texInfoField } from "../editor/texState.ts";
import {
  documentExtensions,
  livePreviewMode,
  previewExtensions,
  rawMode,
  renderMode,
  lockExt,
  roleLock,
  sourceExtensions,
  type EditorHost,
} from "../editor/setup.ts";
import { bypass, reasonAnn, remoteAnn, syncAnn } from "../editor/suggesting.ts";

export type SyncStatus = "idle" | "loading" | "live" | "saving" | "saved" | "offline" | "conflict" | "missing" | "error";

export interface DocSnapshot {
  path: string | null;
  name: string;
  text: string;
  status: SyncStatus;
  dirty: boolean;
  /** The disk version that clashed with unsaved edits here. */
  conflict: Doc | null;
  /** An outside edit changed text outside any suggestion. */
  outside: { prev: string; next: string; at: number } | null;
  error: string | null;
  active: number | null;
  historyTick: number;
  lastSaved: number | null;
  /** A Word file: its working copy and the view of the .docx (see server/docx.ts). */
  docx: DocxInfo | null;
}

export type FormatName = InlineFormat | LineFormat | "link" | "color" | "codeblock" | "mathblock" | "hr" | "table";

type Events = {
  /** `by`: who saved it through redline (a participant); null when it was edited outside redline. */
  remote: { summary: RemoteSummary; prev: string; next: string; by: string | null };
  prompt: { kind: "link" | "comment"; view: EditorView };
  openThread: { id: number };
  openBudget: Record<string, never>;
  update: { view: EditorView };
  openFile: { path: string };
  /** Show the peek of `target` (null target: the pointer left it). `uses`: where a label is referenced. */
  peek: { view: EditorView; target: PeekTarget | null; anchor: DOMRect | null; pin: boolean; uses?: boolean };
  peekMenu: { view: EditorView; target: PeekTarget; x: number; y: number };
  /** A go-to is about to move the document: leave history versions and previews. */
  navigated: Record<string, never>;
  syncPdf: { page: number };
  /** Build the PDF again (the PDF pane listens). */
  compile: Record<string, never>;
};

/** Open a web link in a new tab (nothing for script URLs). */
function openUrl(url: string) {
  if (/^\s*(javascript|data|vbscript):/i.test(url)) return;
  window.open(url, "_blank", "noopener,noreferrer");
}

const SCHEME = /^[a-z][\w+.-]*:/i;

const EMPTY: DocSnapshot = {
  path: null,
  name: "",
  text: "",
  status: "idle",
  dirty: false,
  conflict: null,
  outside: null,
  error: null,
  active: null,
  historyTick: 0,
  docx: null,
  lastSaved: null,
};

const DEBOUNCE = 400;

const DECIDE = new Set<SaveReason>(["accept", "reject", "accept-all", "reject-all"]);
const ROLE_VERB = { view: "only view", comment: "comment", suggest: "suggest", edit: "edit" } as const;

export class Controller implements EditorHost {
  readonly docView: EditorView;
  readonly srcView: EditorView;
  readonly previewView: EditorView;
  private snap: DocSnapshot = EMPTY;
  private listeners = new Set<() => void>();
  private handlers: { [K in keyof Events]?: Set<(e: Events[K]) => void> } = {};

  mode: "editing" | "suggesting" = getSettings().mode;
  private showMarkup = false;

  private savedText = "";
  private version: string | null = null;
  /** Recent saved versions' text: the others' carets are counted in one of them. */
  private versions = new Map<string, string>();
  /** The others' last reports (shared documents). */
  private reports: Presence[] = [];
  private es: EventSource | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pendingReason: SaveReason | null = null;
  private inflight = false;
  private again = false;
  /** Another page saved while this one's save was in flight. */
  private behind = false;
  /** Who wrote the changes that arrived during a save (null: one of them came from outside redline). */
  private behindBy: string | null = null;
  private freshTimer: ReturnType<typeof setTimeout> | null = null;
  private savedTimer: ReturnType<typeof setTimeout> | null = null;
  private openSeq = 0;

  constructor() {
    this.docView = new EditorView({
      state: EditorState.create({ doc: "", extensions: documentExtensions(this) }),
      dispatchTransactions: (trs, view) => {
        view.update(trs);
        this.mirror(trs, this.srcView);
        this.afterDoc(trs);
      },
    });
    this.srcView = new EditorView({
      state: EditorState.create({ doc: "", extensions: sourceExtensions(this) }),
      dispatchTransactions: (trs, view) => {
        view.update(trs);
        this.mirror(trs, this.docView);
        if (trs.some((tr) => tr.selection && tr.isUserEvent("select"))) this.activeAtCursor(view);
        if (trs.some((tr) => tr.selection)) this.tellPresence(view);
        this.emit("update", { view });
      },
    });
    this.previewView = new EditorView({ state: EditorState.create({ doc: "", extensions: previewExtensions("markdown", this) }) });

    widgetHost.suggesting = () => this.suggesting();
    widgetHost.author = () => this.author();
    widgetHost.openThread = (id) => this.emit("openThread", { id });
    widgetHost.openBudget = () => this.emit("openBudget", {});
    widgetHost.toggleFold = (view, pos) => this.toggleFold(view, pos);
    widgetHost.toggleTask = (_view, pos) => this.toggleTask(pos);
    widgetHost.tableAction = (_view, index, action) => this.tableAction(index, action);
    widgetHost.tableCell = (_view, index, row, col, text) => this.tableCell(index, row, col, text);
    widgetHost.texTableCell = (view, at, row, col, text) => this.texTableCell(view, at, row, col, text);
    widgetHost.texTableAction = (view, at, action) => this.texTableAction(view, at, action);
    widgetHost.docPath = () => this.snap.path;
    widgetHost.openFile = (path) => this.emit("openFile", { path });
    setAssetDoc(() => this.snap.path);

    window.addEventListener("pagehide", () => this.flushOnExit());
  }

  // ---------------------------------------------------------------- store plumbing

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getSnapshot = () => this.snap;
  private set(patch: Partial<DocSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  on<K extends keyof Events>(event: K, fn: (e: Events[K]) => void): () => void {
    const set = (this.handlers[event] ??= new Set() as any) as Set<(e: Events[K]) => void>;
    set.add(fn);
    return () => set.delete(fn);
  }
  private emit<K extends keyof Events>(event: K, e: Events[K]) {
    (this.handlers[event] as Set<(e: Events[K]) => void> | undefined)?.forEach((fn) => fn(e));
  }

  // ---------------------------------------------------------------- editor host

  suggesting() {
    return this.as !== null || this.mode === "suggesting" || myRole() === "suggest";
  }
  author() {
    return this.as ?? getGuest()?.name ?? (getSettings().author.trim().replace(/[^\w.-]/g, "") || "human");
  }
  /** View and comment roles: no typing in the document. */
  locked() {
    return !may("suggest");
  }
  /** Tell the others in a shared document where this page's cursor is. */
  private tellPresence(view: EditorView) {
    const path = this.snap.path;
    if (!path || !isShared()) return;
    sendPresence(path, () => {
      const sel = view.state.selection.main;
      // counted in the saved text, the version the others have, not in what is still being typed
      const edits = this.text === this.savedText ? [] : diffEdits(this.text, this.savedText);
      const [from, to] = [mapPos(sel.from, edits, -1), mapPos(sel.to, edits, -1)];
      const heads = this.texHeadingsOrOutline(sel.from);
      return { from, to, section: heads, active: this.snap.active !== null ? String(this.snap.active) : null, name: this.author(), version: this.version ?? "" };
    });
  }

  /** A version is saved (or read): remember its text, and place the others' carets again once it shows. */
  private saved(version: string, text: string) {
    this.version = version;
    this.savedText = text;
    this.versions.delete(version);
    this.versions.set(version, text);
    if (this.versions.size > 24) this.versions.delete(this.versions.keys().next().value!);
    if (this.reports.length) queueMicrotask(() => this.showPeers());
  }

  /** The others' carets, each carried from the version it was counted in to the text shown. */
  private showPeers() {
    const reports = this.reports.map((p) => ({ id: p.id, name: p.name, color: personColor(p.name), from: p.from!, to: p.to!, version: p.version }));
    const effects = setPeers.of({ peers: placePeers(reports, (v) => this.versions.get(v), this.savedText, this.text), at: Date.now() });
    this.docView.dispatch({ effects });
    this.srcView.dispatch({ effects });
  }

  /** The title of the section around `pos`. */
  private texHeadingsOrOutline(pos: number): string | null {
    const text = this.text;
    const before = text.slice(0, pos);
    const re = this.lang === "latex" ? /\\(?:sub)*section\*?\{([^}]*)\}/g : this.lang === "typst" ? /^=+\s+(.+)$/gm : /^#{1,6}\s+(.+)$/gm;
    let last: string | null = null;
    for (const m of before.matchAll(re)) last = m[1].trim();
    return last ? last.slice(0, 120) : null;
  }

  // ---------------------------------------------------------------- who wrote it

  private authorsOn = false;
  private authorsTimer: ReturnType<typeof setTimeout> | null = null;

  setAuthorsView(on: boolean) {
    this.authorsOn = on;
    if (!on) {
      const effects = setAuthored.of(null);
      this.docView.dispatch({ effects });
      this.srcView.dispatch({ effects });
    } else this.refreshAuthors(0);
  }

  /** Read who wrote what for the saved version (after a save or a change from elsewhere). */
  private refreshAuthors(delay = 400) {
    if (!this.authorsOn) return;
    if (this.authorsTimer) clearTimeout(this.authorsTimer);
    this.authorsTimer = setTimeout(() => {
      const path = this.snap.path;
      if (!path) return;
      collabApi.authors(path).then(
        (r) => {
          if (!this.authorsOn || path !== this.snap.path || r.version !== this.version || this.text !== this.savedText) return;
          const effects = setAuthored.of(r.spans.map((s) => ({ ...s, color: s.by ? personColor(s.by) : "var(--fg-subtle)" })));
          this.docView.dispatch({ effects });
          this.srcView.dispatch({ effects });
        },
        () => undefined,
      );
    }, delay);
  }

  /** The role changed (joined, or the owner changed it): lock or unlock typing. */
  roleChanged() {
    const effects = roleLock.reconfigure(lockExt(this.locked()));
    this.docView.dispatch({ effects });
    this.srcView.dispatch({ effects });
  }
  /** The person colours changed (someone joined or left): draw what carries them again. */
  private recolor() {
    this.roleChanged(); // a reconfiguration rebuilds the preview's chips
    this.refreshAuthors(0);
  }
  /** Who an edit made through `suggestAs` is signed by, while it is made. */
  private as: string | null = null;
  /** Replace [from, to) as a suggestion signed by `author`, whatever the mode (extensions). */
  suggestAs(from: number, to: number, insert: string, author: string) {
    this.as = author;
    try {
      this.edit(from, to, insert);
    } finally {
      this.as = null;
    }
  }
  setMode(mode: "editing" | "suggesting") {
    this.mode = mode;
    // redraw widgets that read the mode (table controls)
    this.docView.dispatch({ effects: [] });
  }
  undo() {
    return undo(this.docView);
  }
  redo() {
    return redo(this.docView);
  }
  command(name: string, view: EditorView): boolean {
    switch (name) {
      case "save":
        void this.saveNow();
        return true;
      case "link":
      case "comment":
        this.emit("prompt", { kind: name, view });
        return true;
      case "format-table":
        return this.formatTableAt(view);
      default:
        this.format(view, name as FormatName);
        return true;
    }
  }

  get text(): string {
    return this.docView.state.doc.toString();
  }

  /** The open document's language, from its extension. */
  get lang(): Lang {
    return langOf(this.snap.path);
  }

  /** What the open file is: markdown, MDX, Quarto, R Markdown, LaTeX, Typst, text or Word. */
  get docFormat(): Format {
    return formatOf(this.snap.path);
  }

  // ---------------------------------------------------------------- views

  private mirror(trs: readonly Transaction[], other: EditorView) {
    for (const tr of trs) {
      if (!tr.docChanged || tr.annotation(syncAnn)) continue;
      const annotations = [syncAnn.of(true), bypass.of(true)];
      const reason = tr.annotation(reasonAnn);
      if (reason) annotations.push(reasonAnn.of(reason) as any);
      const userEvent = tr.annotation(Transaction.userEvent);
      if (userEvent) annotations.push(Transaction.userEvent.of(userEvent) as any);
      if (tr.annotation(remoteAnn)) annotations.push(remoteAnn.of(true) as any);
      const addToHistory = tr.annotation(Transaction.addToHistory);
      if (addToHistory === false) annotations.push(Transaction.addToHistory.of(false) as any);
      other.dispatch({ changes: tr.changes, annotations });
    }
  }

  private afterDoc(trs: readonly Transaction[]) {
    if (trs.some((tr) => tr.docChanged)) {
      const text = this.docView.state.doc.toString();
      const remote = trs.some((tr) => tr.annotation(remoteAnn));
      this.set({ text, dirty: text !== this.savedText });
      if (!remote && this.snap.path) {
        const reason = trs.map((tr) => tr.annotation(reasonAnn)).find(Boolean) ?? "edit";
        this.requestSave(reason);
      }
    }
    if (trs.some((tr) => tr.effects.some((e) => e.is(foldEffect) || e.is(unfoldEffect)))) this.saveFolds();
    if (trs.some((tr) => tr.selection || tr.docChanged)) this.tellPresence(this.docView);
    if (trs.some((tr) => tr.selection && tr.isUserEvent("select"))) {
      this.activeAtCursor(this.docView);
      // a click in the document brings the same place into view in the source beside it
      if (trs.some((tr) => tr.isUserEvent("select.pointer")) && this.srcView.dom.offsetParent) {
        const pos = this.docView.state.selection.main.head;
        const r = this.srcView.coordsAtPos(pos);
        const box = this.srcView.scrollDOM.getBoundingClientRect();
        if (!r || r.top < box.top || r.bottom > box.bottom) {
          this.srcView.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "center" }) });
        }
      }
    }
    this.emit("update", { view: this.docView });
  }

  private activeAtCursor(view: EditorView) {
    const pos = view.state.selection.main.head;
    const c = changeAt(parse(view.state.doc.toString(), this.lang), pos);
    if (c && c.id !== this.snap.active) this.setActive(c.id);
  }

  /** Both editors at the same text, history reset (a newly opened file). */
  private resetViews(text: string) {
    const format = this.docFormat;
    this.docView.setState(EditorState.create({ doc: text, extensions: documentExtensions(this, this.showMarkup, format) }));
    this.srcView.setState(EditorState.create({ doc: text, extensions: sourceExtensions(this, format) }));
    this.previewView.setState(EditorState.create({ doc: "", extensions: previewExtensions(format, this) }));
    if (this.project) this.pushProject();
  }

  setShowMarkup(on: boolean) {
    this.showMarkup = on;
    this.docView.dispatch({ effects: renderMode.reconfigure(on ? rawMode(this.docFormat) : livePreviewMode()) });
  }

  showPreview(text: string) {
    if (this.previewView.state.doc.toString() === text) return;
    this.previewView.setState(EditorState.create({ doc: text, extensions: previewExtensions(this.docFormat, this) }));
    if (this.project) this.previewView.dispatch({ effects: setTexProject.of(this.project) });
  }

  // ---------------------------------------------------------------- LaTeX project

  private project: import("../editor/texState.ts").TexProject | null = null;
  private projectTimer: ReturnType<typeof setTimeout> | null = null;
  private projectSeq = 0;

  /** Read the LaTeX project from disk again (macros, labels and bibliography of every file in it). */
  refreshProject(delay = 0) {
    if (this.projectTimer) clearTimeout(this.projectTimer);
    const path = this.snap.path;
    if (!path || this.lang !== "latex") {
      this.project = null;
      return;
    }
    this.projectTimer = setTimeout(async () => {
      const seq = ++this.projectSeq;
      try {
        const project = await api.texProject(path);
        if (seq !== this.projectSeq || path !== this.snap.path) return;
        this.project = project;
        this.pushProject();
      } catch {
        // a project that cannot be read leaves the file's own macros and labels in use
      }
    }, delay);
  }

  private pushProject() {
    const effects = [setTexProject.of(this.project)];
    // the source view peeks too: it needs the project's labels and bibliography
    for (const view of [this.docView, this.srcView, this.previewView]) view.dispatch({ effects });
  }

  /** The LaTeX project as last read (null for markdown). */
  texProject() {
    return this.project;
  }

  /** Headings as the outline shows them: from the LaTeX scan for `.tex`. */
  texHeadings() {
    return this.docView.state.field(texInfoField, false)?.headings ?? [];
  }

  /** Upload a pasted or dropped image next to the document and reference it at `pos`. */
  pasteImage(file: File, view: EditorView, pos: number) {
    const path = this.snap.path;
    if (!path) return;
    const ext = (file.type.split("/")[1] ?? "png").replace("jpeg", "jpg").replace("svg+xml", "svg");
    const base = file.name && file.name !== "image.png" ? file.name.replace(/\.[^.]+$/, "") : `pasted-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "")}`;
    const name = `${base.replace(/[^\w.-]+/g, "-").slice(0, 60) || "image"}.${ext}`;
    api.uploadAsset(path, name, file).then(
      ({ ref }) => {
        if (path !== this.snap.path) return;
        const src = view.state.doc.toString();
        const at = Math.min(pos, src.length);
        const lead = at === 0 ? "" : src[at - 1] !== "\n" ? "\n\n" : at > 1 && src[at - 2] !== "\n" ? "\n" : "";
        const lang = this.lang;
        const figure = lang === "latex" ? texFigure(ref) : lang === "typst" ? typstFigure(ref) : `![](${ref.replace(/ /g, "%20")})`;
        const insert = `${lead}${figure}\n`;
        view.dispatch({
          changes: { from: at, to: at, insert },
          selection: EditorSelection.cursor(at + insert.length),
          userEvent: "input.paste",
          annotations: [reasonAnn.of("edit")],
          scrollIntoView: true,
        });
        toast({ tone: "success", title: `Image saved as ${ref}` });
      },
      (err: Error) => toast({ tone: "error", title: "Could not save the image", body: err.message }),
    );
  }

  setActive(id: number | null, opts: { scroll?: boolean; flash?: boolean } = {}) {
    if (id !== this.snap.active) {
      this.set({ active: id });
      const effects = [setActive.of(id)];
      this.docView.dispatch({ effects });
      this.srcView.dispatch({ effects });
    }
    if (id !== null && opts.scroll) this.scrollToChange(id, opts.flash);
  }

  private hovered: number | null = null;
  /** Outline a change in the document while its card is hovered. */
  hoverChange(id: number | null) {
    if (this.hovered === id) return;
    this.docView.dom.querySelectorAll(".rl-hovered").forEach((el) => el.classList.remove("rl-hovered"));
    this.hovered = id;
    if (id !== null) this.docView.dom.querySelectorAll(`[data-change-id="${id}"]`).forEach((el) => el.classList.add("rl-hovered"));
  }

  scrollToChange(id: number, flash = false) {
    const c = parse(this.text, this.lang).changes[id];
    if (!c) return;
    this.reveal(c.start);
    for (const view of [this.docView, this.srcView]) {
      if (!view.dom.isConnected || !view.dom.offsetParent) continue;
      view.dispatch({ effects: EditorView.scrollIntoView(c.start, { y: "center" }) });
    }
    if (flash) {
      requestAnimationFrame(() => {
        for (const el of this.docView.dom.querySelectorAll<HTMLElement>(`[data-change-id="${id}"]`)) {
          el.classList.remove("rl-flash");
          void el.offsetWidth;
          el.classList.add("rl-flash");
        }
      });
    }
  }

  /** Scroll both editors to a position (a heading), unfolding what hides it and its own section. */
  jumpTo(pos: number) {
    this.reveal(pos);
    const own = this.isFoldedAt(this.docView, this.docView.state.doc.lineAt(pos).to);
    if (own) this.docView.dispatch({ effects: unfoldEffect.of(own) });
    for (const view of [this.docView, this.srcView]) {
      if (!view.dom.isConnected || !view.dom.offsetParent) continue;
      view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 24 }) });
    }
  }

  // ---------------------------------------------------------------- peek and go to

  /** Where each go-to started, for Alt+Left. */
  private trail: { path: string; pos: number }[] = [];
  private flashTimer: ReturnType<typeof setTimeout> | null = null;
  private pdfOpen = false;

  peek(view: EditorView, target: PeekTarget | null, anchor: DOMRect | null) {
    this.emit("peek", { view, target, anchor, pin: false });
  }

  peekMenu(view: EditorView, target: PeekTarget, x: number, y: number) {
    this.emit("peekMenu", { view, target, x, y });
  }

  /** Keep the peek of `target` open (the menu's Peek, a go-to with nowhere to go); `uses` lists where a label is referenced. */
  pinPeek(view: EditorView, target: PeekTarget, uses = false) {
    const anchor = targetRect(view, target);
    if (anchor) this.emit("peek", { view, target, anchor, pin: true, uses });
  }

  goTo(view: EditorView, target: PeekTarget, at?: number) {
    const path = this.snap.path;
    // the read-only preview's positions are not the document's: it only peeks
    const ro = view === this.previewView;
    switch (target.t) {
      case "cite": {
        // several papers: the card lists each with its links
        if (target.keys.length !== 1) return this.pinPeek(view, target);
        const entry = view.state.field(texInfoField, false)?.bib[target.keys[0].key];
        const link = paperLinks(entry)[0];
        if (link) openUrl(link.href);
        // no DOI, arXiv id or URL in the entry: search for its title
        else if (entry?.title) openUrl(`https://scholar.google.com/scholar?q=${encodeURIComponent(entry.title)}`);
        else this.pinPeek(view, target);
        return;
      }
      case "ref": {
        const key = keyAt(target, at);
        const loc = key ? labelLoc(view.state, key, path) : null;
        if (!key || !loc || ro) return this.pinPeek(view, target);
        void this.navigate(target.from, loc.file, (state) => {
          const own = state.field(texInfoField, false)?.numbers.labels[key];
          return labelLanding(state, own?.at ?? loc.at, own?.kind ?? loc.kind);
        });
        return;
      }
      case "label": {
        // one use: go there; several: list them
        const uses = ro ? [] : labelUses(view.state, target.key, path);
        if (uses.length === 1) return this.goToPlace(target.from, uses[0].file, uses[0].at);
        return this.pinPeek(view, target, true);
      }
      case "macro": {
        const loc = macroLoc(view.state, target.name, path);
        if (!loc || ro) return this.pinPeek(view, target);
        void this.navigate(target.from, loc.file, (state) => {
          const at = loc.file ? (macroDefs(state.doc.toString())[target.name] ?? loc.at) : loc.at;
          const line = state.doc.lineAt(Math.min(at, state.doc.length));
          return { from: line.from, to: line.to };
        });
        return;
      }
      case "input": {
        const file = resolveInput(target.path, { root: this.project?.root ?? null, doc: path });
        if (!file || ro) return this.pinPeek(view, target);
        void this.navigate(target.from, file, () => ({ from: 0, to: 0 }), false);
        return;
      }
      case "image":
        openUrl(assetUrl(target.ref));
        return;
      case "link": {
        const href = target.href.trim();
        if (href.startsWith("#") && this.lang === "markdown") {
          const h = headingForAnchor(view.state, href);
          if (!h || ro) return this.pinPeek(view, target);
          void this.navigate(target.from, null, (state) => {
            const line = state.doc.lineAt(Math.min(h.pos, state.doc.length));
            return { from: line.from, to: line.to };
          });
          return;
        }
        if (!SCHEME.test(href) && !href.startsWith("//")) {
          // a document beside this one opens here; any other file through the asset route
          const file = href.replace(/[#?].*$/, "");
          const doc = /\.(md|markdown|tex)$/i.test(file) && path ? resolveInput(decodeURIComponent(file), { root: null, doc: path }) : null;
          if (doc && !ro) void this.navigate(target.from, doc, () => ({ from: 0, to: 0 }), false);
          else openUrl(assetUrl(decodeURIComponent(file)));
          return;
        }
        openUrl(href);
      }
    }
  }

  /** Go to `at` in `file` (this file when null), from `origin`: a use of a label, a heading of an included file. */
  goToPlace(origin: number, file: string | null, at: number) {
    void this.navigate(origin, file && !samePath(file, this.snap.path) ? file : null, (state) => {
      const line = state.doc.lineAt(Math.min(at, state.doc.length));
      return { from: line.from, to: line.to };
    });
  }

  /** Put the cursor at `pos` in `view` (which shows the source there) and focus it. */
  editAt(view: EditorView, pos: number) {
    view.dispatch({ selection: EditorSelection.cursor(Math.min(pos, view.state.doc.length)), userEvent: "select", scrollIntoView: true });
    view.focus();
  }

  /** Replace [from, to) as typed (suggesting mode applies), the cursor left where it is. */
  replaceRange(from: number, to: number, insert: string) {
    this.docView.dispatch({ changes: { from, to, insert }, userEvent: "input", annotations: [reasonAnn.of("edit")] });
  }

  /** Go somewhere, remembering where we were for Alt+Left. */
  private async navigate(origin: number, file: string | null, land: (state: EditorState) => { from: number; to: number }, flash = true) {
    const here = this.snap.path;
    if (!here) return;
    this.trail.push({ path: here, pos: origin });
    if (this.trail.length > 50) this.trail.shift();
    this.emit("navigated", {});
    if (file && !samePath(file, here)) {
      if (!(await this.open(file))) {
        this.trail.pop();
        toast({ tone: "error", title: "Could not open the file", body: this.snap.error ?? file, timeout: 6000 });
        return;
      }
    }
    requestAnimationFrame(() => {
      const r = land(this.docView.state);
      this.landAt(r.from, r.to, flash);
    });
  }

  /** Back to where the last go-to started. */
  back(): boolean {
    const last = this.trail.pop();
    if (!last) return false;
    void (async () => {
      this.emit("navigated", {});
      if (!samePath(last.path, this.snap.path) && !(await this.open(last.path))) return;
      requestAnimationFrame(() => this.landAt(last.pos, last.pos, true));
    })();
    return true;
  }

  /** Bring [from, to] into view in both editors and light it up for a moment. */
  private landAt(from: number, to: number, flash: boolean) {
    const len = this.docView.state.doc.length;
    from = Math.min(from, len);
    to = Math.min(Math.max(to, from), len);
    this.reveal(from);
    const long = this.docView.state.doc.lineAt(to).number - this.docView.state.doc.lineAt(from).number > 8;
    for (const view of [this.docView, this.srcView]) {
      if (!view.dom.isConnected || !view.dom.offsetParent) continue;
      const effects: StateEffect<unknown>[] = [EditorView.scrollIntoView(from, long ? { y: "start", yMargin: 64 } : { y: "center" })];
      if (flash) effects.push(flashLines.of({ from, to }));
      view.dispatch({ effects });
      // blocks drawn in place of lines (a table, a card) take no line decoration: light them directly
      if (flash) {
        setTimeout(() => {
          for (const el of view.contentDOM.children) {
            if (el.classList.contains("cm-line")) continue;
            let pos: number;
            try {
              pos = view.posAtDOM(el);
            } catch {
              continue;
            }
            if (pos < from || pos > to) continue;
            el.classList.remove("rl-landed-el");
            void (el as HTMLElement).offsetWidth;
            el.classList.add("rl-landed-el");
          }
        }, 80);
      }
    }
    if (this.flashTimer) clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      for (const view of [this.docView, this.srcView]) view.dispatch({ effects: flashLines.of(null) });
    }, 1800);
  }

  /** The PDF pane is open: Ctrl+click on text finds its place in the PDF. */
  /** Ask the open PDF pane to build again; false when no pane is open. */
  requestCompile(): boolean {
    if (!this.pdfOpen) return false;
    this.emit("compile", {});
    return true;
  }

  setPdfOpen(on: boolean) {
    this.pdfOpen = on;
  }

  syncPdf(view: EditorView, pos: number): boolean {
    const path = this.snap.path;
    if (!this.pdfOpen || !path || this.lang !== "latex" || view === this.previewView) return false;
    const line = cleanLine(view.state.doc.toString(), pos, "latex");
    api.synctex(path, line).then(
      (at) => {
        if (at) this.emit("syncPdf", { page: at.page });
        else toast({ tone: "info", title: "Not in the PDF", timeout: 2500 });
      },
      (err: Error) => toast({ tone: "error", title: "Could not find it in the PDF", body: err.message }),
    );
    return true;
  }

  /** The PDF at the cursor of the editor last used. */
  syncPdfAtCursor(): boolean {
    const view = this.srcView.hasFocus || !this.docView.dom.offsetParent ? this.srcView : this.docView;
    return this.syncPdf(view, view.state.selection.main.head);
  }

  // ---------------------------------------------------------------- folding

  private reveal(pos: number) {
    const effects: StateEffect<unknown>[] = [];
    foldedRanges(this.docView.state).between(0, this.docView.state.doc.length, (from, to) => {
      if (pos > from && pos <= to) effects.push(unfoldEffect.of({ from, to }));
    });
    if (effects.length) this.docView.dispatch({ effects });
  }

  isFoldedAt(view: EditorView, lineEnd: number): { from: number; to: number } | null {
    let hit: { from: number; to: number } | null = null;
    foldedRanges(view.state).between(lineEnd, lineEnd, (from, to) => {
      if (from === lineEnd) hit = { from, to };
    });
    return hit;
  }

  toggleFold(view: EditorView, pos: number) {
    const line = view.state.doc.lineAt(pos);
    const folded = this.isFoldedAt(view, line.to);
    if (folded) view.dispatch({ effects: unfoldEffect.of(folded) });
    else {
      const range = foldable(view.state, line.from, line.to);
      if (range) view.dispatch({ effects: foldEffect.of(range) });
    }
  }

  /** Heading lines, as {line, from, to, level}. */
  headingLines(state: EditorState) {
    const out: { line: number; from: number; to: number; level: number; text: string }[] = [];
    const tex = state.field(texInfoField, false);
    if (tex) {
      for (const h of tex.headings) {
        const l = state.doc.lineAt(h.start);
        if (out.length && out[out.length - 1].line === l.number) continue;
        out.push({ line: l.number, from: l.from, to: l.to, level: h.level, text: l.text });
      }
      return out;
    }
    let fence: string | null = null;
    for (let n = 1; n <= state.doc.lines; n++) {
      const l = state.doc.line(n);
      const f = /^ {0,3}(`{3,}|~{3,})/.exec(l.text);
      if (fence) {
        if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
        continue;
      }
      if (f) {
        fence = f[1];
        continue;
      }
      const h = /^ {0,3}(#{1,6})[ \t]/.exec(l.text);
      if (h) out.push({ line: n, from: l.from, to: l.to, level: h[1].length, text: l.text });
    }
    return out;
  }

  collapseAll() {
    const view = this.docView;
    const effects: StateEffect<unknown>[] = [];
    for (const h of this.headingLines(view.state)) {
      if (this.isFoldedAt(view, h.to)) continue;
      const r = foldable(view.state, h.from, h.to);
      if (r) effects.push(foldEffect.of(r));
    }
    if (effects.length) view.dispatch({ effects });
  }

  expandAll() {
    unfoldAll(this.docView);
  }

  private saveFolds() {
    const path = this.snap.path;
    if (!path) return;
    const state = this.docView.state;
    const keys: string[] = [];
    foldedRanges(state).between(0, state.doc.length, (from) => {
      keys.push(state.doc.lineAt(from).text);
    });
    saveFileState("folds", path, keys);
  }

  private restoreFolds(path: string) {
    const keys = new Set(loadFileState<string[]>("folds", path, []));
    if (!keys.size) return;
    const state = this.docView.state;
    const effects: StateEffect<unknown>[] = [];
    for (const h of this.headingLines(state)) {
      if (!keys.has(h.text)) continue;
      const r = foldable(state, h.from, h.to);
      if (r) effects.push(foldEffect.of(r));
    }
    if (effects.length) this.docView.dispatch({ effects });
  }

  // ---------------------------------------------------------------- open, sync, save

  async open(path: string): Promise<boolean> {
    const seq = ++this.openSeq;
    if (this.snap.path && this.snap.dirty) await this.saveNow();
    this.es?.close();
    this.es = null;
    this.set({ ...EMPTY, path, name: basename(path), status: "loading", historyTick: this.snap.historyTick + 1 });
    try {
      // a guest has the one shared file, and no recent files to add it to
      const doc = getGuest() ? await api.doc(path) : await api.open(path);
      if (seq !== this.openSeq) return false;
      this.load(doc);
      this.connect(doc.path);
      return true;
    } catch (err) {
      if (seq !== this.openSeq) return false;
      this.set({ status: "error", error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  }

  close() {
    this.es?.close();
    this.es = null;
    this.resetViews("");
    this.set({ ...EMPTY });
  }

  private load(doc: Doc) {
    this.versions.clear();
    this.reports = [];
    this.saved(doc.version, doc.text);
    this.resetViews(doc.text);
    this.set({
      path: doc.path,
      name: doc.name,
      docx: doc.docx ?? null,
      text: doc.text,
      status: "live",
      dirty: false,
      conflict: null,
      outside: null,
      error: null,
      active: null,
    });
    this.restoreFolds(doc.path);
    this.project = null;
    this.refreshProject();
  }

  private connect(path: string) {
    const es = api.events(path, clientId);
    this.es = es;
    es.addEventListener("presence", (e) => {
      try {
        const list = JSON.parse((e as MessageEvent).data) as Presence[];
        const colors = colorsKey();
        setPresence(list);
        if (colorsKey() !== colors) this.recolor();
        this.reports = list.filter((p) => p.id !== clientId && typeof p.from === "number" && typeof p.to === "number");
        this.showPeers();
      } catch {
        // ignored: the next one carries the whole list
      }
    });
    es.addEventListener("collab", () => {
      void refreshCollab(path).then(() => this.recolor());
    });
    es.addEventListener("doc", (e) => {
      try {
        this.onRemote(JSON.parse((e as MessageEvent).data) as Doc);
      } catch {
        // a malformed event is ignored; the next one carries the full document again
      }
    });
    es.addEventListener("history", () => this.set({ historyTick: this.snap.historyTick + 1 }));
    es.addEventListener("missing", () => this.set({ status: "missing" }));
    es.onopen = () => {
      if (this.snap.status === "offline") this.set({ status: this.snap.dirty ? "saving" : "live" });
    };
    es.onerror = () => {
      if (this.es !== es) return;
      if (this.snap.status !== "conflict" && this.snap.status !== "missing") this.set({ status: "offline" });
    };
  }

  private onRemote(doc: Doc) {
    if (!this.snap.path || doc.path.toLowerCase() !== this.snap.path.toLowerCase()) return;
    if (doc.docx) this.set({ docx: doc.docx });
    if (doc.version === this.version) {
      if (["offline", "missing"].includes(this.snap.status)) this.set({ status: "live" });
      return;
    }
    const local = this.text;
    if (doc.text === local) {
      this.saved(doc.version, doc.text);
      this.set({ dirty: false, status: "live" });
      return;
    }
    if (this.inflight) {
      // which came first is not known yet: read the file again once the save is answered
      this.behindBy = this.behind && this.behindBy === null ? null : (doc.by ?? null);
      this.behind = true;
      return;
    }
    const prev = this.savedText;
    let shown = doc.text;
    if (local !== this.savedText) {
      // unsaved edits here and a change there: keep both when they touch different text
      const merged = merge3(this.savedText, local, doc.text);
      if (merged === null) {
        this.set({ conflict: doc, status: "conflict" });
        return;
      }
      shown = merged;
    }
    this.saved(doc.version, doc.text);
    this.applyRemote(shown);
    this.refreshAuthors();
    if (shown !== doc.text) this.requestSave("edit");
    else this.set({ status: "live", dirty: false, conflict: null });
    const summary = summarizeRemote(prev, doc.text, this.lang);
    // a participant's save names them; only a write nobody can name is an outside edit
    const by = doc.by ?? null;
    this.pulse(summary.fresh);
    if (by) {
      const wrote = peerWrote.of({ name: by, at: Date.now() });
      this.docView.dispatch({ effects: wrote });
      this.srcView.dispatch({ effects: wrote });
    }
    this.emit("remote", { summary, prev, next: doc.text, by });
    if (by === null && originalText(prev, this.lang) !== originalText(doc.text, this.lang)) this.set({ outside: { prev, next: doc.text, at: Date.now() } });
    forgetImages();
    this.refreshProject(800);
  }

  private applyRemote(text: string) {
    const cur = this.text;
    if (cur === text) return;
    this.docView.dispatch({
      changes: minimalChanges(cur, text),
      annotations: [remoteAnn.of(true), bypass.of(true), Transaction.addToHistory.of(false)],
    });
  }

  private pulse(ids: number[]) {
    if (!ids.length) return;
    const on = [setFresh.of(ids)];
    this.docView.dispatch({ effects: on });
    this.srcView.dispatch({ effects: on });
    if (this.freshTimer) clearTimeout(this.freshTimer);
    this.freshTimer = setTimeout(() => {
      const off = [setFresh.of([])];
      this.docView.dispatch({ effects: off });
      this.srcView.dispatch({ effects: off });
    }, 4000);
  }

  private requestSave(reason: SaveReason) {
    if (!this.pendingReason || this.pendingReason === "edit") this.pendingReason = reason;
    else if (reason !== "edit") this.pendingReason = reason;
    if (this.timer) clearTimeout(this.timer);
    if (this.snap.status !== "conflict") this.set({ status: "saving" });
    if (reason === "edit") this.timer = setTimeout(() => void this.flush(), DEBOUNCE);
    else void this.flush();
  }

  /** Save now (Ctrl+S, before switching files). */
  async saveNow(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    if (this.text !== this.savedText) {
      this.pendingReason ??= "edit";
      await this.flush();
    } else if (this.snap.status === "missing" && this.snap.path) {
      this.pendingReason = "edit";
      this.savedText = "\u0000";
      await this.flush();
    }
  }

  private async flush(): Promise<void> {
    if (this.inflight) {
      this.again = true;
      return;
    }
    const path = this.snap.path;
    if (!path || this.snap.conflict) return;
    const text = this.text;
    if (text === this.savedText) {
      this.pendingReason = null;
      if (this.snap.status === "saving") this.set({ status: "live", dirty: false });
      return;
    }
    const reason = this.pendingReason ?? "edit";
    this.pendingReason = null;
    this.inflight = true;
    this.set({ status: "saving" });
    try {
      const { from, to } = (this.srcView.hasFocus ? this.srcView : this.docView).state.selection.main;
      const r = await api.save(path, text, this.version, reason, { by: this.author(), client: clientId, caret: isShared() ? { from, to } : undefined });
      if (path !== this.snap.path) return;
      this.saved(r.version, r.merged && r.text !== undefined ? r.text : text);
      if (r.merged && r.text !== undefined) {
        // the server merged in changes made meanwhile: show them, keeping what was typed since
        const now = this.text;
        const shown = now === text ? r.text : merge3(text, now, r.text);
        if (shown === null) this.set({ conflict: { ...(await api.doc(path)) }, status: "conflict" });
        else this.applyRemote(shown);
      }
      const dirty = this.text !== this.savedText;
      this.set({ status: dirty ? "saving" : "saved", dirty, lastSaved: Date.now() });
      // the caret again, counted in the version just saved, so the others' carets catch up
      this.tellPresence(this.srcView.hasFocus ? this.srcView : this.docView);
      this.refreshAuthors();
      if (this.lang === "latex") this.refreshProject(1500);
      if (this.savedTimer) clearTimeout(this.savedTimer);
      this.savedTimer = setTimeout(() => {
        if (this.snap.status === "saved") this.set({ status: "live" });
      }, 1600);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.body?.doc) {
        this.set({ conflict: err.body.doc as Doc, status: "conflict" });
      } else if (err instanceof ApiError && err.status === 403) {
        // the role does not allow it: put back what is saved
        toast({ tone: "error", title: "Not saved", body: err.message, timeout: 6000 });
        this.applyRemote(this.savedText);
        this.set({ status: "live", dirty: false });
      } else {
        this.pendingReason = reason;
        this.set({ status: "offline", error: err instanceof Error ? err.message : String(err) });
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.flush(), 3000);
      }
    } finally {
      this.inflight = false;
      if (this.behind && path === this.snap.path) {
        this.behind = false;
        const by = this.behindBy;
        void api.doc(path).then((d) => this.onRemote({ ...d, by }), () => undefined);
      }
      if (this.again || (this.pendingReason && this.text !== this.savedText)) {
        this.again = false;
        if (this.snap.status !== "conflict") void this.flush();
      }
    }
  }

  private flushOnExit() {
    const path = this.snap.path;
    if (!path || this.text === this.savedText || this.snap.conflict) return;
    void api.save(path, this.text, this.version, this.pendingReason ?? "edit", { by: this.author(), client: clientId, keepalive: true }).catch(() => {});
  }

  /** Conflict: write the page's text over the disk version. */
  keepMine() {
    const c = this.snap.conflict;
    if (!c) return;
    this.saved(c.version, c.text);
    this.set({ conflict: null, status: "saving" });
    this.pendingReason = "edit";
    void this.flush();
  }

  /** Conflict: drop the page's unsaved edits and take the disk version. */
  loadDisk() {
    const c = this.snap.conflict;
    if (!c) return;
    if (this.timer) clearTimeout(this.timer);
    this.pendingReason = null;
    this.saved(c.version, c.text);
    this.applyRemote(c.text);
    this.set({ conflict: null, status: "live", dirty: false });
  }

  dismissOutside() {
    this.set({ outside: null });
  }

  /** Show an outside edit as suggestions over the text before it. */
  showOutsideAsSuggestions() {
    const o = this.snap.outside;
    if (!o) return;
    this.apply(diffToCritic(originalText(o.prev, this.lang), cleanText(o.next, this.lang)), "convert");
    this.set({ outside: null });
  }

  // ---------------------------------------------------------------- actions

  /** Replace the text through one undoable transaction (a page action). */
  apply(next: string, reason: SaveReason, selection?: number): boolean {
    const view = this.docView;
    const cur = view.state.doc.toString();
    if (cur === next) return false;
    const need = DECIDE.has(reason) ? "decide" : reason === "comment" ? "comment" : reason === "edit" && this.suggesting() ? "suggest" : "edit";
    if (!may(need)) {
      toast({ tone: "info", title: `You can ${ROLE_VERB[myRole()]} in this document`, timeout: 3500 });
      return false;
    }
    const spec: TransactionSpec = {
      changes: minimalChanges(cur, next),
      annotations: [bypass.of(true), reasonAnn.of(reason), Transaction.userEvent.of(`page.${reason}`), isolateHistory.of("full")],
    };
    if (selection !== undefined) spec.selection = EditorSelection.cursor(Math.min(selection, next.length));
    view.dispatch(spec);
    return true;
  }

  accept(id: number) {
    this.apply(accept(this.text, [id], this.lang), "accept");
  }
  reject(id: number) {
    this.apply(reject(this.text, [id], this.lang), "reject");
  }
  acceptAll() {
    this.apply(accept(this.text, undefined, this.lang), "accept-all");
  }
  rejectAll() {
    this.apply(reject(this.text, undefined, this.lang), "reject-all");
  }
  /** Remove a comment thread (its highlight keeps its text). */
  resolveThread(id: number) {
    this.apply(resolve(this.text, (c) => (c.id === id ? "accept" : "keep"), parse(this.text, this.lang)), "comment");
  }
  reply(id: number, note: string) {
    this.apply(reply(this.text, id, clean(note), this.author(), parse(this.text, this.lang)), "comment");
  }
  editNote(id: number, index: number, note: string) {
    this.apply(editNote(this.text, id, index, clean(note), parse(this.text, this.lang)), "comment");
  }
  removeNote(id: number, index: number) {
    this.apply(removeNote(this.text, id, index, parse(this.text, this.lang)), "comment");
  }
  comment(from: number, to: number, note: string) {
    this.apply(addComment(this.text, from, to, clean(note), this.author(), this.lang), "comment");
  }
  setConfig(config: Config) {
    this.apply(writeConfig(this.text, config, this.docFormat), "settings");
  }
  convertLegacy() {
    this.apply(convertLegacy(this.text), "convert");
  }
  restore(text: string) {
    this.apply(text, "restore");
  }

  // ---------------------------------------------------------------- Word files

  /** Write the accepted content into the .docx. */
  async docxApply() {
    const path = this.snap.path;
    if (!path || !this.snap.docx) return;
    await this.flush();
    try {
      const r = await api.docxApply(path);
      const n = r.changed + r.added + r.removed;
      toast({
        tone: r.notes.length ? "info" : "success",
        title: n ? `Applied to ${this.snap.name}: ${n} paragraph${n === 1 ? "" : "s"}` : "Nothing to apply",
        body: r.notes.length ? r.notes.join(" ") : undefined,
        timeout: r.notes.length ? 8000 : 3000,
      });
    } catch (err) {
      toast({ tone: "error", title: "Not applied", body: err instanceof Error ? err.message : String(err), timeout: 10000 });
    }
  }

  /** Download a copy with the changes tracked and the comments as Word comments. */
  docxExport() {
    const path = this.snap.path;
    if (!path || !this.snap.docx) return;
    const a = document.createElement("a");
    a.href = api.docxExportUrl(path, this.author());
    a.download = `${this.snap.name.replace(/\.docx$/i, "")} (tracked).docx`;
    a.click();
  }

  /** Start again from the .docx; the working copy goes to History first. */
  async docxReload() {
    const path = this.snap.path;
    if (!path || !this.snap.docx) return;
    try {
      await api.docxReload(path);
    } catch (err) {
      toast({ tone: "error", title: "Could not reload", body: err instanceof Error ? err.message : String(err) });
    }
  }

  /** Apply a formatting command to a view's selection (or a given range). */
  format(view: EditorView, name: FormatName, arg?: string | { rows: number; cols: number }, range?: { from: number; to: number }) {
    const state = view.state;
    if (state.readOnly) return;
    const src = state.doc.toString();
    const { from, to } = range ?? state.selection.main;
    let r: FormatResult;
    // plain text has no formatting, and a Word file's styles stay as Word has them
    if (this.lang === "plain" || this.docFormat === "docx") return;
    if (this.lang === "latex") r = this.texFormat(src, from, to, name, arg);
    else if (this.lang === "typst") r = this.typstFormat(src, from, to, name, arg);
    else switch (name) {
      case "bold":
      case "italic":
      case "strike":
      case "code":
      case "math":
        r = toggleInline(src, from, to, name);
        break;
      case "link":
        r = wrapLink(src, from, to, typeof arg === "string" ? arg : "https://");
        break;
      case "color":
        r = setColor(src, from, to, typeof arg === "string" ? arg : null);
        break;
      case "codeblock":
        r = insertBlock(src, from, to, "```", "```", "code");
        break;
      case "mathblock":
        r = insertBlock(src, from, to, "$$", "$$", "x^2");
        break;
      case "hr":
        r = insertBlock(src, from, from, "", "", "---");
        r = { ...r, anchor: r.edits[0].from + r.edits[0].insert.length, head: r.edits[0].from + r.edits[0].insert.length };
        break;
      case "table": {
        const size = typeof arg === "object" ? arg : { rows: 2, cols: 3 };
        const md = formatTable(emptyTable(size.rows, size.cols));
        r = insertBlock(src, from, from, "", "", md);
        const at = r.edits[0].from + r.edits[0].insert.indexOf("| ") + 2;
        r = { ...r, anchor: at, head: at + "Column 1".length };
        break;
      }
      default:
        r = toggleLines(src, from, to, name as LineFormat);
    }
    if (!r.edits.length) return;
    view.dispatch({
      changes: r.edits,
      selection: EditorSelection.range(r.anchor, r.head),
      userEvent: "input.format",
      annotations: [reasonAnn.of("format")],
      scrollIntoView: true,
    });
    view.focus();
  }

  /** The Typst form of a formatting command. */
  private typstFormat(src: string, from: number, to: number, name: FormatName, arg?: string | { rows: number; cols: number }): FormatResult {
    switch (name) {
      case "bold":
      case "italic":
      case "strike":
      case "code":
      case "math":
        return typstToggleInline(src, from, to, name);
      case "link":
        return typstWrapLink(src, from, to, typeof arg === "string" ? arg : "https://");
      case "color":
        return typstSetColor(src, from, to, typeof arg === "string" ? arg : null);
      case "codeblock":
        return typstCodeBlock(src, from, to);
      case "mathblock":
        return typstMathBlock(src, from, to);
      case "hr":
        return insertBlock(src, from, from, "", "", "#line(length: 100%)");
      case "table": {
        const size = typeof arg === "object" ? arg : { rows: 2, cols: 3 };
        const t = typstTable(size.rows, size.cols);
        const r = insertBlock(src, from, from, "", "", t.text);
        const at = r.edits[0].from + r.edits[0].insert.indexOf(t.text) + t.select[0];
        return { ...r, anchor: at, head: at + (t.select[1] - t.select[0]) };
      }
      default:
        return typstToggleLines(src, from, to, name as TypstLine);
    }
  }

  /** The LaTeX form of a formatting command. */
  private texFormat(src: string, from: number, to: number, name: FormatName, arg?: string | { rows: number; cols: number }): FormatResult {
    switch (name) {
      case "bold":
      case "italic":
      case "strike":
      case "code":
      case "math":
        return texToggleInline(src, from, to, name);
      case "link":
        return texWrapLink(src, from, to, typeof arg === "string" ? arg : "https://");
      case "color":
        return texSetColor(src, from, to, typeof arg === "string" ? arg : null);
      case "codeblock":
        return texInsertEnv(src, from, to, "verbatim", "code");
      case "mathblock":
        return texInsertEnv(src, from, to, "equation", "x^2");
      case "hr":
        return texInsertEnv(src, from, from, "center", "\\rule{0.5\\linewidth}{0.4pt}");
      case "table": {
        const size = typeof arg === "object" ? arg : { rows: 2, cols: 3 };
        const t = texTable(size.rows, size.cols);
        const lead = from === 0 ? "" : src[from - 1] !== "\n" ? "\n\n" : from > 1 && src[from - 2] !== "\n" ? "\n" : "";
        const after = from >= src.length ? "" : src[from] !== "\n" ? "\n\n" : "\n";
        const at = from + lead.length + t.select[0];
        return { edits: [{ from, to: from, insert: lead + t.text + after }], anchor: at, head: at + (t.select[1] - t.select[0]) };
      }
      case "task":
        return { edits: [], anchor: from, head: to };
      default:
        return texToggleLines(src, from, to, name as TexLine);
    }
  }

  /** Replace [from, to) as the user would by typing (so suggesting mode applies). */
  edit(from: number, to: number, insert: string, userEvent = "input") {
    this.docView.dispatch({
      changes: { from, to, insert },
      selection: EditorSelection.cursor(from + insert.length),
      userEvent,
      scrollIntoView: true,
    });
  }

  private formatTableAt(view: EditorView): boolean {
    const src = view.state.doc.toString();
    const pos = view.state.selection.main.head;
    const found = findTables(src).find((t) => pos >= t.start && pos <= t.end);
    if (!found) {
      toast({ tone: "info", title: "Put the cursor in a table to format it" });
      return true;
    }
    this.apply(src.slice(0, found.start) + formatTable(found.table) + src.slice(found.end), "format");
    return true;
  }

  private toggleTask(pos: number) {
    const src = this.text;
    const m = /^\[([ xX])\]/.exec(src.slice(pos, pos + 3));
    if (!m) return;
    const next = src.slice(0, pos + 1) + (m[1] === " " ? "x" : " ") + src.slice(pos + 2);
    this.apply(next, "edit");
  }

  private tableAction(index: number, action: TableAction) {
    const src = this.text;
    const found = findTables(src)[index];
    if (!found) return;
    if (action.op === "raw") {
      openAt(this.docView, "mdtable", found.start, found.end - found.start);
      return;
    }
    if (action.op === "format") {
      this.apply(src.slice(0, found.start) + formatTable(found.table) + src.slice(found.end), "format");
      return;
    }
    if (this.suggesting()) {
      if (action.op === "insertRow") this.apply(suggestRowInsert(src, found, action.at, this.author()), "edit");
      else if (action.op === "deleteRow") this.apply(suggestRowDelete(src, found, action.at, this.author()), "edit");
      else if (action.op === "align" || action.op === "setCell") this.apply(applyToSource(src, found, action), "format");
      else toast({ tone: "info", title: "Column changes and moves apply in Editing mode" });
      return;
    }
    this.apply(applyToSource(src, found, action), "format");
  }

  private tableCell(index: number, row: number, col: number, text: string) {
    const src = this.text;
    const found = findTables(src)[index];
    if (!found) return;
    const r = cellRange(found, src, row, col);
    if (!r) return;
    let insert = escapeCell(text);
    let { from, to } = r;
    // an empty cell's range sits between its pipes; keep a space on each side
    if (from === to) {
      if (src[from - 1] === "|") insert = ` ${insert}`;
      if (src[to] === "|") insert = `${insert} `;
    }
    if (src.slice(from, to) === insert) return;
    this.docView.dispatch({
      changes: { from, to, insert },
      userEvent: "input.table",
      annotations: [reasonAnn.of("edit")],
    });
  }

  /** The LaTeX table whose lines start at `at` in `view` (the editing view's text). */
  private texTableAt(view: EditorView, at: number) {
    const info = view.state.field(texInfoField, false);
    if (!info) return null;
    const src = view.state.doc.toString();
    const lineEnd = view.state.doc.lineAt(Math.min(at, src.length)).to;
    const env = info.scan.envs.find((e) => e.start >= at && e.start <= lineEnd && parseTabular(src, e));
    return env ? { src, env, table: parseTabular(src, env)! } : null;
  }

  private texTableCell(view: EditorView, at: number, row: number, col: number, text: string) {
    if (view !== this.docView) return;
    const found = this.texTableAt(view, at);
    if (!found) return;
    const edit = setCellEdit(found.src, found.table, row, col, clean(text));
    if (!edit) return;
    // typed, so suggesting mode makes it a suggestion inside the cell
    view.dispatch({ changes: edit, userEvent: "input.table", annotations: [reasonAnn.of("edit")] });
  }

  private texTableAction(view: EditorView, at: number, action: TexTableOp | { op: "source" }) {
    const found = this.texTableAt(view, at);
    if (!found) return;
    if (action.op === "source") {
      const line = view.state.doc.lineAt(found.env.start);
      const end = view.state.doc.lineAt(found.env.end).to;
      openAt(view, "textable", line.from, end - line.from);
      return;
    }
    if (view !== this.docView) return;
    if (this.suggesting()) {
      toast({ tone: "info", title: "Rows and columns change in Editing mode" });
      return;
    }
    const edits = tableOpEdits(found.src, found.table, action);
    if ("error" in edits) {
      toast({ tone: "info", title: edits.error });
      return;
    }
    view.dispatch({
      changes: edits,
      annotations: [bypass.of(true), reasonAnn.of("format"), Transaction.userEvent.of("page.format"), isolateHistory.of("full")],
    });
  }

  /** The whole document as it would be submitted. */
  cleanText(): string {
    return cleanText(this.text, this.lang);
  }
}

/** Notes are one paragraph: collapse runs of whitespace with line breaks. */
function clean(note: string): string {
  return note.replace(/\s*\n\s*/g, " ").trim();
}

export const controller = new Controller();

export function useDoc(): DocSnapshot {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot);
}

export { describeSummary };
