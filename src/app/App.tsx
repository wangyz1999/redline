import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { amount, cleanText, diffToCritic, docStats, formatOf, hasLegacyMarkup, hasPdf, isSuggestion, langOf, originalText, parse, uiCommand, type Change, type InboxItem, type Tip, type UiExtension } from "../core/index.ts";
import { Banner, Toasts, VersionBanner, Welcome } from "./components/Chrome.tsx";
import { ExportDialog, HelpDialog, SettingsDialog } from "./components/Dialogs.tsx";
import { ShareDialog } from "./components/Share.tsx";
import { joinFromLink, refreshCollab, setGuest, useCollab } from "./lib/collab.ts";
import { DocOverlays } from "./components/DocOverlays.tsx";
import { EditorToolbar } from "./components/EditorToolbar.tsx";
import { LeftPanel } from "./components/LeftPanel.tsx";
import { PdfPane } from "./components/PdfPane.tsx";
import { DocxBar } from "./components/DocxBar.tsx";
import { Inbox } from "./components/Inbox.tsx";
import { Palette, type PaletteRun } from "./components/Palette.tsx";
import { PeekLayer } from "./components/Peek.tsx";
import { feedItems, type CardContext, type FeedFilter } from "./components/ReviewFeed.tsx";
import { RightPanel } from "./components/RightPanel.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { TooltipLayer } from "./components/ui.tsx";
import { api, type HistoryEntry } from "./lib/api.ts";
import { addSummaries, describeSummary, isFeedItem, isHumanAuthor, type RemoteSummary } from "./lib/changes.ts";
import { registerPageCommands, runAction, runCommand, settingsPatch, PAGE_COMMANDS, type Handler, type PageCommandId } from "./lib/commands.ts";
import { syncExtensions, useExtPanels } from "./lib/extensions.ts";
import { I } from "./lib/icons.tsx";
import { buildOutline, type OutlineItem } from "./lib/outline.ts";
import { EDITOR_FONTS, READING_FONTS, chooseProfile, connectUi, fontFamily, loadUi, onRun, setSettings, useResolvedTheme, useSettings, useUi, type Settings } from "./lib/settings.ts";
import { dismiss, keyed, toast } from "./lib/toast.ts";
import { cx, inTextField } from "./lib/util.ts";
import { controller, useDoc } from "./state/controller.ts";

/** Puts a CodeMirror view's DOM into this element (the views live in the controller). */
function EditorMount({ view, className, hidden }: { view: EditorView; className: string; hidden?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.appendChild(view.dom);
    view.requestMeasure();
    return () => {
      if (view.dom.parentElement === el) el.removeChild(view.dom);
    };
  }, [view]);
  useEffect(() => {
    if (!hidden) view.requestMeasure();
  }, [hidden, view]);
  return <div ref={ref} className={className} style={hidden ? { display: "none" } : undefined} />;
}

/** Settings changes made for `by`: the person's, or an agent's (a command it ran, shown with Undo). */
const asWho = (by: string) => (p: Partial<Settings>) => setSettings(p, by === "user" ? {} : { by, force: true });

const TIPS_SEEN = "redline.tips.seen";
const TIP_SESSION = "redline.tip.shown";

async function post(url: string, body: unknown): Promise<any> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error ?? res.statusText);
  return j;
}

/** Commands whose effect is a settings change (the settings toast names the agent). */
const SETTING_COMMANDS = new Set(["panel.left.toggle", "panel.right.toggle", "budget.show", "review.show", "files.open", "pdf.compile"]);

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.innerWidth < 1200);
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth < 1200);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return narrow;
}

export function App() {
  const [settings, set] = useSettings();
  const doc = useDoc();
  const narrow = useNarrow();
  const [leftOverlay, setLeftOverlay] = useState(false);
  const [rightOverlay, setRightOverlay] = useState(false);
  const leftOpen = narrow ? leftOverlay : settings.leftOpen;
  const rightOpen = narrow ? rightOverlay : settings.rightOpen;
  const [dialog, setDialog] = useState<"settings" | "help" | "export" | "palette" | "share" | null>(null);
  const collab = useCollab();
  const guest = collab.guest;
  const ui = useUi();
  const extPanels = useExtPanels();
  const [extTab, setExtTab] = useState<{ left: string | null; right: string | null }>({ left: null, right: null });
  const [tip, setTip] = useState<Tip | null>(null);
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [authorFilter, setAuthorFilter] = useState<string | null>(null);
  const [replying, setReplying] = useState<number | null>(null);
  const [hoverCard, setHoverCard] = useState<number | null>(null);
  const [freshCards, setFreshCards] = useState<Set<number>>(new Set());
  const [version, setVersion] = useState<{ entry: HistoryEntry; text: string; compare: boolean } | null>(null);
  const [showMarkup, setShowMarkup] = useState(false);
  const [currentLine, setCurrentLine] = useState<number | null>(null);
  const [filesFocus, setFilesFocus] = useState(0);
  const [booted, setBooted] = useState(false);
  const me = controller.author();
  /** A run of agent writes, summed for the one toast that reports it. */
  const remoteRef = useRef<RemoteSummary | null>(null);
  const resolvedTheme = useResolvedTheme(settings.theme);

  // ---- typography and theme variables
  useLayoutEffect(() => {
    const s = document.documentElement.style;
    s.setProperty("--reading-font", fontFamily(READING_FONTS, settings.readingFont));
    s.setProperty("--reading-size", `${settings.fontSize}px`);
    s.setProperty("--reading-lh", String(settings.lineHeight));
    s.setProperty("--measure", String(settings.measure));
    s.setProperty("--editor-font", fontFamily(EDITOR_FONTS, settings.editorFont));
    s.setProperty("--editor-size", `${settings.editorFontSize}px`);
    requestAnimationFrame(() => {
      controller.docView.requestMeasure();
      controller.srcView.requestMeasure();
      controller.previewView.requestMeasure();
    });
  }, [settings.readingFont, settings.fontSize, settings.lineHeight, settings.measure, settings.editorFont, settings.editorFontSize]);

  useEffect(() => {
    controller.setMode(settings.mode);
  }, [settings.mode]);

  // ---- open the first file
  useEffect(() => {
    (async () => {
      // an invitation link: join first, then this page is a guest with one document
      const joinError = await joinFromLink().catch((err: Error) => err.message);
      if (joinError) toast({ tone: "error", title: "Could not join", body: joinError, timeout: 8000 });
      const session = await api.session().catch(() => null);
      if (session?.guest) {
        setGuest(session.guest);
        controller.roleChanged();
        if (session.initial && (await controller.open(session.initial))) return setBooted(true);
        return setBooted(true);
      }
      const fromUrl = new URL(location.href).searchParams.get("file");
      if (fromUrl && (await controller.open(fromUrl))) return setBooted(true);
      if (session?.initial && (await controller.open(session.initial))) return setBooted(true);
      const recent = await api.recent().catch(() => []);
      const first = recent.find((f) => f.exists);
      if (first && (await controller.open(first.path))) return setBooted(true);
      controller.close();
      setBooted(true);
    })();
  }, []);

  // ---- keep ?file= in the URL
  useEffect(() => {
    if (!doc.path || doc.status === "error" || doc.status === "loading") return;
    const url = new URL(location.href);
    if (url.searchParams.get("file") === doc.path) return;
    url.searchParams.set("file", doc.path);
    history.replaceState(null, "", url);
    document.title = `${doc.name} · redline`;
  }, [doc.path, doc.status, doc.name]);

  // ---- the page's setup: follow it live, and pick it again when a file opens
  useEffect(() => connectUi(), []);
  const loadedPath = doc.status === "loading" ? undefined : doc.status === "error" ? null : doc.path;
  useEffect(() => {
    if (loadedPath === undefined) return;
    void loadUi(loadedPath, true);
    void refreshCollab(loadedPath).then(() => controller.roleChanged());
  }, [loadedPath]);
  useEffect(() => controller.setAuthorsView(settings.authors), [settings.authors]);
  useEffect(() => {
    let el = document.getElementById("rl-ui-css") as HTMLStyleElement | null;
    if (!ui?.css) return void el?.remove();
    if (!el) {
      el = document.createElement("style");
      el.id = "rl-ui-css";
      document.head.append(el);
    }
    el.textContent = ui.css;
  }, [ui?.css]);
  useEffect(() => syncExtensions(ui?.extensions ?? []), [ui?.extensions]);

  const openFile = useCallback(async (path: string) => {
    setVersion(null);
    const ok = await controller.open(path);
    if (!ok) toast({ tone: "error", title: "Could not open the file", body: controller.getSnapshot().error ?? path, timeout: 6000 });
    if (narrow) setLeftOverlay(false);
  }, [narrow]);

  // ---- derived document state
  const text = useDeferredValue(doc.text);
  const lang = langOf(doc.path);
  const format = formatOf(doc.path);
  const parsed = useMemo(() => parse(text, lang), [text, lang]);
  const stats = useMemo(() => (doc.path ? docStats(text, {}, lang) : null), [text, doc.path, lang]);
  const outline = useMemo<OutlineItem[]>(() => buildOutline(text, parsed, stats, lang), [text, parsed, stats, lang]);
  const legacy = useMemo(() => lang === "markdown" && hasLegacyMarkup(text), [text, lang]);
  const pending = parsed.changes.filter(isSuggestion).length;
  const budgetShown = ui ? ui.budget : stats?.config.limit != null;
  const rightTab = settings.rightTab === "budget" && !budgetShown ? "review" : settings.rightTab;
  /** The review feed is on screen, so news shows there rather than in a toast. */
  const reviewingRef = useRef(false);
  reviewingRef.current = rightOpen && rightTab === "review" && !extTab.right;
  const leftTabs = ui?.profile?.panels?.left?.length ? ui.profile.panels.left : undefined;
  const comments = parsed.changes.filter((c) => isFeedItem(c) && !isSuggestion(c)).length;

  const showPanelRight = useCallback(
    (tab: "review" | "budget", by = "user") => {
      const as = asWho(by);
      setExtTab((t) => ({ ...t, right: null }));
      as({ rightTab: tab });
      if (narrow) setRightOverlay(true);
      else as({ rightOpen: true });
    },
    [narrow],
  );

  // ---- events from the controller
  useEffect(() => {
    const offs = [
      controller.on("remote", ({ summary, by }) => {
        setFreshCards(new Set(summary.fresh));
        setTimeout(() => setFreshCards(new Set()), 4000);
        const news = describeSummary(summary);
        // a participant typing shows as their caret; the review feed shows what arrived (fresh
        // cards light up): no toast over either
        if ((news && reviewingRef.current) || (by && !news)) {
          const open = keyed("remote");
          if (open && news) dismiss(open.id);
          return;
        }
        // one toast for a run of writes: it updates in place with the running total
        const total = (remoteRef.current = keyed("remote") && remoteRef.current ? addSummaries(remoteRef.current, summary) : summary);
        const what = describeSummary(total);
        const names = by ? [by, ...total.authors.filter((a) => a !== by)] : total.authors;
        const people = names.filter((a) => isHumanAuthor(a, controller.author()));
        const who = names.length ? names.map((a) => `@${a}`).join(", ") : "The agent";
        toast({
          tone: names.length && people.length === names.length ? "info" : "agent",
          who: names[0],
          title: what ? `${who} updated the file` : "The file changed on disk",
          body: what || "Edited outside redline",
          actions: total.newSuggestions || total.newComments || total.newReplies ? [{ label: "Review", run: () => showPanelRight("review") }] : undefined,
          timeout: 7000,
          key: "remote",
        });
      }),
      controller.on("openThread", ({ id }) => {
        showPanelRight("review");
        setFilter("all");
        setAuthorFilter(null);
        controller.setActive(id);
      }),
      controller.on("openBudget", () => showPanelRight("budget")),
      controller.on("openFile", ({ path }) => void openFile(path)),
      // a go-to lands in the document itself, not a history version or a preview
      controller.on("navigated", () => {
        setVersion(null);
        if (docModeRef.current !== "markup") set({ docMode: "markup" });
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [showPanelRight, openFile, set]);
  const docModeRef = useRef(settings.docMode);
  docModeRef.current = settings.docMode;

  // ---- previews: Final / Original / a history version
  const previewText = useMemo(() => {
    if (version) return version.compare ? diffToCritic(cleanText(version.text, lang), cleanText(text, lang)) : version.text;
    if (settings.docMode === "final") return cleanText(text, lang);
    if (settings.docMode === "original") return originalText(text, lang);
    return null;
  }, [version, settings.docMode, text, lang]);
  useEffect(() => {
    if (previewText !== null) controller.showPreview(previewText);
  }, [previewText]);
  const previewing = previewText !== null;

  useEffect(() => {
    controller.setShowMarkup(showMarkup);
  }, [showMarkup]);

  // ---- scroll spy for the outline
  useEffect(() => {
    const view = settings.view === "markdown" ? controller.srcView : previewing ? controller.previewView : controller.docView;
    if (!view.dom.isConnected) return;
    const onScroll = () => {
      const top = view.scrollDOM.getBoundingClientRect().top;
      const block = view.lineBlockAtHeight(top - view.documentTop + 72);
      const line = view.state.doc.lineAt(Math.min(block.from, view.state.doc.length)).number;
      let cur: number | null = null;
      for (const h of outline) if (h.line <= line) cur = h.line;
      setCurrentLine(cur ?? outline[0]?.line ?? null);
    };
    onScroll();
    view.scrollDOM.addEventListener("scroll", onScroll, { passive: true });
    return () => view.scrollDOM.removeEventListener("scroll", onScroll);
  }, [outline, settings.view, previewing]);

  // ---- review navigation
  const items = useMemo(() => feedItems(parsed, filter, authorFilter), [parsed, filter, authorFilter]);
  const select = useCallback((id: number) => {
    controller.setActive(id, { scroll: true, flash: true });
  }, []);
  const step = useCallback(
    (dir: 1 | -1) => {
      if (!items.length) return;
      const k = items.findIndex((c) => c.id === doc.active);
      const next = items[k < 0 ? (dir > 0 ? 0 : items.length - 1) : Math.max(0, Math.min(items.length - 1, k + dir))];
      select(next.id);
    },
    [items, doc.active, select],
  );

  const toggleLeft = useCallback((by = "user") => (narrow ? setLeftOverlay((v) => !v) : asWho(by)({ leftOpen: !settings.leftOpen })), [narrow, settings.leftOpen]);
  const toggleRight = useCallback((by = "user") => (narrow ? setRightOverlay((v) => !v) : asWho(by)({ rightOpen: !settings.rightOpen })), [narrow, settings.rightOpen]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && e.shiftKey && k === "p") {
        e.preventDefault();
        setDialog((d) => (d === "palette" ? null : "palette"));
        return;
      }
      if (mod && e.shiftKey && k === "b") {
        e.preventDefault();
        toggleLeft();
        return;
      }
      if (mod && !e.shiftKey && (e.key === "." || e.code === "Period")) {
        e.preventDefault();
        toggleRight();
        return;
      }
      if (mod && e.shiftKey && k === "e") {
        e.preventDefault();
        set({ mode: settings.mode === "editing" ? "suggesting" : "editing" });
        return;
      }
      if (e.altKey && !mod && ["1", "2", "3", "4"].includes(e.key)) {
        if (e.key === "4" && !hasPdf(formatOf(controller.getSnapshot().path))) return;
        e.preventDefault();
        set({ view: (["document", "split", "markdown", "pdf"] as const)[Number(e.key) - 1] });
        return;
      }
      if (mod && k === "s") {
        e.preventDefault();
        void controller.saveNow();
        return;
      }
      // back from a go-to (the editors handle it first when they have the focus)
      if (e.altKey && !mod && !e.shiftKey && e.key === "ArrowLeft" && !e.defaultPrevented && !inTextField()) {
        if (controller.back()) e.preventDefault();
        return;
      }
      // menus, peeks and the palette take the keys; status toasts and chips do not
      if (inTextField() || dialog || document.querySelector(".rl-pop:not([role=status])")) return;
      if (mod && k === "z") {
        e.preventDefault();
        if (e.shiftKey) controller.redo();
        else controller.undo();
        return;
      }
      if (mod && k === "y") {
        e.preventDefault();
        controller.redo();
        return;
      }
      if (mod || e.altKey) return;
      const active = doc.active !== null ? parsed.changes[doc.active] : undefined;
      if (e.key === "?") {
        e.preventDefault();
        setDialog("help");
      } else if (k === "j") step(1);
      else if (k === "k") step(-1);
      else if (k === "a" && active && isSuggestion(active)) controller.accept(active.id);
      else if (k === "r" && active && isSuggestion(active)) controller.reject(active.id);
      else if (k === "e" && active && !isSuggestion(active)) controller.resolveThread(active.id);
      else if (k === "c" && active) {
        e.preventDefault();
        showPanelRight("review");
        setReplying(active.id);
      } else if (e.key === "Enter" && active) controller.setActive(active.id, { scroll: true, flash: true });
      else if (e.key === "Escape") {
        if (version) setVersion(null);
        else controller.setActive(null);
      } else return;
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [toggleLeft, toggleRight, set, settings.mode, dialog, doc.active, parsed, step, version, showPanelRight]);

  // ---- card context
  const ctx: CardContext = useMemo(
    () => ({
      src: text,
      me,
      eol: stats?.config.eol ?? "lf",
      stats,
      sectionOf: (c: Change) => {
        // the innermost section holding the change (a LaTeX abstract sits inside the front matter)
        const holding = (stats?.sections ?? []).filter((x) => c.start >= x.start && c.start < x.end).sort((a, b) => a.end - a.start - (b.end - b.start));
        const s = holding[0] ?? stats?.sections.find((x) => c.start < x.start);
        return s ? { title: s.title, counted: amount(s.counted, stats!.config.unit) } : null;
      },
    }),
    [text, me, stats],
  );

  const openVersion = useCallback(
    async (entry: HistoryEntry) => {
      if (!doc.path) return;
      try {
        const r = await api.historyEntry(doc.path, entry.id);
        setVersion({ entry: r.entry, text: r.text, compare: false });
      } catch (err) {
        toast({ tone: "error", title: "Could not load that version", body: String((err as Error).message ?? err) });
      }
    },
    [doc.path],
  );

  const jumpToItem = useCallback((it: OutlineItem) => {
    setVersion(null);
    if (settings.docMode !== "markup") set({ docMode: "markup" });
    requestAnimationFrame(() => controller.jumpTo(it.from));
    if (narrow) setLeftOverlay(false);
  }, [narrow, settings.docMode, set]);

  const jumpToLine = useCallback((line: number) => {
    const d = controller.docView.state.doc;
    const at = d.line(Math.max(1, Math.min(line, d.lines))).from;
    controller.jumpTo(at);
  }, []);

  /** A compile error: its line here, or the file it is in (opened at that line). */
  const jumpToError = useCallback(
    async (file: string, line: number) => {
      const here = controller.getSnapshot().path;
      if (here && file.replace(/\\/g, "/").toLowerCase() !== here.replace(/\\/g, "/").toLowerCase()) {
        const ok = await controller.open(file);
        if (!ok) return;
      }
      requestAnimationFrame(() => jumpToLine(line));
    },
    [jumpToLine],
  );

  // ---- commands: the palette, hint and question buttons, and `redline ui run`
  const openFiles = (by = "user") => {
    const as = asWho(by);
    setExtTab((t) => ({ ...t, left: null }));
    as({ leftTab: "files" });
    if (narrow) setLeftOverlay(true);
    else as({ leftOpen: true });
    setFilesFocus((n) => n + 1);
  };
  const sectionLine = (arg: string): number | null => {
    const list = stats?.sections ?? [];
    const t = arg.trim().toLowerCase();
    const s = /^\d+$/.test(t) ? list[Number(t) - 1] : (list.find((x) => x.title.toLowerCase() === t) ?? list.find((x) => x.title.toLowerCase().startsWith(t)));
    return s ? s.line : null;
  };
  const handlers: Record<PageCommandId, Handler> = {
    palette: () => setDialog("palette"),
    "settings.open": () => setDialog("settings"),
    "help.open": () => setDialog("help"),
    "export.open": () => setDialog("export"),
    "share.open": (_a, by) => {
      if (by !== "user" || !doc.path) return;
      setDialog("share");
    },
    "files.open": (_a, by) => openFiles(by),
    "doc.save": () => controller.saveNow(),
    "pdf.compile": (_a, by) => {
      if (!hasPdf(format)) throw new Error("only LaTeX and Typst files compile to a PDF");
      if (settings.view !== "pdf") asWho(by)({ view: "pdf" });
      else controller.requestCompile();
    },
    "docx.apply": (_a, by) => {
      if (by !== "user" || format !== "docx") return;
      void controller.docxApply();
    },
    "docx.export": () => {
      if (format !== "docx") throw new Error("not a Word file");
      controller.docxExport();
    },
    "panel.left.toggle": (_a, by) => toggleLeft(by),
    "panel.right.toggle": (_a, by) => toggleRight(by),
    "budget.show": (_a, by) => {
      if (!budgetShown) asWho(by)({ budgetPanel: "show" });
      showPanelRight("budget", by);
    },
    "review.show": (_a, by) => showPanelRight("review", by),
    "outline.collapse": () => controller.collapseAll(),
    "outline.expand": () => controller.expandAll(),
    "markup.toggle": () => setShowMarkup((v) => !v),
    "review.next": () => step(1),
    "review.prev": () => step(-1),
    "review.acceptAll": (_a, by) => {
      if (by === "user") controller.acceptAll();
    },
    "review.rejectAll": (_a, by) => {
      if (by === "user") controller.rejectAll();
    },
    "goto.line": (arg) => {
      const n = Number(arg);
      if (!Number.isInteger(n) || n < 1) throw new Error("goto.line takes a line number");
      setVersion(null);
      jumpToLine(n);
    },
    "goto.section": (arg) => {
      const line = sectionLine(arg ?? "");
      if (line === null) throw new Error(`no section ${arg}`);
      setVersion(null);
      jumpToLine(line);
    },
    "goto.change": (arg) => {
      const id = Number(String(arg ?? "").replace(/^#/, ""));
      if (!parsed.changes[id]) throw new Error(`no change #${arg}`);
      showPanelRight("review");
      select(id);
    },
    open: (arg) => {
      if (!arg) throw new Error("open takes a path");
      void openFile(arg);
    },
  };
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  useEffect(
    () => registerPageCommands(Object.fromEntries(PAGE_COMMANDS.map((id) => [id, (arg: string | undefined, by: string) => handlersRef.current[id](arg, by)])) as Record<PageCommandId, Handler>),
    [],
  );
  const pathRef = useRef(doc.path);
  pathRef.current = doc.path;
  useEffect(
    () =>
      onRun(async ({ command, arg, by }) => {
        const cmd = uiCommand(command);
        if (cmd?.personOnly) return;
        try {
          if (!(await runCommand(command, arg, by))) return;
        } catch (err) {
          toast({ tone: "error", title: `@${by}: ${cmd?.label ?? command}`, body: String((err as Error).message ?? err) });
          return;
        }
        if (SETTING_COMMANDS.has(command)) return;
        const label = cmd?.label ?? command.split(".").pop()!;
        toast({
          tone: "agent",
          who: by,
          title: `@${by}: ${label}${arg ? ` ${arg}` : ""}`,
          actions: command.startsWith("goto.") ? [{ label: "Back", run: () => controller.back() }] : undefined,
          timeout: 6000,
        });
      }),
    [],
  );
  const runPalette = useCallback(
    (r: PaletteRun) => {
      const go = async () => {
        if (r.kind === "command") await runCommand(r.id, r.arg, "user");
        else if (r.kind === "set") setSettings(settingsPatch({ [r.id]: r.value }));
        else if (pathRef.current) await chooseProfile(pathRef.current, r.id);
      };
      go().catch((err) => toast({ tone: "error", title: "Could not do that", body: String((err as Error).message ?? err) }));
    },
    [],
  );
  const available = useCallback(
    (id: string) => {
      if (id === "pdf.compile") return hasPdf(format);
      if (id.startsWith("docx.")) return format === "docx";
      if (!doc.path) return ["palette", "settings.open", "help.open", "files.open", "open", "panel.left.toggle"].includes(id) || id.startsWith("ext.");
      return true;
    },
    [format, doc.path],
  );

  // ---- what the page shows, for `redline ui` and `redline context`
  useEffect(() => {
    const t = setTimeout(() => {
      void post("/api/ui/report", {
        path: doc.path && doc.status !== "error" ? doc.path : null,
        profile: ui?.profile?.id ?? null,
        view: settings.view === "pdf" && !hasPdf(format) ? "document" : settings.view,
        panels: { left: narrow ? leftOverlay : settings.leftOpen, right: narrow ? rightOverlay : settings.rightOpen, leftTab: extTab.left ?? settings.leftTab, rightTab: extTab.right ?? rightTab, budget: budgetShown },
        theme: settings.theme,
        shownTheme: resolvedTheme,
        mode: settings.mode,
        docMode: settings.docMode,
        narrow,
      }).catch(() => undefined);
    }, 400);
    return () => clearTimeout(t);
  }, [doc.path, doc.status, ui?.profile?.id, settings.view, settings.leftOpen, settings.rightOpen, settings.leftTab, rightTab, settings.theme, settings.mode, settings.docMode, narrow, leftOverlay, rightOverlay, extTab, budgetShown, resolvedTheme, format]);

  // ---- hints, questions, tips and extensions waiting to be turned on
  const answer = useCallback(async (item: InboxItem, label: string, command?: string) => {
    try {
      if (item.kind === "question") await post("/api/ui/answer", { id: item.id, label });
      else await post("/api/ui/dismiss", { id: item.id });
      if (command) await runAction(command, "user", pathRef.current);
    } catch (err) {
      toast({ tone: "error", title: "Could not do that", body: String((err as Error).message ?? err) });
    }
    void loadUi(pathRef.current);
  }, []);
  const dismissItem = useCallback(async (item: InboxItem) => {
    await post("/api/ui/dismiss", { id: item.id }).catch(() => undefined);
    void loadUi(pathRef.current);
  }, []);
  const extension = useCallback(async (ext: UiExtension, on: boolean) => {
    try {
      await post(on ? "/api/ext/enable" : "/api/ext/disable", { id: ext.id });
    } catch (err) {
      toast({ tone: "error", title: `Could not change ${ext.name}`, body: String((err as Error).message ?? err) });
    }
    void loadUi(pathRef.current);
  }, []);
  // a built-in tip for this kind of document: each one once, at most one per session
  useEffect(() => {
    if (!ui?.tips.length || !settings.tips || !doc.path) return;
    let seen: string[] = [];
    try {
      if (sessionStorage.getItem(TIP_SESSION)) return;
      seen = JSON.parse(localStorage.getItem(TIPS_SEEN) ?? "[]");
    } catch {
      return;
    }
    const next = ui.tips.find((t) => !seen.includes(t.id));
    if (!next) return;
    const t = setTimeout(() => {
      setTip(next);
      try {
        sessionStorage.setItem(TIP_SESSION, next.id);
        localStorage.setItem(TIPS_SEEN, JSON.stringify([...seen, next.id]));
      } catch {
        // the tip still shows
      }
    }, 2500);
    return () => clearTimeout(t);
  }, [ui?.profile?.id, ui?.tips, settings.tips, doc.path]);
  useEffect(() => {
    if (!settings.tips) setTip(null);
  }, [settings.tips]);

  const target = useCallback(() => {
    const src = controller.srcView;
    if (settings.view === "markdown") return src;
    if (settings.view === "split" && src.hasFocus) return src;
    if (settings.view === "split" && lastFocus.current === "src") return src;
    return controller.docView;
  }, [settings.view]);
  const lastFocus = useRef<"doc" | "src">("doc");
  useEffect(() => {
    const d = () => (lastFocus.current = "doc");
    const s = () => (lastFocus.current = "src");
    controller.docView.contentDOM.addEventListener("focus", d);
    controller.srcView.contentDOM.addEventListener("focus", s);
    return () => {
      controller.docView.contentDOM.removeEventListener("focus", d);
      controller.srcView.contentDOM.removeEventListener("focus", s);
    };
  }, []);

  // ---- split divider
  const centerRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    setDragging(true);
    const el = centerRef.current!;
    const move = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      set({ split: Math.max(0.25, Math.min(0.75, (ev.clientX - r.left) / r.width)) });
    };
    const up = () => {
      setDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      controller.docView.requestMeasure();
      controller.srcView.requestMeasure();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // the PDF view is for LaTeX files; a markdown file shows the document instead
  const view = settings.view === "pdf" && !hasPdf(format) ? "document" : settings.view;
  const hasFile = !!doc.path && doc.status !== "error";
  const showDoc = view !== "markdown";
  const showSrc = view === "split" || view === "markdown";
  const sideBySide = view === "split" || view === "pdf";

  const left = (
    <LeftPanel
      tab={hasFile ? settings.leftTab : "files"}
      onTab={(leftTab) => set({ leftTab })}
      tabs={leftTabs}
      only={guest ? ["outline"] : undefined}
      extPanels={extPanels.filter((p) => p.side === "left")}
      extTab={extTab.left}
      onExtTab={(left) => setExtTab((t) => ({ ...t, left }))}
      outline={outline}
      current={currentLine}
      onJump={jumpToItem}
      onCollapseAll={() => controller.collapseAll()}
      onExpandAll={() => controller.expandAll()}
      path={doc.path}
      historyTick={doc.historyTick}
      viewing={version?.entry.id ?? null}
      onOpen={(p) => void openFile(p)}
      onVersion={(e) => void openVersion(e)}
      filesFocus={filesFocus}
    />
  );
  const right = (
    <RightPanel
      tab={rightTab}
      budget={budgetShown}
      extPanels={extPanels.filter((p) => p.side === "right")}
      extTab={extTab.right}
      onExtTab={(right) => setExtTab((t) => ({ ...t, right }))}
      onTab={(rightTab) => set({ rightTab })}
      parsed={parsed}
      stats={stats}
      text={text}
      ctx={ctx}
      active={doc.active}
      hover={hoverCard}
      fresh={freshCards}
      filter={filter}
      setFilter={setFilter}
      author={authorFilter}
      setAuthor={setAuthorFilter}
      replying={replying}
      setReplying={setReplying}
      onSelect={select}
      onJumpLine={jumpToLine}
      path={doc.path}
      onClose={narrow ? () => setRightOverlay(false) : undefined}
    />
  );

  return (
    <div className="flex h-full flex-col bg-bg text-fg">
      <TopBar
        doc={doc}
        settings={settings}
        set={set}
        format={format}
        pending={pending}
        comments={comments}
        narrow={narrow}
        onToggleLeft={() => toggleLeft()}
        onToggleRight={() => toggleRight()}
        onSettings={() => setDialog("settings")}
        onHelp={() => setDialog("help")}
        onExport={() => setDialog("export")}
        onOpenFiles={() => openFiles()}
        guest={guest ? { role: guest.role, owner: guest.owner } : null}
        me={me}
        canShare={!guest || guest.owner}
        onShare={() => setDialog("share")}
        profile={ui?.profile ?? null}
        profiles={ui?.profiles ?? []}
        onProfile={(id) => {
          if (doc.path) void chooseProfile(doc.path, id).catch((err) => toast({ tone: "error", title: "Could not change the profile", body: String(err.message ?? err) }));
        }}
        onShowReview={(f) => {
          setFilter(f);
          showPanelRight("review");
        }}
      />
      <div className="relative flex min-h-0 flex-1">
        {leftOpen && !narrow && <aside className="w-[272px] flex-none border-r border-line bg-panel" aria-label="Outline, files and history">{left}</aside>}
        <main className="relative flex min-w-0 flex-1 flex-col bg-paper">
          {!booted ? null : !hasFile ? (
            <Welcome onOpen={(p) => void openFile(p)} error={doc.status === "error" ? doc.error : null} />
          ) : (
            <>
              {doc.conflict && (
                <Banner
                  tone="warn"
                  icon={I.warn}
                  title="The file changed on disk while you were editing"
                  actions={
                    <>
                      <button type="button" className="rl-btn is-sm is-outline" onClick={() => controller.keepMine()}>
                        Keep mine
                      </button>
                      <button type="button" className="rl-btn is-sm is-primary" onClick={() => controller.loadDisk()}>
                        Load the disk version
                      </button>
                    </>
                  }
                >
                  Your unsaved edits are not on disk.
                </Banner>
              )}
              {doc.status === "missing" && (
                <Banner tone="warn" icon={I.warn} title="The file is gone from disk" actions={<button type="button" className="rl-btn is-sm is-outline" onClick={() => void controller.saveNow()}>Write it again</button>}>
                  It was moved or deleted.
                </Banner>
              )}
              {doc.outside && !doc.conflict && (
                <Banner
                  tone="agent"
                  icon={I.robot}
                  title="Edited outside suggestions"
                  onClose={() => controller.dismissOutside()}
                  actions={
                    <button type="button" className="rl-btn is-sm is-outline" onClick={() => controller.showOutsideAsSuggestions()}>
                      Show as suggestions
                    </button>
                  }
                >
                  The last change on disk rewrote text without CriticMarkup.
                </Banner>
              )}
              {legacy && (
                <Banner
                  tone="info"
                  icon={I.magic}
                  title="This file uses HTML annotations"
                  actions={
                    <button type="button" className="rl-btn is-sm is-primary" onClick={() => controller.convertLegacy()}>
                      Convert to CriticMarkup
                    </button>
                  }
                >
                  Colored &lt;del&gt; and &lt;span&gt; edits can become suggestions you accept one by one.
                </Banner>
              )}
              {version && (
                <VersionBanner
                  entry={version.entry}
                  compare={version.compare}
                  onCompare={() => setVersion({ ...version, compare: !version.compare })}
                  onRestore={() => {
                    controller.restore(version.text);
                    setVersion(null);
                    toast({ tone: "success", title: `Restored version ${version.entry.id}`, body: "Undo with Ctrl+Z", timeout: 3500 });
                  }}
                  onClose={() => setVersion(null)}
                />
              )}
              <EditorToolbar
                target={target}
                docMode={settings.docMode}
                onDocMode={(docMode) => {
                  setVersion(null);
                  set({ docMode });
                }}
                showDocMode={showDoc}
                showMarkup={showMarkup}
                onShowMarkup={setShowMarkup}
                readOnly={previewing && view === "document"}
                compact={narrow && !(view === "document")}
                lang={format === "docx" ? "plain" : lang}
              />
              {doc.docx && <DocxBar name={doc.name} text={text} docx={doc.docx} />}
              <div ref={centerRef} className={cx("relative flex min-h-0 flex-1", dragging && "select-none")}>
                <div
                  className="relative min-w-0"
                  style={{ display: showDoc ? undefined : "none", flex: sideBySide ? `0 0 ${settings.split * 100}%` : "1 1 auto" }}
                >
                  <EditorMount view={controller.docView} className={cx("rl-docview", doc.status === "loading" && "opacity-60")} hidden={previewing} />
                  <EditorMount view={controller.previewView} className="rl-preview" hidden={!previewing} />
                </div>
                {sideBySide && (
                  <div
                    className={cx("rl-divider", dragging && "is-dragging")}
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize the split"
                    onPointerDown={startDrag}
                  />
                )}
                <div className="relative min-w-0 flex-1" style={{ display: showSrc ? undefined : "none" }}>
                  <EditorMount view={controller.srcView} className="rl-srcview" />
                </div>
                <Inbox
                  items={ui?.inbox ?? []}
                  tip={tip}
                  extensions={ui?.extensions ?? []}
                  onChoose={(it, label, command) => void answer(it, label, command)}
                  onDismiss={(it) => void dismissItem(it)}
                  onTip={(command) => {
                    setTip(null);
                    void runAction(command, "user", doc.path).catch((err) => toast({ tone: "error", title: "Could not do that", body: String(err.message ?? err) }));
                  }}
                  onTipClose={() => setTip(null)}
                  onExtension={(e, on) => void extension(e, on)}
                />
                {view === "pdf" && doc.path && (
                  <div className="relative min-w-0 flex-1 border-l border-line">
                    <PdfPane path={doc.path} onJump={(file, line) => void jumpToError(file, line)} />
                  </div>
                )}
              </div>
              <DocOverlays
                view={controller.docView}
                parsed={parsed}
                me={me}
                suggesting={settings.mode === "suggesting"}
                enabled={showDoc && !previewing}
                onReply={(id) => {
                  showPanelRight("review");
                  controller.setActive(id);
                  setReplying(id);
                }}
                onOpenCard={(id) => {
                  showPanelRight("review");
                  controller.setActive(id);
                }}
                onHover={setHoverCard}
              />
            </>
          )}
        </main>
        {rightOpen && !narrow && hasFile && (
          <aside className="w-[360px] flex-none border-l border-line bg-panel" aria-label="Review and budget">
            {right}
          </aside>
        )}
        {narrow && (leftOpen || (rightOpen && hasFile)) && (
          <div
            className="absolute inset-0 z-30 bg-black/20 dark:bg-black/50"
            style={{ animation: "rl-fade .15s" }}
            onMouseDown={() => {
              setLeftOverlay(false);
              setRightOverlay(false);
            }}
          />
        )}
        {narrow && leftOpen && (
          <aside className="rl-overlay-panel absolute bottom-0 left-0 top-0 z-40 w-[300px] border-r border-line bg-panel shadow-[var(--shadow-lg)]" aria-label="Outline, files and history">
            {left}
          </aside>
        )}
        {narrow && rightOpen && hasFile && (
          <aside className="rl-overlay-panel is-right absolute bottom-0 right-0 top-0 z-40 w-[380px] max-w-[92vw] border-l border-line bg-panel shadow-[var(--shadow-lg)]" aria-label="Review and budget">
            {right}
          </aside>
        )}
      </div>
      {dialog === "settings" && <SettingsDialog settings={settings} set={set} ui={ui} hasPdf={hasPdf(format)} onClose={() => setDialog(null)} />}
      {dialog === "palette" && (
        <Palette settings={settings} profiles={doc.path ? (ui?.profiles ?? []) : []} profile={ui?.profile ?? null} available={available} onRun={runPalette} onClose={() => setDialog(null)} />
      )}
      {dialog === "help" && <HelpDialog path={doc.path} me={me} onClose={() => setDialog(null)} />}
      {dialog === "share" && doc.path && <ShareDialog path={doc.path} name={doc.name} author={me} onClose={() => setDialog(null)} />}
      {dialog === "export" && <ExportDialog text={doc.text} name={doc.name} path={doc.path} lang={lang} onClose={() => setDialog(null)} />}
      <Toasts />
      <TooltipLayer />
      <PeekLayer />
    </div>
  );
}
