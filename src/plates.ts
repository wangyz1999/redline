// Plates: the hand-drawn mat border, and playback. Posters first; sources attach within 1.5
// viewports; only the most visible plate plays; the reader's pause sticks.

const BASE = import.meta.env.BASE_URL;
const DEV = new URLSearchParams(location.search).get("media") === "dev";
const DIR = BASE + (DEV ? "media-dev/" : "media/");
const mq = (q: string) => matchMedia(q).matches;
const MOBILE = mq("(max-width: 719px)");
const REDUCED = mq("(prefers-reduced-motion: reduce)");
const SAVER = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;
const MANUAL = REDUCED || SAVER; // posters only; play on click
const MAX = MOBILE ? 2 : 3;
const SVG = "http://www.w3.org/2000/svg";

interface Plate {
  fig: HTMLElement;
  n: number;
  thr: number;
  poster: HTMLImageElement;
  v: HTMLVideoElement & { webkitEnterFullscreen?: () => void };
  ratio: number;
  plays: number;
  held: boolean; // paused by the reader
  left: number; // when it left the screen
  ready: boolean;
  attach?: Promise<void>;
}

/* ---------- the mat's ink border ---------- */

function rand(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
}

/** Two strokes from the top-left corner, round each side, crossing past the bottom-right one. */
function border(svg: SVGSVGElement, w: number, h: number, seed: number) {
  const j = rand(seed);
  const pt = (x: number, y: number, a = 0.6) => [x + j() * a, y + j() * a];
  const [tl, tr, br, bl] = [pt(0.4, 0.4), pt(w - 0.4, 0.4), pt(w - 0.4, h - 0.4), pt(0.4, h - 0.4)];
  const f = (n: number) => n.toFixed(1);
  const side = (a: number[], b: number[]) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    const nx = -dy / l, ny = dx / l, bow = Math.min(1.4, l / 300);
    const b1 = j() * bow, b2 = j() * bow;
    return `C${f(a[0] + dx / 3 + nx * b1)} ${f(a[1] + dy / 3 + ny * b1)} ${f(a[0] + (2 * dx) / 3 + nx * b2)} ${f(a[1] + (2 * dy) / 3 + ny * b2)} ${f(b[0])} ${f(b[1])}`;
  };
  const o = 3 + j();
  const a = `M${f(tl[0] + 2.5)} ${f(tl[1])}${side([tl[0] + 2.5, tl[1]], tr)}${side(tr, [br[0], br[1] + o])}`;
  const b = `M${f(tl[0])} ${f(tl[1] + 2)}${side([tl[0], tl[1] + 2], bl)}${side(bl, [br[0] + o, br[1]])}`;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.innerHTML = `<path pathLength="1" d="${a}"/><path pathLength="1" d="${b}"/>`;
}

/* ---------- media.json (written by `npm run record`) ---------- */

interface Clip {
  plate?: number;
  duration?: number;
  aspect?: string; // "1200 / 750"
  width?: number;
  height?: number;
  files?: { mp4?: string; mobile?: string; webm?: string };
  /** A montage's shots: where each starts, in seconds. */
  chapters?: { label: string; start: number }[];
}
type Meta = { plates?: Clip[] } | null;

const clip = (m: Meta, n: number): Clip => m?.plates?.find((c) => c.plate === n) ?? {};

/** The clip's frame: the page reserves it, and one wider than about 2:1 leaves the column. */
function frame(fig: HTMLElement, screen: HTMLElement, c: Clip) {
  const [w, h] = c.aspect?.split("/").map(Number) ?? [c.width, c.height];
  if (!(w! > 0 && h! > 0)) return;
  screen.style.setProperty("--ar", `${w} / ${h}`);
  fig.classList.toggle("wide", w! / h! > 1.9);
}

/* ---------- playback ---------- */

export function plates(): void {
  const meta: Promise<Meta> = fetch(DIR + "media.json")
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  const list: Plate[] = [];
  let forced: Plate | null = null;

  const decide = () => {
    if (MANUAL) return;
    let best: Plate | null = null;
    if (!document.hidden) {
      if (forced && !forced.v.paused && forced.ratio >= 0.35) best = forced;
      else
        for (const p of list) {
          if (p.held || p.plays >= MAX || !p.ready) continue;
          const ok = p.ratio >= p.thr || (!p.v.paused && p.ratio >= 0.35);
          if (ok && (!best || p.ratio > best.ratio)) best = p;
        }
    }
    if (forced && best !== forced) forced = null;
    for (const p of list) if (p !== best && !p.v.paused) p.v.pause();
    if (best && best.v.paused && !best.fig.classList.contains("fade")) start(best);
  };

  const start = (p: Plate) => {
    if (p.left && Date.now() - p.left > 20000) {
      show(p, false);
      p.v.currentTime = 0;
    }
    p.left = 0;
    p.v.play().catch(() => {});
  };

  const show = (p: Plate, fade: boolean) => {
    p.poster.style.transition = fade ? "opacity 480ms cubic-bezier(0.45, 0, 0.55, 1)" : "none";
    p.poster.style.opacity = "1";
  };

  const attach = (p: Plate) =>
    (p.attach ??= meta.then((m) => {
      const c = clip(m, p.n);
      const f = c.files ?? {};
      const src = (file: string, type: string, media?: string) => {
        const s = document.createElement("source");
        s.src = DIR + file;
        s.type = type;
        if (media) s.media = media;
        p.v.append(s);
      };
      src(f.mobile ?? `plate-${p.n}-960.mp4`, "video/mp4", "(max-width: 719px)");
      if (f.webm) src(f.webm, 'video/webm; codecs="av01.0.12M.08"'); // AV1, 1920x1200 at 60 fps
      src(f.mp4 ?? `plate-${p.n}.mp4`, "video/mp4");
      if (c.duration) label(p, Math.round(c.duration));
      p.v.preload = "auto";
      p.v.load();
      p.ready = true;
    }));

  const label = (p: Plate, s: number) => {
    const l = p.fig.querySelector(".pl");
    if (l) l.textContent = `Play · ${s} s`;
  };

  const near = new IntersectionObserver(
    (es) => {
      for (const e of es) {
        const p = list.find((x) => x.fig === e.target)!;
        if (!e.isIntersecting || MANUAL) continue;
        // passing by on a fast scroll is not a visit
        setTimeout(() => p.fig.matches(".near") && attach(p), 200);
      }
      for (const e of es) e.target.classList.toggle("near", e.isIntersecting);
    },
    { rootMargin: "150% 0px" },
  );

  const seen = new IntersectionObserver(
    (es) => {
      for (const e of es) {
        const p = list.find((x) => x.fig.contains(e.target))!;
        const view = e.rootBounds?.height || innerHeight;
        p.ratio = e.intersectionRect.height / Math.min(e.boundingClientRect.height || 1, view);
        if (p.ratio < 0.35 && !p.v.paused) {
          p.v.pause();
          p.left = Date.now();
        }
      }
      decide();
    },
    { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
  );

  for (const fig of document.querySelectorAll<HTMLElement>(".plate")) {
    const n = Number(fig.dataset.n);
    const mat = fig.querySelector<HTMLElement>(".mat")!;
    const screen = fig.querySelector<HTMLElement>(".screen")!;
    const poster = screen.querySelector("img")!;
    const caption = fig.closest("section")?.querySelector("h2")?.textContent?.trim() ?? "";
    if (DEV) {
      poster.src = poster.src.replace("/media/", "/media-dev/");
      for (const s of screen.querySelectorAll("source")) s.srcset = s.srcset.replace(/(^|\/)media\//, "$1media-dev/");
    }

    // the border, drawn at the mat's real size
    const bd = document.createElementNS(SVG, "svg");
    bd.setAttribute("class", "bd");
    bd.setAttribute("aria-hidden", "true");
    mat.prepend(bd);
    let size = "";
    new ResizeObserver(() => {
      const w = mat.offsetWidth, h = mat.offsetHeight, k = `${w}x${h}`;
      if (k === size || !w) return;
      size = k;
      border(bd, w, h, n * 7919 + 13);
    }).observe(mat);

    // the video sits under its poster; the poster's words describe it
    const v = document.createElement("video") as Plate["v"];
    v.muted = v.defaultMuted = v.playsInline = true;
    v.setAttribute("muted", "");
    v.setAttribute("playsinline", "");
    v.setAttribute("disableremoteplayback", "");
    v.disablePictureInPicture = true;
    v.preload = "none";
    v.setAttribute("aria-label", caption);
    const desc = document.createElement("span");
    desc.className = "vh";
    desc.id = `plate-${n}-desc`;
    desc.textContent = poster.alt;
    v.setAttribute("aria-describedby", desc.id);
    poster.alt = "";
    screen.prepend(v);
    screen.append(desc);

    const p: Plate = { fig, n, thr: n === 1 ? 0.5 : 0.65, poster, v, ratio: 0, plays: 0, held: false, left: 0, ready: false };
    list.push(p);
    meta.then((m) => frame(fig, screen, clip(m, n)));

    const pp = button("pp", "Play", '<svg class="i-play" aria-hidden="true" viewBox="0 0 14 14"><path d="M3.4 1.8C3 1.6 2.7 1.9 2.7 2.3L2.9 11.8C2.9 12.3 3.3 12.5 3.7 12.3L11.7 7.5C12.1 7.2 12.1 6.8 11.7 6.5Z"/></svg><svg class="i-pause" aria-hidden="true" viewBox="0 0 14 14"><path d="M3.2 2.1 5.7 2 5.8 12 3.3 12.1ZM8.3 2 10.8 2.1 10.7 12.1 8.2 11.9Z"/></svg><span class="pl"></span>');
    pp.onclick = () => {
      if (!v.paused) {
        v.pause();
        p.held = true;
        return;
      }
      p.held = false;
      for (const o of list) if (o !== p) o.v.pause();
      forced = p;
      if (v.ended || p.plays >= MAX) {
        p.plays = Math.min(p.plays, MAX - 1);
        if (!MANUAL) show(p, false);
        v.currentTime = 0;
      }
      attach(p).then(() => v.play().catch(() => {}));
    };

    // a montage names its shots under the plate: the one playing is marked, a click goes there
    meta.then((m) => {
      const ch = clip(m, n).chapters;
      if (!ch || ch.length < 2) return;
      chapters(fig, v, ch, (t) => {
        p.held = false;
        for (const o of list) if (o !== p) o.v.pause();
        forced = p;
        if (p.plays >= MAX) p.plays = MAX - 1;
        attach(p).then(() => {
          v.currentTime = t;
          v.play().catch(() => {});
        });
      });
    });

    const fs = button("fs", "Full screen", '<svg aria-hidden="true" viewBox="0 0 14 14"><path d="M1.8 5.2 1.9 1.9 5.1 1.8M8.9 1.9 12.1 1.8 12.2 5.1M12.1 8.8 12.2 12.1 8.9 12.2M5.2 12.1 1.9 12.2 1.8 8.9"/></svg>');
    fs.onclick = () => {
      attach(p).then(() => {
        v.play().catch(() => {});
        if (v.requestFullscreen) v.requestFullscreen().then(() => (v.controls = true), () => {});
        else v.webkitEnterFullscreen?.();
      });
    };
    const ctls = document.createElement("div");
    ctls.className = "ctls";
    ctls.append(fs, pp);
    screen.append(ctls);
    label(p, Number(fig.dataset.s) || 10);
    // a tap on the picture brings the controls up for a moment
    let shown = 0;
    screen.addEventListener("click", (e) => {
      if ((e.target as Element).closest(".ctl")) return;
      fig.classList.add("shown");
      clearTimeout(shown);
      shown = window.setTimeout(() => fig.classList.remove("shown"), 3000);
    });

    v.addEventListener("playing", () => {
      requestAnimationFrame(() => {
        p.poster.style.transition = "none";
        p.poster.style.opacity = "0";
      });
      fig.classList.add("playing");
      fig.classList.remove("paused");
      tip(pp, "Pause");
    });
    v.addEventListener("pause", () => {
      fig.classList.remove("playing");
      fig.classList.toggle("paused", !v.ended);
      tip(pp, "Play");
    });
    v.addEventListener("ended", () => {
      p.plays++;
      if (forced === p) forced = null;
      fig.classList.add("paused");
      if (MANUAL || p.plays >= MAX) return; // rest on the last frame
      // the start poster fades in over the closing still, then the clip begins again
      fig.classList.add("fade");
      show(p, true);
      setTimeout(() => {
        v.currentTime = 0;
        fig.classList.remove("fade");
        decide();
      }, 500);
    });
    v.addEventListener("canplay", decide);

    if (MANUAL) fig.classList.add("manual");
    else fig.classList.add("paused");
    near.observe(fig);
    seen.observe(screen);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) for (const p of list) p.v.pause();
    else decide();
  });
  const unfull = () => {
    if (!document.fullscreenElement) for (const p of list) p.v.controls = false;
  };
  document.addEventListener("fullscreenchange", unfull);
}

function chapters(fig: HTMLElement, v: HTMLVideoElement, list: { label: string; start: number }[], go: (t: number) => void) {
  const ol = document.createElement("ol");
  ol.className = "chapters";
  ol.setAttribute("aria-label", "Chapters");
  const items = list.map((c) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = c.label;
    b.onclick = () => go(c.start + 0.02);
    li.append(b);
    ol.append(li);
    return b;
  });
  fig.querySelector(".mat")!.after(ol);
  fig.classList.add("has-ch");
  let cur = -1;
  let raf = 0;
  const mark = () => {
    const t = v.currentTime;
    let i = 0;
    list.forEach((c, k) => t >= c.start && (i = k));
    if (i === cur) return;
    cur = i;
    items.forEach((b, k) => (k === i ? b.setAttribute("aria-current", "true") : b.removeAttribute("aria-current")));
  };
  const loop = () => {
    mark();
    raf = v.paused ? 0 : requestAnimationFrame(loop);
  };
  v.addEventListener("playing", () => (raf ||= requestAnimationFrame(loop)));
  v.addEventListener("seeked", mark);
  mark();
}

function button(cls: string, name: string, svg: string) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `ctl ${cls}`;
  b.innerHTML = svg;
  tip(b, name);
  return b;
}

/** Names a control; the pill that reads "Play · 10 s" needs no tooltip. */
function tip(b: HTMLButtonElement, name: string) {
  if (MANUAL && b.classList.contains("pp") && name === "Play") {
    b.removeAttribute("aria-label");
    delete b.dataset.tip;
  } else {
    b.setAttribute("aria-label", name);
    b.dataset.tip = name;
  }
}
