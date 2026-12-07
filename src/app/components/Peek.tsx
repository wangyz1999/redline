/**
 * The peek card: what a citation, a reference, a label, a macro, an included file, an image
 * or a link points at, shown while the pointer rests on it (kept open from its menu or by a
 * go-to with nowhere to go), and the right-click menu of those targets.
 */
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cleanText, closestKeys, labelTarget, type BibEntry, type LabelKind, type LabelTarget } from "../../core/index.ts";
import { headingForAnchor, keyAt, type PeekTarget } from "../editor/peek.ts";
import { htmlContext, katexSource, resolveInput } from "../editor/texPreview.ts";
import { texInfoField, texProjectField, type TexInfo } from "../editor/texState.ts";
import { renderTex } from "../editor/widgets.ts";
import { Icon, I } from "../lib/icons.tsx";
import { assetUrl, loadImage } from "../lib/pdfimage.ts";
import { defSource, fileHeadings, fileText, labelLoc, labelUses, lineOf, macroLoc, paperLinks, remoteLabelTarget, type Loc } from "../lib/peeks.ts";
import { tabularHtml, texHtml } from "../lib/texhtml.ts";
import { basename, copyText, cx, MOD } from "../lib/util.ts";
import { controller } from "../state/controller.ts";
import { toast } from "../lib/toast.ts";
import { Menu, type MenuItem } from "./ui.tsx";

interface Shown {
  view: EditorView;
  target: PeekTarget;
  anchor: DOMRect;
  pin: boolean;
  uses: boolean;
  /** The text the target's offsets are in: a change closes the card. */
  doc: Text;
}

const KIND: Record<LabelKind, string> = {
  section: "Section",
  figure: "Figure",
  table: "Table",
  algorithm: "Algorithm",
  equation: "Equation",
  item: "Item",
  other: "Label",
};

/** A promise's result in a component: undefined while it runs. */
function useAsync<T>(run: () => Promise<T> | null, deps: unknown[]): { value?: T; error?: string; done: boolean } {
  const [state, setState] = useState<{ value?: T; error?: string; done: boolean }>({ done: false });
  useEffect(() => {
    let live = true;
    setState({ done: false });
    const p = run();
    if (!p) {
      setState({ done: true });
      return;
    }
    p.then(
      (value) => live && setState({ value, done: true }),
      (err: Error) => live && setState({ error: err?.message ?? String(err), done: true }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

export function PeekLayer() {
  const [shown, setShown] = useState<Shown | null>(null);
  const [menu, setMenu] = useState<{ view: EditorView; target: PeekTarget; x: number; y: number } | null>(null);
  const hide = useRef(0);
  const over = useRef(false);
  /** The menu is open: no hover card over it. */
  const menuOpen = useRef(false);
  menuOpen.current = !!menu;

  useEffect(() => {
    const later = () => {
      clearTimeout(hide.current);
      hide.current = window.setTimeout(() => setShown((s) => (s && !s.pin && !over.current ? null : s)), 220);
    };
    const offs = [
      controller.on("peek", (e) => {
        if (menuOpen.current && !e.pin) return;
        clearTimeout(hide.current);
        if (!e.target || !e.anchor) return later();
        const next: Shown = { view: e.view, target: e.target, anchor: e.anchor, pin: e.pin, uses: !!e.uses, doc: e.view.state.doc };
        over.current = false;
        // a hover does not replace a card that was asked for
        setShown((s) => (s?.pin && !e.pin ? s : next));
      }),
      controller.on("peekMenu", (e) => {
        clearTimeout(hide.current);
        menuOpen.current = true;
        setShown(null);
        setMenu(e);
      }),
      controller.on("update", () => setShown((s) => (s && s.view.state.doc !== s.doc ? null : s))),
      controller.on("navigated", () => setShown(null)),
    ];
    return () => {
      clearTimeout(hide.current);
      offs.forEach((off) => off());
    };
  }, []);

  return (
    <>
      {shown && (
        <PeekCard
          key={`${shown.target.t}:${shown.target.from}:${shown.uses}`}
          shown={shown}
          onClose={() => setShown(null)}
          onEnter={() => {
            over.current = true;
            clearTimeout(hide.current);
          }}
          onLeave={() => {
            over.current = false;
            if (shown.pin) return;
            clearTimeout(hide.current);
            hide.current = window.setTimeout(() => setShown((s) => (s && !s.pin && !over.current ? null : s)), 220);
          }}
        />
      )}
      {menu && (
        <PeekMenu
          {...menu}
          onClose={() => {
            menuOpen.current = false;
            setMenu(null);
          }}
        />
      )}
    </>
  );
}

function PeekCard({ shown, onClose, onEnter, onLeave }: { shown: Shown; onClose: () => void; onEnter: () => void; onLeave: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const a = shown.anchor;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      let top = a.bottom + 6;
      if (top + h > window.innerHeight - 8) top = a.top - h - 6 >= 8 ? a.top - h - 6 : Math.max(8, window.innerHeight - h - 8);
      const left = Math.max(8, Math.min(a.left, window.innerWidth - w - 8));
      setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [shown.anchor]);

  // a card that was asked for stays until a click elsewhere, Escape or a scroll
  useEffect(() => {
    if (!shown.pin) return;
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    const scroller = shown.view.scrollDOM;
    const t = setTimeout(() => document.addEventListener("mousedown", down), 0);
    document.addEventListener("keydown", key, true);
    scroller.addEventListener("scroll", onClose, { passive: true });
    return () => {
      clearTimeout(t);
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key, true);
      scroller.removeEventListener("scroll", onClose);
    };
  }, [shown.pin, shown.view, onClose]);

  return createPortal(
    <div
      ref={ref}
      className={cx("rl-peek rl-pop fixed z-50", shown.pin && "is-pinned")}
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onMouseDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-label="Peek"
    >
      <PeekBody shown={shown} />
    </div>,
    document.body,
  );
}

function PeekBody({ shown }: { shown: Shown }) {
  const { view, target } = shown;
  const info = view.state.field(texInfoField, false) ?? null;
  const editable = view !== controller.previewView;
  if (shown.uses || target.t === "label") {
    const key = target.t === "label" ? target.key : keyAt(target);
    return key && info ? <UsesBody view={view} label={key} origin={target.from} /> : null;
  }
  switch (target.t) {
    case "cite":
      return <CiteBody target={target} info={info} editable={editable} />;
    case "ref":
      return info ? <RefBody view={view} target={target} info={info} editable={editable} /> : null;
    case "macro":
      return info ? <MacroBody view={view} target={target} info={info} /> : null;
    case "input":
      return <InputBody view={view} target={target} info={info} />;
    case "image":
      return <ImageBody target={target} />;
    case "link":
      return <LinkBody view={view} target={target} />;
  }
}

// ---------------------------------------------------------------- parts

function Head({ icon, title, sub, go, goTip }: { icon: Parameters<typeof Icon>[0]["icon"]; title: ReactNode; sub?: ReactNode; go?: () => void; goTip?: string }) {
  return (
    <div className="rl-peek-head">
      <Icon icon={icon} className="rl-peek-icon" />
      <span className="rl-peek-name">{title}</span>
      {sub && <span className="rl-peek-sub">{sub}</span>}
      {go && (
        <button type="button" className="rl-peek-go" onClick={go} data-tip={`${goTip ?? "Go to"} (${MOD}+click)`} aria-label={goTip ?? "Go to"}>
          <Icon icon={I.right} />
        </button>
      )}
    </div>
  );
}

function Missing({ name, what, suggestions, onPick }: { name: string; what: string; suggestions: string[]; onPick?: (key: string) => void }) {
  return (
    <div className="rl-peek-sec">
      <div className="rl-peek-missing">
        <Icon icon={I.warn} />
        <code>{name}</code>
        <span>{what}</span>
      </div>
      {suggestions.length > 0 && (
        <div className="rl-peek-suggest">
          {suggestions.map((s) =>
            onPick ? (
              <button key={s} type="button" className="rl-peek-chip" onClick={() => onPick(s)} data-tip={`Replace with ${s}`}>
                {s}
              </button>
            ) : (
              <code key={s} className="rl-peek-chip">
                {s}
              </code>
            ),
          )}
        </div>
      )}
    </div>
  );
}

function Img({ src, className }: { src: string; className?: string }) {
  const r = useAsync(() => loadImage(assetUrl(src)), [src]);
  if (r.error) return <div className="rl-peek-missing"><Icon icon={I.image} /><code>{src}</code><span>{r.error}</span></div>;
  return <div className={cx("rl-peek-img", className, !r.done && "is-loading")}>{r.value && <img src={r.value.src} alt="" />}</div>;
}

const Html = ({ html, className }: { html: string; className?: string }) => <div className={className} dangerouslySetInnerHTML={{ __html: html }} />;

// ---------------------------------------------------------------- citations

function authorsOf(e: BibEntry): string {
  const names = e.names?.length ? e.names : e.authors;
  if (!names.length) return "";
  return names.length > 5 ? `${names.slice(0, 4).join(", ")} et al.` : names.join(", ");
}

function CiteBody({ target, info, editable }: { target: Extract<PeekTarget, { t: "cite" }>; info: TexInfo | null; editable: boolean }) {
  const bib = info?.bib ?? {};
  const keys = Object.keys(bib);
  return (
    <div className="rl-peek-stack">
      {target.keys.slice(0, 5).map((k) => {
        const e = bib[k.key];
        if (!e)
          return (
            <Missing
              key={k.start}
              name={k.key}
              what={keys.length ? "not in the bibliography" : "no bibliography"}
              suggestions={closestKeys(k.key, keys)}
              onPick={editable ? (s) => controller.replaceRange(k.start, k.end, s) : undefined}
            />
          );
        const links = paperLinks(e);
        return (
          <div key={k.start} className="rl-peek-sec">
            {e.text ? <div className="rl-peek-text">{e.text}</div> : (
              <>
                <div className="rl-peek-title">{e.title || e.key}</div>
                {authorsOf(e) && <div className="rl-peek-meta">{authorsOf(e)}</div>}
                {(e.venue || e.year) && <div className="rl-peek-meta is-venue">{[e.venue, e.year].filter(Boolean).join(", ")}</div>}
              </>
            )}
            <div className="rl-peek-foot">
              <code className="rl-peek-key">{e.key}</code>
              {links.map((l) => (
                <a key={l.label} className="rl-peek-link" href={l.href} target="_blank" rel="noopener noreferrer" data-tip={l.href}>
                  {l.label}
                  <Icon icon={I.external} />
                </a>
              ))}
            </div>
          </div>
        );
      })}
      {target.keys.length > 5 && <div className="rl-peek-meta">+{target.keys.length - 5}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- references and labels

/** What a label points at, drawn from `src` (the file it is in) with every suggestion accepted. */
function TargetView({ t, info, src }: { t: LabelTarget; info: TexInfo; src: string }) {
  const ctx = htmlContext(info);
  const clean = (s: string) => cleanText(s, "latex");
  // a paragraph, cut near 700 characters of source at a sentence end
  const para = (from: number, to: number) => {
    let s = src.slice(from, to);
    if (s.length > 700) {
      const cut = s.lastIndexOf(". ", 700);
      s = `${s.slice(0, cut > 300 ? cut + 1 : 700)} …`;
    }
    return texHtml(clean(s).replace(/\\label\s*\{[^}]*\}/g, ""), ctx);
  };
  switch (t.kind) {
    case "math":
      return <Html className="rl-peek-math" html={renderTex(katexSource(t.env, clean(t.tex)), true, info.katexMacros, info.macrosKey)} />;
    case "float":
      return (
        <>
          {t.images.slice(0, 2).map((img) => (
            <Img key={img} src={img} />
          ))}
          {t.table && <Html className="rl-peek-table" html={tabularHtml(clean(t.table.body), t.table.spec, ctx)} />}
          {t.caption && <Html className="rl-peek-cap" html={texHtml(clean(t.caption), ctx)} />}
        </>
      );
    case "section":
      return (
        <>
          <Html className="rl-peek-title" html={texHtml(clean(t.title), ctx)} />
          {t.lead.to > t.lead.from ? <Html className="rl-peek-text" html={para(t.lead.from, t.lead.to)} /> : t.text && <p className="rl-peek-text">{t.text}</p>}
        </>
      );
    case "text":
      return <Html className="rl-peek-text" html={para(t.from, t.to)} />;
  }
}

function LabelPreview({ view, label, info, origin, editable, range }: { view: EditorView; label: string; info: TexInfo; origin: number; editable: boolean; range: { start: number; end: number } }) {
  const path = controller.getSnapshot().path;
  const loc = labelLoc(view.state, label, path);
  const remote = useAsync(() => (loc?.file ? remoteLabelTarget(loc.file, loc.at, loc.kind, info.macros) : null), [loc?.file, loc?.at]);
  if (!loc) {
    return (
      <Missing
        name={label}
        what="no such label"
        suggestions={closestKeys(label, Object.keys(info.labels))}
        onPick={editable ? (s) => controller.replaceRange(range.start, range.end, s) : undefined}
      />
    );
  }
  const here = loc.file ? null : view.state.doc.toString();
  const local = here === null ? null : labelTarget(here, info.scan, loc.at, loc.kind, info.macros);
  const t = local ?? remote.value?.target;
  const src = here ?? remote.value?.text ?? "";
  return (
    <div className="rl-peek-sec">
      <Head
        icon={loc.kind === "equation" ? I.math : loc.kind === "figure" ? I.image : loc.kind === "table" ? I.table : loc.kind === "section" ? I.heading : I.hash}
        title={`${KIND[loc.kind]} ${loc.num}`}
        sub={
          <>
            <code>{label}</code>
            {loc.file && <span> · {basename(loc.file)}</span>}
          </>
        }
        go={editable ? () => controller.goTo(view, { t: "ref", from: origin, to: origin, cmd: "ref", keys: [{ key: label, start: origin, end: origin }] }) : undefined}
        goTip="Go to"
      />
      {t ? <TargetView t={t} info={info} src={src} /> : remote.error ? <div className="rl-peek-meta">{remote.error}</div> : <div className="rl-peek-loading" />}
    </div>
  );
}

function RefBody({ view, target, info, editable }: { view: EditorView; target: Extract<PeekTarget, { t: "ref" }>; info: TexInfo; editable: boolean }) {
  return (
    <div className="rl-peek-stack">
      {target.keys.slice(0, 3).map((k) => (
        <LabelPreview key={k.start} view={view} label={k.key} info={info} origin={target.from} editable={editable} range={k} />
      ))}
    </div>
  );
}

function UsesBody({ view, label, origin }: { view: EditorView; label: string; origin: number }) {
  const path = controller.getSnapshot().path;
  const loc = labelLoc(view.state, label, path);
  const uses = labelUses(view.state, label, path);
  const files = [...new Set(uses.map((u) => u.file).filter((f): f is string => !!f))];
  const texts = useAsync(() => (files.length ? Promise.all(files.map((f) => fileText(f).catch(() => ""))) : null), [files.join("|")]);
  const textOf = (u: Loc) => (u.file ? (texts.value?.[files.indexOf(u.file)] ?? null) : view.state.doc.toString());
  const readOnly = view === controller.previewView;
  return (
    <div className="rl-peek-sec">
      <Head icon={I.hash} title={loc ? `${KIND[loc.kind]} ${loc.num}` : label} sub={loc ? <code>{label}</code> : "no such label"} />
      {uses.length === 0 ? (
        <div className="rl-peek-meta">Not referenced</div>
      ) : (
        <div className="rl-peek-rows">
          {uses.slice(0, 20).map((u, k) => {
            const text = textOf(u);
            const l = text === null ? null : lineOf(text, u.at);
            return (
              <button key={k} type="button" className="rl-peek-row" disabled={readOnly} onClick={() => controller.goToPlace(origin, u.file, u.at)}>
                <span className="rl-peek-loc">
                  {u.file ? `${basename(u.file)}:` : "L"}
                  {l?.line ?? "…"}
                </span>
                <span className="rl-peek-line">{l?.text.trim() ?? ""}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- macros, files, images, links

function MacroBody({ view, target, info }: { view: EditorView; target: Extract<PeekTarget, { t: "macro" }>; info: TexInfo }) {
  const path = controller.getSnapshot().path;
  const loc = macroLoc(view.state, target.name, path);
  const text = useAsync(() => (loc?.file ? fileText(loc.file) : null), [loc?.file]);
  const src = loc ? (loc.file ? text.value : view.state.doc.toString()) : undefined;
  const def = info.macros[target.name];
  const body = src !== undefined && loc ? defSource(src, loc.at) : def ? `\\newcommand{\\${def.name}}${def.args ? `[${def.args}]` : ""}{${def.body}}` : "";
  const where = loc && src !== undefined ? `${loc.file ? basename(loc.file) : "L"}${loc.file ? ":" : ""}${lineOf(src, loc.at).line}` : null;
  return (
    <div className="rl-peek-sec">
      <Head
        icon={I.code}
        title={<code>{`\\${target.name}`}</code>}
        sub={where}
        go={loc && view !== controller.previewView ? () => controller.goTo(view, target) : undefined}
        goTip="Go to the definition"
      />
      {body ? <pre className="rl-peek-code">{body}</pre> : <div className="rl-peek-loading" />}
    </div>
  );
}

function InputBody({ view, target, info }: { view: EditorView; target: Extract<PeekTarget, { t: "input" }>; info: TexInfo | null }) {
  const project = view.state.field(texProjectField, false) ?? null;
  const file = resolveInput(target.path, { root: project?.root ?? null, doc: controller.getSnapshot().path });
  const heads = useAsync(() => (file ? fileHeadings(file, info?.macros ?? {}) : null), [file]);
  const ro = view === controller.previewView;
  return (
    <div className="rl-peek-sec">
      <Head icon={I.doc} title={file ? basename(file) : target.path} go={file && !ro ? () => controller.goTo(view, target) : undefined} goTip="Open" />
      {heads.error ? (
        <div className="rl-peek-missing">
          <Icon icon={I.warn} />
          <span>{heads.error}</span>
        </div>
      ) : !heads.done ? (
        <div className="rl-peek-loading" />
      ) : heads.value?.length ? (
        <div className="rl-peek-rows">
          {heads.value.slice(0, 16).map((h, k) => (
            <button key={k} type="button" className="rl-peek-row" disabled={ro} style={{ paddingLeft: 8 + (h.level - 1) * 12 }} onClick={() => controller.goToPlace(target.from, file, h.at)}>
              <span className="rl-peek-line is-heading" dangerouslySetInnerHTML={{ __html: info ? texHtml(h.title, htmlContext(info)) : h.title }} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ImageBody({ target }: { target: Extract<PeekTarget, { t: "image" }> }) {
  return (
    <div className="rl-peek-sec">
      <Head icon={I.image} title={basename(target.ref.replace(/[?#].*$/, "")) || target.ref} />
      <Img src={target.ref} className="is-large" />
    </div>
  );
}

function LinkBody({ view, target }: { view: EditorView; target: Extract<PeekTarget, { t: "link" }> }) {
  const href = target.href.trim();
  if (href.startsWith("#") && controller.lang === "markdown") {
    const h = headingForAnchor(view.state, href);
    return (
      <div className="rl-peek-sec">
        <Head icon={I.heading} title={h ? h.title : href} sub={h ? undefined : "no such heading"} go={h && view !== controller.previewView ? () => controller.goTo(view, target) : undefined} />
      </div>
    );
  }
  return (
    <div className="rl-peek-sec">
      <Head icon={I.link} title={<span className="rl-peek-url">{href}</span>} go={() => controller.goTo(view, target)} goTip="Open" />
    </div>
  );
}

// ---------------------------------------------------------------- menu

const GO: Record<PeekTarget["t"], string> = {
  cite: "Open the paper",
  ref: "Go to the label",
  label: "Find uses",
  macro: "Go to the definition",
  input: "Open the file",
  image: "Open the image",
  link: "Open the link",
};

function PeekMenu({ view, target, x, y, onClose }: { view: EditorView; target: PeekTarget; x: number; y: number; onClose: () => void }) {
  const ro = view === controller.previewView;
  const info = view.state.field(texInfoField, false);
  const key = keyAt(target);
  const copy = (text: string, what: string) => void copyText(text).then((ok) => toast({ tone: ok ? "success" : "error", title: ok ? `Copied ${what}` : "Could not copy", timeout: 1800 }));
  const items: (MenuItem | "-")[] = [{ label: "Peek", icon: I.eye, run: () => controller.pinPeek(view, target) }];
  if (target.t !== "label") {
    const noPaper = target.t === "cite" && !target.keys.some((k) => paperLinks(info?.bib[k.key]).length);
    items.push({ label: GO[target.t], icon: I.right, kbd: `${MOD}+Click`, disabled: noPaper, run: () => controller.goTo(view, target) });
  }
  if (target.t === "ref" || target.t === "label") items.push({ label: "Find uses", icon: I.search, run: () => controller.pinPeek(view, target, true) });
  items.push("-");
  if (!ro) {
    const at = target.t === "cite" || target.t === "ref" ? (target.keys[0]?.start ?? target.from) : target.t === "label" ? target.from + 1 : target.from;
    items.push({ label: "Edit the source", icon: I.code, run: () => controller.editAt(view, at) });
  }
  if (target.t === "label") items.push({ label: "Copy the key", icon: I.copy, run: () => copy(target.key, "the key") });
  else if ((target.t === "cite" || target.t === "ref") && key) items.push({ label: target.keys.length > 1 ? "Copy the keys" : "Copy the key", icon: I.copy, run: () => copy(target.keys.map((k) => k.key).join(","), target.keys.length > 1 ? "the keys" : "the key") });
  else if (target.t === "link") items.push({ label: "Copy the link", icon: I.copy, run: () => copy(target.href, "the link") });
  else if (target.t === "macro") items.push({ label: "Copy the name", icon: I.copy, run: () => copy(`\\${target.name}`, "the name") });
  else if (target.t === "input") items.push({ label: "Copy the path", icon: I.copy, run: () => copy(target.path, "the path") });
  else if (target.t === "image") items.push({ label: "Copy the path", icon: I.copy, run: () => copy(target.ref, "the path") });
  return <Menu anchor={new DOMRect(x, y, 0, 0)} items={items} onClose={onClose} />;
}
