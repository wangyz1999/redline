// Seeded randomness, easing and the cursor's paths (motion.md §3).

/** mulberry32: small, fast, and the same numbers for the same seed everywhere. */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (lo, hi) => lo + (hi - lo) * next();
  next.jitter = (mid, spread) => mid + spread * (2 * next() - 1);
  next.sign = () => (next() < 0.5 ? -1 : 1);
  return next;
}

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const minJerk = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (10 - 15 * u + 6 * u * u));
export const easeInOutCubic = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

/** CSS cubic-bezier(x1, y1, x2, y2) as a function of progress. */
export function cubicBezier(x1, y1, x2, y2) {
  const bx = (t) => 3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t;
  const by = (t) => 3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 40; i++) {
      t = (lo + hi) / 2;
      if (bx(t) < x) lo = t;
      else hi = t;
    }
    return by(t);
  };
}

/**
 * A hand-made move from a to b: a quadratic Bézier bowed 6–10% of the distance to one side,
 * timed by minimum jerk over T = clamp(280 + 0.75·d, 320, 1100) ms. Moves over 240px
 * overshoot by up to 6px and settle back in 140ms. Returns { duration, at(ms) -> [x, y] }.
 */
export function planMove(a, b, rand, opts = {}) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const d = Math.hypot(dx, dy);
  if (d < 0.5) return { duration: 0, at: () => b };
  const T = opts.duration ?? clamp(280 + 0.75 * d, 320, 1100);
  const bow = (opts.bow ?? rand.range(0.06, 0.1)) * (opts.side ?? rand.sign());
  // the control point: the midpoint pushed off the line (perpendicular)
  const nx = -dy / d, ny = dx / d;
  const over = d > 240 && opts.overshoot !== false ? rand.range(3, 6) : 0;
  const end = [b[0] + (dx / d) * over, b[1] + (dy / d) * over];
  const c = [(a[0] + end[0]) / 2 + nx * bow * d, (a[1] + end[1]) / 2 + ny * bow * d];
  const quad = (u) => [
    (1 - u) * (1 - u) * a[0] + 2 * (1 - u) * u * c[0] + u * u * end[0],
    (1 - u) * (1 - u) * a[1] + 2 * (1 - u) * u * c[1] + u * u * end[1],
  ];
  const settle = over ? 140 : 0;
  return {
    duration: T + settle,
    at(ms) {
      if (ms < T) return quad(minJerk(ms / T));
      if (!settle) return b;
      const u = minJerk((ms - T) / settle);
      return [end[0] + (b[0] - end[0]) * u, end[1] + (b[1] - end[1]) * u];
    },
  };
}

/** A drag at about 260 px/s, eased in and out a little (a selection, not a fling). */
export function planDrag(a, b, speed = 260) {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const T = Math.max(240, (d / speed) * 1000);
  const ease = cubicBezier(0.4, 0, 0.6, 1);
  return {
    duration: T,
    at(ms) {
      const u = ease(clamp(ms / T, 0, 1));
      return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
    },
  };
}

/**
 * An editor's ring around a word: an open loop of unit radius with a 30° gap, a little
 * uneven, as if drawn with a pen (its end runs slightly inside its start). SVG path data.
 */
export function ringPath(rand) {
  const start = rand.range(-2.2, -1.6); // the gap sits upper left, where a pen starts
  const sweep = (330 / 180) * Math.PI;
  const n = 28;
  const wob = [rand.range(0, 6.28), rand.range(0, 6.28)];
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const th = start + sweep * u;
    const r = 1 + 0.035 * Math.sin(2 * th + wob[0]) + 0.02 * Math.sin(3 * th + wob[1]) - 0.06 * u * u;
    pts.push([r * Math.cos(th), r * Math.sin(th)]);
  }
  // Catmull-Rom through the points, as cubic Béziers
  let d = `M${pts[0][0].toFixed(4)} ${pts[0][1].toFixed(4)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(4)} ${c1[1].toFixed(4)} ${c2[0].toFixed(4)} ${c2[1].toFixed(4)} ${p2[0].toFixed(4)} ${p2[1].toFixed(4)}`;
  }
  return d;
}

/** When each character of a typed string lands, in ms after the first (no typos). */
export function typingTimes(text, rand) {
  const out = [];
  let t = 0;
  for (let i = 0; i < text.length; i++) {
    out.push(t);
    const ch = text[i];
    let gap = rand.jitter(105, 35);
    if (ch === " ") gap += 90;
    if (/[.,;:?!]/.test(ch)) gap += 260;
    t += gap;
  }
  return out;
}
