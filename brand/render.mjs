// `npm run brand`: draws the social image and the icons from the SVGs in brand/ with headless
// Chromium (playwright-core), into public/og.png and public/icons/. Fonts come from
// node_modules/@fontsource-variable, so a CI run draws the same pixels as a local one.
// Nothing is fetched from the network: every request goes to a made-up origin served from site/.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(SITE, "public");
const ORIGIN = "http://brand.invalid";
const PAPER = "#f5f0e6";

/** Icons: `art` is the image drawn, at `scale` of the canvas, over `bg` (none: transparent). */
const ICONS = [
  { out: "icons/icon-32.png", size: 32, art: "brand/logo/favicon.svg" },
  { out: "icons/apple-touch-icon.png", size: 180, art: "brand/logo/mark.svg", scale: 0.8, bg: PAPER },
  { out: "icons/icon-192.png", size: 192, art: "brand/logo/mark.svg", scale: 0.8, bg: PAPER, radius: 0.22 },
  { out: "icons/icon-512.png", size: 512, art: "brand/logo/mark.svg", scale: 0.8, bg: PAPER, radius: 0.22 },
  { out: "icons/maskable-512.png", size: 512, art: "brand/logo/maskable.svg" },
];
const ICO = { out: "icons/favicon.ico", sizes: [16, 32, 48], art: "brand/logo/favicon.svg" };
const COPIES = [["brand/logo/favicon.svg", "icons/favicon.svg"]];

const pages = new Map(); // virtual pages, by path

function tile({ size, art, scale = 1, bg, radius = 0 }) {
  const a = Math.round(size * scale);
  const box = `width:${size}px;height:${size}px;display:grid;place-items:center;background:${bg ?? "transparent"};border-radius:${radius * size}px`;
  return `<!doctype html><html><head><style>html,body{margin:0;background:transparent}</style></head><body><div style="${box}"><img src="/${art}" width="${a}" height="${a}" alt=""></div></body></html>`;
}

/** Packs PNGs into one .ico (PNG entries, as every current browser and Windows read them). */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size % 256, e); // 0 means 256
    head.writeUInt8(size % 256, e + 1);
    head.writeUInt8(0, e + 2); // no palette
    head.writeUInt8(0, e + 3);
    head.writeUInt16LE(1, e + 4); // planes
    head.writeUInt16LE(32, e + 6); // bits per pixel
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.png)]);
}

function pngSize(png) {
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

function write(rel, data) {
  const file = path.join(PUBLIC, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  console.log(`  public/${rel}  ${(data.length / 1024).toFixed(1)} KB`);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1, colorScheme: "light" });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort();
    if (pages.has(url.pathname)) return route.fulfill({ contentType: "text/html", body: pages.get(url.pathname) });
    const file = path.join(SITE, decodeURIComponent(url.pathname));
    if (!file.startsWith(SITE + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ path: file, contentType: file.endsWith(".svg") ? "image/svg+xml" : undefined });
  });

  async function shot(size, html) {
    const p = `/_/${pages.size}.html`;
    pages.set(p, html);
    await page.setViewportSize({ width: size, height: size });
    await page.goto(ORIGIN + p);
    const ok = await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode().then(() => i.naturalWidth > 0))));
    if (!ok.every(Boolean)) throw new Error(`an image did not load in ${p}`);
    const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    const [w, h] = pngSize(png);
    if (w !== size || h !== size) throw new Error(`expected ${size}x${size}, got ${w}x${h}`);
    return png;
  }

  console.log("brand:");
  // The social image: the SVG itself is the page, so its own @font-face rules load the fonts.
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.goto(`${ORIGIN}/brand/og.svg`);
  const fonts = await page.evaluate(async () => {
    const faces = [...document.fonts];
    await Promise.all(faces.map((f) => f.load().catch(() => {})));
    await document.fonts.ready;
    return faces.map((f) => [f.family, f.status]);
  });
  const missing = fonts.filter(([, s]) => s !== "loaded");
  if (!fonts.length || missing.length) throw new Error(`fonts did not load (run npm ci): ${JSON.stringify(missing)}`);
  write("og.png", await page.screenshot({ clip: { x: 0, y: 0, width: 1200, height: 630 } }));

  for (const icon of ICONS) write(icon.out, await shot(icon.size, tile(icon)));

  const images = [];
  for (const size of ICO.sizes) images.push({ size, png: await shot(size, tile({ size, art: ICO.art })) });
  write(ICO.out, ico(images));

  for (const [from, to] of COPIES) write(to, fs.readFileSync(path.join(SITE, from)));
} finally {
  await browser.close();
}
