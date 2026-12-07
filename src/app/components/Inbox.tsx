/**
 * Quiet chips in the corner of the document: an agent's hints and questions, a tip about the
 * page, and extensions waiting for the person to turn them on. None of them blocks: a
 * question left alone expires and its default stands.
 */
import type { InboxItem, Tip, UiExtension } from "../../core/index.ts";
import { Icon, I } from "../lib/icons.tsx";
import { cx, relTime } from "../lib/util.ts";

function Chip({ icon, tone, children, onClose, closeLabel }: { icon: typeof I.robot; tone: "agent" | "tip" | "ext"; children: React.ReactNode; onClose: () => void; closeLabel: string }) {
  return (
    <div className={cx("rl-chip rl-pop pointer-events-auto", `is-${tone}`)} role="status">
      <Icon icon={icon} className="rl-chip-icon" />
      <div className="min-w-0 flex-1">{children}</div>
      <button type="button" className="rl-icon-btn is-sm -mr-1 -mt-0.5" aria-label={closeLabel} data-tip={closeLabel} onClick={onClose}>
        <Icon icon={I.close} />
      </button>
    </div>
  );
}

export function Inbox({
  items,
  tip,
  extensions,
  onChoose,
  onDismiss,
  onTip,
  onTipClose,
  onExtension,
}: {
  items: InboxItem[];
  tip: Tip | null;
  extensions: UiExtension[];
  onChoose: (item: InboxItem, label: string, command?: string) => void;
  onDismiss: (item: InboxItem) => void;
  onTip: (command: string) => void;
  onTipClose: () => void;
  onExtension: (ext: UiExtension, on: boolean) => void;
}) {
  const waiting = extensions.filter((e) => e.state === "new" || e.state === "changed" || e.requested);
  if (!items.length && !tip && !waiting.length) return null;
  return (
    <div className="rl-inbox pointer-events-none absolute right-4 top-3 z-20 flex w-[min(320px,calc(100%-32px))] flex-col items-end gap-2" aria-label="Hints and questions">
      {waiting.map((e) => (
        <Chip key={`ext:${e.id}`} icon={I.puzzle} tone="ext" onClose={() => onExtension(e, false)} closeLabel="Not now">
          <div className="rl-chip-text" data-tip={`${e.dir}/${e.main}${e.description ? `: ${e.description}` : ""}`}>
            {e.state === "changed" ? `${e.name} changed. Turn it on again?` : `Turn on ${e.name}?`}
          </div>
          {e.requested && <div className="rl-chip-meta">@{e.requested.by}</div>}
          <div className="rl-chip-actions">
            <button type="button" className="rl-btn is-sm is-primary" onClick={() => onExtension(e, true)}>
              Turn on
            </button>
          </div>
        </Chip>
      ))}
      {items.map((it) => (
        <Chip key={it.id} icon={it.kind === "question" ? I.question : I.robot} tone="agent" onClose={() => onDismiss(it)} closeLabel="Dismiss">
          <div className="rl-chip-text">{it.text}</div>
          <div className="rl-chip-meta">
            @{it.by} · {relTime(it.at)}
          </div>
          {(it.choices?.length || it.actions?.length) && (
            <div className="rl-chip-actions">
              {(it.choices ?? it.actions ?? []).map((c) => (
                <button
                  key={c.label}
                  type="button"
                  className={cx("rl-btn is-sm", it.kind === "question" && c.label === it.default ? "is-outline" : "is-primary")}
                  data-tip={it.kind === "question" && c.label === it.default ? "The default, if you do not answer" : undefined}
                  onClick={() => onChoose(it, c.label, c.command)}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
        </Chip>
      ))}
      {tip && (
        <Chip icon={I.tip} tone="tip" onClose={onTipClose} closeLabel="Dismiss the tip">
          <div className="rl-chip-text">{tip.text}</div>
          {tip.action && (
            <div className="rl-chip-actions">
              <button type="button" className="rl-btn is-sm is-outline" onClick={() => onTip(tip.action!.command)}>
                {tip.action.label}
              </button>
            </div>
          )}
        </Chip>
      )}
    </div>
  );
}
