import { useState } from "react";
import { Icon, I } from "../lib/icons.tsx";
import { FORMAT_LABEL, hasPdf, type Format } from "../../core/index.ts";
import type { Mode, Settings, Theme, View } from "../lib/settings.ts";
import { toast } from "../lib/toast.ts";
import { copyText, cx, MOD, relTime } from "../lib/util.ts";
import type { DocSnapshot } from "../state/controller.ts";
import type { UiState } from "../../core/index.ts";
import type { Role } from "../../core/index.ts";
import { useCollab } from "../lib/collab.ts";
import { ExtStatusBar } from "./ExtViews.tsx";
import { PresenceDots } from "./Share.tsx";

const ROLE_TIPS: Record<Role, string> = {
  view: "You can read this document",
  comment: "You can comment and reply",
  suggest: "Your edits become suggestions",
  edit: "You can edit",
};

/** Share, until the document is shared (then the people beside it open the same dialog). */
function ShareButton({ onShare }: { onShare: () => void }) {
  const { info } = useCollab();
  if (info?.shared) return null;
  return <IconButton icon={I.share} label="Share" tipSide="bottom" onClick={onShare} />;
}
import { IconButton, Menu } from "./ui.tsx";

function profileTip(p: NonNullable<UiState["profile"]>): string {
  const who = p.by ? (p.by === "user" ? "you" : `@${p.by}`) : null;
  const how = p.how === "chosen" ? `Chosen${who ? ` by ${who}` : ""}` : p.how === "file" ? "Named in the file" : "Picked";
  return p.how === "detected" && p.reasons.length ? `${how}: ${p.reasons.join("; ")}` : how;
}

/** The sprig: a vermilion stroke (what is cut) with a moss leaf rising from it (what grows). */
export function Logo() {
  return (
    <span className="inline-flex items-center gap-2 select-none" aria-label="redline">
      <svg width="20" height="20" viewBox="2.9 2.8 57.6 57.6" aria-hidden>
        <path
          className="fill-[#4f6f3a] dark:fill-[#93b276]"
          d="M28.4 47.9C21.4 34.9 28.8 15.9 56.7 6.5 60.6 23.5 53 41.2 32.6 47.8Z"
        />
        <path
          className="fill-[#c23a2c] dark:fill-[#e2624f]"
          d="M7.4 47.2C22.8 46.4 40.4 44.4 56.4 41.9 59.8 41.4 60.6 47.6 57.2 48.3 40.8 51.4 23.4 54.8 8 56.6 3 57.2 2.4 47.4 7.4 47.2Z"
        />
      </svg>
      <span className="text-[14px] font-semibold tracking-[-0.01em]">redline</span>
    </span>
  );
}

function SyncPill({ doc }: { doc: DocSnapshot }) {
  const s = doc.status;
  const map: Record<string, { label: string; cls: string; tip: string; dot?: boolean; icon?: typeof I.check }> = {
    live: { label: "Live", cls: "text-ok", tip: "Watching the file; your edits save automatically", dot: true },
    saving: { label: "Saving", cls: "text-muted", tip: "Writing your changes to disk", icon: I.sync },
    saved: { label: "Saved", cls: "text-ok", tip: "All changes are on disk", icon: I.check },
    offline: { label: "Offline", cls: "text-err", tip: doc.error ? `Cannot reach the redline server: ${doc.error}` : "Cannot reach the redline server; retrying" , icon: I.wifi},
    conflict: { label: "Conflict", cls: "text-warn", tip: "The file changed on disk while you had unsaved edits", icon: I.warn },
    missing: { label: "Missing", cls: "text-warn", tip: "The file is gone from disk; press Ctrl+S to write it again", icon: I.warn },
    loading: { label: "Opening", cls: "text-muted", tip: "Reading the file", icon: I.sync },
    error: { label: "Error", cls: "text-err", tip: doc.error ?? "Could not open the file", icon: I.error },
    idle: { label: "No file", cls: "text-subtle", tip: "Open a markdown file to start" },
  };
  const m = map[s] ?? map.idle;
  const tip = doc.lastSaved && (s === "live" || s === "saved") ? `${m.tip}. Last saved ${relTime(doc.lastSaved)}.` : m.tip;
  return (
    <span
      className={cx("inline-flex h-[22px] items-center gap-1.5 rounded-full border border-line bg-surface px-2 text-[11.5px] font-medium", m.cls)}
      data-tip={tip}
      role="status"
      aria-live="polite"
      aria-label={`Sync: ${m.label}`}
    >
      {m.dot ? <span className="rl-dot-live is-pulsing" /> : m.icon ? <Icon icon={m.icon} className={cx("text-[10px]", s === "saving" || s === "loading" ? "animate-spin" : "")} /> : null}
      <span>{m.label}</span>
    </span>
  );
}

export function ModeSwitch({ mode, onChange, compact }: { mode: Mode; onChange: (m: Mode) => void; compact?: boolean }) {
  return (
    <div
      role="radiogroup"
      aria-label="Editing mode"
      className={cx(
        "inline-flex h-[30px] items-center rounded-full border p-[2px] transition-colors",
        mode === "suggesting" ? "border-[color-mix(in_srgb,var(--suggest)_45%,transparent)] bg-suggest-bg" : "border-line bg-hover",
      )}
    >
      {(["editing", "suggesting"] as const).map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          data-tip={m === "editing" ? "Edit the text directly" : "Every edit becomes a suggestion"}
          data-kbd={`${MOD}+Shift+E`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChange(m)}
          className={cx(
            "inline-flex h-[24px] items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold transition-all",
            mode === m
              ? m === "suggesting"
                ? "bg-suggest text-white shadow-[var(--shadow-sm)] dark:text-[#0c1a10]"
                : "bg-surface text-fg shadow-[var(--shadow-sm)]"
              : "text-muted hover:text-fg",
          )}
        >
          <Icon icon={m === "editing" ? I.pen : I.edit} className="text-[10.5px]" />
          {!compact && (m === "editing" ? "Editing" : "Suggesting")}
        </button>
      ))}
    </div>
  );
}

export function TopBar({
  doc,
  settings,
  set,
  format,
  pending,
  comments,
  narrow,
  onToggleLeft,
  onToggleRight,
  onSettings,
  onHelp,
  onExport,
  onOpenFiles,
  onShowReview,
  profile,
  profiles,
  onProfile,
  guest,
  me,
  canShare,
  onShare,
}: {
  doc: DocSnapshot;
  settings: Settings;
  set: (p: Partial<Settings>) => void;
  format: Format;
  pending: number;
  comments: number;
  narrow: boolean;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onSettings: () => void;
  onHelp: () => void;
  onExport: () => void;
  onOpenFiles: () => void;
  onShowReview: (filter: "suggestions" | "comments") => void;
  profile: UiState["profile"];
  profiles: UiState["profiles"];
  onProfile: (id: string | null) => void;
  /** This page came through an invitation: its role, and no other files. */
  guest: { role: Role; owner: boolean } | null;
  me: string;
  canShare: boolean;
  onShare: () => void;
}) {
  const [menu, setMenu] = useState<{ kind: "file" | "theme" | "profile"; rect: DOMRect } | null>(null);
  const themeIcon = settings.theme === "light" ? I.sun : settings.theme === "dark" ? I.moon : I.system;
  const views: { v: View; label: string; icon: typeof I.doc; tip?: string }[] = [
    { v: "document", label: "Document", icon: I.doc },
    { v: "split", label: "Split", icon: I.split },
    { v: "markdown", label: format === "docx" ? "Markdown" : FORMAT_LABEL[format], icon: I.code },
  ];
  if (hasPdf(format) && !guest) views.push({ v: "pdf", label: "PDF", icon: I.pdf, tip: "The document beside its compiled PDF (read-only)" });
  const current = settings.view === "pdf" && !hasPdf(format) ? "document" : settings.view;
  return (
    <header className="flex h-12 flex-none items-center gap-2 border-b border-line bg-bg px-2.5 max-[1279px]:gap-1.5">
      <IconButton icon={I.bars} label="Toggle the left panel" kbd={`${MOD}+Shift+B`} onClick={onToggleLeft} tipSide="bottom" />
      <div className="ml-0.5 mr-1.5">
        <Logo />
      </div>
      {doc.path && (
        <>
          <span className="h-5 w-px flex-none bg-line" />
          <button
            type="button"
            className="rl-btn max-w-[280px] px-2"
            // it gives way after the people here, and keeps about twelve characters of the name
            style={{ minWidth: doc.name.length > 12 ? "calc(7em + 56px)" : "max-content" }}
            data-tip={doc.path}
            data-tip-side="bottom"
            aria-label={`File ${doc.path}`}
            onClick={(e) => setMenu({ kind: "file", rect: e.currentTarget.getBoundingClientRect() })}
          >
            <Icon icon={I.file} className="text-subtle" />
            <span className="truncate font-semibold">{doc.name}</span>
            {doc.dirty && <span className="h-1.5 w-1.5 flex-none rounded-full bg-muted" aria-label="unsaved" />}
            <Icon icon={I.chevronDown} className="text-[9px] text-subtle" />
          </button>
          <SyncPill doc={doc} />
          {profile && !guest && (
            <button
              type="button"
              className="rl-profile-chip"
              data-tip={profileTip(profile)}
              data-tip-side="bottom"
              aria-label={`Profile: ${profile.label}`}
              onClick={(e) => setMenu({ kind: "profile", rect: e.currentTarget.getBoundingClientRect() })}
            >
              <Icon icon={I.profile} className="text-[10px] text-subtle" />
              {profile.label}
            </button>
          )}
        </>
      )}
      <div className="flex flex-1 justify-center">
        {doc.path && (!guest || guest.owner || guest.role === "edit") && <ModeSwitch mode={settings.mode} onChange={(mode) => set({ mode })} compact={window.innerWidth < 960} />}
        {doc.path && guest && !guest.owner && guest.role !== "edit" && (
          <span
            className={cx("inline-flex h-[30px] items-center gap-1.5 rounded-full border px-3 text-[12px] font-semibold", guest.role === "suggest" ? "border-[color-mix(in_srgb,var(--suggest)_45%,transparent)] bg-suggest-bg text-suggest" : "border-line bg-hover text-muted")}
            data-tip={ROLE_TIPS[guest.role]}
            role="status"
          >
            <Icon icon={guest.role === "suggest" ? I.edit : guest.role === "comment" ? I.comment : I.eye} className="text-[10.5px]" />
            {guest.role === "suggest" ? "Suggesting" : guest.role === "comment" ? "Commenting" : "Viewing"}
          </span>
        )}
      </div>
      <ExtStatusBar />
      {doc.path && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="rl-badge is-sug h-[22px] cursor-default"
            data-tip={`${pending} open ${pending === 1 ? "suggestion" : "suggestions"}`}
            aria-label={`${pending} open suggestions`}
            onClick={() => onShowReview("suggestions")}
          >
            <Icon icon={I.pen} className="text-[9px]" />
            {pending}
          </button>
          <button
            type="button"
            className="rl-badge is-com h-[22px] cursor-default"
            data-tip={`${comments} open ${comments === 1 ? "comment" : "comments"}`}
            aria-label={`${comments} open comments`}
            onClick={() => onShowReview("comments")}
          >
            <Icon icon={I.comment} className="text-[9px]" />
            {comments}
          </button>
        </div>
      )}
      {doc.path && <span className="mx-1 h-5 w-px flex-none bg-line" />}
      {doc.path && (
        <div className="rl-seg" role="group" aria-label="View">
          {views.map((o) => (
            <button
              key={o.v}
              type="button"
              aria-pressed={current === o.v}
              aria-label={o.label}
              data-tip={narrow ? o.label : o.tip}
              data-kbd={`Alt+${views.indexOf(o) + 1}`}
              onClick={() => set({ view: o.v })}
            >
              <Icon icon={o.icon} />
              {!narrow && o.label}
            </button>
          ))}
        </div>
      )}
      {doc.path && <PresenceDots me={me} onOpen={onShare} />}
      {doc.path && canShare && <ShareButton onShare={onShare} />}
      <IconButton
        icon={themeIcon}
        label={`Theme: ${settings.theme}`}
        tipSide="bottom"
        onClick={(e) => setMenu({ kind: "theme", rect: e.currentTarget.getBoundingClientRect() })}
      />
      <IconButton icon={I.gear} label="Settings" tipSide="bottom" onClick={onSettings} />
      <IconButton icon={I.question} label="Help and shortcuts" kbd="?" tipSide="bottom" onClick={onHelp} />
      <IconButton icon={I.columns} label="Toggle the review panel" kbd={`${MOD}+.`} onClick={onToggleRight} tipSide="bottom" />
      {menu?.kind === "theme" && (
        <Menu
          anchor={menu.rect}
          placement="bottom-end"
          onClose={() => setMenu(null)}
          items={(["light", "dark", "system"] as Theme[]).map((t) => ({
            label: t === "system" ? "Match the system" : t === "light" ? "Light" : "Dark",
            icon: t === "light" ? I.sun : t === "dark" ? I.moon : I.system,
            on: settings.theme === t,
            run: () => set({ theme: t }),
          }))}
        />
      )}
      {menu?.kind === "profile" && profile && (
        <Menu
          anchor={menu.rect}
          onClose={() => setMenu(null)}
          items={[
            { label: "Automatic", icon: I.magic, on: profile.how !== "chosen", run: () => onProfile(null) },
            "-",
            ...profiles.map((p) => ({ label: p.label, on: profile.how === "chosen" && profile.id === p.id, run: () => onProfile(p.id) })),
          ]}
        />
      )}
      {menu?.kind === "file" && doc.path && (
        <Menu
          anchor={menu.rect}
          onClose={() => setMenu(null)}
          items={[
            {
              label: "Copy path",
              icon: I.copy,
              run: () => void copyText(doc.path!).then(() => toast({ tone: "success", title: "Path copied", body: doc.path!, timeout: 2500 })),
            },
            { label: "Export…", icon: I.external, run: onExport },
            ...(guest ? [] : ["-" as const, { label: "Open another file…", icon: I.folder, run: onOpenFiles }]),
          ]}
        />
      )}
    </header>
  );
}
