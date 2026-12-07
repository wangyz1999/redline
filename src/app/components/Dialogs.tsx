import { useMemo, useState } from "react";
import {
  FORMAT_LABEL,
  UI_SETTINGS,
  cleanText,
  compact,
  formatOf,
  frontMatterRange,
  hasPdf,
  readConfig,
  showValue,
  toChangesLatex,
  trimBody,
  withChangesPackage,
  type CompactMode,
  type Lang,
  type Resolved,
  type UiSetting,
  type UiState,
  type UiValue,
} from "../../core/index.ts";
import { copyHtml, richCopy } from "../lib/richcopy.ts";
import { Icon, I } from "../lib/icons.tsx";
import { EDITOR_FONTS, READING_FONTS, type Settings } from "../lib/settings.ts";
import { toast } from "../lib/toast.ts";
import { copyText, cx, MOD, relTime } from "../lib/util.ts";
import { agentPrompt } from "./ReviewFeed.tsx";
import { Dialog, Kbd, Segmented } from "./ui.tsx";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] items-start gap-4 py-3">
      <div className="pt-1 text-[12.5px] font-medium">{label}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function Slider({ value, min, max, step, onChange, format, label }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string; label: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-[72px] flex-none text-[12px] text-muted">{label}</span>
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

/** The settings the dialog draws by hand (fonts with previews, the name field). */
const CUSTOM = new Set(["author", "theme", "reading.font", "reading.size", "reading.lineHeight", "reading.measure", "editor.font", "editor.size"]);

/** Where a value came from, for its tooltip. */
function sourceTip(s: UiSetting, r: Resolved | undefined, profile: string | undefined): string {
  if (!r || r.source === "default") return s.description;
  const who = r.by ? (r.by === "user" ? "you" : `@${r.by}`) : null;
  const where = r.source === "profile" ? `the ${profile ?? ""} profile`.replace("  ", " ") : r.source === "file" ? "this file" : r.source === "session" ? "this session" : "all files";
  return `${s.description} · ${who ? `${who}, ` : ""}${where}${r.at ? `, ${relTime(r.at)}` : ""}`;
}

const cap = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);

function RegistryControl({ s, value, onChange, hasPdf }: { s: UiSetting; value: UiValue; onChange: (v: UiValue) => void; hasPdf: boolean }) {
  if (s.type === "enum") {
    const values = s.values!.filter((v) => s.id !== "view" || v !== "pdf" || hasPdf);
    return <Segmented<string> label={s.label} value={String(value)} onChange={onChange} options={values.map((v) => ({ value: v, label: cap(showValue(s.id, v)) }))} />;
  }
  if (s.type === "boolean")
    return (
      <Segmented<string>
        label={s.label}
        value={value ? "on" : "off"}
        onChange={(v) => onChange(v === "on")}
        options={[
          { value: "on", label: "On" },
          { value: "off", label: "Off" },
        ]}
      />
    );
  if (s.type === "number") {
    const step = Math.round(((s.max! - s.min!) / 50) * 100) / 100;
    return (
      <input
        type="range"
        className="w-[180px] accent-[var(--accent)]"
        min={s.min}
        max={s.max}
        step={step}
        value={Number(value)}
        aria-label={s.label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    );
  }
  return null;
}

export function SettingsDialog({
  settings,
  set,
  ui,
  hasPdf: pdf,
  onClose,
}: {
  settings: Settings;
  set: (p: Partial<Settings>) => void;
  ui?: UiState | null;
  hasPdf?: boolean;
  onClose: () => void;
}) {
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
        <Row label="Your name">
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
        <Row label="Reading font">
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
                  Aa Draft
                </div>
                <div className="mt-1 truncate text-[10.5px] text-muted">{f.label}</div>
              </button>
            ))}
          </div>
        </Row>
        <Row label="Text">
          <div className="space-y-2">
            <Slider label="Size" value={settings.fontSize} min={14} max={24} step={0.5} onChange={(fontSize) => set({ fontSize })} format={(v) => `${v}px`} />
            <Slider label="Line height" value={settings.lineHeight} min={1.35} max={2.1} step={0.05} onChange={(lineHeight) => set({ lineHeight })} format={(v) => v.toFixed(2)} />
            <Slider label="Width" value={settings.measure} min={48} max={110} step={2} onChange={(measure) => set({ measure })} format={(v) => `${v}ch`} />
            <div
              className="mt-2 rounded-lg border border-line bg-paper p-4"
              style={{ fontFamily: reading.family, fontSize: settings.fontSize * 0.85, lineHeight: settings.lineHeight }}
            >
              The docs site now builds in <span className="rl-ref-del">about three minutes</span> <span className="rl-ref-ins">48 seconds</span> on a clean checkout.
              This post explains what changed and what it cost.
            </div>
          </div>
        </Row>
        <Row label="Source font">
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
        {(["Layout", "Review", "Assistant"] as const).map((group) => {
          const list = UI_SETTINGS.filter((s) => s.group === group && !CUSTOM.has(s.id));
          if (!list.length) return null;
          return (
            <Row key={group} label={group}>
              <div className="space-y-2">
                {list.map((s) => (
                  <div key={s.id} className="flex items-center gap-3">
                    <span className="w-[112px] flex-none text-[12px] text-muted" data-tip={sourceTip(s, ui?.values[s.id], ui?.profile?.label)}>
                      {s.label}
                    </span>
                    <RegistryControl s={s} value={settings[s.field] as UiValue} hasPdf={!!pdf} onChange={(v) => set({ [s.field]: v } as Partial<Settings>)} />
                    {ui?.values[s.id]?.by && ui.values[s.id].by !== "user" && <span className="rl-badge is-agent h-[18px] text-[10.5px]">@{ui.values[s.id].by}</span>}
                  </div>
                ))}
              </div>
            </Row>
          );
        })}
      </div>
    </Dialog>
  );
}

const SHORTCUTS: [string, string[]][] = [
  ["Switch Editing / Suggesting", [MOD, "Shift", "E"]],
  ["Save now", [MOD, "S"]],
  ["Undo / redo", [MOD, "Z"]],
  ["Switch view", ["Alt", "1–3"]],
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
  const shortcuts = path && hasPdf(formatOf(path)) ? SHORTCUTS.map(([l, k]): [string, string[]] => (l === "Switch view" ? [l, ["Alt", "1–4"]] : [l, k])) : SHORTCUTS;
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
            {shortcuts.map(([label, keys]) => (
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
          <div className="rl-label mb-2 mt-5">Ask your agent</div>
          <div className="rl-card p-3">
            <div className="font-mono text-[11.5px] leading-relaxed text-muted [overflow-wrap:anywhere]">{prompt}</div>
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

function download(text: string, name: string, type: string) {
  const blob = new Blob([text], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function ExportDialog({ text, name, lang = "markdown", onClose }: { text: string; name: string; path?: string | null; lang?: Lang; onClose: () => void }) {
  if (lang === "latex") return <TexExport text={text} name={name} onClose={onClose} />;
  if (lang === "markdown") return <MarkdownExport text={text} name={name} onClose={onClose} />;
  return <SourceExport text={text} name={name} lang={lang} onClose={onClose} />;
}

/** Typst and plain text: the clean source, settings line removed. */
function SourceExport({ text, name, lang, onClose }: { text: string; name: string; lang: Lang; onClose: () => void }) {
  const cfg = readConfig(text).config;
  const out = useMemo(() => {
    const { range } = readConfig(text);
    return cleanText(range ? text.slice(0, range[0]) + text.slice(range[1]) : text, lang);
  }, [text, lang]);
  const ext = /\.\w+$/.exec(name)?.[0] ?? ".txt";
  return (
    <Dialog
      title={`Export ${FORMAT_LABEL[formatOf(name)]}`}
      onClose={onClose}
      width={640}
      footer={
        <>
          <button type="button" className="rl-btn is-outline mr-auto" onClick={() => download(cfg.eol === "crlf" ? out.replace(/\n/g, "\r\n") : out, name.replace(/(\.\w+)?$/, `.clean${ext}`), "text/plain;charset=utf-8")}>
            <Icon icon={I.down} />
            Download
          </button>
          <button type="button" className="rl-btn is-primary" onClick={() => void copyText(out).then(() => toast({ tone: "success", title: "Copied the whole document", timeout: 2500 }))}>
            <Icon icon={I.copy} />
            Copy
          </button>
        </>
      }
    >
      <div className="p-5">
        <pre className="rl-scroll max-h-[52vh] whitespace-pre-wrap rounded-lg border border-line bg-paper p-3 font-mono text-[11.5px] leading-relaxed">{out}</pre>
      </div>
    </Dialog>
  );
}

function MarkdownExport({ text, name, onClose }: { text: string; name: string; onClose: () => void }) {
  const cfg = readConfig(text).config;
  const [mode, setMode] = useState<CompactMode>(cfg.compact);
  const [copying, setCopying] = useState(false);
  const out = useMemo(() => {
    const { range } = readConfig(text);
    const body = range ? text.slice(0, range[0]) + text.slice(range[1]) : text;
    const clean = trimBody(cleanText(body));
    return mode === "off" ? clean : compact(clean, mode, cfg.eol);
  }, [text, mode, cfg.eol]);
  const post = useMemo(() => !!frontMatterRange(text) || /!\[[^\]]*\]\(/.test(text), [text]);
  const rich = async () => {
    setCopying(true);
    try {
      const r = await richCopy(text);
      await copyHtml(r.html, r.text);
      const notes = [...r.warnings, ...(r.missing.length ? [`Images not found: ${r.missing.join(", ")}`] : [])];
      toast({
        tone: notes.length ? "info" : "success",
        title: `Copied as rich text${r.images ? ` with ${r.images} image${r.images === 1 ? "" : "s"}` : ""}`,
        body: notes.length ? notes.join(" ") : "Paste it into Medium, Substack or a doc.",
        timeout: notes.length ? 8000 : 3500,
      });
    } catch (err) {
      toast({ tone: "error", title: "Could not copy as rich text", body: err instanceof Error ? err.message : String(err) });
    } finally {
      setCopying(false);
    }
  };
  return (
    <Dialog
      title="Export"
      onClose={onClose}
      width={640}
      footer={
        <>
          <button type="button" className="rl-btn is-outline mr-auto" onClick={() => download(cfg.eol === "crlf" ? out.replace(/\n/g, "\r\n") : out, name.replace(/(\.\w+)?$/, `${mode === "off" ? ".clean" : ".compact"}${/\.(mdx|qmd|rmd)$/i.exec(name)?.[0] ?? ".md"}`), "text/markdown;charset=utf-8")}>
            <Icon icon={I.down} />
            Download
          </button>
          <button
            type="button"
            className={cx("rl-btn", post ? "is-primary" : "is-outline")}
            disabled={copying}
            data-tip="Formatted text with images, for Medium, Substack or a doc (front matter and comments left out)"
            onClick={() => void rich()}
          >
            <Icon icon={I.doc} />
            {copying ? "Copying…" : "Copy as rich text"}
          </button>
          <button
            type="button"
            className={cx("rl-btn", post ? "is-outline" : "is-primary")}
            onClick={() => void copyText(out).then(() => toast({ tone: "success", title: "Copied the whole document", timeout: 2500 }))}
          >
            <Icon icon={I.copy} />
            Copy
          </button>
        </>
      }
    >
      <div className="p-5">
        <div className="mb-3">
          <Segmented<CompactMode>
            label="Export as"
            value={mode}
            onChange={setMode}
            options={[
              { value: "off", label: "Clean", tip: "Suggestions accepted, comments removed" },
              { value: "safe", label: "Compact (safe)", tip: "Renders the same in fewer characters" },
              { value: "max", label: "Compact (max)", tip: "Relies on CommonMark block rules: check the form's preview once" },
            ]}
          />
        </div>
        <pre className="rl-scroll max-h-[46vh] whitespace-pre-wrap rounded-lg border border-line bg-paper p-3 font-mono text-[11.5px] leading-relaxed">{out}</pre>
      </div>
    </Dialog>
  );
}

type TexMode = "clean" | "tracked";

function TexExport({ text, name, onClose }: { text: string; name: string; onClose: () => void }) {
  const cfg = readConfig(text).config;
  const [mode, setMode] = useState<TexMode>("clean");
  const out = useMemo(() => {
    const { range } = readConfig(text);
    const body = range ? text.slice(0, range[0]) + text.slice(range[1]) : text;
    return mode === "clean" ? cleanText(body, "latex") : withChangesPackage(toChangesLatex(body));
  }, [text, mode]);
  const root = /\\begin\s*\{document\}/.test(text);
  const eol = (s: string) => (cfg.eol === "crlf" ? s.replace(/\n/g, "\r\n") : s);
  return (
    <Dialog
      title="Export LaTeX"
      onClose={onClose}
      width={680}
      footer={
        <>
          <button type="button" className="rl-btn is-outline mr-auto" onClick={() => download(eol(out), name.replace(/(\.\w+)?$/, mode === "clean" ? ".clean.tex" : ".tracked.tex"), "text/x-tex;charset=utf-8")}>
            <Icon icon={I.down} />
            Download
          </button>
          <button type="button" className="rl-btn is-primary" onClick={() => void copyText(out).then(() => toast({ tone: "success", title: "Copied the LaTeX", timeout: 2500 }))}>
            <Icon icon={I.copy} />
            Copy
          </button>
        </>
      }
    >
      <div className="p-5">
        <div className="mb-3 flex items-center gap-3">
          <Segmented<TexMode>
            label="Export as"
            value={mode}
            onChange={setMode}
            options={[
              { value: "clean", label: "Clean", tip: "Every suggestion accepted, comments removed" },
              { value: "tracked", label: "Tracked changes", tip: "Suggestions as \\added, \\deleted and \\replaced (changes package)" },
            ]}
          />
          {mode === "tracked" && !root && <span className="text-[11.5px] text-warn">Load \usepackage{"{changes}"} in the root file</span>}
        </div>
        <pre className="rl-scroll max-h-[46vh] whitespace-pre-wrap rounded-lg border border-line bg-paper p-3 font-mono text-[11.5px] leading-relaxed">{out}</pre>
      </div>
    </Dialog>
  );
}
