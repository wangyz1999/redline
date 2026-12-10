#!/usr/bin/env node
// Records the landing page's plates from the real app and encodes them.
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
// public/media/ with media.json (durations, sizes, files, alt text, chapters).
//
// clips/*.mjs are takes; montages/*.mjs join several takes (their shots) into one plate with
// short crossfades, and name each shot as a chapter. A shot is a clip like any other; one that
// a montage uses is recorded for it and not encoded alone. `--only` takes plate numbers
// (a montage brings its shots) or shot numbers.
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "./lib/stage.mjs";
import { encodePlate, ffmpegCaps, probe } from "./lib/encode.mjs";
import { cliPath } from "./lib/app.mjs";
const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, "..");
/** Every default export in record/<dir>/*.mjs, by number. */
async function modules(dir) {
  const d = path.join(here, dir);
  if (!existsSync(d)) return [];
  const files = readdirSync(d).filter((f) => f.endsWith(".mjs")).sort();
  const list = await Promise.all(files.map(async (f) => ({ f, m: (await import(path.join(d, f))).default })));
  const seen = new Map();
  for (const { f, m } of list) {
    if (!m || typeof m.n !== "number") throw new Error(`${dir}/${f}: no default export with a number n`);
    if (seen.has(m.n)) throw new Error(`${dir}/${f} and ${seen.get(m.n)} share n=${m.n}`);
    seen.set(m.n, f);
  }
  return list.map((x) => x.m);
}
const CLIPS = await modules("clips");
const MONTAGES = await modules("montages");
const byN = new Map(CLIPS.map((c) => [c.n, c]));
for (const m of MONTAGES) {
  if (byN.has(m.n)) throw new Error(`montage ${m.n} shares its number with a clip`);
  for (const s of m.shots) if (!byN.has(s.n)) throw new Error(`montage ${m.n}: no clip ${s.n}`);
}
const SHOTS = new Set(MONTAGES.flatMap((m) => m.shots.map((s) => s.n)));
// takes that write the same document run one after another (the documents live in one place)
const LANES = { 1: "lichen", 7: "walls" };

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

const wanted = (n) => !opt.only || opt.only.includes(n);
const montages = MONTAGES.filter((m) => wanted(m.n));
const need = new Set([...montages.flatMap((m) => m.shots.map((s) => s.n)), ...CLIPS.filter((c) => wanted(c.n)).map((c) => c.n)]);
const chosen = CLIPS.filter((c) => need.has(c.n));
const laneOf = (c) => c.lane ?? LANES[c.n] ?? `clip-${c.n}`;
const groups = [...new Set(chosen.map(laneOf))].map((l) => chosen.filter((c) => laneOf(c) === l));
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
const taken = new Map();
async function take(clip) {
  const t = Date.now();
  const env = { app, browser, work: opt.work, port: 4810 + clip.n, seed: opt.seed };
  const r = await clip.record(env);
  const expected = Math.round((clip.duration / 1000) * 60);
  if (Math.abs(r.frames - expected) > 1) throw new Error(`plate ${clip.n}: ${r.frames} frames, expected ${expected}`);
  console.log(`${SHOTS.has(clip.n) ? "shot" : "plate"} ${clip.n}: ${r.frames} frames in ${((Date.now() - t) / 1000).toFixed(1)} s`);
  taken.set(clip.n, r.frames);
  // a montage's shot is encoded with the montage
  if (opt.framesOnly || SHOTS.has(clip.n)) return;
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
if (!opt.framesOnly) for (const m of montages) await montage(m);

/** A montage's shots, joined with crossfades of `fade` ms, as one plate with chapters. */
async function montage(m) {
  const te = Date.now();
  const fade = m.fade ?? 300;
  const shots = m.shots.map((s) => ({ ...s, clip: byN.get(s.n), frames: taken.get(s.n) }));
  const first = shots[0].clip;
  for (const s of shots) {
    if (s.clip.width !== first.width || s.clip.height !== first.height || !!s.clip.strip !== !!first.strip)
      throw new Error(`montage ${m.n}: shot ${s.n} is ${s.clip.width}x${s.clip.height}${s.clip.strip ? " with a strip" : ""}, shot ${first.n} ${first.width}x${first.height}${first.strip ? " with a strip" : ""}`);
  }
  // where each shot starts in the joined clip: the previous one's fade begins there
  const fadeFrames = Math.round((fade / 1000) * 60);
  let at = 0;
  const starts = shots.map((s, i) => {
    const t = at;
    at += s.frames - (i < shots.length - 1 ? fadeFrames : 0);
    return t;
  });
  const total = at;
  // the key frame: a shot's own key, placed in the montage (the first shot's unless `keyShot`)
  const ks = shots.findIndex((s) => s.n === (m.keyShot ?? shots[0].n));
  const key = Math.min(total - 1, starts[ks] + Math.round((shots[ks].clip.key / 1000) * 60));
  const parts = shots.map((s) => ({ frames: path.join(opt.work, `clip-${s.n}`), strip: !!s.clip.strip, count: s.frames }));
  const enc = await encodePlate({ n: m.n, parts, fade, transition: m.transition, strip: !!first.strip, poster: 0, key, gif: m.gif }, media);
  const v = probe(path.join(media, enc.files.mp4));
  const mob = probe(path.join(media, enc.files.mobile));
  results[m.n] = {
    plate: m.n,
    caption: m.caption,
    alt: m.alt,
    duration: +(total / 60).toFixed(3),
    width: v.width,
    height: v.height,
    aspect: `${first.width} / ${first.height}`,
    fps: 60,
    mobile: { width: mob.width, height: mob.height, fps: 30 },
    posterTime: 0,
    keyTime: +(key / 60).toFixed(3),
    endStill: (shots.at(-1).clip.endStill ?? 0) / 1000,
    // a chapter starts halfway through the fade into it
    chapters: shots.map((s, i) => ({ label: s.label, start: +((i ? starts[i] + fadeFrames / 2 : 0) / 60).toFixed(3) })),
    files: enc.files,
    bytes: enc.bytes,
  };
  const kb = Object.entries(enc.bytes).map(([k, b]) => `${k} ${(b / 1024).toFixed(0)} KB`).join(", ");
  console.log(`montage ${m.n} (${shots.length} shots, ${(total / 60).toFixed(1)} s) encoded in ${((Date.now() - te) / 1000).toFixed(1)} s: ${kb}`);
}

if (!opt.framesOnly) {
  const file = path.join(media, "media.json");
  const prev = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { plates: [] };
  const plates = new Map(prev.plates.map((p) => [p.plate, p]));
  for (const [n, p] of Object.entries(results)) plates.set(Number(n), p);
  // a plate whose clip or montage is gone (or is now only a shot) leaves the page's list
  const live = new Set([...CLIPS.filter((c) => !SHOTS.has(c.n)).map((c) => c.n), ...MONTAGES.map((m) => m.n)]);
  for (const n of plates.keys()) if (!live.has(n)) plates.delete(n);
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
  // README GIFs: one per plate that asks for it; plates recorded before keep theirs
  const gifs = new Map((Array.isArray(prev.readme) ? prev.readme : prev.readme ? [prev.readme] : []).map((g) => [g.plate, g]));
  for (const p of list) if (p.files.gif) gifs.set(p.plate, { file: p.files.gif, plate: p.plate, bytes: p.bytes.gif });
  for (const n of gifs.keys()) if (!plates.has(n)) gifs.delete(n);
  const out = {
    note: "Generated by `npm run record` (site/record). Paths are relative to this file.",
    plates: list.map(({ files, bytes, ...p }) => {
      const { gif: _g, ...f } = files;
      const { gif: _b, ...b } = bytes;
      return { ...p, files: f, bytes: b };
    }),
    readme: [...gifs.values()].sort((a, b) => a.plate - b.plate),
  };
  writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
}
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
