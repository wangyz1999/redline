import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type HistoryEntry, type RecentFile } from "../lib/api.ts";
import type { ExtPanel } from "../lib/extensions.ts";
import { Icon, I } from "../lib/icons.tsx";
import { budgetTone, type OutlineItem } from "../lib/outline.ts";
import type { LeftTab } from "../lib/settings.ts";
import { toast } from "../lib/toast.ts";
import { clock, cx, dayLabel, fmt, relTime } from "../lib/util.ts";
import { ExtPanelView } from "./ExtViews.tsx";
import { Empty, IconButton, Segmented } from "./ui.tsx";

const REASON_LABEL: Record<string, string> = {
  edit: "Edited",
  accept: "Accepted a suggestion",
  reject: "Rejected a suggestion",
  "accept-all": "Accepted all",
  "reject-all": "Rejected all",
  comment: "Comment",
  restore: "Restored a version",
  convert: "Converted markup",
  settings: "Changed budget settings",
  format: "Formatted",
};

export function LeftPanel({
  tab,
  onTab,
  outline,
  current,
  onJump,
  onCollapseAll,
  onExpandAll,
  path,
  historyTick,
  viewing,
  onOpen,
  onVersion,
  filesFocus,
  tabs = ["outline", "files", "history"],
  only,
  extPanels = [],
  extTab = null,
  onExtTab,
}: {
  tab: LeftTab;
  onTab: (t: LeftTab) => void;
  outline: OutlineItem[];
  current: number | null;
  onJump: (item: OutlineItem) => void;
  onCollapseAll: () => void;
  onExpandAll: () => void;
  path: string | null;
  historyTick: number;
  viewing: number | null;
  onOpen: (path: string) => void;
  onVersion: (entry: HistoryEntry) => void;
  filesFocus: number;
  /** The tabs the profile keeps (Files is always there: it opens other files). */
  tabs?: LeftTab[];
  /** Only these tabs, whatever the profile (a guest has no other files or history). */
  only?: LeftTab[];
  extPanels?: ExtPanel[];
  extTab?: string | null;
  onExtTab?: (key: string | null) => void;
}) {
  const keep = only ? tabs.filter((t) => only.includes(t)) : tabs.includes("files") ? tabs : [...tabs, "files" as const];
  const shown: LeftTab = keep.includes(tab) ? tab : keep[0];
  const ext = extTab ? extPanels.find((p) => p.key === extTab) : undefined;
  const all = [
    { value: "outline", label: "Outline", icon: I.outline },
    { value: "files", label: "Files", icon: I.folder },
    { value: "history", label: "History", icon: I.history },
  ].filter((o) => keep.includes(o.value as LeftTab));
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex-none px-3 pb-2 pt-3">
        <Segmented<string>
          label="Left panel"
          value={ext ? `ext:${ext.key}` : shown}
          onChange={(v) => {
            if (v.startsWith("ext:")) return onExtTab?.(v.slice(4));
            onExtTab?.(null);
            onTab(v as LeftTab);
          }}
          className="flex w-full [&>button]:flex-1 [&>button]:justify-center"
          options={[...all, ...extPanels.map((p) => ({ value: `ext:${p.key}`, label: p.title, icon: I.puzzle }))]}
        />
      </div>
      {ext && <ExtPanelView key={ext.key} panel={ext} />}
      {!ext && shown === "outline" && <OutlinePane items={outline} current={current} onJump={onJump} onCollapseAll={onCollapseAll} onExpandAll={onExpandAll} />}
      {!ext && shown === "files" && <FilesPane current={path} onOpen={onOpen} focusTick={filesFocus} />}
      {!ext && shown === "history" && <HistoryPane path={path} tick={historyTick} viewing={viewing} onVersion={onVersion} />}
    </div>
  );
}

function OutlinePane({
  items,
  current,
  onJump,
  onCollapseAll,
  onExpandAll,
}: {
  items: OutlineItem[];
  current: number | null;
  onJump: (item: OutlineItem) => void;
  onCollapseAll: () => void;
  onExpandAll: () => void;
}) {
  const min = Math.min(...items.map((i) => i.level), 6);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('[aria-current="location"]');
    el?.scrollIntoView({ block: "nearest" });
  }, [current]);
  return (
    <>
      <div className="flex flex-none items-center px-4 pb-1 pt-1">
        <span className="rl-label flex-1">Contents</span>
        <IconButton icon={I.compress} label="Collapse all sections" small onClick={onCollapseAll} />
        <IconButton icon={I.expand} label="Expand all sections" small onClick={onExpandAll} />
      </div>
      <div ref={listRef} className="rl-scroll min-h-0 flex-1 px-2 pb-4" role="navigation" aria-label="Outline">
        {!items.length && (
          <Empty icon={I.outline} title="No headings yet" />
        )}
        {items.map((it, k) => {
          const isCurrent = current === it.line;
          const tone = it.budget ? budgetTone(it.budget.counted, it.budget.limit) : "none";
          return (
            <button
              key={`${it.line}-${k}`}
              type="button"
              aria-current={isCurrent ? "location" : undefined}
              onClick={() => onJump(it)}
              className={cx(
                "group relative flex w-full items-center gap-2 rounded-md py-[5px] pr-2 text-left transition-colors",
                isCurrent ? "bg-surface text-fg shadow-[var(--shadow-sm)]" : "text-muted hover:bg-hover hover:text-fg",
              )}
              style={{ paddingLeft: 10 + (it.level - min) * 13 }}
            >
              {isCurrent && <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full bg-accent" />}
              <span
                className={cx(
                  "min-w-0 flex-1 truncate",
                  it.level === min ? "text-[12.5px] font-semibold" : "text-[12.5px]",
                  isCurrent && "text-fg",
                )}
              >
                {it.title}
              </span>
              {it.pending > 0 && (
                <span className="rl-badge is-sug h-[16px] px-1.5 text-[10px]" aria-label={`${it.pending} suggestions`}>
                  {it.pending}
                </span>
              )}
              {it.comments > 0 && (
                <span className="rl-badge is-com h-[16px] px-1.5 text-[10px]" aria-label={`${it.comments} comments`}>
                  {it.comments}
                </span>
              )}
              {it.budget && it.budget.limit && (
                <span
                  className={cx(
                    "tnum flex-none text-[10.5px] font-semibold",
                    tone === "over" ? "text-err" : tone === "warn" ? "text-warn" : "text-ok",
                  )}
                  aria-label={`${it.budget.counted} of ${it.budget.limit} characters`}
                >
                  {fmt(it.budget.counted)}
                  <span className="font-normal text-subtle">/{fmt(it.budget.limit)}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
    </>
  );
}

function FilesPane({ current, onOpen, focusTick }: { current: string | null; onOpen: (path: string) => void; focusTick: number }) {
  const [files, setFiles] = useState<RecentFile[] | null>(null);
  const [path, setPath] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const load = useCallback(() => {
    api
      .recent()
      .then(setFiles)
      .catch(() => setFiles([]));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    window.addEventListener("focus", load);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", load);
    };
  }, [load, current]);
  useEffect(() => {
    if (focusTick) inputRef.current?.focus();
  }, [focusTick]);
  const submit = () => {
    const p = path.trim().replace(/^"|"$/g, "");
    if (!p) return;
    onOpen(p);
    setPath("");
  };
  return (
    <>
      <div className="flex-none px-3 pb-2">
        <form
          className="relative"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Icon icon={I.folder} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] text-subtle" />
          <input
            ref={inputRef}
            className="rl-input pl-7 pr-8"
            placeholder="Open file…"
            aria-label="Open a file by its absolute path"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            spellCheck={false}
          />
          <button
            type="submit"
            aria-label="Open"
            className="rl-icon-btn is-sm absolute right-1 top-1/2 -translate-y-1/2"
            disabled={!path.trim()}
          >
            <Icon icon={I.right} />
          </button>
        </form>
      </div>
      <div className="flex flex-none items-center px-4 pb-1">
        <span className="rl-label flex-1">Recent files</span>
        <IconButton icon={I.sync} label="Refresh" small onClick={load} />
      </div>
      <div className="rl-scroll min-h-0 flex-1 px-2 pb-4">
        {files && !files.length && <Empty icon={I.file} title="No recent files" />}
        {files?.map((f) => {
          const active = current?.toLowerCase() === f.path.toLowerCase();
          return (
            <div
              key={f.path}
              className={cx(
                "group relative flex items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors",
                active ? "bg-surface shadow-[var(--shadow-sm)]" : "hover:bg-hover",
                !f.exists && "opacity-55",
              )}
            >
              <button
                type="button"
                className="absolute inset-0 rounded-lg"
                aria-label={`Open ${f.name}${f.exists ? "" : " (missing)"}`}
                disabled={!f.exists}
                onClick={() => onOpen(f.path)}
                data-tip={`${f.path} · opened ${relTime(f.openedAt)}`}
              />
              <Icon icon={f.exists ? I.doc : I.warn} className={cx("mt-[3px] flex-none text-[12px]", active ? "text-accent" : "text-subtle")} />
              <div className="pointer-events-none min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className={cx("min-w-0 flex-1 truncate text-[12.5px] font-medium", !f.exists && "line-through")}>{f.name}</span>
                  {f.exists && f.pending > 0 && (
                    <span className="rl-badge is-sug h-[16px] flex-none px-1 text-[10px]">
                      <Icon icon={I.pen} className="text-[8px]" />
                      {f.pending}
                    </span>
                  )}
                  {f.exists && f.comments > 0 && (
                    <span className="rl-badge is-com h-[16px] flex-none px-1 text-[10px]">
                      <Icon icon={I.comment} className="text-[8px]" />
                      {f.comments}
                    </span>
                  )}
                </div>
                <div className="truncate text-[11px] text-subtle">{f.exists ? f.dir : "Missing on disk"}</div>
              </div>
              <button
                type="button"
                className="rl-icon-btn is-sm relative z-[1] -mr-1 opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                aria-label={`Remove ${f.name} from recent files`}
                data-tip="Remove from the list"
                onClick={() =>
                  void api
                    .forget(f.path)
                    .then(load)
                    .catch((e) => toast({ tone: "error", title: "Could not remove", body: String(e.message ?? e) }))
                }
              >
                <Icon icon={I.close} />
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}

function HistoryPane({
  path,
  tick,
  viewing,
  onVersion,
}: {
  path: string | null;
  tick: number;
  viewing: number | null;
  onVersion: (e: HistoryEntry) => void;
}) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  useEffect(() => {
    if (!path) return setEntries([]);
    let live = true;
    api
      .history(path)
      .then((e) => live && setEntries(e))
      .catch(() => live && setEntries([]));
    return () => {
      live = false;
    };
  }, [path, tick]);
  const groups = useMemo(() => {
    const out: { day: string; items: HistoryEntry[] }[] = [];
    for (const e of entries ?? []) {
      const day = dayLabel(e.at);
      if (!out.length || out[out.length - 1].day !== day) out.push({ day, items: [] });
      out[out.length - 1].items.push(e);
    }
    return out;
  }, [entries]);
  if (!path) return <Empty icon={I.history} title="No file open" />;
  return (
    <div className="rl-scroll min-h-0 flex-1 px-2 pb-4">
      {entries && !entries.length && <Empty icon={I.history} title="No history yet" />}
      {groups.map((g) => (
        <div key={g.day} className="mb-2">
          <div className="rl-label px-2 pb-1 pt-2">{g.day}</div>
          <ol className="relative">
            {g.items.map((e, k) => {
              const agent = e.source === "disk";
              const label = e.source === "open" ? "Opened" : agent ? "Changed on disk" : REASON_LABEL[e.reason ?? "edit"] ?? "Saved";
              const last = k === g.items.length - 1;
              return (
                <li key={e.id} className="relative">
                  {!last && <span className="absolute left-[19px] top-7 bottom-[-6px] w-px bg-line" />}
                  <button
                    type="button"
                    onClick={() => onVersion(e)}
                    aria-pressed={viewing === e.id}
                    className={cx(
                      "relative flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors",
                      viewing === e.id ? "bg-surface shadow-[var(--shadow-sm)]" : "hover:bg-hover",
                    )}
                  >
                    <span
                      className={cx(
                        "mt-[1px] grid h-[22px] w-[22px] flex-none place-items-center rounded-full border text-[10px]",
                        agent ? "border-transparent bg-agent-bg text-agent" : e.source === "open" ? "border-line bg-surface text-subtle" : "border-transparent bg-human-bg text-human",
                      )}
                    >
                      <Icon icon={agent ? I.robot : e.source === "open" ? I.folder : I.user} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="truncate text-[12.5px] font-medium">{label}</span>
                        <span className="ml-auto flex-none text-[10.5px] text-subtle">{clock(e.at)}</span>
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </div>
  );
}
