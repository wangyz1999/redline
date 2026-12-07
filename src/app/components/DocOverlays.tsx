/**
 * Floating UI over the live document: the accept / reject / reply bar on a hovered change,
 * the bubble menu on a selection (comment, formatting, suggest delete), the comment and link
 * popovers, and the `/` block menu.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { may, useCollab } from "../lib/collab.ts";
import { createPortal } from "react-dom";
import type { EditorView } from "@codemirror/view";
import { isSuggestion, type Parsed } from "../../core/index.ts";
import { authorTone, threadOf, KIND_LABEL } from "../lib/changes.ts";
import { Icon, I } from "../lib/icons.tsx";
import { cx, MOD } from "../lib/util.ts";
import { controller, type FormatName } from "../state/controller.ts";
import { ColorPicker, TablePicker } from "./Pickers.tsx";
import { Avatar, IconButton, Popover } from "./ui.tsx";

type Rect = { left: number; top: number; right: number; bottom: number };
/** A hovered change: the line fragment of it under the pointer, and where the pointer entered. */
type Hover = { id: number; rect: Rect; x: number };

/** How long the change bar outlives the pointer leaving its change or the bar. */
const HIDE_MS = 320;
/** Slack around the bar for the strip the pointer crosses on its way up to it. */
const BAR_PAD = 6;
/** The Accept button's offset from the bar's left edge, so the bar opens with it above the pointer. */
const BAR_AIM = 64;

const SLASH_ITEMS: { id: string; label: string; hint: string; icon: typeof I.heading; keys: string; insert?: string; caret?: number }[] = [
  { id: "h1", label: "Heading 1", hint: "#", icon: I.heading, keys: "h1 heading title", insert: "# " },
  { id: "h2", label: "Heading 2", hint: "##", icon: I.heading, keys: "h2 heading subtitle", insert: "## " },
  { id: "h3", label: "Heading 3", hint: "###", icon: I.heading, keys: "h3 heading", insert: "### " },
  { id: "ul", label: "Bulleted list", hint: "-", icon: I.ul, keys: "bullet list ul unordered", insert: "- " },
  { id: "ol", label: "Numbered list", hint: "1.", icon: I.ol, keys: "numbered list ol ordered", insert: "1. " },
  { id: "task", label: "Task list", hint: "- [ ]", icon: I.tasks, keys: "task todo checkbox", insert: "- [ ] " },
  { id: "quote", label: "Quote", hint: ">", icon: I.quote, keys: "quote blockquote", insert: "> " },
  { id: "code", label: "Code block", hint: "```", icon: I.code, keys: "code fence pre", insert: "```\n\n```", caret: 4 },
  { id: "math", label: "Math block", hint: "$$", icon: I.math, keys: "math equation latex tex", insert: "$$\n\n$$", caret: 3 },
  { id: "table", label: "Table", hint: "rows × cols", icon: I.table, keys: "table grid" },
  { id: "hr", label: "Divider", hint: "---", icon: I.grip, keys: "divider rule hr line", insert: "---\n", caret: 4 },
];

const env = (name: string, body = "", extra = "") => {
  const open = `\\begin{${name}}${extra}\n`;
  return { insert: `${open}${body}\n\\end{${name}}`, caret: open.length + body.length };
};

/** The slash menu of a LaTeX file: sectioning commands and environments. */
const TEX_SLASH_ITEMS: typeof SLASH_ITEMS = [
  { id: "h1", label: "Section", hint: "\\section", icon: I.heading, keys: "h1 section heading title", insert: "\\section{}", caret: 9 },
  { id: "h2", label: "Subsection", hint: "\\subsection", icon: I.heading, keys: "h2 subsection heading", insert: "\\subsection{}", caret: 12 },
  { id: "h3", label: "Subsubsection", hint: "\\subsubsection", icon: I.heading, keys: "h3 subsubsection heading", insert: "\\subsubsection{}", caret: 15 },
  { id: "h4", label: "Paragraph heading", hint: "\\paragraph", icon: I.heading, keys: "h4 paragraph runin heading", insert: "\\paragraph{}", caret: 11 },
  { id: "ul", label: "Bulleted list", hint: "itemize", icon: I.ul, keys: "bullet list ul itemize unordered", ...env("itemize", "  \\item ") },
  { id: "ol", label: "Numbered list", hint: "enumerate", icon: I.ol, keys: "numbered list ol enumerate ordered", ...env("enumerate", "  \\item ") },
  { id: "quote", label: "Quote", hint: "quote", icon: I.quote, keys: "quote blockquote", ...env("quote") },
  { id: "math", label: "Equation", hint: "equation", icon: I.math, keys: "math equation latex tex display", ...env("equation") },
  { id: "align", label: "Aligned equations", hint: "align", icon: I.math, keys: "math align equations multiline", ...env("align", "  a &= b \\\\\n  c &= d") },
  { id: "figure", label: "Figure", hint: "figure", icon: I.image, keys: "figure image graphics picture", insert: "\\begin{figure}[t]\n  \\centering\n  \\includegraphics[width=\\linewidth]{}\n  \\caption{}\n  \\label{fig:}\n\\end{figure}", caret: -1 },
  { id: "table", label: "Table", hint: "rows × cols", icon: I.table, keys: "table tabular grid" },
  { id: "code", label: "Verbatim", hint: "verbatim", icon: I.code, keys: "code verbatim pre listing", ...env("verbatim") },
];
for (const it of TEX_SLASH_ITEMS) if (it.caret === -1) it.caret = it.insert!.indexOf("]{}") + 2;

export function DocOverlays({
  view,
  parsed,
  me,
  suggesting,
  enabled,
  onReply,
  onOpenCard,
  onHover,
}: {
  view: EditorView;
  parsed: Parsed;
  me: string;
  suggesting: boolean;
  enabled: boolean;
  onReply: (id: number) => void;
  onOpenCard: (id: number) => void;
  onHover: (id: number | null) => void;
}) {
  useCollab();
  const decide = may("decide");
  const [, force] = useState(0);
  const [hover, setHover] = useState<Hover | null>(null);
  const hoverRef = useRef<Hover | null>(null);
  hoverRef.current = hover;
  const barRef = useRef<HTMLDivElement | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelHide = useCallback(() => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }, []);
  const hideSoon = useCallback(() => {
    if (hideTimer.current) return;
    hideTimer.current = setTimeout(() => {
      hideTimer.current = null;
      setHover(null);
    }, HIDE_MS);
  }, []);
  // Native listeners, not onMouseEnter / onMouseLeave: the pointer reaches this portal from
  // CodeMirror's DOM, which React did not render, and React's onMouseEnter never fired then, so
  // the hide armed by the editor's mouseleave ran out with the pointer on the bar.
  const bindBar = useCallback(
    (el: HTMLDivElement | null) => {
      barRef.current?.removeEventListener("mouseenter", cancelHide);
      barRef.current?.removeEventListener("mouseleave", hideSoon);
      barRef.current = el;
      el?.addEventListener("mouseenter", cancelHide);
      el?.addEventListener("mouseleave", hideSoon);
    },
    [cancelHide, hideSoon],
  );
  const [mouseDown, setMouseDown] = useState(false);
  const [prompt, setPrompt] = useState<{ kind: "comment" | "link" | "color"; from: number; to: number; rect: Rect } | null>(null);
  const [slash, setSlash] = useState<{ from: number; to: number; query: string; rect: Rect; index: number } | null>(null);
  const [tablePick, setTablePick] = useState<{ rect: Rect; from: number; to: number } | null>(null);

  // redraw on every editor update and scroll so positions follow the text
  useEffect(() => {
    const off = controller.on("update", ({ view: v }) => {
      if (v === view) force((n) => n + 1);
    });
    const scroll = () => {
      setHover(null);
      force((n) => n + 1);
    };
    view.scrollDOM.addEventListener("scroll", scroll, { passive: true });
    return () => {
      off();
      view.scrollDOM.removeEventListener("scroll", scroll);
    };
  }, [view]);

  // keyboard shortcuts for prompts (Ctrl+K, Ctrl+Alt+M)
  useEffect(
    () =>
      controller.on("prompt", ({ kind, view: v }) => {
        if (v !== view) return;
        const { from, to } = v.state.selection.main;
        const r = v.coordsAtPos(from) ?? v.coordsAtPos(to);
        if (!r) return;
        setPrompt({ kind, from, to, rect: r });
      }),
    [view],
  );

  // hovering a change
  useEffect(() => {
    const dom = view.dom;
    const move = (e: MouseEvent) => {
      if (!enabled) return;
      // On its way up to the bar the pointer crosses the line above the change, which may hold
      // other changes or plain text: in that strip, keep the bar as it is.
      const cur = hoverRef.current;
      const bar = barRef.current?.getBoundingClientRect();
      if (
        cur &&
        bar &&
        e.clientX >= bar.left - BAR_PAD &&
        e.clientX <= bar.right + BAR_PAD &&
        e.clientY >= bar.top - BAR_PAD &&
        e.clientY <= cur.rect.top + 2
      ) {
        cancelHide();
        return;
      }
      const el = (e.target as HTMLElement).closest?.("[data-change-id]") as HTMLElement | null;
      if (!el || !dom.contains(el)) {
        hideSoon();
        return;
      }
      cancelHide();
      const id = Number(el.dataset.changeId);
      if (cur && cur.id === id) return;
      // Anchor on the fragment under the pointer: a change that wraps has one rect per line, and
      // the first may be a whole line away from where the person is pointing.
      const rects = Array.from(el.getClientRects());
      const { clientX: x, clientY: y } = e;
      const r =
        rects.find((q) => x >= q.left - 1 && x <= q.right + 1 && y >= q.top - 1 && y <= q.bottom + 1) ??
        rects[0] ??
        el.getBoundingClientRect();
      setHover({ id, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, x });
    };
    const leave = () => hideSoon();
    const down = () => setMouseDown(true);
    const up = () => setMouseDown(false);
    dom.addEventListener("mousemove", move);
    dom.addEventListener("mouseleave", leave);
    dom.addEventListener("mousedown", down);
    window.addEventListener("mouseup", up);
    return () => {
      dom.removeEventListener("mousemove", move);
      dom.removeEventListener("mouseleave", leave);
      dom.removeEventListener("mousedown", down);
      window.removeEventListener("mouseup", up);
    };
  }, [view, enabled]);

  const hoverId = hover?.id ?? null;
  useEffect(() => onHover(hoverId), [hoverId, onHover]);

  // the slash menu
  const state = view.state;
  const sel = state.selection.main;
  useEffect(() => {
    if (!enabled || suggesting || !sel.empty || !view.hasFocus) {
      setSlash(null);
      return;
    }
    const line = state.doc.lineAt(sel.head);
    const m = /^\/([a-z0-9]*)$/i.exec(line.text);
    if (!m || sel.head !== line.to) {
      setSlash(null);
      return;
    }
    const r = view.coordsAtPos(line.from);
    if (!r) return;
    setSlash((s) => ({ from: line.from, to: line.to, query: m[1].toLowerCase(), rect: r, index: s && s.query === m[1].toLowerCase() ? s.index : 0 }));
  }, [state, sel.head, sel.empty, enabled, suggesting, view]);

  const slashItems = useMemo(
    () => (slash ? (controller.lang === "latex" ? TEX_SLASH_ITEMS : controller.lang === "markdown" && controller.docFormat !== "docx" ? SLASH_ITEMS : []).filter((it) => !slash.query || it.keys.includes(slash.query) || it.label.toLowerCase().includes(slash.query)) : []),
    [slash],
  );

  const runSlash = useCallback(
    (item: (typeof SLASH_ITEMS)[number]) => {
      if (!slash) return;
      const { from, to } = slash;
      setSlash(null);
      if (item.id === "table") {
        view.dispatch({ changes: { from, to, insert: "" }, userEvent: "input" });
        const r = view.coordsAtPos(from);
        if (r) setTablePick({ rect: r, from, to: from });
        return;
      }
      const insert = item.insert!;
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + (item.caret ?? insert.length) },
        userEvent: "input",
        scrollIntoView: true,
      });
      view.focus();
    },
    [slash, view],
  );

  useEffect(() => {
    if (!slash) return;
    const key = (e: KeyboardEvent) => {
      if (!slashItems.length) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setSlash((s) => s && { ...s, index: (s.index + (e.key === "ArrowDown" ? 1 : -1) + slashItems.length) % slashItems.length });
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        runSlash(slashItems[Math.min(slash.index, slashItems.length - 1)]);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setSlash(null);
      }
    };
    view.contentDOM.addEventListener("keydown", key, true);
    return () => view.contentDOM.removeEventListener("keydown", key, true);
  }, [slash, slashItems, runSlash, view]);

  // the selection bubble
  let bubble: Rect | null = null;
  if (enabled && !sel.empty && view.hasFocus && !mouseDown && !prompt && !slash && !tablePick) {
    const a = view.coordsAtPos(sel.from, 1);
    const b = view.coordsAtPos(sel.to, -1);
    if (a && b) {
      const sameLine = Math.abs(a.top - b.top) < 4;
      const left = sameLine ? (a.left + b.right) / 2 : a.left + 60;
      bubble = { left, right: left, top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) };
      const scroller = view.scrollDOM.getBoundingClientRect();
      if (bubble.top < scroller.top + 8 || bubble.top > scroller.bottom) bubble = null;
    }
  }

  const fmt = (name: FormatName) => {
    controller.format(view, name);
  };
  const openPrompt = (kind: "comment" | "link" | "color") => {
    const { from, to } = view.state.selection.main;
    const r = view.coordsAtPos(from, 1);
    if (r) setPrompt({ kind, from, to, rect: r });
  };

  const hovered = hover ? parsed.changes[hover.id] : undefined;
  const thread = hovered ? threadOf(hovered) : [];

  return createPortal(
    <>
      {hover && hovered && !bubble && !mouseDown && (
        <div
          ref={bindBar}
          className="rl-pop fixed z-40 flex items-center gap-0.5 p-[3px]"
          style={{ left: Math.max(8, hover.rect.left - 4, hover.x - BAR_AIM), top: Math.max(8, hover.rect.top - 40) }}
          role="toolbar"
          aria-label={`${KIND_LABEL[hovered.kind]} actions`}
        >
          <span className={cx("px-1.5 text-[11px] font-semibold", isSuggestion(hovered) ? (hovered.kind === "delete" ? "text-del" : "text-ins") : "text-note")}>
            {KIND_LABEL[hovered.kind]}
          </span>
          {hovered.notes.find((n) => n.author) && (
            <span className="mr-1 inline-flex items-center gap-1 text-[11px] text-muted">
              <Avatar name={hovered.notes.find((n) => n.author)!.author} tone={authorTone(hovered.notes.find((n) => n.author)!.author, me)} size={15} />
            </span>
          )}
          {isSuggestion(hovered) && !decide ? null : isSuggestion(hovered) ? (
            <>
              <IconButton
                icon={I.check}
                label="Accept"
                kbd="A"
                small
                className="!text-ins hover:!bg-ins-bg"
                onClick={() => {
                  controller.accept(hovered.id);
                  setHover(null);
                }}
              />
              <IconButton
                icon={I.close}
                label="Reject"
                kbd="R"
                small
                className="!text-del hover:!bg-del-bg"
                onClick={() => {
                  controller.reject(hovered.id);
                  setHover(null);
                }}
              />
            </>
          ) : (
            <IconButton
              icon={I.resolved}
              label="Resolve"
              small
              className="!text-ok"
              onClick={() => {
                controller.resolveThread(hovered.id);
                setHover(null);
              }}
            />
          )}
          <IconButton
            icon={I.comment}
            label={thread.length ? `Reply (${thread.length} in thread)` : "Reply"}
            kbd="C"
            small
            onClick={() => {
              onReply(hovered.id);
              setHover(null);
            }}
          />
          <IconButton icon={I.right} label="Open in the review panel" small onClick={() => onOpenCard(hovered.id)} />
        </div>
      )}

      {bubble && (
        <div
          className="rl-pop fixed z-40 flex items-center gap-0.5 p-[3px]"
          style={{ left: bubble.left, top: bubble.top - 44, transform: "translateX(-50%)" }}
          role="toolbar"
          aria-label="Selection"
          onMouseDown={(e) => e.preventDefault()}
        >
          <button type="button" className="rl-btn is-sm" data-tip="Comment" data-kbd={`${MOD}+Alt+M`} onClick={() => openPrompt("comment")}>
            <Icon icon={I.comment} className="text-note" />
            Comment
          </button>
          <span className="mx-0.5 h-4 w-px bg-line" />
          <IconButton icon={I.bold} label="Bold" kbd={`${MOD}+B`} small onClick={() => fmt("bold")} />
          <IconButton icon={I.italic} label="Italic" kbd={`${MOD}+I`} small onClick={() => fmt("italic")} />
          {controller.lang === "markdown" && <IconButton icon={I.strike} label="Strikethrough" kbd={`${MOD}+Shift+X`} small onClick={() => fmt("strike")} />}
          <IconButton icon={I.code} label="Inline code" kbd={`${MOD}+E`} small onClick={() => fmt("code")} />
          <IconButton icon={I.link} label="Link" kbd={`${MOD}+K`} small onClick={() => openPrompt("link")} />
          <IconButton icon={I.palette} label="Text color" small onClick={() => openPrompt("color")} />
          {suggesting && (
            <>
              <span className="mx-0.5 h-4 w-px bg-line" />
              <button
                type="button"
                className="rl-btn is-sm is-reject"
                data-tip="Suggest deleting the selection"
                onClick={() => {
                  const { from, to } = view.state.selection.main;
                  controller.edit(from, to, "", "delete.selection");
                }}
              >
                <Icon icon={I.trash} />
                Suggest delete
              </button>
            </>
          )}
        </div>
      )}

      {prompt?.kind === "comment" && (
        <Popover anchor={prompt.rect} onClose={() => setPrompt(null)} width={320} className="p-3">
          <CommentForm
            onSubmit={(text) => {
              controller.comment(prompt.from, prompt.to, text);
              setPrompt(null);
              view.focus();
            }}
            onCancel={() => {
              setPrompt(null);
              view.focus();
            }}
            quote={view.state.sliceDoc(prompt.from, prompt.to)}
          />
        </Popover>
      )}
      {prompt?.kind === "link" && (
        <Popover anchor={prompt.rect} onClose={() => setPrompt(null)} width={320} className="p-3">
          <LinkForm
            onSubmit={(url) => {
              controller.format(view, "link", url, { from: prompt.from, to: prompt.to });
              setPrompt(null);
            }}
          />
        </Popover>
      )}
      {prompt?.kind === "color" && (
        <Popover anchor={prompt.rect} onClose={() => setPrompt(null)}>
          <ColorPicker
            onPick={(c) => {
              controller.format(view, "color", c ?? undefined, { from: prompt.from, to: prompt.to });
              setPrompt(null);
            }}
          />
        </Popover>
      )}

      {slash && slashItems.length > 0 && (
        <div
          className="rl-pop rl-menu fixed z-40 w-[260px]"
          style={
            slash.rect.bottom + 6 + slashItems.length * 30 + 40 > window.innerHeight
              ? { left: slash.rect.left, bottom: window.innerHeight - slash.rect.top + 6 }
              : { left: slash.rect.left, top: slash.rect.bottom + 6 }
          }
          role="listbox"
          aria-label="Insert a block"
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="rl-label px-2.5 pb-1 pt-1">Insert</div>
          {slashItems.map((it, k) => (
            <button
              key={it.id}
              type="button"
              role="option"
              aria-selected={k === slash.index}
              className={cx("rl-menu-item", k === slash.index && "is-active")}
              onMouseEnter={() => setSlash((s) => s && { ...s, index: k })}
              onClick={() => runSlash(it)}
            >
              <Icon icon={it.icon} />
              <span className="flex-1">{it.label}</span>
              <span className="font-mono text-[10.5px] text-subtle">{it.hint}</span>
            </button>
          ))}
        </div>
      )}
      {tablePick && (
        <Popover anchor={tablePick.rect} onClose={() => setTablePick(null)}>
          <TablePicker
            onPick={(rows, cols) => {
              controller.format(view, "table", { rows, cols }, { from: tablePick.from, to: tablePick.to });
              setTablePick(null);
            }}
          />
        </Popover>
      )}
    </>,
    document.body,
  );
}

export function CommentForm({ onSubmit, onCancel, quote }: { onSubmit: (text: string) => void; onCancel: () => void; quote?: string }) {
  const [value, setValue] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onSubmit(value);
      }}
    >
      {quote && (
        <div className="mb-2 line-clamp-2 border-l-2 border-note-line pl-2 font-reading text-[12.5px] text-muted">{quote.replace(/\{[-+~=>]{2}|[-+~=<]{2}\}|~>/g, "")}</div>
      )}
      <textarea
        className="rl-input text-[12.5px]"
        rows={3}
        autoFocus
        placeholder="Leave a comment for the agent…"
        aria-label="Comment"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            if (value.trim()) onSubmit(value);
          }
        }}
      />
      <div className="mt-2 flex items-center justify-end gap-1.5">
        <button type="button" className="rl-btn is-sm" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="rl-btn is-sm is-primary" disabled={!value.trim()}>
          Comment
        </button>
      </div>
    </form>
  );
}

function LinkForm({ onSubmit }: { onSubmit: (url: string) => void }) {
  const [value, setValue] = useState("https://");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onSubmit(value.trim());
      }}
    >
      <div className="mb-1.5 text-[12px] font-semibold">Link</div>
      <div className="flex gap-1.5">
        <input className="rl-input" autoFocus aria-label="URL" value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} />
        <button type="submit" className="rl-btn is-primary">
          Add
        </button>
      </div>
    </form>
  );
}
