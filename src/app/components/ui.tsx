import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import { usePersonColor } from "../lib/collab.ts";
import { Icon, I } from "../lib/icons.tsx";
import { markFor } from "../lib/marks.ts";
import { cx } from "../lib/util.ts";

/** An icon button with an accessible name and a tooltip (`data-tip`, drawn by TooltipLayer). */
export function IconButton({
  icon,
  label,
  kbd,
  onClick,
  on,
  small,
  disabled,
  className,
  tipSide,
  ...rest
}: {
  icon: IconDefinition;
  label: string;
  kbd?: string;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  on?: boolean;
  small?: boolean;
  disabled?: boolean | string;
  className?: string;
  tipSide?: "top" | "bottom";
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "disabled">) {
  const why = typeof disabled === "string" ? disabled : null;
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on === undefined ? undefined : on}
      aria-disabled={disabled ? true : undefined}
      data-tip={why ? `${label}: ${why}` : label}
      data-kbd={kbd}
      data-tip-side={tipSide}
      className={cx("rl-icon-btn", small && "is-sm", on && "is-on", className)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        if (disabled) return;
        onClick?.(e);
      }}
      {...rest}
    >
      <Icon icon={icon} />
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T;
  options: { value: T; label: ReactNode; tip?: string; icon?: IconDefinition; aria?: string }[];
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div className={cx("rl-seg", className)} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          aria-label={o.aria}
          data-tip={o.tip}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChange(o.value)}
        >
          {o.icon && <Icon icon={o.icon} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Draws tooltips for any element with `data-tip` (and optional `data-kbd`). */
export function TooltipLayer() {
  const [tip, setTip] = useState<{ text: string; kbd?: string; x: number; y: number; below: boolean } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let current: Element | null = null;
    const show = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      const side = el.dataset.tipSide;
      const below = side === "bottom" || (side !== "top" && r.top < 64);
      setTip({ text: el.dataset.tip!, kbd: el.dataset.kbd, x: r.left + r.width / 2, y: below ? r.bottom + 7 : r.top - 7, below });
    };
    const over = (e: MouseEvent) => {
      const el = (e.target as Element).closest?.("[data-tip]") as HTMLElement | null;
      if (el === current) return;
      current = el;
      if (timer) clearTimeout(timer);
      setTip(null);
      if (el && el.dataset.tip) timer = setTimeout(() => el.isConnected && show(el), 450);
    };
    const hide = () => {
      if (timer) clearTimeout(timer);
      current = null;
      setTip(null);
    };
    document.addEventListener("mouseover", over);
    document.addEventListener("mousedown", hide, true);
    window.addEventListener("blur", hide);
    document.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("mouseover", over);
      document.removeEventListener("mousedown", hide, true);
      window.removeEventListener("blur", hide);
      document.removeEventListener("scroll", hide, true);
    };
  }, []);
  const ref = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    if (!tip || !ref.current) return setShift(0);
    const r = ref.current.getBoundingClientRect();
    const over = r.right - (window.innerWidth - 8);
    const under = 8 - r.left;
    setShift(over > 0 ? -over : under > 0 ? under : 0);
  }, [tip]);
  if (!tip) return null;
  return createPortal(
    <div
      ref={ref}
      className="rl-tip flex items-center gap-2"
      role="tooltip"
      style={{
        left: tip.x + shift,
        top: tip.y,
        transform: `translate(-50%, ${tip.below ? "0" : "-100%"})`,
      }}
    >
      {tip.text}
      {tip.kbd && <span className="opacity-60 font-medium">{tip.kbd}</span>}
    </div>,
    document.body,
  );
}

/** A floating box anchored to a rect, closed on outside click or Escape. */
export function Popover({
  anchor,
  onClose,
  children,
  placement = "bottom-start",
  className,
  width,
}: {
  anchor: DOMRect | { left: number; top: number; bottom: number; right: number; width?: number; height?: number };
  onClose: () => void;
  children: ReactNode;
  placement?: "bottom-start" | "bottom-end" | "top-start" | "top" | "bottom";
  className?: string;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let left = placement.endsWith("end") ? anchor.right - w : placement === "top" || placement === "bottom" ? (anchor.left + anchor.right) / 2 - w / 2 : anchor.left;
    let top = placement.startsWith("top") ? anchor.top - h - 6 : anchor.bottom + 6;
    if (top + h > window.innerHeight - 8) top = Math.max(8, anchor.top - h - 6);
    if (top < 8) top = anchor.bottom + 6;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    setPos({ left, top });
  }, [anchor.left, anchor.top, anchor.bottom, anchor.right, placement]);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    const t = setTimeout(() => document.addEventListener("mousedown", down), 0);
    document.addEventListener("keydown", key, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key, true);
    };
  }, [onClose]);
  return createPortal(
    <div
      ref={ref}
      className={cx("rl-pop fixed z-50", className)}
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}

export interface MenuItem {
  label: string;
  icon?: IconDefinition;
  kbd?: string;
  run: () => void;
  on?: boolean;
  disabled?: boolean;
}

export function Menu({ anchor, items, onClose, placement }: { anchor: DOMRect; items: (MenuItem | "-")[]; onClose: () => void; placement?: "bottom-start" | "bottom-end" }) {
  return (
    <Popover anchor={anchor} onClose={onClose} placement={placement} className="rl-menu">
      <div role="menu">
        {items.map((it, k) =>
          it === "-" ? (
            <div key={k} className="rl-menu-sep" />
          ) : (
            <button
              key={k}
              type="button"
              role="menuitem"
              className="rl-menu-item"
              disabled={it.disabled}
              style={it.disabled ? { opacity: 0.45 } : undefined}
              onClick={() => {
                onClose();
                it.run();
              }}
            >
              {it.icon ? <Icon icon={it.icon} /> : <span className="w-[14px]" />}
              <span className="flex-1">{it.label}</span>
              {it.on && <Icon icon={I.check} className="text-accent" />}
              {it.kbd && <span className="text-[11px] text-subtle">{it.kbd}</span>}
            </button>
          ),
        )}
      </div>
    </Popover>
  );
}

export function Dialog({
  title,
  onClose,
  children,
  width = 560,
  footer,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const root = ref.current;
    const first = ["[autofocus]", "input, textarea, select", ".rl-scroll button, footer button, button"].map((q) => root?.querySelector<HTMLElement>(q)).find(Boolean);
    first?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      prev?.focus?.();
    };
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="presentation">
      <div className="absolute inset-0 bg-black/25 dark:bg-black/55 backdrop-blur-[2px]" style={{ animation: "rl-fade .15s" }} onMouseDown={onClose} />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        className="rl-pop relative flex max-h-[86vh] w-full flex-col overflow-hidden"
        style={{ maxWidth: width, borderRadius: 14, boxShadow: "var(--shadow-lg)" }}
      >
        <div className="flex h-12 flex-none items-center gap-3 border-b border-line px-5">
          <div className="flex-1 text-[14px] font-semibold">{title}</div>
          <IconButton icon={I.close} label="Close" onClick={onClose} />
        </div>
        <div className="rl-scroll min-h-0 flex-1">{children}</div>
        {footer && <div className="flex flex-none items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Confirm({
  title,
  body,
  confirm,
  danger,
  onConfirm,
  onClose,
}: {
  title: string;
  body: ReactNode;
  confirm: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      title={title}
      onClose={onClose}
      width={420}
      footer={
        <>
          <button type="button" className="rl-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            autoFocus
            className={cx("rl-btn", danger ? "is-reject" : "is-accept")}
            onClick={() => {
              onClose();
              onConfirm();
            }}
          >
            {confirm}
          </button>
        </>
      }
    >
      <div className="px-5 py-4 text-[13px] leading-relaxed text-muted">{body}</div>
    </Dialog>
  );
}

export function Avatar({ name, tone, size = 22 }: { name?: string; tone: "human" | "agent" | "anon"; size?: number }) {
  const color = usePersonColor();
  const mark = tone === "agent" ? markFor(name) : undefined;
  if (mark) {
    const g = size * mark.scale;
    return (
      <span className="rl-avatar is-mark" style={{ width: size, height: size, background: mark.bg }} aria-hidden title={mark.title}>
        <svg viewBox="0 0 24 24" width={g} height={g} fill="#fff" fillRule="evenodd">
          <path clipRule="evenodd" d={mark.path} />
        </svg>
      </span>
    );
  }
  return (
    <span className={cx("rl-avatar", `tone-${tone}`)} style={{ width: size, height: size, fontSize: size * 0.48, background: name && tone !== "anon" ? color(name) : undefined }} aria-hidden>
      {tone === "agent" ? <Icon icon={I.robot} /> : (name?.[0] ?? "?").toUpperCase()}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rl-kbd">{children}</kbd>;
}

export function Empty({ icon, title, children }: { icon: IconDefinition; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <div className="mb-3 grid h-11 w-11 place-items-center rounded-xl border border-line bg-surface text-[17px] text-subtle shadow-[var(--shadow-sm)]">
        <Icon icon={icon} />
      </div>
      <div className="text-[13px] font-semibold">{title}</div>
      {children && <div className="mt-1.5 max-w-[260px] text-[12px] leading-relaxed text-muted">{children}</div>}
    </div>
  );
}
