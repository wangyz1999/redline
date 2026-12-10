// Every output through ffmpeg: H.264 (desktop and mobile), AV1 WebM when it pays, WebP
// posters and the README GIF. Frames come in as 2x PNG sequences at 60 fps.
import { spawn, execFileSync } from "node:child_process";
import { statSync, rmSync, existsSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

let caps = null;
/** What this ffmpeg can encode. */
export function ffmpegCaps() {
  if (caps) return caps;
  let out = "";
  try {
    out = execFileSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    throw new Error("ffmpeg is not on PATH");
  }
  const has = (name) => new RegExp(`^\\s*V\\S*\\s+${name}\\s`, "m").test(out);
  caps = { x264: has("libx264"), svtav1: has("libsvtav1"), aom: has("libaom-av1"), webp: has("libwebp"), cwebp: which("cwebp") };
  if (!caps.x264) throw new Error("this ffmpeg has no libx264");
  return caps;
}

function which(bin) {
  try {
    execFileSync("sh", ["-c", `command -v ${bin}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function ffmpeg(args, { log } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${args.join(" ")}\n${err}`))));
  });
}

const size = (f) => statSync(f).size;

/**
 * The input of a clip: its PNG sequences (app, and the terminal strip under it) as one ffmpeg
 * input chain ending in [v0]. A montage (`parts`) joins its shots' sequences, each fading into
 * the next over `fade` ms.
 */
function source(clip) {
  if (!clip.parts) return one(clip.frames, clip.strip, 0, "v0");
  const args = [];
  const chains = [];
  let input = 0;
  clip.parts.forEach((p, i) => {
    const s = one(p.frames, p.strip, input, `p${i}`, ",format=yuv444p,settb=1/60");
    input += p.strip ? 2 : 1;
    args.push(...s.args);
    chains.push(s.chain);
  });
  const fade = (clip.fade ?? 300) / 1000;
  let prev = "p0";
  let offset = 0;
  clip.parts.slice(1).forEach((p, i) => {
    offset += clip.parts[i].count / 60 - fade;
    const out = i === clip.parts.length - 2 ? "v0" : `x${i}`;
    chains.push(fade > 0 ? `[${prev}][p${i + 1}]xfade=transition=${clip.transition ?? "fade"}:duration=${fade}:offset=${offset.toFixed(4)}[${out}]` : `[${prev}][p${i + 1}]concat=n=2:v=1:a=0[${out}]`);
    prev = out;
  });
  if (clip.parts.length === 1) chains.push("[p0]null[v0]");
  return { args, chain: chains.join(";") };
}

function one(frames, strip, first, out, extra = "") {
  const args = ["-framerate", "60", "-i", path.join(frames, "app", "%05d.png")];
  let chain = `[${first}:v]setsar=1${extra}[${out}]`;
  if (strip) {
    args.push("-framerate", "60", "-i", path.join(frames, "strip", "%05d.png"));
    chain = `[${first}:v][${first + 1}:v]vstack=inputs=2,setsar=1${extra}[${out}]`;
  }
  return { args, chain };
}

/**
 * H.264 at `width`, `fps`, CRF `crf`; faststart, no audio. `slower`, not `veryslow`: within 4%
 * of the size at half the time, which keeps a CI rebuild (4 cores) well inside 15 minutes.
 */
async function h264(clip, out, { width, fps, crf, preset = "slower" }) {
  const { args, chain } = source(clip);
  const vf = `${chain};[v0]${fps !== 60 ? `fps=${fps},` : ""}scale=${width}:-2:flags=lanczos,format=yuv420p[v]`;
  await ffmpeg([...args, "-filter_complex", vf, "-map", "[v]", "-c:v", "libx264", "-preset", preset, "-tune", "animation", "-crf", String(crf),
    "-profile:v", "high", "-level", "5.0", "-g", String(fps * 4), "-movflags", "+faststart", "-an", "-r", String(fps), out]);
  return size(out);
}

/** AV1 in WebM through SVT-AV1 (libaom would take minutes a plate: no WebM then). */
async function av1(clip, out, { width, crf }) {
  const { args, chain } = source(clip);
  const vf = `${chain};[v0]scale=${width}:-2:flags=lanczos,format=yuv420p[v]`;
  await ffmpeg([...args, "-filter_complex", vf, "-map", "[v]", "-c:v", "libsvtav1", "-preset", "6", "-crf", String(crf), "-g", "240", "-an", "-r", "60", out]);
  return size(out);
}

/** One frame (by index) as WebP at `width`. */
async function still(clip, index, out, { width, quality = 80 }) {
  const c = ffmpegCaps();
  const { args, chain } = source(clip);
  const pick = `${chain};[v0]select=eq(n\\,${index}),scale=${width}:-2:flags=lanczos[v]`;
  if (c.webp) {
    await ffmpeg([...args, "-filter_complex", pick, "-map", "[v]", "-frames:v", "1", "-c:v", "libwebp", "-quality", String(quality), "-compression_level", "6", "-preset", "picture", out]);
    return size(out);
  }
  // fallback where this ffmpeg lacks libwebp: a PNG through ffmpeg, then cwebp
  if (!c.cwebp) throw new Error("no WebP encoder: ffmpeg lacks libwebp and cwebp is missing");
  const tmp = mkdtempSync(path.join(os.tmpdir(), "rec-still-"));
  const png = path.join(tmp, "f.png");
  await ffmpeg([...args, "-filter_complex", pick, "-map", "[v]", "-frames:v", "1", png]);
  execFileSync("cwebp", ["-quiet", "-q", String(quality), "-m", "6", png, "-o", out]);
  rmSync(tmp, { recursive: true, force: true });
  return size(out);
}

/** The README's GIF: one palette for the clip, 15 fps, rectangles that changed only. */
async function gif(clip, out, { width, fps = 15, colors = 128 }) {
  const { args, chain } = source(clip);
  const vf = `${chain};[v0]fps=${fps},scale=${width}:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=full:reserve_transparent=0[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle[v]`;
  await ffmpeg([...args, "-filter_complex", vf, "-map", "[v]", "-loop", "0", out]);
  return size(out);
}

/**
 * All the files of one plate into `media`. Returns { files, bytes, width, height }.
 * clip: { n, frames (dir), strip (bool), poster (index), key (index), gif: { width, file? } }, or
 * for a montage `parts: [{ frames, strip, count }]`, `fade` (ms; 0 cuts) and `transition` (an
 * ffmpeg xfade transition: fade, fadewhite, wipeleft, ...) in place of `frames`.
 */
export async function encodePlate(clip, media, { webm = true } = {}) {
  const base = `plate-${clip.n}`;
  const f = (name) => path.join(media, name);
  const files = {};
  const bytes = {};
  const job = async (key, name, fn) => {
    bytes[key] = await fn(f(name));
    files[key] = name;
  };
  await Promise.all([
    job("mp4", `${base}.mp4`, (o) => h264(clip, o, { width: 1920, fps: 60, crf: 20 })),
    job("mobile", `${base}-960.mp4`, (o) => h264(clip, o, { width: 960, fps: 30, crf: 24 })),
    job("poster", `${base}.webp`, (o) => still(clip, clip.poster, o, { width: 1920 })),
    job("key", `${base}-key.webp`, (o) => still(clip, clip.key, o, { width: 1920 })),
  ]);
  // AV1 too, when this ffmpeg has SVT-AV1; record.mjs keeps the WebMs only if they pay overall
  if (webm && ffmpegCaps().svtav1) await job("webm", `${base}.webm`, (o) => av1(clip, o, { width: 1920, crf: 38 }));
  if (clip.gif) {
    const name = clip.gif.file ?? "readme.gif";
    bytes.gif = await gif(clip, f(name), clip.gif);
    files.gif = name;
  }
  return { files, bytes };
}

/** Width × height of a video file. */
export function probe(file) {
  const out = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,nb_frames,r_frame_rate:format=duration", "-of", "json", file], { encoding: "utf8" });
  const j = JSON.parse(out);
  return { width: j.streams[0].width, height: j.streams[0].height, frames: Number(j.streams[0].nb_frames), duration: Number(j.format.duration) };
}
