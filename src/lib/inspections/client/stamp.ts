import { quebecDateTime } from "../quebec-time";

export { quebecDateTime };

// A photo taken on the phone, ready for SharePoint: turned the right way, at most 4096 pixels on its longest side
// (and 16 million pixels, the largest canvas an iPhone draws), with a banner at the bottom that says which unit, which
// inspection, which view, and the date and time in Québec. Browser only.

const MAX_SIDE = 4096;
const MAX_PIXELS = 16_000_000;

export type BannerText = { left: string; right: string };

type Decoded = { source: CanvasImageSource; width: number; height: number; close: () => void };

async function decode(file: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // An older browser: an <img> below.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

// The text, shortened with "…" until it fits.
function fitted(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > max) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

export async function stampPhoto(file: Blob, banner: BannerText): Promise<Blob> {
  const image = await decode(file);
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height), Math.sqrt(MAX_PIXELS / (image.width * image.height)));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Pas de dessin possible sur ce téléphone");
    ctx.drawImage(image.source, 0, 0, width, height);

    const size = Math.max(14, Math.round(Math.min(width, height) * 0.028));
    const pad = Math.round(size * 0.65);
    const band = size + pad * 2;
    ctx.fillStyle = "rgba(0, 0, 0, 0.62)";
    ctx.fillRect(0, height - band, width, band);
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${size}px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
    const y = height - band / 2;
    const right = fitted(ctx, banner.right, width * 0.42 - pad);
    const rightWidth = ctx.measureText(right).width;
    ctx.textAlign = "left";
    ctx.fillText(fitted(ctx, banner.left, width - rightWidth - pad * 4), pad, y);
    ctx.textAlign = "right";
    ctx.fillText(right, width - pad, y);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
    if (!blob) throw new Error("La photo n'a pas pu être préparée");
    return blob;
  } finally {
    image.close();
    // Frees the canvas's memory at once (a 12-megapixel canvas holds some 50 MB).
    canvas.width = 0;
    canvas.height = 0;
  }
}
