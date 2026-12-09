// Deterministic stepped capture (motion.md §3): the page runs on a faked clock that the
// harness advances one frame at a time; each frame waits for fetches, seeks the paused
// animations, draws the cursor overlay and takes a 2x screenshot.
import { chromium } from "playwright-core";
import { mkdirSync, rmSync, writeFileSync, linkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";
import { rng, planMove, planDrag, ringPath, typingTimes, cubicBezier, clamp } from "./motion.mjs";
import { writeAtomic } from "./app.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
export const MONO = path.join(path.dirname(require.resolve("@fontsource-variable/jetbrains-mono/package.json")), "files/jetbrains-mono-latin-wght-normal.woff2");
const INJECT = path.join(here, "inject.js");
const DT = [17, 17, 16]; // 60 fps on whole milliseconds
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ringEase = cubicBezier(0.2, 0.8, 0.3, 1);

export async function launch() {
  return chromium.launch({ args: ["--hide-scrollbars", "--disable-gpu-vsync", "--disable-frame-rate-limit"] });
}

/**
 * Stop a page's faked clock. It runs in real time until paused: on a busy machine the target
 * can slip into the past between reading it and pausing, so read it again with a wider margin.
 */
export async function pauseClock(page) {
  for (let margin = 500; ; margin *= 2) {
    const now = await page.evaluate(() => Date.now());
    try {
      return await page.clock.pauseAt(now + margin);
    } catch (e) {
      if (margin > 8000 || !/to the past/.test(String(e))) throw e;
    }
  }
}

export class Stage {
  /** Open the app at `url` in a fresh context: faked clock, overlay, `w`×`h` at DPR 2. */
  static async open(browser, { url, width = 1200, height = 750, dir, seed = 1, ready, readyArg, init }) {
    const ctx = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 2,
      colorScheme: "light",
      reducedMotion: "no-preference",
      timezoneId: "UTC",
      locale: "en-US",
      permissions: ["clipboard-read", "clipboard-write"],
    });
    await ctx.route("**/__rec/mono.woff2", (r) => r.fulfill({ path: MONO, contentType: "font/woff2" }));
    const page = await ctx.newPage();
    if (init) await page.addInitScript(init);
    await page.addInitScript({ path: INJECT });
    const t0 = Math.floor(Date.now() / 60000) * 60000;
    await page.clock.install({ time: t0 });
    await page.goto(url);
    await page.waitForFunction(() => document.readyState === "complete");
    await page.evaluate(() => document.fonts.ready.then(() => window.__rec.fontReady()));
    // from here on nothing moves unless the harness says so
    await pauseClock(page);
    const s = new Stage(page, { dir, seed, width, height });
    s.cdp = await shooter(page, width, height);
    // let the app boot on the faked clock (real time for the network), then wait for it
    for (let i = 0; i < 30; i++) await s.tick();
    if (ready) {
      // the app may need its timers to get there: step the clock while waiting
      for (let i = 0; ; i++) {
        if (await page.evaluate(ready, readyArg)) break;
        if (i > 400) throw new Error(`the page never got ready: ${ready}`);
        await s.tick();
        await sleep(10);
      }
    }
    await page.evaluate(() => document.fonts.ready);
    // a second of warm-up, discarded, so first-paint animations have finished
    for (let i = 0; i < 60; i++) await s.tick();
    return s;
  }

  constructor(page, { dir, seed, width, height }) {
    this.page = page;
    this.dir = dir;
    this.width = width;
    this.height = height;
    this.rand = rng(seed);
    this.n = 0; // frames captured
    this.t = 0; // ms since frame 0
    this.clockMs = 0; // ms since the clock was paused (for the animations' birth times)
    this.cursor = null; // { x, y, press }
    this.rings = [];
    this.keys = []; // { label, at, downAt, upAt }
    this.keysFadeAt = Infinity;
    this.side = []; // other renderers stepped with each frame (the terminal strip)
    this.writes = [];
    this.cues = []; // { ms, fn }: things from outside the page, run between frames (see at())
    this.followers = []; // other pages whose clocks follow the recording ({ step(ms) }, lib/guest.mjs)
    this.warned = new Set();
    this.capturing = false;
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
    }
  }

  // ------------------------------------------------------------------ frames

  /** Advance the page by one frame's time and settle it (no screenshot). */
  async tick(dt = DT[(this.n + (this.capturing ? 0 : 1)) % 3]) {
    await this.page.clock.runFor(dt);
    this.clockMs += dt;
    await this.settle();
    await this.page.evaluate((now) => window.__rec.seek(now), this.clockMs);
  }

  /** Wait for fetches in flight, then let promise continuations and React's tasks run. */
  async settle() {
    for (let i = 0; i < 400; i++) {
      const pending = await this.page.evaluate(
        () =>
          new Promise((r) => {
            let k = 0;
            const c = new MessageChannel();
            c.port1.onmessage = () => (++k < 3 ? c.port2.postMessage(0) : r(window.__rec.pending));
            c.port2.postMessage(0);
          }),
      );
      if (!pending) return;
      await sleep(4);
    }
    throw new Error("a fetch never finished");
  }

  /** One captured frame at the current time. */
  async frame() {
    this.capturing = true;
    const dt = DT[this.n % 3];
    const t = this.t + dt;
    // what was cued for this frame happens with the clock stopped just before it
    while (this.cues.length && this.cues[0].ms <= t + 0.5) await this.cues.shift().fn();
    // the others' time passes too; whatever they sent reaches this page before the frame
    let sent = false;
    for (const f of this.followers) sent = (await f.step(dt)) || sent;
    if (sent) await this.quiet(260);
    const overlay = this.overlayAt(t);
    if (overlay.cursor && this.mouseSync) {
      const { x, y } = overlay.cursor;
      if (!this.lastMouse || this.lastMouse[0] !== x || this.lastMouse[1] !== y) {
        await this.page.mouse.move(x, y);
        this.lastMouse = [x, y];
      }
    }
    await this.page.clock.runFor(dt);
    this.clockMs += dt;
    this.t = t;
    await this.settle();
    const { shape, warn } = await this.page.evaluate(({ now, s }) => {
      window.__rec.seek(now);
      return window.__rec.draw(s);
    }, { now: this.clockMs, s: overlay });
    this.shape = shape;
    for (const w of warn) {
      const k = w.slice(0, 40);
      if (!this.warned.has(k)) {
        this.warned.add(k);
        console.warn(`  ! frame ${this.n} (${(this.t / 1000).toFixed(2)} s): ${w}`);
      }
    }
    const buf = await this.cdp();
    const name = `${String(this.n).padStart(5, "0")}.png`;
    this.writes.push(writeAsync(path.join(this.dir, name), buf));
    for (const side of this.side) await side.frame(this.n, this.t);
    this.n++;
  }

  /** Capture frames until time `ms` (seconds × 1000). */
  async until(ms) {
    while (this.t + DT[this.n % 3] <= ms + 0.5) await this.frame();
  }
  hold(ms) {
    return this.until(this.t + ms);
  }

  /** Capture frames until `pred` (run in the page) holds; fails after `max` frames. */
  async framesUntil(pred, max = 60, arg) {
    for (let i = 0; i < max; i++) {
      if (await this.page.evaluate(pred, arg)) return;
      await this.frame();
    }
    throw new Error(`still waiting after ${max} frames: ${pred}`);
  }

  /**
   * Cue `fn` (async) for the first frame at or after `ms`: it runs with the page's clock stopped,
   * while the cursor moves or the clip waits, so it may wait in real time (waitFor, quiet) but
   * must not capture frames itself.
   */
  at(ms, fn) {
    this.cues.push({ ms, fn });
    this.cues.sort((a, b) => a.ms - b.ms);
  }

  async done() {
    if (this.cues.length) throw new Error(`cues never ran: at ${this.cues.map((c) => c.ms).join(", ")} ms`);
    await Promise.all(this.writes);
    for (const side of this.side) await side.done?.();
    await this.page.context().close();
    return { frames: this.n, ms: this.t };
  }

  // ------------------------------------------------------------------ the overlay

  overlayAt(t) {
    const cursor = this.cursorAt ? this.cursorAt(t) : this.cursor;
    const rings = [];
    for (const r of this.rings) {
      const age = t - r.at;
      if (age < 0 || age > 320) continue;
      const grow = ringEase(clamp(age / 220, 0, 1));
      const o = age < 90 ? 1 : 1 - (age - 90) / 230;
      rings.push({ x: r.x, y: r.y, r: 20 * grow, o: clamp(o, 0, 1).toFixed(3), path: r.path });
    }
    const keys = [];
    for (const k of this.keys) {
      const age = t - k.at;
      if (age < 0) continue;
      const fade = t - this.keysFadeAt;
      if (fade > 200) continue;
      const rise = clamp(age / 140, 0, 1);
      const e = 1 - Math.pow(1 - rise, 3);
      const o = Math.min(e, fade > 0 ? 1 - fade / 200 : 1);
      keys.push({ label: k.label, y: +(6 * (1 - e)).toFixed(2), o: +o.toFixed(3), down: t >= k.downAt && t < k.upAt });
    }
    return { cursor: cursor ? { x: round(cursor.x), y: round(cursor.y), shape: cursor.shape ?? "auto", press: cursor.press ?? 0 } : null, rings, keys };
  }

  /** Put the cursor somewhere (no motion). Mouse events follow it from now on. */
  async place(x, y) {
    this.cursor = { x, y };
    this.mouseSync = true;
    await this.page.mouse.move(x, y);
    this.lastMouse = [x, y];
  }

  /**
   * Move the cursor to (x, y) along a planned path; captures the frames it takes.
   * opts.avoid: a selector whose elements the path keeps off (in the document a change's
   * actions bar opens the moment the pointer crosses it), bowing wider until it clears them.
   */
  async moveTo(x, y, opts = {}) {
    const from = [this.cursor.x, this.cursor.y];
    const plan = opts.drag ? planDrag(from, [x, y], opts.speed) : opts.avoid ? await this.clearPath(from, [x, y], opts) : planMove(from, [x, y], this.rand, opts);
    const start = this.t;
    this.cursorAt = (t) => {
      const [px, py] = plan.at(clamp(t - start, 0, plan.duration));
      return { x: px, y: py, press: this.cursor.press };
    };
    await this.until(start + plan.duration);
    this.cursorAt = null;
    this.cursor = { x, y, press: 0 };
  }

  async clearPath(a, b, { avoid, pad = 6, ...opts }) {
    const rects = await this.page.evaluate((sel) => [...document.querySelectorAll(sel)].flatMap((el) => [...el.getClientRects()].map((r) => [r.left, r.top, r.right, r.bottom])), avoid);
    const hits = (plan) => {
      for (let ms = 0; ms <= plan.duration; ms += 8) {
        const [px, py] = plan.at(ms);
        if (rects.some(([l, t, r, btm]) => px >= l - pad && px <= r + pad && py >= t - pad && py <= btm + pad)) return true;
      }
      return false;
    };
    const first = planMove(a, b, this.rand, opts);
    if (!hits(first)) return first;
    for (const bow of [0.08, 0.12, 0.16, 0.2, 0.24, 0.28, 0.32])
      for (const side of [1, -1]) {
        const plan = planMove(a, b, this.rand, { ...opts, bow, side });
        if (!hits(plan)) return plan;
      }
    throw new Error(`no path from ${a} to ${b} keeps off ${avoid}`);
  }

  /** Dwell, press (arrow at 0.9, an ink ring at the tip) and release. */
  async click({ dwell = this.rand.range(180, 260), count = 1 } = {}) {
    await this.hold(dwell);
    const { x, y } = this.cursor;
    this.rings.push({ x, y, at: this.t + 17, path: ringPath(this.rand) });
    this.cursor.press = 1;
    await this.page.mouse.down({ clickCount: count });
    await this.hold(80);
    await this.page.mouse.up({ clickCount: count });
    this.cursor.press = 0;
  }

  /** Press at the cursor, move to (x, y) at drag speed, release. */
  async drag(x, y, { speed = 260 } = {}) {
    await this.page.mouse.down();
    await this.moveTo(x, y, { drag: true, speed });
    await this.page.mouse.up();
  }

  /**
   * Press a key. With `cap`, a keycap rises at the bottom left (labels, e.g. ["Alt", "2"]),
   * sinks while held, and the row fades 650ms after the last key.
   */
  async key(combo, { cap = null, hold = 90 } = {}) {
    if (cap) {
      const labels = Array.isArray(cap) ? cap : [cap];
      const same = this.t <= this.keysFadeAt + 200 && this.keys.map((k) => k.label).join("+") === labels.join("+");
      // the same key again sinks the cap that is up; anything else replaces the row
      if (same) for (const k of this.keys) Object.assign(k, { downAt: this.t + 60, upAt: this.t + 60 + hold });
      else this.keys = labels.map((label) => ({ label, at: this.t, downAt: this.t + 60, upAt: this.t + 60 + hold }));
      this.keysFadeAt = this.t + 60 + hold + 650;
      await this.hold(60);
    }
    await this.page.keyboard.press(combo, { delay: 0 });
    if (cap) await this.hold(hold);
  }

  /** Type into whatever has focus at a person's pace (`within`: squeeze the rhythm into so many ms). */
  async type(text, rand = this.rand, { within } = {}) {
    let times = typingTimes(text, rand);
    if (within) times = times.map((t) => Math.round((t * within) / times.at(-1)));
    const start = this.t;
    for (let i = 0; i < text.length; i++) {
      await this.until(start + times[i]);
      await this.page.keyboard.type(text[i]);
    }
  }

  /**
   * An agent's write: the clock stops, the file is written atomically, and the harness waits
   * in real time until the page shows it (`shown` runs in the page).
   */
  async agentWrite(file, text, shown, arg) {
    writeAtomic(file, text);
    try {
      await this.page.waitForFunction(shown, arg, { timeout: 8000, polling: 10 });
    } catch (e) {
      throw new Error(`the page did not show the write to ${path.basename(file)}: ${e.message}`);
    }
    await this.settle();
  }

  /**
   * Something from outside the page (a command through the server): run `act` with the clock
   * stopped, wait in real time until the page has news from the server, then step frames until
   * it `shown`s (the page's own timers run on the faked clock). Returns what `act` returned.
   */
  async external(act, shown, { arg, max = 60, timeout = 8000, what = "the change" } = {}) {
    const before = await this.page.evaluate(() => window.__rec.sse);
    const out = await act();
    try {
      await this.page.waitForFunction((n) => window.__rec.sse > n, before, { timeout, polling: 10 });
    } catch (e) {
      throw new Error(`no news from the server after ${what}: ${e.message}`);
    }
    await this.settle();
    await this.framesUntil(shown, max, arg);
    return out;
  }

  /**
   * Wait, in real time and with the clock stopped, until the page shows something that comes
   * from outside it (a command's effect through the server, a guest's save).
   */
  async waitFor(shown, arg, { timeout = 8000, what = "the change" } = {}) {
    try {
      await this.page.waitForFunction(shown, arg, { timeout, polling: 10 });
    } catch (e) {
      throw new Error(`the page did not show ${what}: ${e.message}`);
    }
    await this.settle();
  }

  /**
   * Wait in real time until the server has been quiet for `ms` (no event to the page), so
   * nothing from outside lands on a frame of its own choosing (presence is batched for 150ms).
   */
  async quiet(ms = 220) {
    for (let i = 0; i < 40; i++) {
      const n = await this.page.evaluate(() => window.__rec.sse);
      await sleep(ms);
      if ((await this.page.evaluate(() => window.__rec.sse)) === n) return this.settle();
    }
    throw new Error("the server never went quiet");
  }

  /** A point inside the first rendered occurrence of `text` in the document (CSS px). */
  async textRect(text, { nth = 0, root = ".cm-content" } = {}) {
    const r = await this.page.evaluate(([text, nth, root]) => {
      let k = 0;
      for (const scope of document.querySelectorAll(root)) {
        const w = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = w.nextNode())) {
          const i = n.data.indexOf(text);
          if (i < 0) continue;
          if (k++ < nth) continue;
          const range = document.createRange();
          range.setStart(n, i);
          range.setEnd(n, i + text.length);
          const rects = [...range.getClientRects()].map((b) => ({ x: b.x, y: b.y, w: b.width, h: b.height }));
          const b = range.getBoundingClientRect();
          return { x: b.x, y: b.y, w: b.width, h: b.height, rects };
        }
      }
      return null;
    }, [text, nth, root]);
    if (!r) throw new Error(`no "${text}" on the page`);
    return r;
  }

  /** Fail unless the element under (x, y) matches `selector` (so a click lands where planned). */
  async expectAt([x, y], selector) {
    const ok = await this.page.evaluate(([x, y, sel]) => !!document.elementFromPoint(x, y)?.closest(sel), [x, y, selector]);
    if (!ok) throw new Error(`nothing matching ${selector} under (${x}, ${y})`);
  }

  async box(selector) {
    const b = await this.page.locator(selector).first().boundingBox();
    if (!b) throw new Error(`no box for ${selector}`);
    return b;
  }
}

/**
 * 2x PNG screenshots straight from CDP: the same pixels as page.screenshot, about twice as
 * fast (`optimizeForSpeed` only lowers the zlib effort). A second session sees no device
 * emulation, so the clip asks for scale 2; overriding the metrics here instead would stack a
 * second emulation on Playwright's, and Chromium then re-hovers at half the pointer's
 * coordinates whenever the layout under a resting pointer changes.
 */
async function shooter(page, width, height) {
  const cdp = await page.context().newCDPSession(page);
  const clip = { x: 0, y: 0, width, height, scale: 2 };
  return async () => {
    const r = await cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true, captureBeyondViewport: false, clip });
    return Buffer.from(r.data, "base64");
  };
}

const round = (v) => Math.round(v * 4) / 4;
function writeAsync(file, buf) {
  return new Promise((resolve, reject) => {
    try {
      writeFileSync(file, buf);
      resolve();
    } catch (e) {
      reject(e);
    }
  });
}

/**
 * A second page stepped with the app's frames: renders `stateAt(t)` and screenshots only when
 * the state changes (unchanged frames are hard links to the last one).
 */
export class SidePage {
  static async open(browser, { html, width, height, dir }) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: "light", timezoneId: "UTC" });
    await ctx.route("**/__rec/mono.woff2", (r) => r.fulfill({ path: MONO, contentType: "font/woff2" }));
    await ctx.route("http://rec.local/**", (r) => r.fulfill({ body: html, contentType: "text/html" }));
    const page = await ctx.newPage();
    await page.goto("http://rec.local/strip.html");
    await page.evaluate(() => document.fonts.ready);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const s = new SidePage();
    Object.assign(s, { page, dir, lastKey: null, lastFile: null, shoot: await shooter(page, width, height) });
    return s;
  }
  async frame(n, t) {
    const state = this.stateAt(t);
    const key = JSON.stringify(state);
    const file = path.join(this.dir, `${String(n).padStart(5, "0")}.png`);
    if (key === this.lastKey && this.lastFile) {
      linkSync(this.lastFile, file);
      return;
    }
    await this.page.evaluate((s) => window.render(s), state);
    writeFileSync(file, await this.shoot());
    this.lastKey = key;
    this.lastFile = file;
  }
  async done() {
    await this.page.context().close();
  }
}
