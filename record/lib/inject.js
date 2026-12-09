// Runs in the app's page before its own scripts (addInitScript). It lets the harness step
// time by hand: animations are paused and seeked to the faked clock, smooth scrolls run on
// requestAnimationFrame, fetches are counted so a frame waits for them, and the cursor,
// click rings and keycaps are drawn in an overlay outside React's root.
(() => {
  const rec = (window.__rec = { pending: 0 });

  // ---- fetches in flight (until the body has arrived)
  const realFetch = window.fetch;
  window.fetch = function (...args) {
    rec.pending++;
    let done = false;
    const end = () => { if (!done) { done = true; rec.pending--; } };
    const p = realFetch.apply(this, args);
    p.then((r) => r.clone().arrayBuffer().then(end, end), end);
    return p;
  };

  // ---- server-sent events received (a command's effect reaches the page this way)
  rec.sse = 0;
  const RealES = window.EventSource;
  if (RealES) {
    window.EventSource = class extends RealES {
      constructor(...args) {
        super(...args);
        this.__counted = new Set();
      }
      addEventListener(type, fn, opts) {
        if (!this.__counted.has(type)) {
          this.__counted.add(type);
          super.addEventListener(type, () => rec.sse++);
        }
        return super.addEventListener(type, fn, opts);
      }
      set onmessage(fn) {
        this.addEventListener("message", fn);
      }
    };
  }

  // ---- animations: paused, and set to (now - birth) every frame
  const born = new WeakMap();
  rec.seek = (now) => {
    rec.now = now;
    for (const a of document.getAnimations()) {
      if (!born.has(a)) {
        born.set(a, now);
        a.pause();
      }
      a.currentTime = now - born.get(a);
    }
  };

  // ---- smooth scrollIntoView: the same target, eased on (faked) requestAnimationFrame
  const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
  const realScrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (arg) {
    if (!arg || typeof arg !== "object" || arg.behavior !== "smooth") return realScrollIntoView.call(this, arg);
    const before = [];
    for (let e = this.parentElement; e; e = e.parentElement) before.push([e, e.scrollTop, e.scrollLeft]);
    realScrollIntoView.call(this, { ...arg, behavior: "instant" });
    const moves = before.map(([e, t, l]) => [e, t, l, e.scrollTop, e.scrollLeft]).filter(([, t, l, t2, l2]) => t !== t2 || l !== l2);
    for (const [e, t, l] of moves) { e.scrollTop = t; e.scrollLeft = l; }
    if (!moves.length) return;
    const start = performance.now();
    const tick = () => {
      const u = Math.min(1, (performance.now() - start) / 360);
      const k = ease(u);
      for (const [e, t, l, t2, l2] of moves) { e.scrollTop = t + (t2 - t) * k; e.scrollLeft = l + (l2 - l) * k; }
      if (u < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  // ---- the overlay
  const INK = "#24211c";
  const PAPER = "#fbfaf7";
  // a 22px arrow, drawn by hand: the edges bow a little and the joins are not quite true
  const ARROW =
    "M1.1 1.0 C1.3 6.2 1.0 12.1 1.3 17.6 C2.6 16.4 3.9 15.2 5.2 14.0 C6.1 16.1 7.0 18.3 8.0 20.4 " +
    "C8.9 20.0 9.8 19.6 10.7 19.2 C9.8 17.1 8.8 15.0 7.9 12.9 C9.7 12.8 11.6 12.8 13.5 12.7 " +
    "C9.4 8.8 5.3 4.9 1.1 1.0 Z";
  const IBEAM = "M5 1.5 C6.6 1.5 7.6 2.2 8 3.4 C8.4 2.2 9.4 1.5 11 1.5 M8 3.4 L8 16.6 M5 18.5 C6.6 18.5 7.6 17.8 8 16.6 C8.4 17.8 9.4 18.5 11 18.5 M6.2 10 L9.8 10";
  let root, arrow, ibeam, caret, mirror, ringLayer, keyLayer, fontReady = false;
  // text fields: Chromium blinks their caret on a real-time timer, so the harness hides it and
  // draws its own on the faked clock (shown on every change, then 500 ms on, 500 ms off)
  const FIELD = "textarea, input:not([type]), input[type=text], input[type=search], input[type=url], input[type=email]";
  const ensure = () => {
    if (root) return;
    const style = document.createElement("style");
    style.textContent = `
      @font-face { font-family: "RecMono"; src: url(/__rec/mono.woff2) format("woff2"); font-weight: 100 800; }
      #__rec, #__rec * { pointer-events: none !important; box-sizing: border-box; }
      #__rec { position: fixed; inset: 0; z-index: 2147483647; overflow: hidden; contain: strict; }
      #__rec .c { position: absolute; left: 0; top: 0; will-change: transform; }
      #__rec .caret { position: absolute; left: 0; top: 0; width: 1px; display: none; }
      ${FIELD} { caret-color: transparent !important; }
      #__rec .ring { position: absolute; left: 0; top: 0; overflow: visible; }
      #__rec .keys { position: absolute; left: 20px; bottom: 20px; display: flex; gap: 6px; align-items: flex-end; }
      #__rec .key { height: 30px; min-width: 30px; padding: 0 9px; display: grid; place-items: center;
        background: ${PAPER}; color: ${INK}; border: 1.25px solid ${INK}; border-bottom-width: 3px; border-radius: 4px;
        font: 600 13px/1 "RecMono", ui-monospace, monospace; letter-spacing: 0; }
    `;
    root = document.createElement("div");
    root.id = "__rec";
    root.innerHTML =
      `<div class="caret"></div>` +
      `<svg class="c arrow" width="26" height="26" viewBox="-2 -2 26 26" style="display:none"><path d="${ARROW}" fill="${INK}" stroke="${PAPER}" stroke-width="3" stroke-linejoin="round" paint-order="stroke"/></svg>` +
      `<svg class="c ibeam" width="16" height="20" viewBox="0 0 16 20" style="display:none"><path d="${IBEAM}" fill="none" stroke="${PAPER}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><path d="${IBEAM}" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>` +
      `<div class="rings"></div><div class="keys"></div>`;
    document.documentElement.append(style, root);
    arrow = root.querySelector(".arrow");
    ibeam = root.querySelector(".ibeam");
    caret = root.querySelector(".caret");
    ringLayer = root.querySelector(".rings");
    keyLayer = root.querySelector(".keys");
    document.fonts.load('600 13px "RecMono"').then(() => (fontReady = true));
  };
  rec.fontReady = () => (ensure(), document.fonts.load('600 13px "RecMono"').then(() => true));

  /**
   * Which pointer the point would show, as Chromium picks it: `text` is the I-beam, and so is
   * `auto` anywhere in editable content (CodeMirror) or a text field, or over a line of
   * selectable text; anything else is the arrow (a hand is never drawn).
   */
  rec.shapeAt = (x, y) => {
    const el = document.elementFromPoint(x, y);
    if (!el) return "arrow";
    const cs = getComputedStyle(el);
    const c = cs.cursor;
    if (c === "text" || c === "vertical-text") return "ibeam";
    if (c !== "auto") return "arrow";
    if (el.closest("textarea, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range])")) return "ibeam";
    if (el.closest("button, select, a[href]")) return "arrow";
    if (el.isContentEditable) return "ibeam";
    const pos = document.caretRangeFromPoint?.(x, y);
    const node = pos?.startContainer;
    if (!node || node.nodeType !== 3 || !node.parentElement) return "arrow";
    if (getComputedStyle(node.parentElement).userSelect === "none") return "arrow";
    const r = document.createRange();
    for (const off of [pos.startOffset - 1, pos.startOffset]) {
      if (off < 0 || off >= node.data.length) continue;
      r.setStart(node, off);
      r.setEnd(node, off + 1);
      const lh = parseFloat(getComputedStyle(node.parentElement).lineHeight) || 0;
      for (const b of r.getClientRects()) {
        const pad = Math.max(0, (lh - b.height) / 2);
        if (x >= b.left - 1 && x <= b.right + 1 && y >= b.top - pad && y <= b.bottom + pad) return "ibeam";
      }
    }
    return "arrow";
  };

  const COPY = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "fontStretch", "fontVariant", "fontFeatureSettings", "fontVariationSettings", "fontKerning",
    "lineHeight", "letterSpacing", "wordSpacing", "textIndent", "textTransform", "textAlign", "tabSize", "direction",
    "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth"];
  let caretKey = "", caretSince = 0;
  /** Where the focused field's caret is, measured on a hidden copy of the field: { x, y, h, color, key } or null. */
  const fieldCaret = () => {
    const el = document.activeElement;
    if (!el || !el.matches?.(FIELD) || el.selectionStart !== el.selectionEnd || !document.hasFocus()) return null;
    const cs = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    if (!mirror) {
      mirror = document.createElement("div");
      root.append(mirror);
    }
    const area = el.tagName === "TEXTAREA";
    mirror.style.cssText = "";
    for (const k of COPY) mirror.style[k] = cs[k];
    Object.assign(mirror.style, {
      position: "absolute", left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`,
      boxSizing: "border-box", borderStyle: "solid", borderColor: "transparent", visibility: "hidden", overflow: "hidden",
      whiteSpace: area ? "pre-wrap" : "pre", overflowWrap: area ? "break-word" : "normal",
      ...(area ? {} : { display: "flex", alignItems: "center" }),
    });
    const v = el.value;
    const at = el.selectionStart;
    mirror.replaceChildren();
    const line = area ? mirror : mirror.appendChild(document.createElement("span"));
    const mark = document.createElement("span");
    mark.textContent = "\u200b";
    line.append(v.slice(0, at), mark, v.slice(at));
    const r = mark.getBoundingClientRect();
    return { x: Math.floor((r.left - el.scrollLeft) * 2) / 2, y: r.top - el.scrollTop, h: r.height, color: cs.color, key: `${v}|${at}` };
  };
  const drawCaret = () => {
    const c = fieldCaret();
    if (!c) {
      caret.style.display = "none";
      caretKey = "";
      return;
    }
    const now = rec.now ?? performance.now();
    if (c.key !== caretKey) {
      caretKey = c.key;
      caretSince = now;
    }
    const on = (now - caretSince) % 1000 < 500;
    Object.assign(caret.style, { display: on ? "block" : "none", height: `${c.h}px`, background: c.color, transform: `translate(${c.x}px, ${c.y}px)` });
  };

  /**
   * Draw one frame of the overlay.
   * s = { cursor: {x, y, shape, press} | null, rings: [{x, y, r, o, path}], keys: [{label, y, o, down}] }
   */
  rec.draw = (s) => {
    ensure();
    drawCaret();
    const c = s.cursor;
    let shape = c ? (c.shape === "auto" ? rec.shapeAt(c.x, c.y) : c.shape) : "none";
    arrow.style.display = shape === "arrow" ? "" : "none";
    ibeam.style.display = shape === "ibeam" ? "" : "none";
    if (c && shape === "arrow") {
      const k = 1 - 0.1 * (c.press || 0);
      // the tip (1.1, 1.0 in the path) sits on the point; the press scales about the tip
      arrow.style.transformOrigin = "3.1px 3px";
      arrow.style.transform = `translate(${c.x - 3.1}px, ${c.y - 3}px) scale(${k})`;
    }
    if (c && shape === "ibeam") ibeam.style.transform = `translate(${c.x - 8}px, ${c.y - 10}px)`;
    // rings
    ringLayer.innerHTML = (s.rings || [])
      .map((r) => `<svg class="ring" width="1" height="1" style="transform: translate(${r.x}px, ${r.y}px); opacity: ${r.o}"><path d="${r.path}" transform="scale(${r.r})" fill="none" stroke="${INK}" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linecap="round"/></svg>`)
      .join("");
    // keycaps
    keyLayer.innerHTML = (s.keys || [])
      .map((k) => `<div class="key" style="opacity:${k.o};transform:translateY(${k.y + (k.down ? 1 : 0)}px);${k.down ? "border-bottom-width:2px;height:29px;" : ""}">${k.label}</div>`)
      .join("");
    return { shape, warn: rec.warnings() };
  };

  /** What must never be on screen in a take: tooltips, banners about the file, error toasts. */
  rec.warnings = () => {
    const out = [];
    if (document.querySelector(".rl-tip")) out.push("tooltip: " + document.querySelector(".rl-tip").textContent);
    for (const el of document.querySelectorAll("[role=alert], [role=status]")) {
      const t = el.textContent || "";
      if (/Edited outside suggestions|changed on disk|gone from disk|Could not|conflict/i.test(t)) out.push("banner: " + t.slice(0, 80));
    }
    // a change's actions bar: the pointer crossed a change in the document on its way somewhere
    const bar = [...document.querySelectorAll("[aria-label$=' actions']")].find((el) => el.getClientRects().length);
    if (bar) out.push("actions bar: " + bar.getAttribute("aria-label"));
    return out;
  };
})();
