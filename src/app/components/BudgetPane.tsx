import { useEffect, useMemo, useState } from "react";
import { amount, cleanText, compactReport, readConfig, trimBody, type CompactMode, type Config, type DocStats, type Measure, type SectionMode, type Unit } from "../../core/index.ts";
import { Icon, I } from "../lib/icons.tsx";
import { budgetTone } from "../lib/outline.ts";
import { toast } from "../lib/toast.ts";
import { copyText, cx, fmt, signed } from "../lib/util.ts";
import { controller } from "../state/controller.ts";

const SELECT = "h-[26px] rounded-md border border-line bg-transparent px-1.5 text-[12px] text-fg outline-none hover:border-line-strong focus:border-accent";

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
  const lang = controller.lang;
  // LaTeX and Typst count the printed text; their headings are sections and `=` lines
  const tex = lang === "latex" || lang === "typst";
  const typ = lang === "typst";
  const words = cfg.unit === "words";
  /** The amount the limit counts: characters or words. */
  const u = (m: Measure) => amount(m, cfg.unit);
  const unitName = words ? "words" : "characters";
  const compactOn = cfg.compact !== "off";
  const report = useMemo(
    () => (savingsOpen ? compactReport(trimBody(cleanText(stripConfig(text))), cfg.eol) : []),
    [savingsOpen, text, cfg.eol],
  );
  const perSection = cfg.sections !== "none";
  const totalTone = !perSection && cfg.limit ? budgetTone(u(stats.counted), cfg.limit) : "none";
  const diff = u(stats.counted) - u(stats.original);

  return (
    <div className="rl-scroll h-full min-h-0 px-4 pb-8 pt-3">
      <div className="flex items-baseline gap-2 px-1">
        <span className={cx("tnum text-[22px] font-semibold leading-none tracking-[-0.02em]", totalTone === "over" ? "text-err" : totalTone === "warn" ? "text-warn" : undefined)}>
          {fmt(u(stats.counted))}
        </span>
        <span className="text-[12px] text-subtle">
          {!perSection && cfg.limit ? `/ ${fmt(cfg.limit)} ` : ""}
          {unitName}
        </span>
        {diff !== 0 && (
          <span
            className={cx("tnum ml-auto text-[12px] font-medium", diff < 0 ? "text-ins" : "text-del")}
            data-tip={`${fmt(u(stats.original))} with the open suggestions rejected`}
          >
            {signed(diff)}
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5 px-1">
        <input
          className="rl-input tnum h-[26px] w-[76px] text-[12px]"
          inputMode="numeric"
          placeholder="No limit"
          aria-label={words ? "Word limit" : "Character limit"}
          data-tip="Limit, saved in the file"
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
        <select className={SELECT} aria-label="The limit counts" value={cfg.unit} onChange={(e) => write({ unit: e.target.value as Unit })}>
          <option value="chars">characters</option>
          <option value="words">words</option>
        </select>
        <select className={SELECT} aria-label="Count each section on its own" value={cfg.sections} onChange={(e) => write({ sections: e.target.value as SectionMode })}>
          <option value="h1">{typ ? "per = heading" : tex ? "per section" : "per # heading"}</option>
          <option value="h2">{typ ? "per == heading" : tex ? "per subsection" : "per ## heading"}</option>
          <option value="h3">{typ ? "per === heading" : tex ? "per subsubsection" : "per ### heading"}</option>
          <option value="none">in total</option>
        </select>
        {!words && (cfg.limit || cfg.eol === "crlf") && (
          <select
            className={SELECT}
            aria-label="Line breaks count as"
            data-tip="CRLF: a line break counts as two characters, as in many web forms"
            value={cfg.eol}
            onChange={(e) => write({ eol: e.target.value as "lf" | "crlf" })}
          >
            <option value="lf">LF</option>
            <option value="crlf">CRLF</option>
          </select>
        )}
        {!tex && !words && (cfg.limit || compactOn) && (
          <select
            className={SELECT}
            aria-label="Compact export"
            data-tip="Count and copy a compact form that renders the same"
            value={cfg.compact}
            onChange={(e) => write({ compact: e.target.value as CompactMode })}
          >
            <option value="off">as written</option>
            <option value="safe">compact</option>
            <option value="max">compact max</option>
          </select>
        )}
        {compactOn && (
          <button
            type="button"
            className="rl-icon-btn h-[26px] w-[26px]"
            aria-expanded={savingsOpen}
            aria-label="Where the savings come from"
            data-tip="Where the savings come from"
            onClick={() => setSavingsOpen(!savingsOpen)}
          >
            <Icon icon={savingsOpen ? I.chevronDown : I.chevronRight} className="text-[10px]" />
          </button>
        )}
      </div>
      {compactOn && savingsOpen && (
        <div className="rl-card mt-2 divide-y divide-[var(--line)] text-[12px]">
          {report.map((r) => (
            <div key={r.rule} className="flex items-start gap-2 px-3 py-1.5" data-tip={r.max ? "Max only: check the form's preview once" : undefined}>
              <span className={cx("min-w-0 flex-1", r.saved ? "text-fg" : "text-subtle")}>
                {r.label}
                {r.max && <span className="text-warn"> *</span>}
              </span>
              <span className={cx("tnum flex-none font-semibold", r.saved ? "text-ins" : "text-subtle")}>{r.saved ? `−${fmt(r.saved)}` : "0"}</span>
            </div>
          ))}
        </div>
      )}

      <div className="mt-4 border-t border-line pt-2">
        {stats.sections.map((s) => {
          const tone = budgetTone(u(s.counted), cfg.limit);
          const ratio = cfg.limit ? Math.min(1, u(s.counted) / cfg.limit) : 0;
          return (
            <div
              key={`${s.line}-${s.title}`}
              className="group cursor-default rounded-md px-1 py-1.5 hover:bg-[var(--hover)]"
              onClick={() => onJump(s.line)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === "Enter" && onJump(s.line)}
              aria-label={`${s.title}: ${u(s.counted)} ${unitName}`}
            >
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[12.5px]">{s.title}</span>
                <span className="tnum flex-none text-[12px]">
                  <span className={cx("font-semibold", tone === "over" ? "text-err" : tone === "warn" ? "text-warn" : "")}>{fmt(u(s.counted))}</span>
                  {cfg.limit && <span className="text-subtle">/{fmt(cfg.limit)}</span>}
                </span>
                <button
                  type="button"
                  className="rl-icon-btn -my-1 h-[22px] w-[22px] flex-none opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  aria-label={`Copy ${s.title}`}
                  data-tip={compactOn ? "Copy the compact text" : "Copy the clean text"}
                  onClick={(e) => {
                    e.stopPropagation();
                    void copyText(s.exportText).then(() => toast({ tone: "success", title: `Copied “${s.title}”`, timeout: 2000 }));
                  }}
                >
                  <Icon icon={I.copy} className="text-[11px]" />
                </button>
              </div>
              {cfg.limit && (
                <div className={cx("rl-progress mt-1 !h-[3px]", tone === "warn" && "is-warn", tone === "over" && "is-over")}>
                  <span style={{ width: `${ratio * 100}%` }} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
