// The illustrations are inline SVG, read by name from ./art: each is a hashed file of its own,
// fetched (same origin) as it comes near and inlined into its slot. A missing file leaves the
// slot empty.

const urls = import.meta.glob<string>("./art/*.svg", { query: "?url", import: "default", eager: true });

const cache = new WeakMap<HTMLElement, Promise<SVGSVGElement | null>>();

/** Whether a piece exists for this name. */
export const has = (name?: string) => !!name && `./art/${name}.svg` in urls;

// --k (viewBox width / drawn width, 1 to 1.4) keeps the line weight when a piece is drawn small
const ink = new ResizeObserver((es) => {
  for (const e of es) {
    const svg = e.target as SVGSVGElement;
    const w = e.contentRect.width;
    if (w) svg.style.setProperty("--k", Math.min(1.4, Math.max(1, (svg.viewBox.baseVal?.width || w) / w)).toFixed(2));
  }
});

export function load(slot: HTMLElement): Promise<SVGSVGElement | null> {
  let p = cache.get(slot);
  if (!p) {
    const key = `./art/${slot.dataset.art}.svg`;
    const url = urls[key];
    const raw = url ? fetch(url).then((r) => (r.ok ? r.text() : "")) : Promise.resolve("");
    p = raw.then(
      (s) => {
        if (!s) return null;
        slot.innerHTML = s;
        const svg = slot.querySelector("svg");
        if (!svg) return null;
        svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("focusable", "false");
        svg.removeAttribute("width");
        svg.removeAttribute("height");
        // pathLength on a <use> does not reach the path it draws, so give it to that path
        for (const u of svg.querySelectorAll("use.d")) {
          const id = u.getAttribute("href") ?? u.getAttribute("xlink:href");
          if (id?.startsWith("#")) svg.getElementById(id.slice(1))?.setAttribute("pathLength", "1");
        }
        if (document.documentElement.classList.contains("js")) svg.classList.add("pre");
        ink.observe(svg);
        return svg;
      },
      () => null,
    );
    cache.set(slot, p);
  }
  return p;
}

const drawn = new WeakSet<SVGSVGElement>();

/** Strokes draw on in order (at most six groups, red last), then the fills follow. */
export function draw(svg: SVGSVGElement, motion: boolean): void {
  if (drawn.has(svg)) return;
  drawn.add(svg);
  if (!motion) return void svg.classList.remove("pre");
  const groups = new Map<number, Element[]>();
  let i = 0;
  for (const el of svg.querySelectorAll(".d")) {
    const at = el.closest("[data-order]")?.getAttribute("data-order");
    const k = at != null ? Number(at) : el.classList.contains("r") ? 99 : i++;
    groups.set(k, [...(groups.get(k) ?? []), el]);
  }
  const order = [...groups.keys()].sort((a, b) => a - b);
  order.forEach((k, step) => {
    for (const el of groups.get(k)!)
      el.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
        duration: 1200,
        delay: step * 70,
        easing: "cubic-bezier(0.65, 0, 0.35, 1)",
        fill: "both",
      });
  });
  for (const el of svg.querySelectorAll(".f"))
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 600, delay: 300, easing: "ease-out", fill: "both" });
  requestAnimationFrame(() => svg.classList.remove("pre"));
}
