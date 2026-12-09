import { memo, useEffect, useMemo, useRef, useState } from "react";
import { may, useCollab, usePersonColor } from "../lib/collab.ts";
import { argKeys, changeAmount, CITE_CMDS, closestKeys, isSuggestion, REF_CMDS, scanTex, type Change, type DocStats, type Parsed } from "../../core/index.ts";
import { texInfoField } from "../editor/texState.ts";
import { authorOf, authorTone, commentContext, isFeedItem, isHumanAuthor, threadOf } from "../lib/changes.ts";
import { Icon, I } from "../lib/icons.tsx";
import { renderNote } from "../lib/inline.ts";
import { budgetTone } from "../lib/outline.ts";
import { copyText, cx, fmt, signed } from "../lib/util.ts";
import { toast } from "../lib/toast.ts";
import { controller } from "../state/controller.ts";
import { Avatar, Confirm, Empty, IconButton } from "./ui.tsx";

export type FeedFilter = "all" | "suggestions" | "comments";

export function feedItems(parsed: Parsed, filter: FeedFilter, author: string | null): Change[] {
  return parsed.changes.filter((c) => {
    if (!isFeedItem(c)) return false;
    if (filter === "suggestions" && !isSuggestion(c)) return false;
    if (filter === "comments" && isSuggestion(c)) return false;
    if (author && !c.notes.some((n) => n.author === author)) return false;
    return true;
  });
}

const KIND: Record<Change["kind"], { label: string; cls: string; icon: typeof I.plus }> = {
  insert: { label: "Insert", cls: "text-ins bg-ins-bg", icon: I.plus },
  delete: { label: "Delete", cls: "text-del bg-del-bg", icon: I.trash },
  replace: { label: "Replace", cls: "text-[var(--fg-muted)] bg-hover", icon: I.sync },
  highlight: { label: "Comment", cls: "text-note bg-note-bg", icon: I.comment },
  comment: { label: "Comment", cls: "text-note bg-note-bg", icon: I.comment },
};

function Clamp({ children, lines = 4 }: { children: React.ReactNode; lines?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (el) setLong(el.scrollHeight > el.clientHeight + 2);
  }, [children]);
  return (
    <div>
      <div ref={ref} style={open ? undefined : { display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
        {children}
      </div>
      {(long || open) && (
        <button
          type="button"
          className="mt-1 text-[11px] font-medium text-accent"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!open);
          }}
        >
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

const show = (s: string) => s.replace(/\n/g, " ¶ ");

function Reference({ c, src }: { c: Change; src: string }) {
  if (c.kind === "comment") {
    const ctx = commentContext(src, c, controller.lang);
    return (
      <div className="text-[12.5px] leading-[1.55]">
        <div className="rl-label mb-0.5">General comment</div>
        <Clamp lines={3}>
          <span className="font-reading text-muted">
            {ctx.before}
            <Icon icon={I.comment} className="mx-1 text-[10px] text-note" title="Where the comment sits" />
            {ctx.after}
          </span>
        </Clamp>
      </div>
    );
  }
  return (
    <div className="font-reading text-[13.5px] leading-[1.55]">
      <Clamp>
        {c.kind === "highlight" && <span className="rl-ref-mark">{show(c.oldText)}</span>}
        {(c.kind === "delete" || c.kind === "replace") && <span className="rl-ref-del">{show(c.oldText)}</span>}
        {c.kind === "replace" && <Icon icon={I.right} className="mx-1.5 text-[10px] text-subtle" />}
        {(c.kind === "insert" || c.kind === "replace") && <span className="rl-ref-ins">{show(c.newText) || "¶"}</span>}
      </Clamp>
    </div>
  );
}

function NoteRow({
  c,
  index,
  author,
  text,
  me,
  first,
}: {
  c: Change;
  index: number;
  author?: string;
  text: string;
  me: string;
  first: boolean;
}) {
  const tone = authorTone(author, me);
  const mine = isHumanAuthor(author, me);
  const color = usePersonColor();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(text);
  return (
    <div className={cx("group/note relative flex gap-2.5", !first && "pt-2.5")}>
      <Avatar name={author} tone={tone} size={22} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className={cx("text-[12px] font-semibold", !author && "text-muted")} style={author ? { color: color(author) } : undefined}>
            {author ? `@${author}` : "Anonymous"}
          </span>
          {mine && !editing && (
            <span className="ml-auto flex opacity-0 transition-opacity group-hover/note:opacity-100 focus-within:opacity-100">
              <IconButton
                icon={I.pen}
                label="Edit note"
                small
                onClick={(e) => {
                  e.stopPropagation();
                  setValue(text);
                  setEditing(true);
                }}
              />
              <IconButton
                icon={I.trash}
                label="Delete note"
                small
                onClick={(e) => {
                  e.stopPropagation();
                  controller.removeNote(c.id, index);
                }}
              />
            </span>
          )}
        </div>
        {editing ? (
          <form
            className="mt-1"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (value.trim()) controller.editNote(c.id, index, value);
              setEditing(false);
            }}
          >
            <textarea
              className="rl-input text-[12.5px]"
              rows={2}
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
                if (e.key === "Escape") setEditing(false);
              }}
            />
            <div className="mt-1.5 flex justify-end gap-1.5">
              <button type="button" className="rl-btn is-sm" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button type="submit" className="rl-btn is-sm is-primary">
                Save
              </button>
            </div>
          </form>
        ) : (
          <div
            className={cx("rl-note-body mt-0.5 text-[12.5px] leading-[1.5]", tone === "agent" ? "text-fg" : "text-fg")}
            dangerouslySetInnerHTML={{ __html: renderNote(text) }}
          />
        )}
      </div>
    </div>
  );
}

function ReplyBox({ c, onDone, autoFocus }: { c: Change; onDone?: () => void; autoFocus?: boolean }) {
  const [value, setValue] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  const send = () => {
    if (!value.trim()) return;
    controller.reply(c.id, value);
    setValue("");
    onDone?.();
  };
  return (
    <div className="mt-2.5 flex items-end gap-1.5" onClick={(e) => e.stopPropagation()}>
      <textarea
        ref={ref}
        data-reply={c.id}
        className="rl-input min-h-[32px] text-[12.5px]"
        rows={value.includes("\n") || value.length > 40 ? 3 : 1}
        placeholder={isSuggestion(c) ? "Reply or ask for a change…" : "Reply…"}
        aria-label="Reply"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
          }
          if (e.key === "Escape") {
            e.currentTarget.blur();
            onDone?.();
          }
        }}
      />
      <IconButton icon={I.send} label="Send reply" kbd="Enter" disabled={!value.trim()} onClick={send} />
    </div>
  );
}

/** The `\cite` and `\ref` keys a LaTeX suggestion adds (not those it only keeps). */
function addedKeys(c: Change): { key: string; cite: boolean }[] {
  if (c.kind !== "insert" && c.kind !== "replace") return [];
  const keysOf = (text: string) => {
    const out: { key: string; cite: boolean }[] = [];
    for (const cmd of scanTex(text).commands) {
      const cite = CITE_CMDS.test(cmd.name);
      if (cite || REF_CMDS.test(cmd.name)) for (const k of argKeys(cmd)) out.push({ key: k.key, cite });
    }
    return out;
  };
  const kept = new Set(c.kind === "replace" ? keysOf(c.oldText).map((k) => k.key) : []);
  const seen = new Set<string>();
  return keysOf(c.newText).filter((k) => !kept.has(k.key) && !seen.has(k.key) && seen.add(k.key));
}

type KeyCheck = { key: string; ok: boolean; tip: string };

function checkKeys(keys: { key: string; cite: boolean }[]): KeyCheck[] {
  const info = controller.docView.state.field(texInfoField, false);
  if (!info) return [];
  const project = controller.texProject();
  const bibKeys = Object.keys(info.bib);
  // without the project a label may be in another file: only flag what can be known
  const labelsKnown = !!project || info.selfContained;
  const out: KeyCheck[] = [];
  for (const { key, cite } of keys) {
    if (cite) {
      if (!bibKeys.length) continue;
      const e = info.bib[key];
      if (e) out.push({ key, ok: true, tip: e.text || [e.title, [e.authors.slice(0, 3).join(", ") + (e.authors.length > 3 ? " et al." : ""), e.year].filter(Boolean).join(", ")].filter(Boolean).join("\n") });
      else {
        const near = closestKeys(key, bibKeys);
        out.push({ key, ok: false, tip: `Not in the bibliography${near.length ? `\nClosest: ${near.join(", ")}` : ""}` });
      }
    } else {
      const l = info.labels[key];
      if (l) out.push({ key, ok: true, tip: `${l.kind[0].toUpperCase()}${l.kind.slice(1)} ${l.num}` });
      else if (labelsKnown) {
        const near = closestKeys(key, Object.keys(info.labels));
        out.push({ key, ok: false, tip: `No such label${near.length ? `\nClosest: ${near.join(", ")}` : ""}` });
      }
    }
  }
  return out;
}

/** The citations and references a suggestion adds, the missing ones flagged. */
function KeyChecks({ keys }: { keys: { key: string; cite: boolean }[] }) {
  const [checks, setChecks] = useState(() => checkKeys(keys));
  useEffect(() => {
    let last = JSON.stringify(checks);
    const again = () => {
      const next = checkKeys(keys);
      const sig = JSON.stringify(next);
      if (sig !== last) {
        last = sig;
        setChecks(next);
      }
    };
    again();
    // the bibliography and the project's labels arrive after the file
    return controller.on("update", ({ view }) => view === controller.docView && again());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);
  if (!checks.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1">
      {checks.map((k) => (
        <span key={k.key} className={cx("rl-keychip", !k.ok && "is-missing")} data-tip={k.tip}>
          {!k.ok && <Icon icon={I.warn} className="text-[9px]" />}
          {k.key}
        </span>
      ))}
    </div>
  );
}

export interface CardContext {
  src: string;
  me: string;
  eol: "lf" | "crlf";
  stats: DocStats | null;
  sectionOf: (c: Change) => { title: string; counted: number } | null;
}

export const FeedCard = memo(function FeedCard({
  c,
  ctx,
  active,
  hover,
  fresh,
  replying,
  onSelect,
  onReplying,
}: {
  c: Change;
  ctx: CardContext;
  active: boolean;
  hover: boolean;
  fresh: boolean;
  replying: boolean;
  onSelect: (id: number) => void;
  onReplying: (id: number | null) => void;
}) {
  const sug = isSuggestion(c);
  useCollab();
  const decide = may("decide");
  const thread = threadOf(c);
  const by = authorOf(c);
  const k = KIND[c.kind];
  const unit = ctx.stats?.config.unit ?? "chars";
  const unitName = unit === "words" ? "Words" : "Characters";
  const delta = changeAmount(c, unit, ctx.eol, controller.lang);
  const sec = ctx.sectionOf(c);
  const limit = ctx.stats?.config.limit ?? null;
  const tone = sec && limit ? budgetTone(sec.counted, limit) : "none";
  const keys = useMemo(() => (sug && controller.lang === "latex" ? addedKeys(c) : []), [c, sug]);
  return (
    <article
      id={`card-${c.id}`}
      data-card={c.id}
      className={cx("rl-card rl-feed-card cursor-default p-3", active && "is-active", hover && "is-hover", fresh && "is-fresh")}
      onClick={() => onSelect(c.id)}
      onMouseEnter={() => controller.hoverChange(c.id)}
      onMouseLeave={() => controller.hoverChange(null)}
      aria-label={`${sug ? k.label : "Comment"} on line ${c.line}`}
      aria-current={active ? "true" : undefined}
    >
      <header className="mb-2 flex items-center gap-1.5">
        <span className={cx("inline-flex h-[20px] items-center gap-1 rounded-md px-1.5 text-[11px] font-semibold", k.cls)}>
          <Icon icon={k.icon} className="text-[9px]" />
          {k.label}
        </span>
        {by && (
          <span className="inline-flex min-w-0 items-center gap-1 text-[11.5px] text-muted">
            <Avatar name={by} tone={authorTone(by, ctx.me)} size={16} />
            <span className="truncate">@{by}</span>
          </span>
        )}
        <span className="ml-auto flex min-w-0 flex-none items-center gap-1.5 text-[11px] text-subtle" data-tip={`Line ${c.line}`}>
          <span className="max-w-[120px] truncate">{sec ? sec.title : `L${c.line}`}</span>
          {sug && limit && delta !== 0 ? (
            <span
              className={cx("tnum font-semibold", tone === "over" ? "text-err" : delta > 0 ? "text-del" : "text-ins")}
              data-tip={`${signed(delta)} ${unitName.toLowerCase()}${sec ? ` · ${sec.title} ${fmt(sec.counted)} / ${fmt(limit)}` : ""}`}
            >
              {signed(delta)}
            </span>
          ) : null}
        </span>
      </header>
      <Reference c={c} src={ctx.src} />
      {keys.length > 0 && <KeyChecks keys={keys} />}
      {thread.length > 0 && (
        <div className="mt-3 border-t border-line pt-2.5">
          {thread.map(({ note, index }, i) => (
            <NoteRow key={`${index}-${note.start}`} c={c} index={index} author={note.author} text={note.text} me={ctx.me} first={i === 0} />
          ))}
        </div>
      )}
      {(active || replying) && <ReplyBox c={c} autoFocus={replying} onDone={() => onReplying(null)} />}
      <footer className="mt-2.5 flex items-center gap-1.5">
        {sug && !decide ? null : sug ? (
          <>
            <button
              type="button"
              className="rl-btn is-sm is-accept"
              data-kbd="A"
              data-tip="Accept"
              onClick={(e) => {
                e.stopPropagation();
                controller.accept(c.id);
              }}
            >
              <Icon icon={I.check} />
              Accept
            </button>
            <button
              type="button"
              className="rl-btn is-sm is-reject"
              data-kbd="R"
              data-tip="Reject"
              onClick={(e) => {
                e.stopPropagation();
                controller.reject(c.id);
              }}
            >
              <Icon icon={I.close} />
              Reject
            </button>
          </>
        ) : (
          <button
            type="button"
            className="rl-btn is-sm is-outline"
            data-tip="Remove the comment from the file (History keeps it)"
            data-kbd="E"
            onClick={(e) => {
              e.stopPropagation();
              controller.resolveThread(c.id);
            }}
          >
            <Icon icon={I.resolved} className="text-ok" />
            Resolve
          </button>
        )}
        {!active && !replying && (
          <button
            type="button"
            className="rl-btn is-sm ml-auto text-muted"
            data-kbd="C"
            data-tip="Reply"
            onClick={(e) => {
              e.stopPropagation();
              onSelect(c.id);
              onReplying(c.id);
            }}
          >
            <Icon icon={I.comment} />
            Reply
          </button>
        )}
      </footer>
    </article>
  );
});

export function agentPrompt(path: string | null, me: string): string {
  const work = path && /\.docx$/i.test(path) ? controller.getSnapshot().docx?.work : null;
  if (work) return `Suggest edits to the Word file ${path}: edit its markdown view ${work} using CriticMarkup as described by \`redline rules\`; reply to my @${me} comments.`;
  return `Suggest edits to ${path ?? "<file>"} using CriticMarkup as described by \`redline rules\`; reply to my @${me} comments.`;
}

export function ReviewFeed({
  parsed,
  ctx,
  active,
  hover,
  fresh,
  filter,
  setFilter,
  author,
  setAuthor,
  replying,
  setReplying,
  onSelect,
  path,
}: {
  parsed: Parsed;
  ctx: CardContext;
  active: number | null;
  hover: number | null;
  fresh: Set<number>;
  filter: FeedFilter;
  setFilter: (f: FeedFilter) => void;
  author: string | null;
  setAuthor: (a: string | null) => void;
  replying: number | null;
  setReplying: (id: number | null) => void;
  onSelect: (id: number) => void;
  path: string | null;
}) {
  const items = useMemo(() => feedItems(parsed, filter, author), [parsed, filter, author]);
  const all = useMemo(() => parsed.changes.filter(isFeedItem), [parsed]);
  const nSug = all.filter(isSuggestion).length;
  const nCom = all.length - nSug;
  const authors = useMemo(() => [...new Set(all.flatMap((c) => c.notes.map((n) => n.author).filter(Boolean) as string[]))], [all]);
  const [confirm, setConfirm] = useState<"accept" | "reject" | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (active === null) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-card="${active}"]`);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active]);

  const chip = (value: FeedFilter, label: string, n: number) => (
    <button
      type="button"
      aria-pressed={filter === value}
      onClick={() => setFilter(value)}
      className={cx(
        "inline-flex h-[24px] items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium transition-colors",
        filter === value ? "border-transparent bg-fg text-bg" : "border-line text-muted hover:border-line-strong hover:text-fg",
      )}
    >
      {label}
      <span className={cx("tnum", filter === value ? "opacity-70" : "text-subtle")}>{n}</span>
    </button>
  );

  const authorSelect = authors.length > 0 && (
    <select
      className="h-[24px] max-w-[110px] rounded-full border border-line bg-transparent px-2 text-[11.5px] text-muted outline-none hover:border-line-strong"
      aria-label="Filter by author"
      value={author ?? ""}
      onChange={(e) => setAuthor(e.target.value || null)}
    >
      <option value="">Anyone</option>
      {authors.map((a) => (
        <option key={a} value={a}>
          @{a}
        </option>
      ))}
    </select>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-none flex-wrap items-center gap-1.5 px-3 pb-2 pt-1">
        {chip("all", "All", all.length)}
        {chip("suggestions", "Suggestions", nSug)}
        {chip("comments", "Comments", nCom)}
        {nSug === 0 && authorSelect}
      </div>
      {nSug > 0 && may("decide") && (
        <div className="flex flex-none items-center gap-1.5 border-b border-line px-3 pb-2.5">
          <span className="flex-1">{authorSelect}</span>
          <button type="button" className="rl-btn is-sm is-accept" onClick={() => setConfirm("accept")}>
            <Icon icon={I.checkAll} />
            Accept all
          </button>
          <button type="button" className="rl-btn is-sm is-reject" onClick={() => setConfirm("reject")}>
            <Icon icon={I.close} />
            Reject all
          </button>
        </div>
      )}
      <div ref={listRef} className="rl-scroll min-h-0 flex-1 space-y-2.5 px-3 pb-6 pt-3" role="feed" aria-label="Suggestions and comments">
        {items.map((c) => (
          <FeedCard
            key={`${c.kind}-${c.start}-${c.id}`}
            c={c}
            ctx={ctx}
            active={active === c.id}
            hover={hover === c.id}
            fresh={fresh.has(c.id)}
            replying={replying === c.id}
            onSelect={onSelect}
            onReplying={setReplying}
          />
        ))}
        {!items.length && all.length > 0 && <Empty icon={I.filter} title="Nothing matches this filter" />}
        {!all.length && (
          <div>
            <Empty icon={I.magic} title="No open suggestions or comments" />
            <div className="rl-card mx-1 p-3">
              <div className="rl-label mb-1.5">Prompt for your agent</div>
              <div className="font-mono text-[11.5px] leading-relaxed text-muted [overflow-wrap:anywhere]">{agentPrompt(path, ctx.me)}</div>
              <button
                type="button"
                className="rl-btn is-sm is-outline mt-2.5"
                onClick={() => void copyText(agentPrompt(path, ctx.me)).then(() => toast({ tone: "success", title: "Prompt copied", timeout: 2000 }))}
              >
                <Icon icon={I.copy} />
                Copy prompt
              </button>
            </div>
          </div>
        )}
      </div>
      {confirm && (
        <Confirm
          title={confirm === "accept" ? "Accept all suggestions?" : "Reject all suggestions?"}
          body={
            <>
              Comments stay. Undo with <b>Ctrl+Z</b>.
            </>
          }
          confirm={confirm === "accept" ? `Accept ${nSug}` : `Reject ${nSug}`}
          danger={confirm === "reject"}
          onConfirm={() => (confirm === "accept" ? controller.acceptAll() : controller.rejectAll())}
          onClose={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
