/** Where extensions draw: a panel tab's body, and small items in the top bar. */
import { useExtMount, useExtStatuses, type ExtPanel, type ExtStatus } from "../lib/extensions.ts";

export function ExtPanelView({ panel }: { panel: ExtPanel }) {
  const ref = useExtMount(panel.render);
  return <div ref={ref} className="rl-ext-panel rl-scroll h-full min-h-0" data-ext={panel.ext} />;
}

function StatusItem({ item }: { item: ExtStatus }) {
  const ref = useExtMount(item.render);
  return <div ref={ref} className="rl-ext-status" data-ext={item.ext} />;
}

export function ExtStatusBar() {
  const items = useExtStatuses();
  if (!items.length) return null;
  return (
    <div className="flex items-center gap-1" aria-label="Extensions">
      {items.map((s) => (
        <StatusItem key={s.key} item={s} />
      ))}
    </div>
  );
}
