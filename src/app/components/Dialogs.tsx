import { useMemo, useState } from "react";
import { cleanText, compact, measure, readConfig, trimBody, type CompactMode } from "../../core/index.ts";
import { Icon, I } from "../lib/icons.tsx";
import { EDITOR_FONTS, READING_FONTS, type Settings } from "../lib/settings.ts";
import { toast } from "../lib/toast.ts";
import { copyText, cx, fmt, MOD } from "../lib/util.ts";
import { agentPrompt } from "./ReviewFeed.tsx";
import { Dialog, Kbd, Segmented } from "./ui.tsx";

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] items-start gap-4 py-3">
      <div>
        <div className="text-[12.5px] font-medium">{label}</div>
        {hint && <div className="mt-0.5 text-[11px] leading-snug text-subtle">{hint}</div>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function Slider({ value, min, max, step, onChange, format, label }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string; label: string }) {
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        className="flex-1 accent-[var(--accent)]"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="tnum w-14 text-right text-[12px] text-muted">{format(value)}</span>
    </div>
  );
}

export function SettingsDialog({ settings, set, onClose }: { settings: Settings; set: (p: Partial<Settings>) => void; onClose: () => void }) {
  const [author, setAuthor] = useState(settings.author);
  const commitAuthor = () => {
    const a = author.trim().replace(/[^\w.-]/g, "");
    set({ author: a || "human" });
    setAuthor(a || "human");
  };
  const reading = READING_FONTS.find((f) => f.id === settings.readingFont) ?? READING_FONTS[0];
  return (
    <Dialog title="Settings" onClose={onClose} width={680}>
      <div className="divide-y divide-[var(--line)] px-5">
        <Row label="Your name" hint="Signs your comments and suggestions, as @name.">
          <div className="flex items-center gap-2">
            <span className="text-muted">@</span>
            <input
              className="rl-input max-w-[220px]"
              value={author}
              aria-label="Your author name"
              onChange={(e) => setAuthor(e.target.value)}
              onBlur={commitAuthor}
              onKeyDown={(e) => e.key === "Enter" && commitAuthor()}
            />
          </div>
        </Row>
        <Row label="Theme">
          <Segmented
            label="Theme"
            value={settings.theme}
            onChange={(theme) => set({ theme })}
            options={[
              { value: "light", label: "Light", icon: I.sun },
              { value: "dark", label: "Dark", icon: I.moon },
              { value: "system", label: "System", icon: I.system },
            ]}
          />
        </Row>
        <Row label="Reading font" hint="The Document view's typeface.">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {READING_FONTS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={settings.readingFont === f.id}
                onClick={() => set({ readingFont: f.id })}
                className={cx(
                  "rounded-lg border px-3 py-2 text-left transition-colors",
                  settings.readingFont === f.id ? "border-accent bg-accent-soft" : "border-line hover:border-line-strong hover:bg-hover",
                )}
              >
                <div className="truncate text-[19px] leading-tight" style={{ fontFamily: f.family }}>
                  Aa Rebuttal
                </div>
                <div className="mt-1 flex items-center justify-between text-[10.5px] text-muted">
                  <span className="truncate">{f.label}</span>
                  <span className="text-subtle">{f.kind}</span>
                </div>
              </button>
            ))}
          </div>
        </Row>
        <Row label="Text">
          <div className="space-y-2">
            <Slider label="Font size" value={settings.fontSize} min={14} max={24} step={0.5} onChange={(fontSize) => set({ fontSize })} format={(v) => `${v}px`} />
            <Slider label="Line height" value={settings.lineHeight} min={1.35} max={2.1} step={0.05} onChange={(lineHeight) => set({ lineHeight })} format={(v) => v.toFixed(2)} />
            <Slider label="Text width" value={settings.measure} min={48} max={110} step={2} onChange={(measure) => set({ measure })} format={(v) => `${v}ch`} />
            <div
              className="mt-2 rounded-lg border border-line bg-paper p-4"
              style={{ fontFamily: reading.family, fontSize: settings.fontSize * 0.85, lineHeight: settings.lineHeight }}
            >
              We thank the reviewers for their <span className="rl-ref-del">careful and very detailed</span> <span className="rl-ref-ins">careful</span> reviews. Below we
              summarize the new experiments and the concerns shared across reviewers.
            </div>
          </div>
        </Row>
        <Row label="Markdown editor" hint="The source view's font.">
          <div className="flex items-center gap-2">
            <select
              className="rl-input max-w-[220px]"
              value={settings.editorFont}
              aria-label="Editor font"
              onChange={(e) => set({ editorFont: e.target.value })}
            >
              {EDITOR_FONTS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
            <select
              className="rl-input w-[90px]"
              value={settings.editorFontSize}
              aria-label="Editor font size"
              onChange={(e) => set({ editorFontSize: Number(e.target.value) })}
            >
              {[12, 12.5, 13, 13.5, 14, 15, 16].map((n) => (
                <option key={n} value={n}>
                  {n}px
                </option>
              ))}
            </select>
          </div>
        </Row>
      </div>
    </Dialog>
  );
}

const SHORTCUTS: [string, string[]][] = [
  ["Switch Editing / Suggesting", [MOD, "Shift", "E"]],
  ["Save now", [MOD, "S"]],
  ["Undo / redo", [MOD, "Z"]],
  ["Document / Split / Markdown", ["Alt", "1–3"]],
  ["Left panel", [MOD, "Shift", "B"]],
  ["Review panel", [MOD, "."]],
  ["Bold / italic / strikethrough", [MOD, "B / I / Shift+X"]],
  ["Inline code / math / link", [MOD, "E / M / K"]],
  ["Comment on the selection", [MOD, "Alt", "M"]],
  ["Heading 1–3 / paragraph", [MOD, "Alt", "1–3 / 0"]],
  ["Lists / quote", [MOD, "Shift", "7 / 8 / 9"]],
  ["Insert a block", ["/"]],
  ["Find", [MOD, "F"]],
];
const REVIEW_KEYS: [string, string][] = [
  ["j / k", "Next / previous item"],
  ["a", "Accept"],
  ["r", "Reject"],
  ["e", "Resolve a comment"],
  ["c", "Reply"],
  ["Enter", "Jump to it in the text"],
  ["?", "This help"],
];

export function HelpDialog({ path, me, onClose }: { path: string | null; me: string; onClose: () => void }) {
  const prompt = agentPrompt(path, me);
  const cheats: [string, React.ReactNode, string][] = [
    ["{++added++}", <span className="rl-ref-ins">added</span>, "Insertion"],
    ["{--deleted--}", <span className="rl-ref-del">deleted</span>, "Deletion"],
    ["{~~old~>new~~}", <><span className="rl-ref-del">old</span> <span className="rl-ref-ins">new</span></>, "Replacement"],
    ["{==text==}{>>note<<}", <><span className="rl-ref-mark">text</span> <span className="rl-badge is-com">1</span></>, "Comment on text"],
    ["{>>@claude: why?<<}", <span className="rl-badge is-com">@claude</span>, "Note with an author"],
  ];
  return (
    <Dialog title="Help" onClose={onClose} width={720}>
      <div className="grid gap-6 p-5 md:grid-cols-2">
        <section>
          <div className="rl-label mb-2">Shortcuts</div>
          <div className="space-y-1.5">
            {SHORTCUTS.map(([label, keys]) => (
              <div key={label} className="flex items-center justify-between gap-3 text-[12.5px]">
                <span className="text-muted">{label}</span>
                <span className="flex flex-none gap-1">
                  {keys.map((k) => (
                    <Kbd key={k}>{k}</Kbd>
                  ))}
                </span>
              </div>
            ))}
          </div>
          <div className="rl-label mb-2 mt-5">In the review panel</div>
          <div className="space-y-1.5">
            {REVIEW_KEYS.map(([k, label]) => (
              <div key={k} className="flex items-center justify-between text-[12.5px]">
                <span className="text-muted">{label}</span>
                <Kbd>{k}</Kbd>
              </div>
            ))}
          </div>
        </section>
        <section>
          <div className="rl-label mb-2">CriticMarkup</div>
          <div className="rl-card divide-y divide-[var(--line)]">
            {cheats.map(([src, out, label]) => (
              <div key={src} className="grid grid-cols-[1fr_auto] items-center gap-2 px-3 py-2">
                <div>
                  <code className="font-mono text-[11.5px] text-fg">{src}</code>
                  <div className="text-[11px] text-subtle">{label}</div>
                </div>
                <div className="font-reading text-[14px]">{out}</div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
            A comment written right after a change (spaces allowed) is attached to it; comments in a row form a thread. The file on disk is the only shared state:
            the agent edits it, this page shows it live.
          </p>
          <div className="rl-label mb-2 mt-5">Ask your agent</div>
          <div className="rl-card p-3">
            <div className="font-mono text-[11.5px] leading-relaxed text-muted">{prompt}</div>
            <button
              type="button"
              className="rl-btn is-sm is-outline mt-2.5"
              onClick={() => void copyText(prompt).then(() => toast({ tone: "success", title: "Prompt copied", timeout: 2000 }))}
            >
              <Icon icon={I.copy} />
              Copy prompt
            </button>
          </div>
        </section>
      </div>
    </Dialog>
  );
}

export function ExportDialog({ text, name, onClose }: { text: string; name: string; onClose: () => void }) {
  const cfg = readConfig(text).config;
  const [mode, setMode] = useState<CompactMode>(cfg.compact);
  const out = useMemo(() => {
    const { range } = readConfig(text);
    const body = range ? text.slice(0, range[0]) + text.slice(range[1]) : text;
    const clean = trimBody(cleanText(body));
    return mode === "off" ? clean : compact(clean, mode, cfg.eol);
  }, [text, mode, cfg.eol]);
  const m = measure(out, cfg.eol);
  const download = () => {
    const blob = new Blob([cfg.eol === "crlf" ? out.replace(/\n/g, "\r\n") : out], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name.replace(/(\.\w+)?$/, mode === "off" ? ".clean.md" : ".compact.md");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <Dialog
      title="Export"
      onClose={onClose}
      width={640}
      footer={
        <>
          <span className="tnum mr-auto text-[12px] text-muted">
            {fmt(m.chars)} characters · {fmt(m.words)} words{cfg.eol === "crlf" ? " · CRLF" : ""}
          </span>
          <button type="button" className="rl-btn is-outline" onClick={download}>
            <Icon icon={I.down} />
            Download
          </button>
          <button
            type="button"
            className="rl-btn is-primary"
            onClick={() => void copyText(out).then(() => toast({ tone: "success", title: "Copied the whole document", timeout: 2500 }))}
          >
            <Icon icon={I.copy} />
            Copy
          </button>
        </>
      }
    >
      <div className="p-5">
        <div className="mb-3 flex items-center gap-3">
          <span className="text-[12.5px] text-muted">Text</span>
          <Segmented<CompactMode>
            label="Export as"
            value={mode}
            onChange={setMode}
            options={[
              { value: "off", label: "Clean" },
              { value: "safe", label: "Compact (safe)" },
              { value: "max", label: "Compact (max)" },
            ]}
          />
        </div>
        <p className="mb-3 text-[11.5px] text-subtle">Every suggestion accepted, comments and the settings line removed.{mode === "max" ? " Max relies on CommonMark block rules: check the form's preview once." : ""}</p>
        <pre className="rl-scroll max-h-[46vh] whitespace-pre-wrap rounded-lg border border-line bg-paper p-3 font-mono text-[11.5px] leading-relaxed">{out}</pre>
      </div>
    </Dialog>
  );
}
