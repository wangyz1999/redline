import "./fonts.ts";
import "katex/dist/katex.min.css";
import "@fortawesome/fontawesome-svg-core/styles.css";
import "./styles.css";
import { config } from "@fortawesome/fontawesome-svg-core";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { controller } from "./state/controller.ts";

config.autoAddCss = false;

// Development hook for scripted checks (Playwright); not present in production builds.
if (import.meta.env.DEV) (window as unknown as { __redline: typeof controller }).__redline = controller;

createRoot(document.getElementById("root")!).render(<App />);
