import type { DocStats, Parsed } from "../../core/index.ts";
import type { ExtPanel } from "../lib/extensions.ts";
import { I } from "../lib/icons.tsx";
import type { RightTab } from "../lib/settings.ts";
import { BudgetPane } from "./BudgetPane.tsx";
import { ExtPanelView } from "./ExtViews.tsx";
import { ReviewFeed, type CardContext, type FeedFilter } from "./ReviewFeed.tsx";
import { IconButton, Segmented } from "./ui.tsx";

export function RightPanel({
  tab,
  onTab,
  parsed,
  stats,
  text,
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
  onJumpLine,
  path,
  onClose,
  budget = true,
  extPanels = [],
  extTab = null,
  onExtTab,
}: {
  tab: RightTab;
  onTab: (t: RightTab) => void;
  parsed: Parsed;
  stats: DocStats | null;
  text: string;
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
  onJumpLine: (line: number) => void;
  path: string | null;
  onClose?: () => void;
  /** The budget tab is there (the profile wants it, the file sets a limit, or the person asked). */
  budget?: boolean;
  extPanels?: ExtPanel[];
  /** An extension's tab, when one is showing. */
  extTab?: string | null;
  onExtTab?: (key: string | null) => void;
}) {
  const open = parsed.changes.length;
  const ext = extTab ? extPanels.find((p) => p.key === extTab) : undefined;
  const shown: RightTab = tab === "budget" && !budget ? "review" : tab;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-none items-center gap-2 px-3 pb-2 pt-3">
        <Segmented<string>
          label="Review panel"
          value={ext ? `ext:${ext.key}` : shown}
          onChange={(v) => {
            if (v.startsWith("ext:")) return onExtTab?.(v.slice(4));
            onExtTab?.(null);
            onTab(v as RightTab);
          }}
          className="flex flex-1 [&>button]:flex-1 [&>button]:justify-center"
          options={[
            { value: "review", label: <>Review{open ? <span className="tnum ml-0.5 text-subtle">{open}</span> : null}</>, icon: I.comment },
            ...(budget ? [{ value: "budget", label: "Budget", icon: I.budget }] : []),
            ...extPanels.map((p) => ({ value: `ext:${p.key}`, label: p.title, icon: I.puzzle })),
          ]}
        />
        {onClose && <IconButton icon={I.close} label="Close the panel" onClick={onClose} />}
      </div>
      <div className="min-h-0 flex-1">
        {ext ? (
          <ExtPanelView key={ext.key} panel={ext} />
        ) : shown === "review" ? (
          <ReviewFeed
            parsed={parsed}
            ctx={ctx}
            active={active}
            hover={hover}
            fresh={fresh}
            filter={filter}
            setFilter={setFilter}
            author={author}
            setAuthor={setAuthor}
            replying={replying}
            setReplying={setReplying}
            onSelect={onSelect}
            path={path}
          />
        ) : stats ? (
          <BudgetPane stats={stats} text={text} onJump={onJumpLine} />
        ) : null}
      </div>
    </div>
  );
}
