/**
 * Images the documents include, loaded through the server (`/api/asset`), with PDF figures
 * (what most LaTeX papers include) drawn to a PNG by pdf.js. pdf.js loads only when the
 * first PDF figure does, and runs offline from the bundle.
 */

let docPath: () => string | null = () => null;
export function setAssetDoc(get: () => string | null) {
  docPath = get;
}

/** The URL to load `ref` from: as written for web and data URLs, else through the server. */
export function assetUrl(ref: string): string {
  if (/^(https?:|data:|blob:)/i.test(ref)) return ref;
  const doc = docPath();
  if (!doc) return ref;
  return `/api/asset?doc=${encodeURIComponent(doc)}&ref=${encodeURIComponent(ref)}`;
}

type Loaded = { src: string; width: number; height: number; pdf: boolean };
const cache = new Map<string, Promise<Loaded>>();

let pdfjs: Promise<typeof import("pdfjs-dist")> | null = null;
function loadPdfjs() {
  pdfjs ??= Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(([lib, worker]) => {
    lib.GlobalWorkerOptions.workerSrc = (worker as { default: string }).default;
    return lib;
  });
  return pdfjs;
}

async function pdfToPng(data: ArrayBuffer): Promise<Loaded> {
  const lib = await loadPdfjs();
  const task = lib.getDocument({ data });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    // enough pixels for a sharp figure at full column width on a dense screen
    const scale = Math.min(4, Math.max(1, 1600 / base.width));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    return { src: canvas.toDataURL("image/png"), width: base.width, height: base.height, pdf: true };
  } finally {
    void task.destroy();
  }
}

/** Load an image for display; PDFs become a PNG of their first page. Cached per URL until `forget`. */
export function loadImage(url: string): Promise<Loaded> {
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(res.status === 404 ? "not found" : `${res.status} ${res.statusText}`);
      const type = res.headers.get("content-type") ?? "";
      if (type.includes("pdf")) return pdfToPng(await res.arrayBuffer());
      const blob = await res.blob();
      const src = URL.createObjectURL(blob);
      const img = new Image();
      img.src = src;
      await img.decode().catch(() => undefined);
      return { src, width: img.naturalWidth, height: img.naturalHeight, pdf: false };
    })();
    cache.set(url, p);
    p.catch(() => setTimeout(() => cache.delete(url), 3000));
  }
  return p;
}

/** Drop cached images (after the files may have changed on disk). */
export function forgetImages() {
  for (const [url, p] of cache) {
    p.then((l) => !l.pdf && l.src.startsWith("blob:") && URL.revokeObjectURL(l.src)).catch(() => undefined);
    cache.delete(url);
  }
}
