// One take: fixture files on disk, a fresh REDLINE_HOME with the person's settings, the
// server, and a stage on the page.
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freshHome, startServer, cliPath } from "./app.mjs";
import { Stage } from "./stage.mjs";

export const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "../fixtures");
export const fixture = (name) => readFileSync(path.join(FIXTURES, name), "utf8");

/** Where the documents live; it shows in the page (the empty feed prints the path). */
export const DOCS = "/tmp/wren";

/** The person's preferences in every take (set `--as user`, as the Settings dialog would). */
const PERSON = {
  theme: "light",
  "tips.enabled": false,
  author: "wren",
  mode: "editing",
  "panel.left.open": false,
  "panel.right.open": true,
};

/**
 * files: { "/abs/path": text }; open: the file the page opens; global/file: extra settings.
 * ready: a page predicate for "the document is drawn".
 * person: the person's own settings instead of PERSON; fileValues: false seeds nothing for the
 * file (every value then shows in `redline context`); backdate: days ago the person chose them;
 * init: a script for the page before its own (Playwright addInitScript).
 */
export async function session(env, clip, { files, open, global = {}, file = {}, person = PERSON, fileValues = true, backdate = 0, init, ready, readyArg, width = 1200, height = 750 }) {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
  const home = path.join(env.work, `home-${clip}`);
  freshHome(env.app, home, {
    global: { ...person, ...global },
    files: fileValues ? [{ file: open, values: { view: "document", "doc.mode": "markup", "panel.right.tab": "review", ...file } }] : [],
  });
  if (backdate) {
    const f = path.join(home, "ui/settings.json");
    const s = JSON.parse(readFileSync(f, "utf8"));
    const at = new Date(Date.now() - backdate * 86400e3).toISOString();
    for (const m of Object.values(s.meta)) m.at = at;
    writeFileSync(f, JSON.stringify(s, null, 1));
  }
  const server = await startServer({ app: env.app, home, file: open, port: env.port });
  try {
    const stage = await Stage.open(env.browser, {
      url: server.pageUrl,
      width,
      height,
      dir: path.join(env.work, `clip-${clip}`, "app"),
      seed: env.seed * 7919 + clip,
      ready: ready ?? (() => !!document.querySelector(".cm-content .cm-line")),
      readyArg,
      init,
    });
    /** `redline ARGS` in this take's home (no REDLINE_AGENT); extraEnv may point it elsewhere. */
    const run = (args, extraEnv = {}) => {
      const e = { ...process.env, REDLINE_HOME: home, ...extraEnv };
      delete e.REDLINE_AGENT;
      try {
        return execFileSync(process.execPath, [cliPath(env.app), ...args], { env: e, cwd: path.dirname(open), encoding: "utf8" });
      } catch (err) {
        throw new Error(`redline ${args.join(" ")}: ${err.stderr || err.message}`);
      }
    };
    return {
      stage,
      server,
      home,
      run,
      /** The same as an agent: `--as` names it. */
      agent: (name, args, extraEnv = {}) => run([...args, "--as", name], extraEnv),
      async close() {
        try {
          return await stage.done();
        } finally {
          await server.stop();
        }
      },
    };
  } catch (e) {
    await server.stop();
    throw e;
  }
}
