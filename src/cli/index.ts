#!/usr/bin/env node
/**
 * redline: review an AI agent's suggested edits to a markdown or LaTeX file.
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
  amount,
  changeAmount,
  cleanText,
  convertLegacy,
  diffToCritic,
  docStats,
  exportOf,
  hasLegacyMarkup,
  isSuggestion,
  formatOf,
  parse,
  readConfig,
  reject,
  resolve,
  toChangesLatex,
  withChangesPackage,
  type Config,
  type Change,
} from "../core/index.js";
import { VERSION } from "../server/api.js";
import { serve } from "../server/serve.js";
import { compileTex } from "../server/tex.js";
import { applyDocx, exportDocx } from "../server/docx.js";
import { fail, parseArgs, readText, writeText, type Args } from "./args.js";
import { cmdExt } from "./ext.js";
import { cmdComment, cmdEvents, cmdInvite, cmdPeople, cmdReply, cmdRevoke, cmdRole, cmdShare, cmdSuggestAt, cmdTransfer, cmdUnshare, refsOf } from "./collab.js";
import { load, save } from "./live.js";
import { actor, cmdAsk, cmdConfig, cmdContext, cmdHint, cmdUi } from "./ui.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_PORT = 4747;

const HELP = `redline ${VERSION}: review an AI agent's suggested edits to a markdown or LaTeX file

Open the page
  redline [FILE]                 open FILE (or the recent files) in the browser
    --port N                     port (default ${DEFAULT_PORT}); a running redline is reused
    --no-open                    do not open a browser

For agents (and scripts)
  redline rules                  how to write suggestions and comments (read this first)
  redline count FILE             characters (or words) of the clean text, per section, against the limit
    --limit N --eol lf|crlf --sections h1|h2|h3|none   override the file's settings
    --unit chars|words           what the limit counts (LaTeX counts the text as it prints)
    --compact off|safe|max       count the compact export (same rendering, fewer chars)
  redline list FILE              open suggestions and comment threads, with ids
  redline clean FILE [SECTION]   the text with every suggestion accepted, comments removed;
                                 SECTION is a section number or title from \`count\`;
                                 compacted when the file or --compact asks for it
  redline accept FILE ID...|--all    accept suggestions (writes the file)
  redline reject FILE ID...|--all    reject suggestions
  redline resolve FILE ID...     resolve (remove) comment threads
  redline reply FILE REF TEXT --as NAME   reply under a change or comment (REF or #ID from list)
  redline suggest FILE REVISED   turn a revised copy into suggestions on FILE (word diff)
  redline suggest FILE --quote TEXT --with NEW [--section S] [--note WHY]
                                 one suggestion on a quoted passage (--with "" deletes it);
                                 --section alone adds NEW at the end of that section
  redline comment FILE --quote TEXT [--section S] COMMENT   comment on a quoted passage
  redline events FILE [--since N] [--wait SECONDS]   what happened: suggestions, decisions,
                                 comments and replies, with who; --wait waits for the next
  redline diff BEFORE AFTER      print the word diff of two files as CriticMarkup
  redline convert FILE           convert old HTML redline markup to CriticMarkup
  redline export FILE --changes [-o OUT]   LaTeX with suggestions as \\added / \\deleted /
                                 \\replaced of the changes package (stdout, or OUT)
  redline apply FILE.docx        write the accepted text into the Word file (the person's call)
  redline export FILE.docx -o OUT.docx   a copy with suggestions as tracked changes
  redline compile FILE [--tracked]   compile the LaTeX project FILE belongs to (latexmk);
                                 suggestions accepted, or marked with --tracked
  redline config FILE [KEY=VALUE...]   the settings comment in FILE: limit, unit, eol,
                                 sections, compact, profile (none clears one)
  redline skill [--install]      print the Claude Code skill, or install it to ~/.claude/skills

The page (what the person sees; works without a page open unless noted)
  redline context FILE           everything to know at the start of a turn: review state,
                                 limits, profile, what the page shows, who set what, answers
  redline ui [--file F]          what the page shows now (or would show for F)
  redline ui schema              every setting and command
  redline ui set KEY=VALUE... [--file F] [--scope global|file|session]   session: until redline stops
  redline ui unset KEY... [--file F]
  redline ui run COMMAND [ARG]   run a page command (needs an open page)
  redline ui profile [NAME|auto] [--file F]   the file's profile: show, choose, or detect again
  redline ui profiles            built-in and your profiles (~/.redline/profiles)
  redline hint TEXT [--action LABEL=COMMAND]... [--file F]
  redline ask QUESTION --choice LABEL[=COMMAND]... [--default LABEL] [--ttl 2h] [--file F]
                                 never blocks: unanswered, the default stands
  redline ext new|list|enable|disable|docs [ID]   page extensions (the person turns one on)

Share a document (the person decides; redline stays on this machine)
  redline share FILE [--host ADDRESS] [--url URL]   let invited people reach FILE on your
                                 network (needs \`redline FILE\` running); --url when a tunnel
                                 or HTTPS proxy is in front
  redline invite FILE NAME [--role view|comment|suggest|edit] [--agent] [--expires 7d|never]
                                 a link for a person, or REDLINE_URL and REDLINE_TOKEN for an agent
  redline people FILE            who is in it, their roles, when they were last seen
  redline role FILE NAME ROLE    redline revoke FILE NAME    redline transfer FILE NAME
  redline unshare FILE           stop sharing: every invitation ends
  With REDLINE_URL and REDLINE_TOKEN set, list, count, clean, suggest, comment, reply,
  accept, reject, resolve, events, context, ui, hint and ask work on that shared document.
    --as NAME                    who is acting (default $REDLINE_AGENT, else agent); an agent
                                 leaves what the person set unless they ask (--force)
    COMMAND in --action and --choice: a command id, \`set KEY=VALUE\`, or \`profile NAME\`

Files ending in .tex are LaTeX: suggestions go in the .tex itself, and the file
compiles only once they are accepted or rejected (or through \`redline compile\`).
Add --json to count, list, events, people, compile, context, ui and ext list for machine-readable output.`;

function overrides(flags: Args["flags"]): Partial<Config> {
  const o: Partial<Config> = {};
  if (typeof flags.limit === "string") o.limit = Number(flags.limit) || null;
  if (flags.eol === "lf" || flags.eol === "crlf") o.eol = flags.eol;
  if (typeof flags.sections === "string") o.sections = flags.sections as Config["sections"];
  if (flags.compact === "off" || flags.compact === "safe" || flags.compact === "max") o.compact = flags.compact;
  if (flags.unit === "chars" || flags.unit === "words") o.unit = flags.unit;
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
  const { text, lang } = await load(a.pos[1]);
  const s = docStats(text, overrides(a.flags), lang);
  if (a.flags.json) return console.log(JSON.stringify(s, null, 2));
  const limit = s.config.limit;
  const unit = s.config.unit;
  const u = (m: { chars: number; words: number }) => amount(m, unit);
  const w = unit === "words" ? "words" : "chars";
  const lines = [
    `${unit === "words" ? "word" : s.config.eol === "crlf" ? "CRLF" : "LF"} counting${lang === "latex" || lang === "typst" ? " of the printed text" : ""}, sections by ${s.config.sections}${limit ? `, limit ${num(limit)}` : ""}` +
      (s.config.compact !== "off" ? `, counting the compact export (${s.config.compact})` : ""),
    `whole document: ${num(u(s.clean))} ${w} clean (all accepted), ${num(u(s.original))} original; ${s.pending} open suggestions, ${s.comments} comments`,
    "",
  ];
  const compacted = s.config.compact !== "off";
  s.sections.forEach((x, k) => {
    const mark = x.over === null ? "" : x.over ? `  OVER by ${num(u(x.counted) - limit!)}` : `  ${num(limit! - u(x.counted))} left`;
    const head = compacted ? `${num(u(x.counted))}${limit ? ` / ${num(limit)}` : ""} compact, ${num(u(x.clean))} clean` : `${num(u(x.clean))}${limit ? ` / ${num(limit)}` : ""} ${w} clean`;
    lines.push(
      `${String(k + 1).padStart(2)}. ${x.title}  (line ${x.line})`,
      `    ${head}, ${num(u(x.original))} original, ${x.pending} open${mark}`,
    );
  });
  console.log(lines.join("\n"));
}

async function cmdList(a: Args) {
  const { text, lang } = await load(a.pos[1]);
  const { changes } = parse(text, lang);
  const refs = refsOf(text, lang);
  const { eol, unit } = docStats(text, {}, lang).config;
  const delta = (c: Change) => changeAmount(c, unit, eol, lang);
  if (a.flags.json) {
    return console.log(
      JSON.stringify(
        changes.map((c) => ({
          id: c.id,
          ref: refs[c.id],
          kind: c.kind,
          line: c.line,
          oldText: c.oldText,
          newText: c.newText,
          delta: delta(c),
          notes: c.notes.map((n) => ({ author: n.author ?? null, text: n.text })),
        })),
        null,
        2,
      ),
    );
  }
  if (!changes.length) return console.log("no open suggestions or comments");
  for (const c of changes) {
    const d = delta(c);
    const shown = isSuggestion(c) ? ` (${d >= 0 ? "+" : ""}${d} ${unit === "words" ? "words" : "chars"})` : "";
    console.log(`#${c.id}  ${refs[c.id]}  line ${c.line}  ${describe(c)}${shown}`);
    for (const n of c.notes) if (n.text) console.log(`      ${n.author ? `@${n.author}` : "note"}: ${preview(n.text, 100)}`);
  }
}

async function cmdClean(a: Args) {
  const { text, lang } = await load(a.pos[1]);
  const which = a.pos[2];
  const stats = docStats(text, overrides(a.flags), lang);
  if (!which) return process.stdout.write(lang === "markdown" ? exportOf(cleanText(text), stats.config) : cleanText(withoutConfig(text), lang));
  const { sections } = stats;
  const k = /^\d+$/.test(which) ? Number(which) - 1 : sections.findIndex((s) => s.title.toLowerCase() === which.toLowerCase());
  const s = sections[k];
  if (!s) fail(`no section ${which}; run \`redline count\` for the list`);
  process.stdout.write(s.exportText + "\n");
}

/** The text without its `redline:` settings line. */
function withoutConfig(text: string): string {
  const { range } = readConfig(text);
  return range ? text.slice(0, range[0]) + text.slice(range[1]) : text;
}

function ids(a: Args, from = 2): number[] | undefined {
  if (a.flags.all) return undefined;
  const list = a.pos.slice(from).map((x) => Number(x.replace(/^#/, "")));
  if (!list.length || list.some((n) => !Number.isInteger(n))) fail("give change ids (see `redline list`) or --all");
  return list;
}

async function cmdDecide(a: Args, how: "accept" | "reject" | "resolve") {
  const d = await load(a.pos[1]);
  const { text, lang } = d;
  const which = how === "resolve" ? ids(a) ?? [] : ids(a);
  const parsed = parse(text, lang);
  const { changes } = parsed;
  for (const id of which ?? []) if (!changes[id]) fail(`no change #${id}`);
  const next =
    how === "accept"
      ? accept(text, which, lang)
      : how === "reject"
        ? reject(text, which, lang)
        : resolve(text, (c) => (which!.includes(c.id) ? "accept" : "keep"), parsed);
  await save(d, next, { by: actor(a), reason: how });
  const n = which ? which.length : changes.filter(isSuggestion).length;
  console.log(`${how}ed ${n} item${n === 1 ? "" : "s"}; ids have changed, run \`redline list\` again`);
}

async function cmdSuggest(a: Args) {
  if (a.flags.quote !== undefined || a.flags.section !== undefined || a.flags.with !== undefined) return cmdSuggestAt(a);
  const target = await load(a.pos[1]);
  const revised = await readText(a.pos[2]);
  if (parse(target.text, target.lang).changes.length && !a.flags.force) {
    fail("FILE already has open suggestions or comments; resolve them first, or pass --force to diff against its clean text");
  }
  const base = a.flags.force ? cleanText(target.text, target.lang) : target.text;
  const marked = diffToCritic(base, revised.text);
  await save(target, marked, { by: actor(a), reason: "suggest" });
  console.log(`wrote ${parse(marked, target.lang).changes.length} suggestions to ${target.doc}`);
}

async function cmdDiff(a: Args) {
  const before = await readText(a.pos[1]);
  const after = await readText(a.pos[2]);
  process.stdout.write(diffToCritic(before.text, after.text));
}

async function cmdConvert(a: Args) {
  const d = await load(a.pos[1]);
  if (!hasLegacyMarkup(d.text)) return console.log("no HTML redline markup found");
  await save(d, convertLegacy(d.text), { by: actor(a), reason: "convert" });
  console.log(`converted ${d.doc} to CriticMarkup`);
}

async function cmdApply(a: Args) {
  const file = a.pos[1] ? path.resolve(a.pos[1]) : fail("a .docx file is required");
  if (formatOf(file) !== "docx") fail("apply works on .docx files (other files are edited in place)");
  try {
    const r = await applyDocx(file);
    const n = r.changed + r.added + r.removed;
    if (a.flags.json) return console.log(JSON.stringify(r, null, 2));
    console.log(n ? `applied to ${file}: ${r.changed} changed, ${r.added} added, ${r.removed} removed paragraphs (previous version: ${r.backup})` : "nothing to apply: the .docx has every accepted change");
    for (const note of r.notes) console.log(`  note: ${note}`);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

async function cmdExport(a: Args) {
  if (a.pos[1] && formatOf(a.pos[1]) === "docx") {
    const file = path.resolve(a.pos[1]);
    const dest = typeof a.flags.o === "string" ? a.flags.o : typeof a.flags.out === "string" ? a.flags.out : fail("give the output file: -o OUT.docx");
    const abs = path.resolve(dest);
    if (abs.toLowerCase() === file.toLowerCase()) fail("write the export to another file, not over FILE");
    const r = await exportDocx(file, typeof a.flags.as === "string" ? a.flags.as : "redline").catch((e: Error) => fail(e.message));
    await writeFile(abs, r.bytes);
    console.log(`wrote ${abs} (changes tracked, comments as Word comments)`);
    for (const note of r.notes) console.log(`  note: ${note}`);
    return;
  }
  const { file, text, crlf, lang } = await readText(a.pos[1]);
  if (lang !== "latex") fail("export works on .tex files; use `redline clean` for markdown");
  const body = withoutConfig(text);
  const out = a.flags.changes ? withChangesPackage(toChangesLatex(body)) : cleanText(body, "latex");
  const dest = typeof a.flags.o === "string" ? a.flags.o : typeof a.flags.out === "string" ? a.flags.out : null;
  if (!dest) return process.stdout.write(out);
  const abs = path.resolve(dest);
  if (abs.toLowerCase() === file.toLowerCase()) fail("write the export to another file, not over FILE");
  await writeText(abs, out, crlf);
  console.log(`wrote ${abs}${a.flags.changes && !/\\begin\s*\{document\}/.test(text) ? " (load \\usepackage{changes} in the root file)" : ""}`);
}

async function cmdCompile(a: Args) {
  const { file, lang } = await readText(a.pos[1]);
  if (lang !== "latex" && lang !== "typst") fail("compile works on .tex and .typ files");
  const r = await compileTex(file, a.flags.tracked ? "tracked" : "clean");
  if (a.flags.json) return console.log(JSON.stringify(r, null, 2));
  console.log(`${r.ok ? "built" : r.pdf ? "built with errors" : "failed"}: ${r.root} (${r.engine}, ${(r.ms / 1000).toFixed(1)} s)`);
  for (const e of r.errors.slice(0, 20)) console.log(`  ${e.file ? path.relative(process.cwd(), e.file) || e.file : "(log)"}${e.line ? `:${e.line}` : ""}: ${e.message}`);
  if (r.undefinedRefs.length) console.log(`  undefined references: ${r.undefinedRefs.join(", ")}`);
  if (r.undefinedCites.length) console.log(`  undefined citations: ${r.undefinedCites.join(", ")}`);
  if (!r.ok && !r.errors.length) console.log(r.logTail);
  if (!r.ok) process.exitCode = 1;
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
    case "comment":
      return cmdComment(a);
    case "events":
      return cmdEvents(a);
    case "share":
      return cmdShare(a);
    case "unshare":
      return cmdUnshare(a);
    case "invite":
      return cmdInvite(a);
    case "people":
      return cmdPeople(a);
    case "role":
      return cmdRole(a);
    case "revoke":
      return cmdRevoke(a);
    case "transfer":
      return cmdTransfer(a);
    case "diff":
      return cmdDiff(a);
    case "convert":
      return cmdConvert(a);
    case "export":
      return cmdExport(a);
    case "apply":
      return cmdApply(a);
    case "compile":
      return cmdCompile(a);
    case "skill":
      return cmdSkill(a);
    case "config":
      return cmdConfig(a);
    case "context":
      return cmdContext(a);
    case "ui":
      return cmdUi(a);
    case "hint":
      return cmdHint(a);
    case "ask":
      return cmdAsk(a);
    case "ext":
      return cmdExt(a);
    default:
      return cmdOpen(a);
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
