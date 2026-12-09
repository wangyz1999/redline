import "./fonts.css";
import "./style.css";
import { hero } from "./hero";
import { plates } from "./plates";
import { scenes } from "./scenes";

(window as { rl?: number }).rl = 1;

const motion = matchMedia("(prefers-reduced-motion: no-preference)").matches;
// if the page arrived too late for its entrances, everything simply stays in place
const entrances = document.documentElement.classList.contains("js");

hero();
scenes(motion && entrances);
plates();
copy();

function copy() {
  const btn = document.querySelector<HTMLButtonElement>(".copy");
  const code = document.querySelector(".code .say");
  const status = document.querySelector(".code [role=status]");
  if (!btn || !code) return;
  let t = 0;
  btn.onclick = async () => {
    const text = code.textContent ?? "";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const r = document.createRange();
      r.selectNodeContents(code);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(r);
      return;
    }
    btn.dataset.tip = "Copied";
    btn.classList.add("tip");
    if (status) status.textContent = "Copied";
    clearTimeout(t);
    t = window.setTimeout(() => {
      btn.dataset.tip = "Copy";
      btn.classList.remove("tip");
      if (status) status.textContent = "";
    }, 1600);
  };
}
