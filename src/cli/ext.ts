/**
 * `redline ext`: page extensions under ~/.redline/extensions. Anyone can write one; only the
 * person turns one on, and a change to its files turns it off until they agree again.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { EXT_DIR, listExtensions, requestExtension, setExtension } from "../server/ui.js";
import { fail, type Args } from "./args.js";
import { liveServer } from "./live.js";
import { actor } from "./ui.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const STATE: Record<string, string> = { on: "on", new: "new: waits for the person", changed: "changed: waits for the person", off: "off" };

export async function cmdExt(a: Args) {
  const sub = a.pos[1];
  const id = a.pos[2];
  switch (sub) {
    case undefined:
    case "list":
      return extList(a);
    case "new":
      return extNew(id);
    case "enable":
      return extEnable(a, id);
    case "disable":
      return extDisable(a, id);
    case "docs":
      return process.stdout.write(await readFile(path.join(ROOT, "agent", "EXTENSIONS.md"), "utf8"));
    default:
      fail(`no ext command ${sub}; redline ext new|list|enable|disable|docs`);
  }
}

async function extList(a: Args) {
  const list = await listExtensions();
  if (a.flags.json) return console.log(JSON.stringify(list, null, 2));
  if (!list.length) return console.log(`no extensions in ${EXT_DIR()} (redline ext new NAME writes one)`);
  for (const e of list) {
    const st = e.requested ? `${STATE[e.state]}, asked by @${e.requested.by}` : STATE[e.state];
    console.log(`${e.id.padEnd(16)} ${e.version.padEnd(8)} ${st}${e.description ? `  ${e.description}` : ""}`);
    if (e.error) console.log(`${"".padEnd(16)} error: ${e.error}`);
  }
}

const TEMPLATE_JS = (id: string, name: string) => `// ${name}: a redline extension. It runs in the page once the person turns it on.
// \`redline ext docs\` prints the API.

export function activate(redline) {
  redline.panels.register({
    id: "words",
    title: "Words",
    side: "right",
    render(el) {
      const update = () => {
        const s = redline.doc.stats();
        el.innerHTML = "";
        const p = document.createElement("p");
        p.className = "${id}-count";
        p.textContent = \`\${s.clean.words.toLocaleString()} words, \${s.pending} open suggestions\`;
        el.append(p);
      };
      update();
      // returning a function cleans up when the panel closes
      return redline.on("change", update);
    },
  });

  redline.commands.register({
    id: "count",
    label: "Count the words",
    run: () => redline.toast(\`\${redline.doc.stats().clean.words} words\`),
  });
}
`;

async function extNew(id: string | undefined) {
  if (!id || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(id)) fail("redline ext new NAME (lower case letters, digits and -)");
  const dir = path.join(EXT_DIR(), id);
  if (existsSync(dir)) fail(`${dir} exists`);
  await mkdir(dir, { recursive: true });
  // sentence case, as the page names things: word-cloud is "Word cloud"
  const words = id.replace(/-+/g, " ").trim();
  const name = words.charAt(0).toUpperCase() + words.slice(1);
  await writeFile(
    path.join(dir, "extension.json"),
    `${JSON.stringify({ id, name, version: "0.1.0", description: "Words and open suggestions, in a panel.", main: "index.js", style: "style.css" }, null, 2)}\n`,
  );
  await writeFile(path.join(dir, "index.js"), TEMPLATE_JS(id, name));
  await writeFile(path.join(dir, "style.css"), `.${id}-count {\n  margin: 12px;\n  font-variant-numeric: tabular-nums;\n}\n`);
  console.log(`wrote ${dir}: extension.json, index.js, style.css`);
  console.log("it stays off until the person turns it on in the page (redline ext enable asks them)");
}

async function known(id: string | undefined) {
  if (!id) fail("give the extension id (redline ext list)");
  const ext = (await listExtensions()).find((e) => e.id === id);
  if (!ext) fail(`no extension ${id} in ${EXT_DIR()}`);
  return ext;
}

async function extEnable(a: Args, id: string | undefined) {
  const ext = await known(id);
  if (ext.state === "on") return console.log(`${ext.id} is on`);
  if (ext.error && !ext.error.startsWith("extension.json")) console.log(`last error: ${ext.error}`);
  // a person at a terminal can agree here; anyone else asks the person in the page
  if (process.stdin.isTTY && process.stdout.isTTY && !process.env.REDLINE_AGENT && !a.flags.as) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const yes = /^y(es)?$/i.test((await rl.question(`Turn on ${ext.name}? It runs ${path.join(ext.dir, ext.main)} in the page. [y/N] `)).trim());
    rl.close();
    if (!yes) return console.log("left off");
    await setExtension(ext.id, true);
    return console.log(`${ext.id} is on; open pages load it now`);
  }
  await requestExtension(ext.id, actor(a));
  const live = await liveServer();
  console.log(`asked the person ${live?.pages ? "in the page" : "(the page shows it when it opens)"}; ${ext.id} stays off until they turn it on`);
}

async function extDisable(a: Args, id: string | undefined) {
  const ext = await known(id);
  await setExtension(ext.id, false, undefined, actor(a));
  console.log(`${ext.id} is off`);
}
