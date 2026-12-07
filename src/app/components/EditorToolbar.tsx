import { useState } from "react";
import type { EditorView } from "@codemirror/view";
import { openSearchPanel } from "@codemirror/search";
import { Icon, I } from "../lib/icons.tsx";
import type { Lang } from "../../core/index.ts";
import type { DocMode } from "../lib/settings.ts";
import { MOD } from "../lib/util.ts";
import { controller, type FormatName } from "../state/controller.ts";
import { ColorPicker, TablePicker } from "./Pickers.tsx";
import { IconButton, Menu, Popover, Segmented } from "./ui.tsx";
import { CommentForm } from "./DocOverlays.tsx";

export function EditorToolbar({
  target,
  docMode,
  onDocMode,
  showDocMode,
  showMarkup,
  onShowMarkup,
  readOnly,
  compact,
  lang = "markdown",
}: {
  target: () => EditorView;
  docMode: DocMode;
  onDocMode: (m: DocMode) => void;
  showDocMode: boolean;
  showMarkup: boolean;
  onShowMarkup: (on: boolean) => void;
  readOnly: boolean;
  compact: boolean;
  lang?: Lang;
}) {
  const tex = lang === "latex";
  const typ = lang === "typst";
  // plain text has no formatting: undo, comments and the document mode only
  const plain = lang === "plain";
  const [pop, setPop] = useState<{ kind: "heading" | "color" | "table" | "more" | "comment" | "link"; rect: DOMRect } | null>(null);
  const [link, setLink] = useState("https://");
  const f = (name: FormatName) => controller.format(target(), name);
  const open = (kind: NonNullable<typeof pop>["kind"]) => (e: React.MouseEvent<HTMLButtonElement>) =>
    setPop({ kind, rect: e.currentTarget.getBoundingClientRect() });
  const ro = readOnly ? "Switch to the Markup view to edit" : undefined;
  const sep = <span className="mx-1 h-4 w-px flex-none bg-line" />;
  return (
    <div className="flex h-10 flex-none items-center gap-0.5 overflow-hidden border-b border-line bg-paper px-2" role="toolbar" aria-label="Formatting">
      <IconButton icon={I.undo} label="Undo" kbd={`${MOD}+Z`} small onClick={() => controller.undo()} disabled={ro} />
      <IconButton icon={I.redo} label="Redo" kbd={`${MOD}+Shift+Z`} small onClick={() => controller.redo()} disabled={ro} />
      {!plain && sep}
      {!plain && (<>
      <button
        type="button"
        className="rl-btn is-sm gap-1 px-1.5 text-muted"
        aria-label="Text style"
        data-tip="Text style"
        aria-disabled={readOnly}
        onMouseDown={(e) => e.preventDefault()}
        onClick={open("heading")}
      >
        <Icon icon={I.heading} />
        <Icon icon={I.chevronDown} className="text-[8px]" />
      </button>
      <IconButton icon={I.bold} label="Bold" kbd={`${MOD}+B`} small onClick={() => f("bold")} disabled={ro} />
      <IconButton icon={I.italic} label="Italic" kbd={`${MOD}+I`} small onClick={() => f("italic")} disabled={ro} />
      {!tex && !typ && <IconButton icon={I.strike} label="Strikethrough" kbd={`${MOD}+Shift+X`} small onClick={() => f("strike")} disabled={ro} />}
      <IconButton icon={I.palette} label="Text color" small onClick={open("color")} disabled={ro} />
      {sep}
      <IconButton icon={I.ul} label="Bulleted list" kbd={`${MOD}+Shift+8`} small onClick={() => f("ul")} disabled={ro} />
      <IconButton icon={I.ol} label="Numbered list" kbd={`${MOD}+Shift+7`} small onClick={() => f("ol")} disabled={ro} />
      {!compact && !tex && !typ && <IconButton icon={I.tasks} label="Task list" small onClick={() => f("task")} disabled={ro} />}
      <IconButton icon={I.quote} label="Quote" kbd={`${MOD}+Shift+9`} small onClick={() => f("quote")} disabled={ro} />
      {sep}
      <IconButton icon={I.code} label={tex ? "Typewriter (\\texttt)" : "Inline code"} kbd={`${MOD}+E`} small onClick={() => f("code")} disabled={ro} />
      {!compact && <IconButton icon={I.terminal} label={tex ? "Verbatim block" : "Code block"} small onClick={() => f("codeblock")} disabled={ro} />}
      <IconButton icon={I.link} label="Link" kbd={`${MOD}+K`} small onClick={open("link")} disabled={ro} />
      <IconButton icon={I.math} label="Inline math" kbd={`${MOD}+M`} small onClick={() => f("math")} disabled={ro} />
      {!compact && (
        <button
          type="button"
          className="rl-btn is-sm px-1.5 font-mono text-[11px] text-muted"
          aria-label={tex ? "Equation" : "Math block"}
          data-tip={tex ? "Numbered equation" : typ ? "Display math" : "Math block"}
          aria-disabled={readOnly}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => f("mathblock")}
        >
          {tex ? "(1)" : "$$"}
        </button>
      )}
      <IconButton icon={I.table} label={tex ? "Insert a table float" : "Insert table"} small onClick={open("table")} disabled={ro} />
      </>)}
      {sep}
      <IconButton icon={I.comment} label="Comment on the selection" kbd={`${MOD}+Alt+M`} small onClick={open("comment")} disabled={ro} />
      <div className="flex-1" />
      {showDocMode && (
        <Segmented<DocMode>
          label="Show the document as"
          value={docMode}
          onChange={onDocMode}
          options={[
            { value: "markup", label: compact ? "Markup" : "Markup", tip: "Suggestions shown as marks; editable" },
            { value: "final", label: "Final", tip: "As if every suggestion were accepted (read-only)" },
            { value: "original", label: "Original", tip: "As if every suggestion were rejected (read-only)" },
          ]}
        />
      )}
      <IconButton icon={I.more} label="More" small onClick={open("more")} className="ml-1" />

      {pop?.kind === "heading" && (
        <Menu
          anchor={pop.rect}
          onClose={() => setPop(null)}
          items={
            tex || typ
              ? typ ? [
                  { label: "Text", run: () => f("p"), kbd: `${MOD}+Alt+0` },
                  { label: "Heading 1 (=)", icon: I.heading, run: () => f("h1"), kbd: `${MOD}+Alt+1` },
                  { label: "Heading 2 (==)", icon: I.heading, run: () => f("h2"), kbd: `${MOD}+Alt+2` },
                  { label: "Heading 3 (===)", icon: I.heading, run: () => f("h3"), kbd: `${MOD}+Alt+3` },
                  { label: "Heading 4", icon: I.heading, run: () => f("h4") },
                ] : [
                  { label: "Text", run: () => f("p"), kbd: `${MOD}+Alt+0` },
                  { label: "Section", icon: I.heading, run: () => f("h1"), kbd: `${MOD}+Alt+1` },
                  { label: "Subsection", icon: I.heading, run: () => f("h2"), kbd: `${MOD}+Alt+2` },
                  { label: "Subsubsection", icon: I.heading, run: () => f("h3"), kbd: `${MOD}+Alt+3` },
                  { label: "Paragraph heading", icon: I.heading, run: () => f("h4") },
                ]
              : [
                  { label: "Paragraph", run: () => f("p"), kbd: `${MOD}+Alt+0` },
                  { label: "Heading 1", icon: I.heading, run: () => f("h1"), kbd: `${MOD}+Alt+1` },
                  { label: "Heading 2", icon: I.heading, run: () => f("h2"), kbd: `${MOD}+Alt+2` },
                  { label: "Heading 3", icon: I.heading, run: () => f("h3"), kbd: `${MOD}+Alt+3` },
                  { label: "Heading 4", icon: I.heading, run: () => f("h4") },
                ]
          }
        />
      )}
      {pop?.kind === "color" && (
        <Popover anchor={pop.rect} onClose={() => setPop(null)}>
          <ColorPicker
            onPick={(c) => {
              controller.format(target(), "color", c ?? undefined);
              setPop(null);
            }}
          />
        </Popover>
      )}
      {pop?.kind === "table" && (
        <Popover anchor={pop.rect} onClose={() => setPop(null)}>
          <TablePicker
            onPick={(rows, cols) => {
              controller.format(target(), "table", { rows, cols });
              setPop(null);
            }}
          />
        </Popover>
      )}
      {pop?.kind === "link" && (
        <Popover anchor={pop.rect} onClose={() => setPop(null)} width={320} className="p-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              controller.format(target(), "link", link.trim() || "https://");
              setPop(null);
            }}
          >
            <div className="mb-1.5 text-[12px] font-semibold">Link the selection</div>
            <div className="flex gap-1.5">
              <input className="rl-input" autoFocus aria-label="URL" value={link} onChange={(e) => setLink(e.target.value)} onFocus={(e) => e.target.select()} />
              <button type="submit" className="rl-btn is-primary">
                Add
              </button>
            </div>
          </form>
        </Popover>
      )}
      {pop?.kind === "comment" && (
        <Popover anchor={pop.rect} onClose={() => setPop(null)} width={320} className="p-3">
          <CommentForm
            quote={(() => {
              const v = target();
              const s = v.state.selection.main;
              return v.state.sliceDoc(s.from, s.to);
            })()}
            onCancel={() => setPop(null)}
            onSubmit={(text) => {
              const v = target();
              const s = v.state.selection.main;
              controller.comment(s.from, s.to, text);
              setPop(null);
            }}
          />
        </Popover>
      )}
      {pop?.kind === "more" && (
        <Menu
          anchor={pop.rect}
          placement="bottom-end"
          onClose={() => setPop(null)}
          items={[
            { label: "Collapse all sections", icon: I.compress, run: () => controller.collapseAll() },
            { label: "Expand all sections", icon: I.expand, run: () => controller.expandAll() },
            "-",
            { label: "Show markup", icon: I.code, on: showMarkup, run: () => onShowMarkup(!showMarkup) },
            ...(tex || typ || plain ? [] : [{ label: "Format table at cursor", icon: I.table, kbd: `${MOD}+Alt+T`, run: () => controller.command("format-table", target()) }]),
            "-",
            { label: "Find and replace", icon: I.search, kbd: `${MOD}+F`, run: () => openSearchPanel(target()) },
          ]}
        />
      )}
    </div>
  );
}
