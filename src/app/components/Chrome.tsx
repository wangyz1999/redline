/** Banners over the document, toasts, and the welcome screen. */
import { useEffect, useState } from "react";
import { api, type HistoryEntry, type RecentFile } from "../lib/api.ts";
import { Icon, I } from "../lib/icons.tsx";
import { dismiss, useToasts } from "../lib/toast.ts";
import { clock, cx, fmt, relTime } from "../lib/util.ts";
import { Logo } from "./TopBar.tsx";

export function Banner({
  tone,
  icon,
  title,
  children,
  actions,
  onClose,
}: {
  tone: "warn" | "info" | "agent" | "error";
  icon: typeof I.warn;
  title: string;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  onClose?: () => void;
}) {
  return (
    <div
      role={tone === "error" || tone === "warn" ? "alert" : "status"}
      className={cx(
        "flex flex-none items-center gap-3 border-b px-4 py-2 text-[12.5px]",
        tone === "warn" && "border-[color-mix(in_srgb,var(--warn)_30%,transparent)] bg-warn-bg",
        tone === "error" && "border-[color-mix(in_srgb,var(--err)_30%,transparent)] bg-del-bg",
        tone === "info" && "border-line bg-accent-soft",
        tone === "agent" && "border-line bg-agent-bg",
      )}
    >
      <Icon
        icon={icon}
        className={cx(tone === "warn" && "text-warn", tone === "error" && "text-err", tone === "info" && "text-accent", tone === "agent" && "text-agent")}
      />
      <div className="min-w-0 flex-1">
        <span className="font-semibold">{title}</span>
        {children && <span className="ml-2 text-muted">{children}</span>}
      </div>
      {actions && <div className="flex flex-none items-center gap-1.5">{actions}</div>}
      {onClose && (
        <button type="button" className="rl-icon-btn is-sm" aria-label="Dismiss" onClick={onClose}>
          <Icon icon={I.close} />
        </button>
      )}
    </div>
  );
}

export function VersionBanner({
  entry,
  compare,
  onCompare,
  onRestore,
  onClose,
}: {
  entry: HistoryEntry;
  compare: boolean;
  onCompare: () => void;
  onRestore: () => void;
  onClose: () => void;
}) {
  const who = entry.source === "disk" ? "changed on disk (agent)" : entry.source === "open" ? "opened" : `saved in the page${entry.reason ? ` (${entry.reason})` : ""}`;
  return (
    <Banner
      tone="info"
      icon={I.history}
      title={`Version ${entry.id} · ${clock(entry.at)}`}
      actions={
        <>
          <button type="button" className={cx("rl-btn is-sm is-outline", compare && "!border-accent !text-accent")} aria-pressed={compare} onClick={onCompare}>
            <Icon icon={I.compare} />
            {compare ? "Showing changes since" : "Compare with current"}
          </button>
          <button type="button" className="rl-btn is-sm is-outline" onClick={onRestore}>
            <Icon icon={I.undo} />
            Restore
          </button>
          <button type="button" className="rl-btn is-sm is-primary" onClick={onClose}>
            Back to current
          </button>
        </>
      }
    >
      {who} · {fmt(entry.chars)} chars · {entry.pending} open · read-only
    </Banner>
  );
}

export function Toasts() {
  const toasts = useToasts();
  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 z-[70] flex w-[min(440px,calc(100vw-32px))] -translate-x-1/2 flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="rl-toast rl-pop pointer-events-auto flex items-start gap-3 px-3.5 py-3" role="status">
          <span
            className={cx(
              "mt-[1px] grid h-[22px] w-[22px] flex-none place-items-center rounded-full text-[10.5px]",
              t.tone === "agent" && "bg-agent-bg text-agent",
              t.tone === "success" && "bg-ins-bg text-ins",
              t.tone === "warn" && "bg-warn-bg text-warn",
              t.tone === "error" && "bg-del-bg text-err",
              t.tone === "info" && "bg-accent-soft text-accent",
            )}
          >
            <Icon icon={t.tone === "agent" ? I.robot : t.tone === "success" ? I.check : t.tone === "info" ? I.info : I.warn} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] font-semibold">{t.title}</div>
            {t.body && <div className="mt-0.5 truncate text-[12px] text-muted">{t.body}</div>}
            {t.actions && (
              <div className="mt-2 flex gap-1.5">
                {t.actions.map((a) => (
                  <button
                    key={a.label}
                    type="button"
                    className="rl-btn is-sm is-outline"
                    onClick={() => {
                      dismiss(t.id);
                      a.run();
                    }}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button type="button" className="rl-icon-btn is-sm -mr-1 -mt-0.5" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
            <Icon icon={I.close} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function Welcome({ onOpen, error }: { onOpen: (path: string) => void; error: string | null }) {
  const [path, setPath] = useState("");
  const [files, setFiles] = useState<RecentFile[]>([]);
  useEffect(() => {
    api.recent().then(setFiles).catch(() => setFiles([]));
  }, []);
  return (
    <div className="flex h-full items-start justify-center overflow-y-auto bg-paper px-6 pt-[12vh]">
      <div className="w-full max-w-[520px]">
        <Logo />
        <h1 className="mt-6 font-reading text-[30px] font-semibold leading-tight tracking-[-0.015em]">Review your agent's edits, one by one.</h1>
        <p className="mt-3 font-reading text-[16px] leading-relaxed text-muted">
          Open a markdown file. Your agent suggests edits by writing CriticMarkup into it; you accept, reject, comment and edit here, live.
        </p>
        <form
          className="mt-7 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (path.trim()) onOpen(path.trim().replace(/^"|"$/g, ""));
          }}
        >
          <input
            className="rl-input h-9 text-[13px]"
            autoFocus
            placeholder="Absolute path to a .md file"
            aria-label="Absolute path to a markdown file"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            spellCheck={false}
          />
          <button type="submit" className="rl-btn is-primary h-9 px-4" disabled={!path.trim()}>
            Open
          </button>
        </form>
        {error && <div className="mt-2 text-[12px] text-err">{error}</div>}
        {files.length > 0 && (
          <div className="mt-8">
            <div className="rl-label mb-2">Recent</div>
            <div className="rl-card divide-y divide-[var(--line)]">
              {files.slice(0, 6).map((f) => (
                <button
                  key={f.path}
                  type="button"
                  disabled={!f.exists}
                  onClick={() => onOpen(f.path)}
                  className={cx("flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-hover", !f.exists && "opacity-50")}
                >
                  <Icon icon={I.doc} className="text-subtle" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{f.name}</span>
                    <span className="block truncate text-[11px] text-subtle">{f.dir}</span>
                  </span>
                  {f.pending > 0 && <span className="rl-badge is-sug">{f.pending}</span>}
                  {f.comments > 0 && <span className="rl-badge is-com">{f.comments}</span>}
                  <span className="text-[11px] text-subtle">{relTime(f.openedAt)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="mt-8 text-[12px] text-subtle">
          From a terminal: <code className="font-mono text-muted">redline path/to/file.md</code>
        </p>
      </div>
    </div>
  );
}
