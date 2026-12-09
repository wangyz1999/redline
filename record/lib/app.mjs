// The real app: a redline server per clip, with its own REDLINE_HOME seeded through the CLI.
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync, renameSync, existsSync } from "node:fs";
import path from "node:path";

const live = new Set();
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { stopAll(); process.exit(130); });
process.on("exit", stopAll);
function stopAll() { for (const p of live) try { p.kill("SIGTERM"); } catch {} }

export function cliPath(app) {
  const p = path.join(app, "dist-node/cli/index.js");
  if (!existsSync(p)) throw new Error(`no built redline at ${p} (npm run build in the app first)`);
  return p;
}

/** Run `redline ARGS` against HOME; returns stdout. */
export function cli(app, home, args) {
  return execFileSync(process.execPath, [cliPath(app), ...args], { env: { ...process.env, REDLINE_HOME: home, REDLINE_AGENT: "" }, encoding: "utf8" });
}

/** A fresh REDLINE_HOME with the person's settings, set as `--as user` the way the page would. */
export function freshHome(app, home, { global = {}, files = [] }) {
  rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { recursive: true });
  const kv = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`);
  cli(app, home, ["ui", "set", ...kv(global), "--scope", "global", "--as", "user"]);
  for (const { file, values } of files) cli(app, home, ["ui", "set", ...kv(values), "--file", file, "--as", "user"]);
}

/** Start `redline FILE --port N --no-open`; resolves once the API answers. */
export async function startServer({ app, home, file, port }) {
  const child = spawn(process.execPath, [cliPath(app), file, "--port", String(port), "--no-open"], {
    env: { ...process.env, REDLINE_HOME: home },
    stdio: ["ignore", "pipe", "pipe"],
  });
  live.add(child);
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const url = `http://127.0.0.1:${port}`;
  const t0 = Date.now();
  for (;;) {
    if (child.exitCode !== null) throw new Error(`redline exited: ${log}`);
    try {
      const r = await fetch(`${url}/api/ui`);
      if (r.ok) break;
    } catch {}
    if (Date.now() - t0 > 15000) throw new Error(`redline did not start on ${port}: ${log}`);
    await new Promise((r) => setTimeout(r, 60));
  }
  return {
    url,
    pageUrl: `${url}/?file=${encodeURIComponent(file)}`,
    log: () => log,
    async stop() {
      if (child.exitCode !== null) return live.delete(child);
      child.kill("SIGTERM");
      await new Promise((r) => { child.once("exit", r); setTimeout(r, 3000); });
      live.delete(child);
    },
  };
}

/** Write the way an agent's editor does: a temp file, then rename. */
export function writeAtomic(file, text) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.rec-tmp`);
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}
