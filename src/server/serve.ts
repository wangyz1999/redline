/**
 * The standalone server behind `redline`: the built page from `dist/` plus the file API,
 * on 127.0.0.1 only.
 */
import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApi } from "./api.js";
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

export function serve({ port, initial }: ServeOptions): Promise<Server> {
  const api = createApi({ initial });
  const server = createServer(async (req, res) => {
    if (req.url?.startsWith("/api/")) return api(req, res);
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
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      // the CLI finds the page through this (redline ui run, redline ui)
      void writeServerInfo(port).catch(() => undefined);
      resolve(server);
    });
  });
}
