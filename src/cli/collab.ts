/**
 * Working with others on a document: sharing it, invitations and roles (the host's side),
 * edits aimed at a passage, a section or a thread, and what happened since an agent last
 * looked. With REDLINE_URL and REDLINE_TOKEN set, the aimed edits and `events` work on a
 * document shared from another machine.
 */
import { setTimeout as sleep } from "node:timers/promises";
import path from "node:path";
import { aimEdit, isRole, parse, threadsOf, type Aim, type Role } from "../core/index.js";
import {
  createInvite,
  guestBase,
  HOST,
  ownerName,
  readEvents,
  readListen,
  readShare,
  revokeInvite,
  setRole,
  stopShare,
  transferOwner,
  type LoggedEvent,
  type Share,
} from "../server/collab.js";
import { readGlobal } from "../server/ui.js";
import { fail, flag, type Args } from "./args.js";
import { callRemote, liveServer, load, postLive, remote, save } from "./live.js";
import { actor, ago } from "./ui.js";

const quote = (s: string, n = 60) => {
  const one = s.replace(/\s+/g, " ").trim();
  return `"${one.length > n ? `${one.slice(0, n - 1)}…` : one}"`;
};

// ---------------------------------------------------------------- sharing (the host)

function fileArg(a: Args, usage: string): string {
  const f = a.pos[1] ?? fail(usage);
  return path.resolve(f);
}

async function shared(file: string, manage = true): Promise<Share> {
  const s = await readShare(file);
  if (!s) fail(`${path.basename(file)} is not shared: \`redline share ${path.basename(file)}\` first`);
  if (manage && s.owner !== HOST) fail(`@${ownerName(s)} owns this document now: they manage who is in it (\`redline transfer FILE ${s.host}\` takes it back)`);
  return s;
}

export async function cmdShare(a: Args) {
  const file = fileArg(a, "redline share FILE [--name NAME] [--host ADDRESS] [--port N] [--url URL]");
  const live = await liveServer();
  if (!live) fail("sharing needs redline running: `redline FILE` first");
  const name = flag(a, "name") ?? String((await readGlobal()).values.author ?? "human");
  const r = await postLive<{ url: string; owner: string }>(live, "/api/collab/share", {
    path: file,
    as: name,
    ...(flag(a, "host") ? { host: flag(a, "host") } : {}),
    ...(flag(a, "port") ? { port: Number(flag(a, "port")) } : {}),
    ...(flag(a, "url") !== undefined ? { url: flag(a, "url") } : {}),
  });
  console.log(`sharing ${path.basename(file)} at ${r.url}; invite with \`redline invite FILE NAME --role comment\``);
  if (r.url.startsWith("http:")) console.log("guests connect over plain HTTP: share on a network you trust, or put HTTPS in front (--url)");
}

export async function cmdUnshare(a: Args) {
  const file = fileArg(a, "redline unshare FILE");
  const s = await stopShare(file);
  console.log(s ? `stopped sharing ${path.basename(file)}; every invitation ended` : "it was not shared");
}

export async function cmdInvite(a: Args) {
  const file = fileArg(a, "redline invite FILE NAME [--role view|comment|suggest|edit] [--agent] [--expires 7d]");
  const name = a.pos[2] ?? fail("give the name they sign with: redline invite FILE NAME");
  const s = await shared(file);
  const kind = a.flags.agent ? "agent" : "person";
  const role = (flag(a, "role") ?? (kind === "agent" ? "suggest" : "comment")) as Role;
  if (!isRole(role)) fail("--role is view, comment, suggest or edit");
  const r = await createInvite(file, { name, role, kind, expires: flag(a, "expires"), by: s.host }).catch((e: Error) => fail(e.message));
  const listen = await readListen();
  const base = listen ? guestBase(listen) : null;
  if (!base) fail("redline is not listening for guests: `redline share FILE` again");
  const until = r.invite.expiresAt ? `until ${r.invite.expiresAt.slice(0, 16).replace("T", " ")}` : "no end";
  if (a.flags.json) return console.log(JSON.stringify({ ...r.invite, url: base, token: r.token, ...(kind === "person" ? { link: `${base}/#join=${r.token}` } : {}) }, null, 2));
  if (kind === "person") {
    console.log(`@${name} can ${role} (${until}). Send them this link; it works once per browser and only for this document:`);
    console.log(`  ${base}/#join=${r.token}`);
  } else {
    console.log(`agent @${name} can ${role} (${until}). Give the agent these; it runs redline commands with them set:`);
    console.log(`  REDLINE_URL=${base}`);
    console.log(`  REDLINE_TOKEN=${r.token}`);
  }
}

export async function cmdPeople(a: Args) {
  const rm = remote();
  if (rm) {
    const c = await callRemote<{ owner: string; people: { name: string; kind: string; role: string; owner: boolean }[]; me: { name: string; role: string } }>(rm, "GET", "/api/collab");
    if (a.flags.json) return console.log(JSON.stringify(c, null, 2));
    console.log(`owner @${c.owner}; you are @${c.me.name} (${c.me.role})`);
    for (const p of c.people) console.log(`  @${p.name}  ${p.role}${p.kind === "agent" ? "  agent" : ""}${p.owner ? "  owner" : ""}`);
    return;
  }
  const file = fileArg(a, "redline people FILE");
  const s = await shared(file, false);
  const listen = await readListen();
  if (a.flags.json) return console.log(JSON.stringify({ host: s.host, owner: ownerName(s), url: listen ? guestBase(listen) : null, people: s.invites.map(({ tokenHash: _t, ...i }) => i) }, null, 2));
  console.log(`${path.basename(file)}: shared by @${s.host}, owner @${ownerName(s)}${listen ? `, at ${guestBase(listen)}` : ""}`);
  if (!s.invites.length) console.log("  nobody invited yet");
  for (const i of s.invites) {
    const end = i.expiresAt ? (Date.parse(i.expiresAt) <= Date.now() ? "expired" : `until ${i.expiresAt.slice(0, 10)}`) : "no end";
    console.log(`  @${i.name.padEnd(14)} ${i.role.padEnd(8)} ${i.kind === "agent" ? "agent " : ""}${s.owner === i.id ? "owner " : ""}${end}${i.lastSeen ? `, seen ${ago(i.lastSeen)}` : ", not joined"}`);
  }
}

export async function cmdRole(a: Args) {
  const file = fileArg(a, "redline role FILE NAME view|comment|suggest|edit");
  const [name, role] = [a.pos[2], a.pos[3]];
  if (!name || !isRole(role)) fail("redline role FILE NAME view|comment|suggest|edit");
  await shared(file);
  const i = await setRole(file, name, role).catch((e: Error) => fail(e.message));
  console.log(`@${i.name} can ${i.role} now`);
}

export async function cmdRevoke(a: Args) {
  const file = fileArg(a, "redline revoke FILE NAME");
  const name = a.pos[2] ?? fail("redline revoke FILE NAME");
  await shared(file);
  const i = await revokeInvite(file, name).catch((e: Error) => fail(e.message));
  console.log(`@${i.name} is out: their link stopped working`);
}

export async function cmdTransfer(a: Args) {
  const file = fileArg(a, "redline transfer FILE NAME");
  const name = a.pos[2] ?? fail("redline transfer FILE NAME (your own name takes it back)");
  const s = await shared(file, false);
  // the host may always take their file back; giving it away is the owner's call
  if (s.owner !== HOST && name !== s.host && name !== HOST) fail(`@${ownerName(s)} owns this document: only they hand it on`);
  const r = await transferOwner(file, name).catch((e: Error) => fail(e.message));
  console.log(`@${r.name} owns ${path.basename(file)} now`);
}

// ---------------------------------------------------------------- aimed edits

async function aimed(a: Args, aim: Aim, done: (section: string | null) => string) {
  const d = await load(a.pos[1]);
  const by = actor(a);
  const r = aimEdit(d.text, aim, by, d.lang);
  if (!r.ok) {
    if (a.flags.json) {
      console.log(JSON.stringify(r, null, 2));
      process.exit(1);
    }
    const more: string[] = [];
    if (r.nearest) more.push(`closest now${r.nearest.section ? ` (in ${r.nearest.section})` : ""}: ${quote(r.nearest.text, 200)}`);
    if (r.threads) {
      more.push(r.threads.length ? "open threads:" : "no open threads");
      for (const t of r.threads.slice(0, 20)) more.push(`  ${t.ref}  ${t.kind} ${quote(t.quote, 40)}${t.first ? ` @${t.first.author ?? "?"}: ${quote(t.first.text, 50)}` : ""}`);
    }
    fail([r.error, ...more].join("\n  "));
  }
  const s = await save(d, r.text, { by, section: r.section });
  console.log(done(r.section) + (s.merged ? " (merged with changes made meanwhile)" : ""));
}

/** `redline suggest FILE --quote TEXT [--section S] --with TEXT [--note N]` */
export async function cmdSuggestAt(a: Args) {
  const w = flag(a, "with");
  if (w === undefined) fail('give the new wording: --with "TEXT" (--with "" deletes the quote)');
  const q = flag(a, "quote");
  await aimed(a, { kind: "suggest", quote: q, section: flag(a, "section"), with: w, note: flag(a, "note") }, (sec) => (q ? `suggested at ${quote(q, 40)}${sec ? ` in ${sec}` : ""}` : `suggested at the end of ${sec}`));
}

/** `redline comment FILE --quote TEXT [--section S] TEXT` */
export async function cmdComment(a: Args) {
  const q = flag(a, "quote") ?? fail('redline comment FILE --quote "PASSAGE" TEXT');
  const text = a.pos.slice(2).join(" ");
  if (!text.trim()) fail("the comment text is required");
  await aimed(a, { kind: "comment", quote: q, section: flag(a, "section"), text }, (sec) => `commented on ${quote(q, 40)}${sec ? ` in ${sec}` : ""}`);
}

/** `redline reply FILE REF TEXT`: REF from `redline list` (a ref, or #id) */
export async function cmdReply(a: Args) {
  const to = a.pos[2] ?? fail("redline reply FILE REF TEXT (REF from `redline list`)");
  const text = a.pos.slice(3).join(" ");
  if (!text.trim()) fail("reply text is required");
  if (!flag(a, "as") && !process.env.REDLINE_AGENT && !remote()) fail("say who is replying: --as claude");
  await aimed(a, { kind: "reply", to, text }, () => `replied under ${to}`);
}

// ---------------------------------------------------------------- events

export function describeEvent(e: LoggedEvent): string {
  const v = e.event;
  const who = e.by ? `@${e.by}` : "an edit outside redline";
  const whose = v.author ? (v.author === e.by ? "their" : `@${v.author}'s`) : "a";
  switch (v.type) {
    case "suggested":
      return `${v.author ? `@${v.author}` : who} suggested ${v.kind === "insert" ? `adding ${quote(v.newText)}` : v.kind === "delete" ? `deleting ${quote(v.oldText)}` : `${quote(v.oldText, 40)} -> ${quote(v.newText, 40)}`}`;
    case "accepted":
    case "rejected":
      return `${who} ${v.type} ${whose} suggestion ${v.kind === "insert" ? quote(v.newText) : v.kind === "delete" ? `to delete ${quote(v.oldText)}` : `${quote(v.oldText, 40)} -> ${quote(v.newText, 40)}`}`;
    case "withdrawn":
      return `${who} withdrew or changed ${whose} suggestion ${quote(v.newText || v.oldText)}`;
    case "commented":
      return `${v.author ? `@${v.author}` : who} commented on ${quote(v.quote, 40)}: ${quote(v.text, 80)}`;
    case "resolved":
      return `${who} resolved ${whose} comment on ${quote(v.quote, 40)}`;
    case "replied":
      return `${v.author ? `@${v.author}` : who} replied${v.thread ? ` to @${v.thread}` : ""}: ${quote(v.text, 100)}`;
  }
}

/** `redline events FILE [--since N] [--wait SECONDS] [--json]` */
export async function cmdEvents(a: Args) {
  const since = Number(flag(a, "since") ?? 0) || 0;
  const wait = Math.min(600, Math.max(0, Number(flag(a, "wait") ?? 0) || 0));
  const rm = remote();
  let events: LoggedEvent[] = [];
  if (rm) {
    const until = Date.now() + wait * 1000;
    do {
      const step = Math.min(60, Math.max(0, Math.ceil((until - Date.now()) / 1000)));
      events = (await callRemote<{ events: LoggedEvent[] }>(rm, "GET", `/api/collab/events?since=${since}&wait=${step}`)).events;
    } while (!events.length && Date.now() < until);
  } else {
    const file = fileArg(a, "redline events FILE [--since N] [--wait SECONDS]");
    const until = Date.now() + wait * 1000;
    for (;;) {
      events = await readEvents(file, since);
      if (events.length || Date.now() >= until) break;
      await sleep(500);
    }
  }
  const last = events.at(-1)?.seq ?? since;
  if (a.flags.json) return console.log(JSON.stringify({ events, last }, null, 2));
  if (!events.length) console.log(since ? `nothing new since ${since}` : "nothing yet");
  for (const e of events) console.log(`${String(e.seq).padStart(4)}  ${ago(e.at).padEnd(10)} ${describeEvent(e)}  [${e.event.ref}]`);
  console.log(`next: redline events FILE --since ${last}`);
}

/** The refs `redline list` prints, by change id. */
export function refsOf(text: string, lang: Parameters<typeof parse>[1]): string[] {
  return threadsOf(parse(text, lang)).map((t) => t.ref);
}
