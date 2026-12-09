// The hero line plays once: "decides" is struck, "suggests." is written in and underlined, then
// the deletion is accepted and its width closes. Only that line changes width; the visually
// hidden h1 text carries the final words throughout.

const DRAW = "cubic-bezier(0.65, 0, 0.35, 1)";
const SETTLE = "cubic-bezier(0.22, 1, 0.36, 1)";

export function hero(): void {
  const html = document.documentElement;
  const line = document.querySelector<HTMLElement>(".ln-edit");
  if (!line || !html.classList.contains("hero-play")) return;
  const del = line.querySelector("del")!;
  const ins = line.querySelector("ins")!;
  const strike = del.querySelector("svg")!;
  const uline = ins.querySelector("svg")!;
  const anims: Animation[] = [];
  const end = () => {
    html.classList.remove("hero-play");
    del.style.overflow = "";
    for (const a of anims) a.cancel();
  };

  const play = () => {
    // Wherever "decides suggests." would not fit on one line, show the final text from the start.
    if (line.scrollWidth > line.clientWidth + 1) return end();
    const run = (el: Element, from: Keyframe, to: Keyframe, delay: number, duration: number, easing: string) => {
      const a = el.animate([from, to], { delay, duration, easing, fill: "both" });
      anims.push(a);
      return a;
    };
    const w = del.getBoundingClientRect().width;
    run(strike, { clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)" }, 600, 420, DRAW);
    run(ins, { clipPath: "inset(-0.4em 100% -0.4em 0)" }, { clipPath: "inset(-0.4em -0.2em -0.4em 0)" }, 1100, 560, "ease-out");
    run(uline, { clipPath: "inset(-1em 100% -1em 0)" }, { clipPath: "inset(-1em -0.1em -1em 0)" }, 1660, 360, "ease-out");
    // a 900ms hold, then the deletion is accepted
    run(del, { opacity: 1 }, { opacity: 0 }, 2920, 200, "linear");
    const close = run(del, { width: `${w}px`, marginRight: "0.24em" }, { width: "0px", marginRight: "0em" }, 2920, 420, SETTLE);
    setTimeout(() => (del.style.overflow = "hidden"), 2920);
    close.finished.then(end, end);
  };

  const font = document.fonts?.load('390 64px "Fraunces Variable"') ?? Promise.resolve();
  const late = new Promise((r) => setTimeout(r, 2500));
  Promise.race([font, late]).then(() => requestAnimationFrame(play), end);
}
