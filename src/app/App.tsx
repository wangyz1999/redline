import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { amount, cleanText, diffToCritic, docStats, formatOf, hasLegacyMarkup, hasPdf, isSuggestion, langOf, originalText, parse, type Change } from "../core/index.ts";
import { Banner, Toasts, VersionBanner, Welcome } from "./components/Chrome.tsx";
import { ExportDialog, HelpDialog, SettingsDialog } from "./components/Dialogs.tsx";
import { DocOverlays } from "./components/DocOverlays.tsx";
import { EditorToolbar } from "./components/EditorToolbar.tsx";
import { LeftPanel } from "./components/LeftPanel.tsx";
import { PdfPane } from "./components/PdfPane.tsx";
import { DocxBar } from "./components/DocxBar.tsx";
import { PeekLayer } from "./components/Peek.tsx";
import { feedItems, type CardContext, type FeedFilter } from "./components/ReviewFeed.tsx";
import { RightPanel } from "./components/RightPanel.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { TooltipLayer } from "./components/ui.tsx";
import { api, type HistoryEntry } from "./lib/api.ts";
import { describeSummary, isFeedItem } from "./lib/changes.ts";
import { I } from "./lib/icons.tsx";
import { buildOutline, type OutlineItem } from "./lib/outline.ts";
import { EDITOR_FONTS, READING_FONTS, fontFamily, useResolvedTheme, useSettings } from "./lib/settings.ts";
import { toast } from "./lib/toast.ts";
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
  useResolvedTheme(settings.theme);
  const doc = useDoc();
  const narrow = useNarrow();
  const [leftOverlay, setLeftOverlay] = useState(false);
  const [rightOverlay, setRightOverlay] = useState(false);
  const leftOpen = narrow ? leftOverlay : settings.leftOpen;
  const rightOpen = narrow ? rightOverlay : settings.rightOpen;
  const [dialog, setDialog] = useState<"settings" | "help" | "export" | null>(null);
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
      const fromUrl = new URL(location.href).searchParams.get("file");
      if (fromUrl && (await controller.open(fromUrl))) return setBooted(true);
      const session = await api.session().catch(() => null);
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
  const comments = parsed.changes.filter((c) => isFeedItem(c) && !isSuggestion(c)).length;

  const showPanelRight = useCallback(
    (tab: "review" | "budget") => {
      set({ rightTab: tab });
      if (narrow) setRightOverlay(true);
      else set({ rightOpen: true });
    },
    [narrow, set],
  );

  // ---- events from the controller
  useEffect(() => {
    const offs = [
      controller.on("remote", ({ summary }) => {
        const who = summary.authors.length ? summary.authors.map((a) => `@${a}`).join(", ") : "The agent";
        const what = describeSummary(summary);
        toast({
          tone: "agent",
          title: what ? `${who} updated the file` : "The file changed on disk",
          body: what || "Edited outside redline",
          actions: summary.newSuggestions || summary.newComments || summary.newReplies ? [{ label: "Review", run: () => showPanelRight("review") }] : undefined,
          timeout: 7000,
        });
        setFreshCards(new Set(summary.fresh));
        setTimeout(() => setFreshCards(new Set()), 4000);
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

  const toggleLeft = useCallback(() => (narrow ? setLeftOverlay((v) => !v) : set({ leftOpen: !settings.leftOpen })), [narrow, set, settings.leftOpen]);
  const toggleRight = useCallback(() => (narrow ? setRightOverlay((v) => !v) : set({ rightOpen: !settings.rightOpen })), [narrow, set, settings.rightOpen]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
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
      if (inTextField() || dialog || document.querySelector(".rl-pop")) return;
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
      tab={settings.rightTab}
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
        onToggleLeft={toggleLeft}
        onToggleRight={toggleRight}
        onSettings={() => setDialog("settings")}
        onHelp={() => setDialog("help")}
        onExport={() => setDialog("export")}
        onOpenFiles={() => {
          set({ leftTab: "files" });
          if (narrow) setLeftOverlay(true);
          else set({ leftOpen: true });
          setFilesFocus((n) => n + 1);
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
      {dialog === "settings" && <SettingsDialog settings={settings} set={set} onClose={() => setDialog(null)} />}
      {dialog === "help" && <HelpDialog path={doc.path} me={me} onClose={() => setDialog(null)} />}
      {dialog === "export" && <ExportDialog text={doc.text} name={doc.name} path={doc.path} lang={lang} onClose={() => setDialog(null)} />}
      <Toasts />
      <TooltipLayer />
      <PeekLayer />
    </div>
  );
}
