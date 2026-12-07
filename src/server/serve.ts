/**
 * The standalone server behind `redline`: the built page from `dist/` plus the file API,
 * on 127.0.0.1 only.
 *
 * While a file is shared, a second port (the guest port) serves the same page to people
 * with an invitation, on one private network address (found on its own, or given with
 * `redline share --host`), never on every interface. It answers only requests that carry
 * an invitation, for the one file it names, and closes when nothing is shared any more.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApi } from "./api.js";
import { listShares, readListen, writeListen, type Listen } from "./collab.js";
import { writeServerInfo } from "./ui.js";

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

export interface ServeOptions {
  port: number;
  initial?: string | null;
}

/** Private IPv4 ranges: home and office networks, and the 100.64/10 range tailnets use. */
export function isPrivateV4(ip: string): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a === 127;
}

/** This machine's address on the local network, if it has one. */
function lanAddress(): string | null {
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) if (i.family === "IPv4" && !i.internal && isPrivateV4(i.address)) return i.address;
  }
  return null;
}

export interface GuestOptions {
  host?: string | null;
  port?: number | null;
  url?: string | null;
}

async function page(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://localhost");
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    let file = path.resolve(DIST, rel || "index.html");
    if (!file.startsWith(DIST)) file = path.join(DIST, "index.html");
    let body: Buffer;
    try {
      body = await readFile(file);
    } catch {
      rel = "index.html"; // the page routes itself
      file = path.join(DIST, rel);
      try {
        body = await readFile(file);
      } catch {
        res.writeHead(500, { "content-type": "text/plain" });
        return res.end("redline: the page is not built; run `npm run build` in the redline folder.");
      }
    }
    const hashed = /\/assets\//.test(file.replace(/\\/g, "/"));
    res.writeHead(200, {
      "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
      "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-store",
    });
    res.end(body);
}

const listen = (server: Server, port: number, host: string) =>
  new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

export async function serve({ port, initial }: ServeOptions): Promise<Server> {
  let guests: { server: Server; at: Listen } | null = null;
  let starting: Promise<Listen> | null = null;

  const startGuests = async (o: GuestOptions = {}): Promise<Listen> => {
    if (guests && !o.host && !o.port) {
      if (o.url !== undefined && o.url !== guests.at.url) {
        guests.at = { ...guests.at, url: o.url || null };
        await writeListen(guests.at);
      }
      return guests.at;
    }
    if (guests) await stopGuests();
    if (starting) return starting;
    starting = (async () => {
      const host = o.host || lanAddress();
      if (!host) throw new Error("no private network address found: give one with `redline share FILE --host ADDRESS`");
      if (host === "0.0.0.0" || host === "::" || host === "[::]") throw new Error("the guest port listens on one address, not on every interface");
      const server = createServer((req, res) => {
        void api.guest(req, res, guests!.at, () => void page(req, res));
      });
      let p = o.port || port + 1;
      for (let tries = 0; ; tries++) {
        try {
          await listen(server, p, host);
          break;
        } catch (err: any) {
          if (err?.code !== "EADDRINUSE" || o.port || tries > 20) throw err;
          p++;
        }
      }
      const at: Listen = { host, port: p, url: o.url || null };
      guests = { server, at };
      await writeListen(at);
      return at;
    })().finally(() => {
      starting = null;
    });
    return starting;
  };

  const stopGuests = async () => {
    const g = guests;
    guests = null;
    if (!g) return;
    g.server.closeAllConnections();
    await new Promise<void>((resolve) => g.server.close(() => resolve()));
  };

  const api = createApi({ initial, startGuests, stopGuests });
  const server = createServer((req, res) => {
    if (req.url?.startsWith("/api/")) return api(req, res);
    void page(req, res);
  });
  await listen(server, port, "127.0.0.1");
  // the CLI finds the page through this (redline ui run, redline ui)
  void writeServerInfo(port).catch(() => undefined);
  // files shared before a restart are reachable again, where they were
  if ((await listShares()).length) {
    const last = await readListen();
    await startGuests(last ? { host: last.host, port: last.port, url: last.url } : {}).catch((err: Error) => {
      console.error(`redline: shared files are not reachable: ${err.message}`);
    });
  }
  server.on("close", () => void stopGuests());
  return server;
}
