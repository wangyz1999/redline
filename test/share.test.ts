/**
 * Sharing end to end through the real server on 127.0.0.1 with a temporary REDLINE_HOME:
 * invitations, what each role may write, ownership, tokens that stopped working, and the
 * guest port's host and origin checks. Synthetic files only.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const home = mkdtempSync(path.join(tmpdir(), "redline-share-"));
process.env.REDLINE_HOME = home;
const doc = path.join(home, "paper.md");
const other = path.join(home, "private.md");
const elsewhere = path.join(mkdtempSync(path.join(tmpdir(), "redline-else-")), "x.png");
const TEXT = "<!-- redline: limit=300 -->\n# Intro\n\nGlaciers move slowly across the valley.\n\n# Results\n\nSpeeds doubled since 2010.\n";

const PORT = 41000 + Math.floor(Math.random() * 2000);
const GUEST = PORT + 3000;
let server: Server;

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: any;
}

function call(port: number, method: string, route: string, o: { body?: unknown; headers?: Record<string, string>; host?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const data = o.body === undefined ? undefined : JSON.stringify(o.body);
    const r = request(
      { host: "127.0.0.1", port, method, path: route, headers: { host: o.host ?? `127.0.0.1:${port}`, ...(data ? { "content-type": "application/json" } : {}), ...o.headers } },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          let body: any = raw;
          try {
            body = JSON.parse(raw);
          } catch {
            // not JSON
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
        });
      },
    );
    r.on("error", reject);
    if (data) r.write(data);
    r.end();
  });
}

const host = (method: string, route: string, body?: unknown) => call(PORT, method, route, { body });
const as = (token: string) => (method: string, route: string, body?: unknown, headers: Record<string, string> = {}) =>
  call(GUEST, method, route, { body, headers: { authorization: `Bearer ${token}`, ...headers } });

const tokens: Record<string, string> = {};
const invite = async (name: string, role: string, extra: Record<string, unknown> = {}) => {
  const r = await host("POST", "/api/collab/invite", { path: doc, name, role, ...extra });
  expect(r.status).toBe(200);
  tokens[name] = r.body.token;
  return r.body;
};
const read = async (who: ReturnType<typeof as>) => (await who("GET", "/api/doc")).body as { text: string; version: string };
const put = (who: ReturnType<typeof as>, text: string, baseVersion: string) => who("PUT", "/api/doc", { text, baseVersion });

beforeAll(async () => {
  writeFileSync(doc, TEXT);
  writeFileSync(other, "secret\n");
  writeFileSync(path.join(home, "fig.png"), "png");
  writeFileSync(elsewhere, "png");
  const { serve } = await import("../src/server/serve.js");
  server = await serve({ port: PORT });
  const r = await host("POST", "/api/collab/share", { path: doc, as: "hana", host: "127.0.0.1", port: GUEST });
  expect(r.status).toBe(200);
  expect(r.body.url).toBe(`http://127.0.0.1:${GUEST}`);
  await invite("alice", "comment");
  await invite("bob", "suggest");
  await invite("carol", "view");
  await invite("claude", "suggest", { kind: "agent" });
});

afterAll(() => {
  server?.closeAllConnections();
  server?.close();
});

describe("the guest port", () => {
  it("needs an invitation, and opens only the shared file", async () => {
    expect((await call(GUEST, "GET", "/api/doc")).status).toBe(401);
    expect((await as("x".repeat(43))("GET", "/api/doc")).status).toBe(401);
    const alice = as(tokens.alice);
    const d = await read(alice);
    expect(d.text).toBe(TEXT);
    expect((await alice("GET", `/api/doc?path=${encodeURIComponent(other)}`)).status).toBe(403);
    expect((await alice("GET", "/api/recent")).status).toBe(403);
    expect((await alice("GET", `/api/history?path=${encodeURIComponent(doc)}`)).status).toBe(403);
    expect((await alice("POST", "/api/collab/share", { path: doc })).status).toBe(403);
    const s = await alice("GET", "/api/session");
    expect(s.body).toMatchObject({ initial: doc, home: null, guest: { name: "alice", role: "comment", owner: false } });
    // images next to the document, none from elsewhere on the machine
    const inside = await alice("GET", `/api/asset?doc=${encodeURIComponent(doc)}&ref=fig.png`);
    expect(inside.status).toBe(200);
    const outside = await alice("GET", `/api/asset?doc=${encodeURIComponent(doc)}&ref=${encodeURIComponent(elsewhere)}`);
    expect(outside.status).toBe(404);
    expect((await alice("GET", `/api/asset?doc=${encodeURIComponent(doc)}&ref=../${path.basename(path.dirname(elsewhere))}/x.png`)).status).toBe(404);
  });

  it("refuses other hosts and other sites, and sets no-sniff and framing headers", async () => {
    const t = tokens.alice;
    expect((await call(GUEST, "GET", "/api/doc", { host: "evil.example", headers: { authorization: `Bearer ${t}` } })).status).toBe(403);
    const cross = await call(GUEST, "GET", "/api/doc", { headers: { authorization: `Bearer ${t}`, origin: "http://evil.example" } });
    expect(cross.status).toBe(403);
    const ok = await call(GUEST, "GET", "/api/doc", { headers: { authorization: `Bearer ${t}`, origin: `http://127.0.0.1:${GUEST}` } });
    expect(ok.status).toBe(200);
    expect(ok.headers["x-content-type-options"]).toBe("nosniff");
    expect(ok.headers["x-frame-options"]).toBe("DENY");
    // the host's port still answers only to localhost
    expect((await call(PORT, "GET", "/api/session", { host: `192.168.1.9:${PORT}` })).status).toBe(403);
  });

  it("joins with a link: an HttpOnly, SameSite=Strict cookie", async () => {
    const r = await call(GUEST, "POST", "/api/join", { body: { token: tokens.carol } });
    expect(r.status).toBe(200);
    const cookie = String(r.headers["set-cookie"]);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    const jar = cookie.split(";")[0];
    expect((await call(GUEST, "GET", "/api/doc", { headers: { cookie: jar } })).status).toBe(200);
    expect((await call(GUEST, "POST", "/api/join", { body: { token: "nope".repeat(10) } })).status).toBe(401);
  });
});

describe("roles", () => {
  it("lets a viewer read and change nothing", async () => {
    const carol = as(tokens.carol);
    const d = await read(carol);
    const r = await put(carol, d.text.replace("Glaciers", "{==Glaciers==}{>>@carol: hm<<}"), d.version);
    expect(r.status).toBe(403);
  });

  it("lets a commenter comment as themselves, and nothing else", async () => {
    const alice = as(tokens.alice);
    let d = await read(alice);
    expect((await put(alice, d.text.replace("Glaciers", "{==Glaciers==}{>>@bob: hm<<}"), d.version)).status).toBe(403);
    expect((await put(alice, d.text.replace("slowly", "{~~slowly~>fast~~}{>>@alice:<<}"), d.version)).status).toBe(403);
    expect((await put(alice, d.text.replace("slowly", "fast"), d.version)).status).toBe(403);
    expect((await put(alice, d.text.replace("Glaciers", "{==Glaciers==}{>>@alice: Which ones?<<}"), d.version)).status).toBe(200);
    d = await read(alice);
    expect(d.text).toContain("@alice: Which ones?");
  });

  it("lets a suggester suggest but not decide, and merges a save from an older version", async () => {
    const bob = as(tokens.bob);
    const before = await read(bob);
    // the host edits elsewhere meanwhile
    const h = (await host("GET", `/api/doc?path=${encodeURIComponent(doc)}`)).body;
    expect((await host("PUT", `/api/doc?path=${encodeURIComponent(doc)}`, { text: h.text.replace("since 2010", "since 2011"), baseVersion: h.version, by: "hana" })).status).toBe(200);
    const mine = before.text.replace("across the valley", "{~~across the valley~>down the valley~~}{>>@bob: direction<<}");
    const r = await put(bob, mine, before.version);
    expect(r.status).toBe(200);
    expect(r.body.merged).toBe(true);
    const now = await read(bob);
    expect(now.text).toContain("since 2011");
    expect(now.text).toContain("{~~across the valley~>down the valley~~}");
    // bob cannot accept his own or anyone's suggestion
    expect((await put(bob, now.text.replace("{~~across the valley~>down the valley~~}{>>@bob: direction<<}", "down the valley"), now.version)).status).toBe(403);
  });

  it("lets an editor decide; only the owner changes the settings line", async () => {
    expect((await host("POST", "/api/collab/role", { path: doc, name: "bob", role: "edit" })).status).toBe(200);
    const bob = as(tokens.bob);
    let d = await read(bob);
    expect((await put(bob, d.text.replace("limit=300", "limit=900"), d.version)).status).toBe(403);
    const accepted = d.text.replace("{~~across the valley~>down the valley~~}{>>@bob: direction<<}", "down the valley");
    expect((await put(bob, accepted, d.version)).status).toBe(200);
    d = await read(bob);
    expect(d.text).toContain("down the valley");
  });
});

describe("ownership", () => {
  it("lets only the owner manage invitations; the host can always take it back", async () => {
    const alice = as(tokens.alice);
    expect((await alice("POST", "/api/collab/invite", { path: doc, name: "dan", role: "view" })).status).toBe(403);
    expect((await host("POST", "/api/collab/transfer", { path: doc, to: "alice" })).status).toBe(200);
    // alice owns it: she gets edit and manages people; the host no longer does
    const s = await alice("GET", "/api/session");
    expect(s.body.guest).toMatchObject({ role: "edit", owner: true });
    expect((await alice("POST", "/api/collab/invite", { path: doc, name: "dan", role: "view" })).status).toBe(200);
    expect((await host("POST", "/api/collab/invite", { path: doc, name: "erin", role: "view" })).status).toBe(403);
    // the owner may change the settings line
    const d = await read(alice);
    expect((await put(alice, d.text.replace("limit=300", "limit=400"), d.version)).status).toBe(200);
    expect((await host("POST", "/api/collab/transfer", { path: doc, to: "hana" })).status).toBe(200);
    expect((await alice("POST", "/api/collab/invite", { path: doc, name: "erin", role: "view" })).status).toBe(403);
  });
});

describe("what happened, and who wrote it", () => {
  it("logs events with who did them, and keeps authorship after acceptance", async () => {
    const claude = as(tokens.claude);
    const ev = (await claude("GET", "/api/collab/events?since=0")).body;
    const types = ev.events.map((e: any) => `${e.by}:${e.event.type}`);
    expect(types).toContain("alice:commented");
    expect(types).toContain("bob:suggested");
    expect(types).toContain("bob:accepted");
    const authors = (await claude("GET", "/api/authors")).body;
    const d = await read(claude);
    const span = authors.spans.find((s: any) => d.text.slice(s.from, s.to).includes("down"));
    expect(span).toMatchObject({ by: "bob", approvedBy: "bob" });
    const outside = authors.spans.find((s: any) => d.text.slice(s.from, s.to).includes("2011"));
    expect(outside.by).toBe("hana");
  });

  it("wakes a waiting agent when something happens", async () => {
    const claude = as(tokens.claude);
    const last = (await claude("GET", "/api/collab/events?since=0")).body.last;
    const waiting = claude("GET", `/api/collab/events?since=${last}&wait=10`);
    await new Promise((r) => setTimeout(r, 200));
    const d = await read(claude);
    expect((await put(claude, d.text.replace("Speeds", "{==Speeds==}{>>@claude: Which glacier?<<}"), d.version)).status).toBe(200);
    const got = (await waiting).body;
    expect(got.events.map((e: any) => e.event.type)).toEqual(["commented"]);
    expect(got.events[0].by).toBe("claude");
  });

  it("tells the other pages who saved a change, and nobody for an edit outside redline", async () => {
    // the host's page listens to the file
    const docs: any[] = [];
    let seen: (() => void) | null = null;
    const req = request({ host: "127.0.0.1", port: PORT, path: `/api/events?path=${encodeURIComponent(doc)}&client=hostpage`, headers: { host: `127.0.0.1:${PORT}` } }, (res) => {
      let buf = "";
      res.on("data", (c) => {
        buf += c;
        let at: number;
        while ((at = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, at);
          buf = buf.slice(at + 2);
          if (!block.startsWith("event: doc\n")) continue;
          docs.push(JSON.parse(block.slice(block.indexOf("data: ") + 6)));
          seen?.();
        }
      });
    });
    req.end();
    const next = (n: number) =>
      new Promise<any>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`no doc event ${n}`)), 5000);
        const check = () => {
          if (docs.length < n) return;
          clearTimeout(t);
          seen = null;
          resolve(docs[n - 1]);
        };
        seen = check;
        check();
      });
    try {
      expect((await next(1)).by).toBeUndefined(); // the text at connect: nobody to name
      const bob = as(tokens.bob);
      const d = await read(bob);
      expect((await put(bob, d.text.replace("move slowly", "move very slowly"), d.version)).status).toBe(200);
      expect(await next(2)).toMatchObject({ by: "bob" });
      // an agent's save says so
      const h = (await host("GET", `/api/doc?path=${encodeURIComponent(doc)}`)).body;
      expect((await host("PUT", `/api/doc?path=${encodeURIComponent(doc)}`, { text: h.text.replace("very slowly", "slowly"), baseVersion: h.version, by: "codex", agent: true })).status).toBe(200);
      expect(await next(3)).toMatchObject({ by: "codex", agent: true });
      // written straight to the file: an edit outside redline
      const now = (await host("GET", `/api/doc?path=${encodeURIComponent(doc)}`)).body.text as string;
      writeFileSync(doc, now.replace("move slowly", "move slowly and steadily"));
      const outside = await next(4);
      expect(outside.by).toBeNull();
      expect(outside.text).toContain("slowly and steadily");
    } finally {
      req.destroy();
    }
  });
});

describe("personal views", () => {
  it("keeps a guest's session settings to themselves", async () => {
    const alice = as(tokens.alice);
    const r = await alice("PATCH", "/api/ui", { scope: "session", set: { theme: "dark" }, by: "user" });
    expect(r.status).toBe(200);
    expect((await alice("GET", "/api/ui")).body.settings.theme).toBe("dark");
    const hostUi = (await host("GET", `/api/ui?path=${encodeURIComponent(doc)}`)).body;
    expect(hostUi.settings.theme).not.toBe("dark");
    // a guest's name is their invitation's
    await alice("PATCH", "/api/ui", { scope: "global", set: { author: "mallory" }, by: "user" });
    expect((await alice("GET", "/api/ui")).body.settings.author).not.toBe("mallory");
  });
});

describe("where people are", () => {
  it("moves a page's caret with its save, and only the saver's own page", async () => {
    const bob = as(tokens.bob);
    const where = async (id: string) => ((await bob("GET", `/api/collab?path=${encodeURIComponent(doc)}`)).body.presence as any[]).find((p) => p.id === id);
    let d = await read(bob);
    expect((await bob("POST", "/api/presence", { path: doc, client: "bob-page-1", from: 0, to: 0, version: d.version })).status).toBe(200);
    expect((await host("POST", "/api/presence", { path: doc, client: "hana-page-1", from: 0, to: 0, version: d.version })).status).toBe(200);
    const text = d.text.replace("Speeds", "{==Speeds==}{>>@bob: Measured how?<<}");
    const at = text.indexOf("how?") + 4;
    const r = await bob("PUT", "/api/doc", { text, baseVersion: d.version, client: "bob-page-1", caret: { from: at, to: at } });
    expect(r.status).toBe(200);
    expect(await where("bob-page-1")).toMatchObject({ from: at, to: at, version: r.body.version });
    // a guest cannot move someone else's caret
    d = await read(bob);
    const again = await bob("PUT", "/api/doc", { text: d.text.replace("Measured how?", "Measured how, and where?"), baseVersion: d.version, client: "hana-page-1", caret: { from: 3, to: 3 } });
    expect(again.status).toBe(200);
    expect(await where("hana-page-1")).toMatchObject({ from: 0, to: 0 });
  });
});

describe("invitations that stopped working", () => {
  it("refuses expired and revoked tokens, and closes the port when sharing stops", async () => {
    const short = await invite("frank", "view", { expires: "0m" });
    expect(short.invite.expiresAt).toBeTruthy();
    expect((await as(tokens.frank)("GET", "/api/doc")).status).toBe(401);
    // carol has the document open: revoking her ends her stream, and the server carries on
    const ended = new Promise<void>((resolve) => {
      request({ host: "127.0.0.1", port: GUEST, path: "/api/events?client=carolpage", headers: { host: `127.0.0.1:${GUEST}`, authorization: `Bearer ${tokens.carol}` } }, (res) => {
        res.on("data", () => undefined);
        res.on("end", () => resolve());
      }).end();
    });
    await new Promise((r) => setTimeout(r, 200));
    expect((await host("POST", "/api/collab/revoke", { path: doc, name: "carol" })).status).toBe(200);
    await ended;
    expect((await as(tokens.carol)("GET", "/api/doc")).status).toBe(401);
    expect((await host("GET", "/api/session")).status).toBe(200);
    expect((await host("POST", "/api/collab/stop", { path: doc })).status).toBe(200);
    // nothing is shared: the guest port is gone
    await expect(as(tokens.alice)("GET", "/api/doc")).rejects.toThrow(/ECONNREFUSED/);
  });
});
