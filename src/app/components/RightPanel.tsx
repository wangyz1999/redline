import type { DocStats, Parsed } from "../../core/index.ts";
import { I } from "../lib/icons.tsx";
import type { RightTab } from "../lib/settings.ts";
import { BudgetPane } from "./BudgetPane.tsx";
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
}) {
  const open = parsed.changes.length;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-none items-center gap-2 px-3 pb-2 pt-3">
        <Segmented<RightTab>
          label="Review panel"
          value={tab}
          onChange={onTab}
          className="flex flex-1 [&>button]:flex-1 [&>button]:justify-center"
          options={[
            { value: "review", label: <>Review{open ? <span className="tnum ml-0.5 text-subtle">{open}</span> : null}</>, icon: I.comment },
            { value: "budget", label: "Budget", icon: I.budget },
          ]}
        />
        {onClose && <IconButton icon={I.close} label="Close the panel" onClick={onClose} />}
      </div>
      <div className="min-h-0 flex-1">
        {tab === "review" ? (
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
