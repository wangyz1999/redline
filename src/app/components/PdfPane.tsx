/**
 * The compiled PDF beside the document, for LaTeX files: read-only, a check of how the page
 * typesets. It shows the clean text only (every suggestion as if accepted, no comments):
 * reviewing, suggesting and commenting stay in the editor. A copy with tracked changes is
 * an export (Export, or `redline export --changes`).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type CompileResult } from "../lib/api.ts";
import { Icon, I } from "../lib/icons.tsx";
import { basename, cx, MOD } from "../lib/util.ts";
import { controller } from "../state/controller.ts";

export function PdfPane({ path, onJump }: { path: string; onJump: (file: string, line: number) => void }) {
  const mode = "clean";
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CompileResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stamp, setStamp] = useState(0);
  const [showLog, setShowLog] = useState(false);
  /** The page to show, from a jump to the PDF (Ctrl+click in the editor). */
  const [page, setPage] = useState<{ n: number; seq: number } | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    controller.setPdfOpen(true);
    const off = controller.on("syncPdf", (e) => setPage((p) => ({ n: e.page, seq: (p?.seq ?? 0) + 1 })));
    return () => {
      controller.setPdfOpen(false);
      off();
    };
  }, []);

  const compile = useCallback(
    async () => {
      const n = ++seq.current;
      setBusy(true);
      setError(null);
      try {
        await controller.saveNow();
        const r = await api.compile(path, mode);
        if (n !== seq.current) return;
        setResult(r);
        if (r.pdf) setStamp(Date.now());
      } catch (err) {
        if (n !== seq.current) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (n === seq.current) setBusy(false);
      }
    },
    [path],
  );

  // build when the pane opens and when another file opens in it
  useEffect(() => {
    setResult(null);
    setStamp(0);
    void compile();
  }, [compile]);
  useEffect(() => controller.on("compile", () => void compile()), [compile]);

  const errors = result?.errors ?? [];
  const refs = result?.undefinedRefs ?? [];
  const cites = result?.undefinedCites ?? [];
  const status = busy
    ? "Compiling…"
    : error
      ? "Could not compile"
      : result
        ? result.ok
          ? `${(result.ms / 1000).toFixed(1)} s`
          : result.pdf
            ? "Built with errors"
            : "Failed"
        : "";

  return (
    <div className="rl-pdfpane flex h-full min-h-0 flex-col bg-panel">
      <div className="flex h-10 flex-none items-center gap-2 border-b border-line px-2.5">
        <button type="button" className="rl-btn is-sm is-outline" onClick={() => void compile()} disabled={busy} data-tip="Save and compile again">
          <Icon icon={I.sync} className={cx("text-[11px]", busy && "animate-spin")} />
          Recompile
        </button>
        <span className={cx("ml-auto truncate text-[11.5px]", error || (result && !result.pdf) ? "text-err" : result && !result.ok ? "text-warn" : "text-subtle")} role="status" aria-live="polite" data-tip={result ? `${result.engine}, suggestions accepted, comments left out` : undefined}>
          {status}
        </span>
        {stamp > 0 && (
          <button type="button" className="rl-btn is-sm is-ghost" onClick={() => controller.syncPdfAtCursor()} data-tip={`Show the cursor's place (${MOD}+click in the text)`} aria-label="Show the cursor's place">
            <Icon icon={I.locate} className="text-[11px]" />
          </button>
        )}
        {stamp > 0 && (
          <a className="rl-btn is-sm is-ghost" href={api.pdfUrl(path, mode, stamp)} target="_blank" rel="noopener noreferrer" data-tip="Open the PDF in a new tab" aria-label="Open the PDF in a new tab">
            <Icon icon={I.external} className="text-[11px]" />
          </a>
        )}
      </div>
      {(error || errors.length > 0 || refs.length > 0 || cites.length > 0) && (
        <div className="max-h-[38%] flex-none overflow-auto border-b border-line px-3 py-2 text-[12px]">
          {error && <div className="text-err">{error}</div>}
          {errors.slice(0, 30).map((e, k) => (
            <button
              key={k}
              type="button"
              className="rl-pdferr block w-full truncate text-left"
              onClick={() => e.file && e.line && onJump(e.file, e.line)}
              data-tip={`${e.file ?? "log"}${e.line ? `:${e.line}` : ""}\n${e.message}`}
            >
              <Icon icon={I.error} className="mr-1.5 text-[10px] text-err" />
              <span className="text-subtle">
                {e.file ? basename(e.file) : "log"}
                {e.line ? `:${e.line}` : ""}
              </span>{" "}
              {e.message}
            </button>
          ))}
          {refs.length > 0 && (
            <div className="mt-1 text-warn">
              <Icon icon={I.warn} className="mr-1.5 text-[10px]" />
              Undefined references: {refs.slice(0, 12).join(", ")}
              {refs.length > 12 ? ` and ${refs.length - 12} more` : ""}
            </div>
          )}
          {cites.length > 0 && (
            <div className="mt-1 text-warn">
              <Icon icon={I.warn} className="mr-1.5 text-[10px]" />
              Undefined citations: {cites.slice(0, 12).join(", ")}
              {cites.length > 12 ? ` and ${cites.length - 12} more` : ""}
            </div>
          )}
          {result && !result.ok && result.logTail && (
            <button type="button" className="mt-1 text-[11.5px] text-subtle underline" onClick={() => setShowLog((v) => !v)}>
              {showLog ? "Hide log" : "Log"}
            </button>
          )}
          {showLog && result?.logTail && <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-hover p-2 text-[11px]">{result.logTail}</pre>}
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        {stamp > 0 ? (
          <iframe
            key={`${stamp}:${page?.seq ?? 0}`}
            title="Compiled PDF"
            className="h-full w-full border-0 bg-white"
            src={`${api.pdfUrl(path, mode, stamp)}#${page ? `page=${page.n}&` : ""}view=FitH`}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-[13px] text-subtle">
            <Icon icon={I.pdf} className="text-[26px] opacity-50" />
            {busy ? "Compiling…" : "No PDF"}
          </div>
        )}
      </div>
    </div>
  );
}

