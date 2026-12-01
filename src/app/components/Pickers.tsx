import { useState } from "react";
import { PALETTE } from "../lib/format.ts";
import { Icon, I } from "../lib/icons.tsx";
import { cx } from "../lib/util.ts";

/** Rows × columns hover grid, like a docs app's table picker. */
export function TablePicker({ onPick }: { onPick: (rows: number, cols: number) => void }) {
  const [hover, setHover] = useState<{ r: number; c: number }>({ r: 2, c: 3 });
  const R = 8;
  const C = 8;
  return (
    <div className="p-3" onMouseLeave={() => setHover({ r: 2, c: 3 })}>
      <div className="mb-2 flex items-center justify-between text-[12px]">
        <span className="font-semibold">Insert table</span>
        <span className="tnum text-muted">
          {hover.r} × {hover.c}
        </span>
      </div>
      <div className="grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${C}, 18px)` }} role="grid" aria-label="Table size">
        {Array.from({ length: R * C }, (_, k) => {
          const r = Math.floor(k / C) + 1;
          const c = (k % C) + 1;
          const on = r <= hover.r && c <= hover.c;
          return (
            <button
              key={k}
              type="button"
              aria-label={`${r} rows by ${c} columns`}
              onMouseEnter={() => setHover({ r, c })}
              onFocus={() => setHover({ r, c })}
              onClick={() => onPick(r, c)}
              className={cx(
                "h-[18px] w-[18px] rounded-[4px] border transition-colors",
                on ? "border-accent bg-accent-soft" : "border-line-strong bg-surface hover:border-subtle",
              )}
            />
          );
        })}
      </div>
      <div className="mt-2 text-[11px] text-subtle">Body rows × columns, plus a header row</div>
    </div>
  );
}

export function ColorPicker({ onPick }: { onPick: (color: string | null) => void }) {
  return (
    <div className="p-2.5">
      <div className="mb-2 px-0.5 text-[12px] font-semibold">Text color</div>
      <div className="grid grid-cols-5 gap-1.5">
        {PALETTE.map((p) => (
          <button
            key={p.value}
            type="button"
            aria-label={p.name}
            data-tip={p.name}
            onClick={() => onPick(p.value)}
            className="grid h-7 w-7 place-items-center rounded-md border border-line transition-transform hover:scale-110"
          >
            <span className="text-[13px] font-bold" style={{ color: p.value }}>
              A
            </span>
          </button>
        ))}
        <button
          type="button"
          aria-label="Remove color"
          data-tip="Remove color"
          onClick={() => onPick(null)}
          className="grid h-7 w-7 place-items-center rounded-md border border-line text-subtle hover:text-fg"
        >
          <Icon icon={I.close} />
        </button>
      </div>
    </div>
  );
}
