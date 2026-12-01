import { useEffect, useMemo, useState } from "react";
import { cleanText, compactReport, readConfig, trimBody, type CompactMode, type Config, type DocStats, type SectionMode } from "../../core/index.ts";
import { Icon, I } from "../lib/icons.tsx";
import { budgetTone } from "../lib/outline.ts";
import { toast } from "../lib/toast.ts";
import { copyText, cx, fmt, signed } from "../lib/util.ts";
import { controller } from "../state/controller.ts";
import { Segmented } from "./ui.tsx";

function Big({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <div className="rl-label">{label}</div>
      <div className={cx("tnum mt-0.5 text-[26px] font-semibold leading-none tracking-[-0.02em]", tone)}>{value}</div>
      {sub && <div className="tnum mt-1 text-[11px] text-subtle">{sub}</div>}
    </div>
  );
}

function stripConfig(src: string): string {
  const { range } = readConfig(src);
  return range ? src.slice(0, range[0]) + src.slice(range[1]) : src;
}

export function BudgetPane({ stats, text, onJump }: { stats: DocStats; text: string; onJump: (line: number) => void }) {
  const cfg = stats.config;
  const [limit, setLimit] = useState(cfg.limit ? String(cfg.limit) : "");
  const [savingsOpen, setSavingsOpen] = useState(false);
  useEffect(() => setLimit(cfg.limit ? String(cfg.limit) : ""), [cfg.limit]);
  const write = (patch: Partial<Config>) => controller.setConfig({ ...cfg, ...patch });
  const commitLimit = () => {
    const n = Number(limit.replace(/[,\s]/g, ""));
    const next = limit.trim() && Number.isFinite(n) && n > 0 ? Math.round(n) : null;
    if (next !== cfg.limit) write({ limit: next });
  };
  const compactOn = cfg.compact !== "off";
  const report = useMemo(
    () => (savingsOpen ? compactReport(trimBody(cleanText(stripConfig(text))), cfg.eol) : []),
    [savingsOpen, text, cfg.eol],
  );
  const perSection = cfg.sections !== "none";
  const totalTone = !perSection && cfg.limit ? budgetTone(stats.counted.chars, cfg.limit) : "none";
  const diff = stats.counted.chars - stats.original.chars;

  return (
    <div className="rl-scroll h-full min-h-0 px-4 pb-8 pt-2">
      <div className="rl-card grid grid-cols-2 gap-x-4 gap-y-4 p-4">
        <Big
          label={compactOn ? "Counted (compact)" : "Clean"}
          value={fmt(stats.counted.chars)}
          sub={compactOn ? `${fmt(stats.clean.chars)} as written` : "all suggestions accepted"}
          tone={totalTone === "over" ? "text-err" : totalTone === "warn" ? "text-warn" : undefined}
        />
        <Big label="Original" value={fmt(stats.original.chars)} sub="all suggestions rejected" />
        <Big
          label="Difference"
          value={signed(diff)}
          tone={diff < 0 ? "text-ins" : diff > 0 ? "text-del" : "text-muted"}
          sub={stats.pending ? `${stats.pending} open ${stats.pending === 1 ? "suggestion" : "suggestions"}` : "nothing pending"}
        />
        <Big label="Words" value={fmt(stats.clean.words)} sub={`${fmt(stats.original.words)} originally`} />
      </div>

      <div className="mt-5 space-y-3">
        <div className="rl-label">Settings (stored in the file)</div>
        <label className="flex items-center gap-3">
          <span className="w-[92px] flex-none text-[12px] text-muted">Limit</span>
          <input
            className="rl-input tnum h-[28px]"
            inputMode="numeric"
            placeholder="No limit"
            aria-label="Character limit"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            onBlur={commitLimit}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                commitLimit();
                (e.target as HTMLInputElement).blur();
              }
            }}
          />
          <span className="flex-none text-[11.5px] text-subtle">{perSection ? "per section" : "total"}</span>
        </label>
        <div className="flex items-center gap-3">
          <span className="w-[92px] flex-none text-[12px] text-muted" id="eol-label">
            Line breaks
          </span>
          <Segmented<"lf" | "crlf">
            label="Line breaks count as"
            value={cfg.eol}
            onChange={(eol) => write({ eol })}
            options={[
              { value: "lf", label: "LF = 1", tip: "A line break counts as one character" },
              { value: "crlf", label: "CRLF = 2", tip: "A line break counts as two (OpenReview does)" },
            ]}
          />
        </div>
        <div className="flex items-center gap-3">
          <span className="w-[92px] flex-none text-[12px] text-muted">Sections</span>
          <Segmented<SectionMode>
            label="Count each section on its own"
            value={cfg.sections}
            onChange={(sections) => write({ sections })}
            options={[
              { value: "h1", label: "H1", tip: "Each # heading is a field" },
              { value: "h2", label: "H2", tip: "Each # or ## heading is a field" },
              { value: "h3", label: "H3" },
              { value: "none", label: "None", tip: "Count the whole document" },
            ]}
          />
        </div>
        <div className="flex items-center gap-3">
          <span className="w-[92px] flex-none text-[12px] text-muted">Compact export</span>
          <Segmented<CompactMode>
            label="Compact export"
            value={cfg.compact}
            onChange={(compact) => write({ compact })}
            options={[
              { value: "off", label: "Off", tip: "Count and copy the text as written" },
              { value: "safe", label: "Safe", tip: "Lossless markdown minification" },
              { value: "max", label: "Max", tip: "Also rules older renderers may not follow" },
            ]}
          />
        </div>
        <button type="button" className="flex items-center gap-1.5 pl-[104px] text-[11.5px] font-medium text-accent" onClick={() => setSavingsOpen(!savingsOpen)}>
          <Icon icon={savingsOpen ? I.chevronDown : I.chevronRight} className="text-[9px]" />
          Where the savings come from
        </button>
        {savingsOpen && (
          <div className="rl-card ml-[104px] divide-y divide-[var(--line)] text-[12px]">
            {report.map((r) => (
              <div key={r.rule} className="flex items-start gap-2 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className={cx(r.saved ? "text-fg" : "text-subtle")}>{r.label}</div>
                  {r.max && <div className="text-[10.5px] text-warn">Max only: check the form's preview once</div>}
                </div>
                <span className={cx("tnum flex-none font-semibold", r.saved ? "text-ins" : "text-subtle")}>{r.saved ? `−${fmt(r.saved)}` : "0"}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-6">
        <div className="rl-label mb-2">{perSection ? "Sections" : "Document"}</div>
        <div className="space-y-2">
          {stats.sections.map((s) => {
            const tone = budgetTone(s.counted.chars, cfg.limit);
            const ratio = cfg.limit ? Math.min(1, s.counted.chars / cfg.limit) : 0;
            return (
              <div
                key={`${s.line}-${s.title}`}
                className="rl-card group cursor-default p-3 transition-shadow hover:shadow-[var(--shadow-md)]"
                onClick={() => onJump(s.line)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && onJump(s.line)}
                aria-label={`${s.title}: ${s.counted.chars} characters`}
              >
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-semibold">{s.title}</div>
                    <div className="tnum mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-subtle">
                      <span>was {fmt(s.original.chars)}</span>
                      {compactOn && <span>{fmt(s.clean.chars)} as written</span>}
                      {s.pending > 0 && <span className="text-ins">{s.pending} open</span>}
                    </div>
                  </div>
                  <div className="tnum flex-none text-right">
                    <span className={cx("text-[15px] font-semibold", tone === "over" ? "text-err" : tone === "warn" ? "text-warn" : "")}>{fmt(s.counted.chars)}</span>
                    {cfg.limit && <span className="text-[11.5px] text-subtle"> / {fmt(cfg.limit)}</span>}
                  </div>
                  <button
                    type="button"
                    className="rl-btn is-sm is-outline -mr-1 flex-none"
                    data-tip={compactOn ? "Copy the compact text that is counted" : "Copy the clean text that is counted"}
                    onClick={(e) => {
                      e.stopPropagation();
                      void copyText(s.exportText).then(() =>
                        toast({ tone: "success", title: `Copied “${s.title}”`, body: `${fmt(s.counted.chars)} characters, ready to paste`, timeout: 2500 }),
                      );
                    }}
                  >
                    <Icon icon={I.copy} />
                    Copy
                  </button>
                </div>
                {cfg.limit && (
                  <div className={cx("rl-progress mt-2.5", tone === "warn" && "is-warn", tone === "over" && "is-over")}>
                    <span style={{ width: `${ratio * 100}%` }} />
                  </div>
                )}
                {cfg.limit && tone === "over" && (
                  <div className="tnum mt-1.5 text-[11px] font-medium text-err">{fmt(s.counted.chars - cfg.limit)} over the limit</div>
                )}
                {cfg.limit && tone !== "over" && (
                  <div className="tnum mt-1.5 text-[11px] text-subtle">{fmt(cfg.limit - s.counted.chars)} left</div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
