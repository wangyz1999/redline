// One take: fixture files on disk, a fresh REDLINE_HOME with the person's settings, the
// server, and a stage on the page.
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freshHome, startServer } from "./app.mjs";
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
 */
export async function session(env, clip, { files, open, global = {}, file = {}, ready, readyArg, width = 1200, height = 750 }) {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
  const home = path.join(env.work, `home-${clip}`);
  freshHome(env.app, home, {
    global: { ...PERSON, ...global },
    files: [{ file: open, values: { view: "document", "doc.mode": "markup", "panel.right.tab": "review", ...file } }],
  });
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
    });
    return {
      stage,
      server,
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
