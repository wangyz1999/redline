// Scenes enter once and never reverse: the title row when it crosses 80% of the viewport, then
// the plate (its border draws on) and the margin art as each comes into sight, so nothing moves
// before the reader reaches it. Whatever is on screen at load enters at once.

import { draw, has, load } from "./art";

export function scenes(motion: boolean): void {
  const enter = (el: Element) => {
    el.classList.add("in");
    const slot = el as HTMLElement;
    if (slot.dataset.art) load(slot).then((svg) => svg && draw(svg, motion));
  };
  const watch = (margin: string) =>
    new IntersectionObserver(
      (es, io) => {
        for (const e of es) {
          if (!e.isIntersecting && e.boundingClientRect.top > 0) continue;
          io.unobserve(e.target);
          enter(e.target);
        }
      },
      { rootMargin: `0px 0px ${margin} 0px` },
    );
  const rows = watch("-20%");
  const rest = watch("-8%");

  // art arrives a little before it is needed
  const soon = new IntersectionObserver(
    (es, io) => {
      for (const e of es) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        load(e.target as HTMLElement);
      }
    },
    { rootMargin: "150% 0px" },
  );

  const now: Element[] = [];
  for (const el of document.querySelectorAll<HTMLElement>("main .row, .plate, .art")) {
    if (el.matches(".art") && !has(el.dataset.art)) {
      el.remove(); // no drawing for this slot: no gap either
      continue;
    }
    if (el.dataset.art) soon.observe(el);
    if (el.classList.contains("art-hero") || el.getBoundingClientRect().top < innerHeight) now.push(el);
    else (el.classList.contains("row") ? rows : rest).observe(el);
  }
  // two frames on, so the first entrances start from their resting place below
  requestAnimationFrame(() => requestAnimationFrame(() => now.forEach(enter)));
}
