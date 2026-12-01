#!/usr/bin/env node
/**
 * redline: review an AI agent's suggested edits to a markdown file.
 *
 * Humans run `redline FILE` to open the page. Agents use the other commands to read the
 * rules, check budgets and act on suggestions without parsing markup themselves.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  accept,
  changeDelta,
  cleanText,
  convertLegacy,
  diffToCritic,
  docStats,
  exportOf,
  hasLegacyMarkup,
  isSuggestion,
  parse,
  reject,
  reply,
  resolve,
  type Config,
  type Change,
} from "../core/index.js";
import { VERSION } from "../server/api.js";
import { serve } from "../server/serve.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_PORT = 4747;

const HELP = `redline ${VERSION}: review an AI agent's suggested edits to a markdown file

Open the page
  redline [FILE]                 open FILE (or the recent files) in the browser
    --port N                     port (default ${DEFAULT_PORT}); a running redline is reused
    --no-open                    do not open a browser

For agents (and scripts)
  redline rules                  how to write suggestions and comments (read this first)
  redline count FILE             characters of the clean text, per section, against the limit
    --limit N --eol lf|crlf --sections h1|h2|h3|none   override the file's settings
    --compact off|safe|max       count the compact export (same rendering, fewer chars)
  redline list FILE              open suggestions and comment threads, with ids
  redline clean FILE [SECTION]   the text with every suggestion accepted, comments removed;
                                 SECTION is a section number or title from \`count\`;
                                 compacted when the file or --compact asks for it
  redline accept FILE ID...|--all    accept suggestions (writes the file)
  redline reject FILE ID...|--all    reject suggestions
  redline resolve FILE ID...     resolve (remove) comment threads
  redline reply FILE ID TEXT --as NAME   reply under a change or comment
  redline suggest FILE REVISED   turn a revised copy into suggestions on FILE (word diff)
  redline diff BEFORE AFTER      print the word diff of two files as CriticMarkup
  redline convert FILE           convert old HTML redline markup to CriticMarkup
  redline skill [--install]      print the Claude Code skill, or install it to ~/.claude/skills

Add --json to count and list for machine-readable output.`;

interface Args {
  pos: string[];
  flags: Record<string, string | true>;
}

function parseArgs(argv: string[]): Args {
  const pos: string[] = [];
  const flags: Record<string, string | true> = {};
  const valued = new Set(["port", "limit", "eol", "sections", "as", "compact"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2);
      if (v !== undefined) flags[k] = v;
      else if (valued.has(k) && i + 1 < argv.length) flags[k] = argv[++i];
      else flags[k] = true;
    } else pos.push(a);
  }
  return { pos, flags };
}

function fail(msg: string): never {
  process.stderr.write(`redline: ${msg}\n`);
  process.exit(1);
}

async function readText(file: string | undefined): Promise<{ file: string; text: string; crlf: boolean }> {
  if (!file) fail("a file is required");
  const abs = path.resolve(file);
  let raw: string;
  try {
    raw = await readFile(abs, "utf8");
  } catch {
    fail(`cannot read ${abs}`);
  }
  const body = raw.replace(/^﻿/, "");
  return { file: abs, text: body.replace(/\r\n/g, "\n"), crlf: body.includes("\r\n") };
}

async function writeText(file: string, text: string, crlf: boolean): Promise<void> {
  await writeFile(file, crlf ? text.replace(/\n/g, "\r\n") : text, "utf8");
}

function overrides(flags: Args["flags"]): Partial<Config> {
  const o: Partial<Config> = {};
  if (typeof flags.limit === "string") o.limit = Number(flags.limit) || null;
  if (flags.eol === "lf" || flags.eol === "crlf") o.eol = flags.eol;
  if (typeof flags.sections === "string") o.sections = flags.sections as Config["sections"];
  if (flags.compact === "off" || flags.compact === "safe" || flags.compact === "max") o.compact = flags.compact;
  return o;
}

const preview = (s: string, n = 60) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

function describe(c: Change): string {
  switch (c.kind) {
    case "insert":
      return `insert "${preview(c.newText)}"`;
    case "delete":
      return `delete "${preview(c.oldText)}"`;
    case "replace":
      return `replace "${preview(c.oldText, 40)}" -> "${preview(c.newText, 40)}"`;
    case "highlight":
      return `comment on "${preview(c.oldText)}"`;
    default:
      return "comment";
  }
}

const num = (n: number) => n.toLocaleString("en-US");

async function cmdCount(a: Args) {
  const { text } = await readText(a.pos[1]);
  const s = docStats(text, overrides(a.flags));
  if (a.flags.json) return console.log(JSON.stringify(s, null, 2));
  const limit = s.config.limit;
  const lines = [
    `${s.config.eol === "crlf" ? "CRLF" : "LF"} counting, sections by ${s.config.sections}${limit ? `, limit ${num(limit)}` : ""}` +
      (s.config.compact !== "off" ? `, counting the compact export (${s.config.compact})` : ""),
    `whole document: ${num(s.clean.chars)} chars clean (all accepted), ${num(s.original.chars)} original; ${s.pending} open suggestions, ${s.comments} comments`,
    "",
  ];
  const compacted = s.config.compact !== "off";
  s.sections.forEach((x, k) => {
    const mark = x.over === null ? "" : x.over ? `  OVER by ${num(x.counted.chars - limit!)}` : `  ${num(limit! - x.counted.chars)} left`;
    const head = compacted ? `${num(x.counted.chars)}${limit ? ` / ${num(limit)}` : ""} compact, ${num(x.clean.chars)} clean` : `${num(x.clean.chars)}${limit ? ` / ${num(limit)}` : ""} clean`;
    lines.push(
      `${String(k + 1).padStart(2)}. ${x.title}  (line ${x.line})`,
      `    ${head}, ${num(x.original.chars)} original, ${x.pending} open${mark}`,
    );
  });
  console.log(lines.join("\n"));
}

async function cmdList(a: Args) {
  const { text } = await readText(a.pos[1]);
  const { changes } = parse(text);
  const eol = docStats(text).config.eol;
  if (a.flags.json) {
    return console.log(
      JSON.stringify(
        changes.map((c) => ({
          id: c.id,
          kind: c.kind,
          line: c.line,
          oldText: c.oldText,
          newText: c.newText,
          delta: changeDelta(c, eol),
          notes: c.notes.map((n) => ({ author: n.author ?? null, text: n.text })),
        })),
        null,
        2,
      ),
    );
  }
  if (!changes.length) return console.log("no open suggestions or comments");
  for (const c of changes) {
    const delta = isSuggestion(c) ? ` (${changeDelta(c, eol) >= 0 ? "+" : ""}${changeDelta(c, eol)} chars)` : "";
    console.log(`#${c.id}  line ${c.line}  ${describe(c)}${delta}`);
    for (const n of c.notes) if (n.text) console.log(`      ${n.author ? `@${n.author}` : "note"}: ${preview(n.text, 100)}`);
  }
}

async function cmdClean(a: Args) {
  const { text } = await readText(a.pos[1]);
  const which = a.pos[2];
  const stats = docStats(text, overrides(a.flags));
  if (!which) return process.stdout.write(exportOf(cleanText(text), stats.config));
  const { sections } = stats;
  const k = /^\d+$/.test(which) ? Number(which) - 1 : sections.findIndex((s) => s.title.toLowerCase() === which.toLowerCase());
  const s = sections[k];
  if (!s) fail(`no section ${which}; run \`redline count\` for the list`);
  process.stdout.write(s.exportText + "\n");
}

function ids(a: Args, from = 2): number[] | undefined {
  if (a.flags.all) return undefined;
  const list = a.pos.slice(from).map((x) => Number(x.replace(/^#/, "")));
  if (!list.length || list.some((n) => !Number.isInteger(n))) fail("give change ids (see `redline list`) or --all");
  return list;
}

async function cmdDecide(a: Args, how: "accept" | "reject" | "resolve") {
  const { file, text, crlf } = await readText(a.pos[1]);
  const which = how === "resolve" ? ids(a) ?? [] : ids(a);
  const { changes } = parse(text);
  for (const id of which ?? []) if (!changes[id]) fail(`no change #${id}`);
  const next =
    how === "accept"
      ? accept(text, which)
      : how === "reject"
        ? reject(text, which)
        : resolve(text, (c) => (which!.includes(c.id) ? "accept" : "keep"));
  await writeText(file, next, crlf);
  const n = which ? which.length : changes.filter(isSuggestion).length;
  console.log(`${how}ed ${n} item${n === 1 ? "" : "s"}; ids have changed, run \`redline list\` again`);
}

async function cmdReply(a: Args) {
  const { file, text, crlf } = await readText(a.pos[1]);
  const id = Number(a.pos[2]?.replace(/^#/, ""));
  const body = a.pos.slice(3).join(" ");
  const author = typeof a.flags.as === "string" ? a.flags.as : fail("say who is replying: --as claude");
  if (!parse(text).changes[id]) fail(`no change #${a.pos[2]}`);
  if (!body) fail("reply text is required");
  await writeText(file, reply(text, id, body, author), crlf);
  console.log(`replied under #${id}`);
}

async function cmdSuggest(a: Args) {
  const target = await readText(a.pos[1]);
  const revised = await readText(a.pos[2]);
  if (parse(target.text).changes.length && !a.flags.force) {
    fail("FILE already has open suggestions or comments; resolve them first, or pass --force to diff against its clean text");
  }
  const base = a.flags.force ? cleanText(target.text) : target.text;
  const marked = diffToCritic(base, revised.text);
  await writeText(target.file, marked, target.crlf);
  console.log(`wrote ${parse(marked).changes.length} suggestions to ${target.file}`);
}

async function cmdDiff(a: Args) {
  const before = await readText(a.pos[1]);
  const after = await readText(a.pos[2]);
  process.stdout.write(diffToCritic(before.text, after.text));
}

async function cmdConvert(a: Args) {
  const { file, text, crlf } = await readText(a.pos[1]);
  if (!hasLegacyMarkup(text)) return console.log("no HTML redline markup found");
  await writeText(file, convertLegacy(text), crlf);
  console.log(`converted ${file} to CriticMarkup`);
}

async function cmdSkill(a: Args) {
  const src = path.join(ROOT, "agent", "SKILL.md");
  if (!a.flags.install) return process.stdout.write(await readFile(src, "utf8"));
  const dest = path.join(homedir(), ".claude", "skills", "redline", "SKILL.md");
  await mkdir(path.dirname(dest), { recursive: true });
  await copyFile(src, dest);
  console.log(`installed ${dest}`);
}

function openBrowser(url: string) {
  const [cmd, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  spawn(cmd, args, { stdio: "ignore", detached: true }).unref();
}

async function running(port: number): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/session`, { signal: AbortSignal.timeout(800) });
    return r.ok && typeof ((await r.json()) as { version?: unknown }).version === "string";
  } catch {
    return false;
  }
}

async function cmdOpen(a: Args) {
  const file = a.pos[0] ? path.resolve(a.pos[0]) : null;
  if (file && !existsSync(file)) fail(`no such file: ${file}`);
  let port = typeof a.flags.port === "string" ? Number(a.flags.port) : DEFAULT_PORT;
  const url = (p: number) => `http://localhost:${p}/${file ? `?file=${encodeURIComponent(file)}` : ""}`;

  if (await running(port)) {
    if (file) {
      await fetch(`http://127.0.0.1:${port}/api/open`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: file }),
      });
    }
    console.log(`redline is already running: ${url(port)}`);
    if (!a.flags["no-open"]) openBrowser(url(port));
    return;
  }
  for (let tries = 0; ; tries++) {
    try {
      await serve({ port, initial: file });
      break;
    } catch (err: any) {
      if (err?.code !== "EADDRINUSE" || tries > 20) fail(err?.message ?? String(err));
      port++;
    }
  }
  if (file) {
    // Register it as a recent file the same way the page does.
    await fetch(`http://127.0.0.1:${port}/api/open`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: file }),
    }).catch(() => undefined);
  }
  console.log(`redline ${VERSION} on ${url(port)}  (Ctrl+C to stop)`);
  if (!a.flags["no-open"]) openBrowser(url(port));
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.flags.version) return console.log(VERSION);
  if (a.flags.help || a.pos[0] === "help") return console.log(HELP);
  switch (a.pos[0]) {
    case "rules":
      return process.stdout.write(await readFile(path.join(ROOT, "agent", "RULES.md"), "utf8"));
    case "count":
      return cmdCount(a);
    case "list":
      return cmdList(a);
    case "clean":
      return cmdClean(a);
    case "accept":
    case "reject":
    case "resolve":
      return cmdDecide(a, a.pos[0]);
    case "reply":
      return cmdReply(a);
    case "suggest":
      return cmdSuggest(a);
    case "diff":
      return cmdDiff(a);
    case "convert":
      return cmdConvert(a);
    case "skill":
      return cmdSkill(a);
    default:
      return cmdOpen(a);
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
