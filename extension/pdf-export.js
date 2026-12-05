import { a4Layout, buildPdf, onePageLayout, rasterTiles } from "./pdf.js";

export const PDF_RASTER_BUDGET = 64 * 1024 * 1024;
export class PdfSizeError extends Error {}

/** Encode RGB rows with PDF's PNG predictor. Sub and Up preserve exact 8-bit samples. */
async function losslessRgb(pixels, width, height) {
  const compressor = new CompressionStream("deflate");
  const writer = compressor.writable.getWriter();
  const output = new Response(compressor.readable).blob();
  output.catch(() => {});
  const rgbBytes = width * 3;
  const prior = new Uint8Array(rgbBytes);
  const sub = new Uint8Array(rgbBytes + 1);
  const up = new Uint8Array(rgbBytes + 1);
  sub[0] = 1;
  up[0] = 2;

  try {
    for (let start = 0; start < height; start += 32) {
      const rows = Math.min(32, height - start);
      const chunk = new Uint8Array(rows * (rgbBytes + 1));
      for (let row = 0; row < rows; row += 1) {
        let subScore = 0;
        let upScore = 0;
        let previousR = 0;
        let previousG = 0;
        let previousB = 0;
        let p = (start + row) * width * 4;
        for (let x = 0; x < rgbBytes; x += 3, p += 4) {
          const r = pixels[p], g = pixels[p + 1], b = pixels[p + 2];
          const dr = r - previousR, dg = g - previousG, db = b - previousB;
          const ur = r - prior[x], ug = g - prior[x + 1], ub = b - prior[x + 2];
          sub[x + 1] = dr; sub[x + 2] = dg; sub[x + 3] = db;
          up[x + 1] = ur; up[x + 2] = ug; up[x + 3] = ub;
          subScore += Math.abs(dr) + Math.abs(dg) + Math.abs(db);
          upScore += Math.abs(ur) + Math.abs(ug) + Math.abs(ub);
          prior[x] = previousR = r;
          prior[x + 1] = previousG = g;
          prior[x + 2] = previousB = b;
        }
        chunk.set(subScore <= upScore ? sub : up, row * (rgbBytes + 1));
      }
      await writer.write(chunk);
    }
    await writer.close();
    return await output;
  } catch (error) {
    await writer.abort(error).catch(() => {});
    throw error;
  }
}

async function encodeTile(image, tile, jpeg) {
  const { x, y, width, height } = tile;
  const canvas = new OffscreenCanvas(width, height);
  let pixels;
  try {
    const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: !jpeg });
    if (!ctx) throw new Error("Could not allocate PDF working canvas");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, x, y, width, height, 0, 0, width, height);
    if (jpeg) return await canvas.convertToBlob({ type: "image/jpeg", quality: 0.95 });
    pixels = ctx.getImageData(0, 0, width, height).data;
  } finally {
    canvas.width = 0;
  }
  return losslessRgb(pixels, width, height);
}

async function encodePages(image, layout, jpeg, budget) {
  let size = 0;
  const pages = [];
  for (const page of layout) {
    const tiles = [];
    for (const tile of rasterTiles(image.naturalWidth, page)) {
      const data = await encodeTile(image, tile, jpeg);
      size += data.size;
      if (size > budget) throw new PdfSizeError();
      tiles.push({ ...tile, data, jpeg });
      // Yield between tiles so buttons and status can repaint.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    pages.push({ ...page, tiles });
  }
  return buildPdf(pages);
}

/** Only the active decoded image reaches either encoding pass. */
export async function exportPdf(image, a4, { losslessOnly = false, budget = PDF_RASTER_BUDGET } = {}) {
  const { naturalWidth: width, naturalHeight: height } = image;
  const layout = a4 ? a4Layout(width, height) : [onePageLayout(width, height)];
  const limited = layout[0].limited;
  try {
    return { blob: await encodePages(image, layout, false, budget), compressed: false, limited };
  } catch (error) {
    if (losslessOnly || !(error instanceof PdfSizeError)) throw error;
  }
  return { blob: await encodePages(image, layout, true, budget), compressed: true, limited };
}
