/**
 * The command palette (Ctrl+Shift+P): commands, settings and profiles, searched together.
 * Settings and profiles come from the same registry `redline ui schema` prints.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { UI_SETTINGS, coerce, showValue, type UiCommand, type UiSetting, type UiValue } from "../../core/index.ts";
import { useCommands } from "../lib/commands.ts";
import { Icon, I } from "../lib/icons.tsx";
import type { Settings } from "../lib/settings.ts";
import { cx } from "../lib/util.ts";
import { Kbd } from "./ui.tsx";

export type PaletteRun =
  | { kind: "command"; id: string; arg?: string }
  | { kind: "set"; id: string; value: UiValue }
  | { kind: "profile"; id: string | null };

interface Entry {
  key: string;
  label: string;
  group: string;
  keys?: string;
  on?: boolean;
  /** Asks for a value first. */
  ask?: { placeholder: string; check: (v: string) => string | null; run: (v: string) => PaletteRun };
  run?: PaletteRun;
}

const cap = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);

function settingEntries(s: UiSetting, value: UiValue): Entry[] {
  const group = `Setting · ${s.group}`;
  if (s.type === "enum")
    return s.values!.map((v) => ({ key: `set:${s.id}=${v}`, label: `${s.label}: ${cap(showValue(s.id, v))}`, group, on: value === v, run: { kind: "set", id: s.id, value: v } }));
  if (s.type === "boolean") return [{ key: `set:${s.id}`, label: `${s.label}: ${value ? "off" : "on"}`, group, run: { kind: "set", id: s.id, value: !value } }];
  return [
    {
      key: `set:${s.id}`,
      label: `${s.label}…`,
      group,
      keys: String(showValue(s.id, value)),
      ask: {
        placeholder: s.type === "number" ? `${s.label}, ${s.min}–${s.max}` : s.label,
        check: (v) => {
          const c = coerce(s.id, v);
          return c.ok ? null : c.error;
        },
        run: (v) => ({ kind: "set", id: s.id, value: (coerce(s.id, v) as { value: UiValue }).value }),
      },
    },
  ];
}

function commandEntry(c: UiCommand): Entry {
  const group = c.id.startsWith("ext.") ? "Extension" : c.group;
  if (c.arg) return { key: `cmd:${c.id}`, label: `${c.label}…`, group, keys: c.keys, ask: { placeholder: c.arg.toLowerCase(), check: (v) => (v.trim() ? null : `${c.arg} is needed`), run: (v) => ({ kind: "command", id: c.id, arg: v.trim() }) } };
  return { key: `cmd:${c.id}`, label: c.label, group, keys: c.keys, run: { kind: "command", id: c.id } };
}

function score(e: Entry, q: string): number {
  if (!q) return 1;
  const l = e.label.toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.every((w) => l.includes(w) || e.group.toLowerCase().includes(w) || e.key.includes(w))) return 0;
  return (l.startsWith(q) ? 4 : 0) + (l.split(/\W+/).some((w) => w.startsWith(words[0])) ? 2 : 0) + 1;
}

export function Palette({
  settings,
  profiles,
  profile,
  available,
  onRun,
  onClose,
}: {
  settings: Settings;
  profiles: { id: string; label: string }[];
  profile: { id: string; how: string } | null;
  available: (id: string) => boolean;
  onRun: (r: PaletteRun) => void;
  onClose: () => void;
}) {
  const commands = useCommands();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [asking, setAsking] = useState<Entry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const entries = useMemo(() => {
    const out: Entry[] = commands.filter((c) => c.id !== "palette" && available(c.id)).map(commandEntry);
    for (const s of UI_SETTINGS) out.push(...settingEntries(s, settings[s.field] as UiValue));
    if (profiles.length) {
      out.push({ key: "profile:auto", label: "Profile: Automatic", group: "Profile", on: profile?.how !== "chosen", run: { kind: "profile", id: null } });
      for (const p of profiles) out.push({ key: `profile:${p.id}`, label: `Profile: ${p.label}`, group: "Profile", on: profile?.how === "chosen" && profile.id === p.id, run: { kind: "profile", id: p.id } });
    }
    return out;
  }, [commands, settings, profiles, profile, available]);

  const shown = useMemo(() => {
    if (asking) return [];
    const query = q.trim().toLowerCase();
    return entries
      .map((e, k) => ({ e, k, s: score(e, query) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || a.k - b.k)
      .slice(0, 60)
      .map((x) => x.e);
  }, [entries, q, asking]);

  useEffect(() => setSel(0), [q, asking]);
  useEffect(() => input.current?.focus(), [asking]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-k="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const choose = (e: Entry | undefined) => {
    if (!e) return;
    if (e.ask) {
      setAsking(e);
      setQ("");
      setError(null);
      return;
    }
    onClose();
    onRun(e.run!);
  };

  const submitAsk = () => {
    const bad = asking!.ask!.check(q);
    if (bad) return setError(bad);
    onClose();
    onRun(asking!.ask!.run(q));
  };

  return createPortal(
    <div className="fixed inset-0 z-[65]" role="presentation" onMouseDown={onClose}>
      <div
        className="rl-pop rl-palette absolute left-1/2 top-[12vh] flex w-[min(580px,calc(100vw-32px))] -translate-x-1/2 flex-col overflow-hidden"
        role="dialog"
        aria-label="Command palette"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Icon icon={asking ? I.chevronRight : I.search} className="text-subtle" />
          {asking && <span className="flex-none text-[12.5px] font-medium">{asking.label.replace(/…$/, "")}</span>}
          <input
            ref={input}
            className="h-11 min-w-0 flex-1 bg-transparent text-[13.5px] outline-none"
            value={q}
            placeholder={asking ? asking.ask!.placeholder : "Commands, settings, profiles"}
            aria-label={asking ? asking.label : "Search commands, settings and profiles"}
            onChange={(e) => {
              setQ(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (asking) setAsking(null);
                else onClose();
              } else if (asking) {
                if (e.key === "Enter") submitAsk();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(shown.length - 1, s + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(0, s - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                choose(shown[sel]);
              }
            }}
          />
        </div>
        {asking ? (
          error && <div className="px-4 py-2.5 text-[12px] text-err">{error}</div>
        ) : (
          <div ref={listRef} className="rl-scroll max-h-[min(420px,60vh)] py-1" role="listbox" aria-label="Results">
            {shown.map((e, k) => (
              <button
                key={e.key}
                type="button"
                role="option"
                data-k={k}
                aria-selected={k === sel}
                className={cx("rl-menu-item w-full", k === sel && "is-active")}
                onMouseMove={() => setSel(k)}
                onClick={() => choose(e)}
              >
                <span className="flex-1 truncate text-left">{e.label}</span>
                {e.on && <Icon icon={I.check} className="text-accent" />}
                <span className="flex-none text-[11px] text-subtle">{e.group}</span>
                {e.keys && <Kbd>{e.keys}</Kbd>}
              </button>
            ))}
            {!shown.length && <div className="px-4 py-3 text-[12.5px] text-muted">No match</div>}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
