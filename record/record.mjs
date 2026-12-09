#!/usr/bin/env node
// Records the landing page's seven plates from the real app and encodes them.
//
//   npm run record [-- --app PATH] [--only N[,N]] [--jobs N] [--frames-only] [--seed N] [--work DIR]
//
// --app     the built redline checkout (default: the checkout this site sits in, `..`)
// --only    record these plates only (media.json keeps the others' entries)
// --frames-only   capture PNG frames, skip encoding
// --jobs    takes recorded side by side (default: half the CPUs, at most 3)
// --work    where frames and REDLINE_HOMEs go (default: $TMPDIR/redline-record)
//
// Each plate: a fresh REDLINE_HOME seeded through `redline ui set --as user`, the server on
// its own port (4810 + N), and a deterministic stepped capture (lib/stage.mjs). Output goes to
// public/media/ with media.json (durations, sizes, files, alt text).
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "./lib/stage.mjs";
import { encodePlate, ffmpegCaps, probe } from "./lib/encode.mjs";
import { cliPath } from "./lib/app.mjs";
import clip1 from "./clips/1-first-pass.mjs";
import clip2 from "./clips/2-the-last-word.mjs";
import clip3 from "./clips/3-the-margin.mjs";
import clip4 from "./clips/4-within-the-limit.mjs";
import clip5 from "./clips/5-as-it-prints.mjs";
import clip6 from "./clips/6-larger-type.mjs";
import clip7 from "./clips/7-four-hands.mjs";

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLIPS = [clip1, clip2, clip3, clip4, clip5, clip6, clip7];

function args(argv) {
  const out = { app: "..", only: null, framesOnly: false, seed: 1, jobs: Math.max(1, Math.min(3, Math.floor((os.availableParallelism?.() ?? os.cpus().length) / 2))), work: path.join(os.tmpdir(), "redline-record") };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => argv[++i] ?? fail(`${a} needs a value`);
    if (a === "--app") out.app = val();
    else if (a === "--only") out.only = val().split(",").map(Number);
    else if (a === "--seed") out.seed = Number(val());
    else if (a === "--jobs") out.jobs = Math.max(1, Number(val()));
    else if (a === "--work") out.work = val();
    else if (a === "--frames-only") out.framesOnly = true;
    else if (a === "-h" || a === "--help") {
      console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 9).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
      process.exit(0);
    } else fail(`unknown argument ${a}`);
  }
  return out;
}
function fail(msg) {
  console.error(`record: ${msg}`);
  process.exit(2);
}

const opt = args(process.argv.slice(2));
const app = path.resolve(site, opt.app);
cliPath(app);
if (!existsSync(path.join(app, "dist/index.html"))) fail(`no built page at ${app}/dist (npm run build in the app)`);
if (!opt.framesOnly) ffmpegCaps();
const media = path.join(site, "public/media");
mkdirSync(media, { recursive: true });
mkdirSync(opt.work, { recursive: true });

const chosen = CLIPS.filter((c) => !opt.only || opt.only.includes(c.n));
// takes that write the same document share a lane (1, 2 and 6: lichen.md; 4, 5 and 7: walls.tex)
const groups = [[1, 2, 6], [3], [4, 5, 7]].map((g) => chosen.filter((c) => g.includes(c.n))).filter((g) => g.length);
const lanes = Array.from({ length: Math.min(opt.jobs, groups.length) }, () => []);
for (const g of groups.sort((a, b) => frames(b) - frames(a))) lanes.sort((a, b) => frames(a) - frames(b))[0].push(...g);
function frames(list) {
  return list.reduce((n, c) => n + c.duration, 0);
}

const t0 = Date.now();
const browser = await launch();
const results = {};
// one encode at a time: x264 and SVT-AV1 use every core on their own
let encoding = Promise.resolve();
const encodes = [];
async function take(clip) {
  const t = Date.now();
  const env = { app, browser, work: opt.work, port: 4810 + clip.n, seed: opt.seed };
  const r = await clip.record(env);
  const expected = Math.round((clip.duration / 1000) * 60);
  if (Math.abs(r.frames - expected) > 1) throw new Error(`plate ${clip.n}: ${r.frames} frames, expected ${expected}`);
  console.log(`plate ${clip.n}: ${r.frames} frames in ${((Date.now() - t) / 1000).toFixed(1)} s`);
  if (opt.framesOnly) return;
  const at = (ms) => Math.min(r.frames - 1, Math.round((ms / 1000) * 60));
  const job = (encoding = encoding.then(async () => {
    const te = Date.now();
    const enc = await encodePlate({ n: clip.n, frames: path.join(opt.work, `clip-${clip.n}`), strip: !!clip.strip, poster: 0, key: at(clip.key), gif: clip.gif }, media);
    const v = probe(path.join(media, enc.files.mp4));
    const m = probe(path.join(media, enc.files.mobile));
    results[clip.n] = {
      plate: clip.n,
      caption: clip.caption,
      alt: clip.alt,
      duration: +(r.frames / 60).toFixed(3),
      width: v.width,
      height: v.height,
      aspect: `${clip.width} / ${clip.height}`,
      fps: 60,
      mobile: { width: m.width, height: m.height, fps: 30 },
      posterTime: 0,
      keyTime: +(at(clip.key) / 60).toFixed(3),
      endStill: clip.endStill / 1000,
      files: enc.files,
      bytes: enc.bytes,
    };
    const kb = Object.entries(enc.bytes).map(([k, b]) => `${k} ${(b / 1024).toFixed(0)} KB`).join(", ");
    console.log(`plate ${clip.n} encoded in ${((Date.now() - te) / 1000).toFixed(1)} s: ${kb}`);
  }));
  encodes.push(job);
}
try {
  await Promise.all(lanes.map(async (lane) => { for (const clip of lane) await take(clip); }));
  await Promise.all(encodes);
} finally {
  await browser.close();
}

if (!opt.framesOnly) {
  const file = path.join(media, "media.json");
  const prev = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { plates: [] };
  const plates = new Map(prev.plates.map((p) => [p.plate, p]));
  for (const [n, p] of Object.entries(results)) plates.set(Number(n), p);
  const list = [...plates.values()].sort((a, b) => a.plate - b.plate);
  // a second source only when it pays: the WebMs stay, all of them, if they save a fifth of the MP4s' bytes
  const webm = list.reduce((n, p) => n + (p.bytes.webm ?? Infinity), 0);
  const mp4 = list.reduce((n, p) => n + p.bytes.mp4, 0);
  if (!(webm < 0.8 * mp4)) {
    for (const p of list) {
      if (p.files.webm) rmSync(path.join(media, p.files.webm), { force: true });
      delete p.files.webm;
      delete p.bytes.webm;
    }
  }
  console.log(list.some((p) => p.files.webm) ? `WebM kept: ${(webm / 1024).toFixed(0)} KB against ${(mp4 / 1024).toFixed(0)} KB of MP4` : "WebM dropped");
  const gif = list.find((p) => p.files.gif);
  const out = {
    note: "Generated by `npm run record` (site/record). Paths are relative to this file.",
    plates: list.map(({ files, bytes, ...p }) => {
      const { gif: _g, ...f } = files;
      const { gif: _b, ...b } = bytes;
      return { ...p, files: f, bytes: b };
    }),
    readme: gif ? { file: gif.files.gif, plate: gif.plate, bytes: gif.bytes.gif } : prev.readme,
  };
  writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
}
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
