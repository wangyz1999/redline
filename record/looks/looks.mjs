// Plate VI's shots (clips/6x-*.mjs): the writer asks for another look in one sentence and the
// agent makes it, through `~/.redline/user.css`, `redline ui set` or an extension; the page
// follows each write live. The looks follow one another: each shot starts on the page the one
// before it left (its user.css, the settings the agent set, the extension the writer turned
// on), so the montage goes from look to look without coming back to the stock page.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { freshHome, startServer, cli, cliPath, writeAtomic } from "../lib/app.mjs";
import { Stage } from "../lib/stage.mjs";
import { fixture, FIXTURES, DOCS } from "../lib/session.mjs";
import { rewrite } from "../lib/critic.mjs";
import { terminal } from "../lib/strip.mjs";
import { rng } from "../lib/motion.mjs";

export const LOOKS = path.join(FIXTURES, "looks");
export const EXT = "word-cloud";

/** A look's stylesheet, and its first rules (the lines under its comment), which the strip shows. */
export const css = (name) => readFileSync(path.join(LOOKS, `${name}.css`), "utf8");
export const cssLines = (name, count = 2) => css(name).split("\n").slice(1, 1 + count);

/** lichen.md as plate II leaves it: #0–#2 accepted, #7 rejected, the other five open. */
export const lichen = () => rewrite(fixture("lichen-after.md"), (u, i) => (i <= 2 ? u.accepted : i === 7 ? u.original : u.source));

/** The writer's own settings: the agent may change everything else. */
const PERSON = { "tips.enabled": false, author: "wren", mode: "editing", "panel.left.open": false };

// what the agent set for the night look, and the focus look after it
export const NIGHT = { theme: "dark", "reading.font": "literata", "reading.size": 20 };
export const FOCUS = { "doc.mode": "final", "panel.right.open": false, theme: "light", "reading.size": 22 };

/** The page each look leaves: its user.css, the settings the agent set, the extension. */
const AFTER = {
  stock: {},
  typewriter: { css: "typewriter" },
  broadsheet: { css: "broadsheet" },
  night: { css: "night", set: NIGHT },
  phosphor: { css: "phosphor", set: NIGHT },
  cloud: { css: "phosphor", set: NIGHT, ext: true },
};

// every face a look uses, loaded before the first frame (a face that loads mid-take would
// show the fallback for a frame or two)
const FACES = ["JetBrains Mono", "Newsreader", "Fraunces", "Literata", "EB Garamond", "Source Serif 4", "Inter"].flatMap((f) => [`400 16px "${f} Variable"`, `italic 400 16px "${f} Variable"`]);

const kv = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`);
const marker = (name) => `/* ${name}:`;
const styled = (m) => (document.getElementById("rl-ui-css")?.textContent ?? "").includes(m);

/**
 * One take on the page `from` left. Returns the stage, a strip with the writer's prompt typed,
 * and the agent's moves, each shown in the strip and then made for real.
 */
export async function take(env, n, { from, prompt, typed = [250, 1400], width = 1200, height = 750 }) {
  const dir = path.join(DOCS, "yours", `look-${n}`);
  const file = path.join(dir, "lichen.md");
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, lichen());
  const home = path.join(env.work, `home-${n}`);
  freshHome(env.app, home, { global: PERSON });
  const before = AFTER[from];
  if (!before) throw new Error(`no look ${from}`);
  if (before.css) writeFileSync(path.join(home, "user.css"), css(before.css));
  if (before.set) cli(env.app, home, ["ui", "set", ...kv(before.set), "--as", "claude"]);
  if (before.ext) {
    cpSync(path.join(LOOKS, EXT), path.join(home, "extensions", EXT), { recursive: true });
    const ext = JSON.parse(cli(env.app, home, ["ext", "list", "--json"])).find((e) => e.id === EXT);
    writeFileSync(path.join(home, "ui/extensions.json"), JSON.stringify({ [EXT]: { hash: ext.hash, enabled: true, at: new Date(Date.now() - 60e3).toISOString() } }, null, 1));
  }
  const server = await startServer({ app: env.app, home, file, port: env.port });
  let stage;
  try {
    stage = await Stage.open(env.browser, {
      url: server.pageUrl,
      width,
      height,
      dir: path.join(env.work, `clip-${n}`, "app"),
      seed: env.seed * 7919 + n,
      ready: ([m, ext]) => !!document.querySelector(".cm-content .cm-line") && (!m || (document.getElementById("rl-ui-css")?.textContent ?? "").includes(m)) && (!ext || !!document.querySelector(".word-cloud") || [...document.querySelectorAll("aside button")].some((b) => b.textContent.trim() === "Word cloud")),
      readyArg: [before.css ? marker(before.css) : null, !!before.ext],
      init: () => sessionStorage.setItem("redline.tip.shown", "recording"),
    });
  } catch (e) {
    await server.stop();
    throw e;
  }
  const page = stage.page;
  await page.evaluate((faces) => Promise.all(faces.map((f) => document.fonts.load(f, "Aa—·"))), FACES);
  await page.evaluate(() => document.activeElement?.blur?.());
  const strip = await terminal(env, stage, n);
  strip.prompt(prompt, typed[0], typed[1], typed[1] + 100, rng(env.seed * 31 + n));

  /** `redline ARGS` as claude, next to the file, in this take's home (the strip says ~/.redline). */
  const agent = (args) => {
    const e = { ...process.env, REDLINE_HOME: home };
    delete e.REDLINE_AGENT;
    try {
      return execFileSync(process.execPath, [cliPath(env.app), ...args, "--as", "claude"], { env: e, cwd: dir, encoding: "utf8" }).replaceAll(home, "~/.redline");
    } catch (err) {
      throw new Error(`redline ${args.join(" ")}: ${err.stderr || err.message}`);
    }
  };

  return {
    stage,
    page,
    strip,
    home,
    file,
    agent,
    /** The strip says `edit ~/.redline/user.css` and the lines `show`, then the agent writes it. */
    async restyle(at, name, show, { step = 90 } = {}) {
      strip.line(at, "  edit ~/.redline/user.css");
      show.forEach((l, i) => strip.line(at + step * (i + 1), "    " + l));
      await stage.until(at + step * show.length + 20);
      await stage.external(() => writeAtomic(path.join(home, "user.css"), css(name)), styled, { arg: marker(name), what: `${name}.css` });
    },
    /** A command in the strip at `at`, run once its line is up; `shown` is what the page then shows. */
    async command(at, args, shown, { arg, out = () => [], step = 110 } = {}) {
      strip.line(at, `  $ redline ${args.map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)).join(" ")} --as claude`);
      await stage.until(at + 60);
      const printed = await stage.external(() => agent(args), shown, { arg, what: args.join(" ") });
      out(printed).forEach((l, i) => strip.line(at + 60 + step * (i + 1), "    " + l));
      return printed;
    },
    async close() {
      try {
        return await stage.done();
      } finally {
        await server.stop();
      }
    },
  };
}
