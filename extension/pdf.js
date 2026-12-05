import { workingTileHeight } from "./capture-rules.js";

const encoder = new TextEncoder();
export const A4 = { width: 595.28, height: 841.89 };
export const PDF_PAGE_LIMIT = 14400;
export const PDF_TILE_LIMIT = { maxEdge: 8192, maxPixels: 2_000_000 };
const MIN_PAGE_EDGE = 3;
const MAX_A4_PAGES = 1024;

/** Scale page geometry only. The screenshot pixels are never resized. */
export function onePageLayout(width, height) {
  const scale = Math.min(A4.width / width, PDF_PAGE_LIMIT / height);
  const drawW = width * scale;
  const drawH = height * scale;
  const pageW = Math.max(MIN_PAGE_EDGE, drawW);
  const pageH = Math.max(MIN_PAGE_EDGE, drawH);
  return {
    y: 0, height, pageW, pageH, drawH, scale,
    left: (pageW - drawW) / 2,
    top: (pageH + drawH) / 2,
    limited: scale < A4.width / width || pageW > drawW || pageH > drawH,
  };
}

/** Standard A4, constant scale, contiguous whole rows, with the last slice top-aligned. */
export function a4Layout(width, height) {
  const fullWidthScale = A4.width / width;
  const rowsPerSheet = Math.floor(A4.height / fullWidthScale);
  const slice = Math.max(rowsPerSheet, Math.ceil(height / MAX_A4_PAGES));
  const scale = slice === rowsPerSheet ? fullWidthScale : A4.height / slice;
  const pages = [];
  for (let y = 0; y < height; y += slice) {
    const rows = Math.min(slice, height - y);
    pages.push({
      y, height: rows, pageW: A4.width, pageH: A4.height, drawH: rows * scale,
      scale, left: (A4.width - width * scale) / 2, top: A4.height, limited: scale < fullWidthScale,
    });
  }
  return pages;
}

/** Bounded tiles in reading order, expressed in integer source coordinates. */
export function* rasterTiles(width, page) {
  const tileWidth = Math.min(width, PDF_TILE_LIMIT.maxEdge);
  const bandHeight = workingTileHeight(tileWidth, PDF_TILE_LIMIT);
  const end = page.y + page.height;
  for (let y = page.y; y < end; y += bandHeight) {
    const height = Math.min(bandHeight, end - y);
    for (let x = 0; x < width; x += tileWidth) {
      yield { x, y, width: Math.min(tileWidth, width - x), height };
    }
  }
}

function quantize(n) {
  return Math.round(n * 1e6) / 1e6;
}

function fmt(n) {
  return n.toFixed(6).replace(/\.?0+$/, "");
}

/** Quantize shared tile edges before subtraction so adjacent rectangles meet. */
function tileMatrix(page, tile) {
  const relativeY = tile.y - page.y;
  const left = quantize(page.left + tile.x * page.scale);
  const right = quantize(page.left + (tile.x + tile.width) * page.scale);
  const top = quantize(page.top - relativeY * page.scale);
  const bottom = quantize(page.top - (relativeY + tile.height) * page.scale);
  return [right - left, 0, 0, top - bottom, left, bottom].map(fmt).join(" ");
}

/** Write PDF 1.4 with image-only pages. Keep image data in Blobs through assembly. */
export function buildPdf(pages) {
  if (!pages.length) throw new Error("No PDF pages");
  const chunks = [];
  const objects = new Map();
  let nextId = 3;
  const kids = [];

  for (const page of pages) {
    if (!page.tiles.length) throw new Error("Empty PDF page");
    const pageId = nextId++;
    const contentId = nextId++;
    kids.push(`${pageId} 0 R`);
    const images = [];
    const operators = [];
    for (const [index, tile] of page.tiles.entries()) {
      if (!tile.data.size) throw new Error("Empty PDF raster");
      const id = nextId++;
      const name = `/Im${index}`;
      const filter = tile.jpeg ? "/DCTDecode"
        : `/FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${tile.width} >>`;
      images.push(`${name} ${id} 0 R`);
      operators.push(`q\n${tileMatrix(page, tile)} cm\n${name} Do\nQ\n`);
      objects.set(id, {
        dict: `/Type /XObject /Subtype /Image /Width ${tile.width} /Height ${tile.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter ${filter}`,
        stream: tile.data,
      });
    }
    objects.set(pageId, { text: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(page.pageW)} ${fmt(page.pageH)}] /Contents ${contentId} 0 R /Resources << /XObject << ${images.join(" ")} >> >> >>` });
    objects.set(contentId, { stream: new Blob(operators) });
  }
  objects.set(1, { text: "<< /Type /Catalog /Pages 2 0 R >>" });
  objects.set(2, { text: `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(" ")}] >>` });

  let offset = 0;
  const push = (data) => {
    const part = typeof data === "string" ? encoder.encode(data) : data;
    chunks.push(part);
    offset += part.size ?? part.length;
  };
  push("%PDF-1.4\n");
  push(new Uint8Array([37, 226, 227, 207, 211, 10]));
  const xref = ["0000000000 65535 f \n"];
  for (let id = 1; id < nextId; id += 1) {
    xref.push(`${String(offset).padStart(10, "0")} 00000 n \n`);
    push(`${id} 0 obj\n`);
    const item = objects.get(id);
    if (item.stream) {
      push(`<< ${item.dict ? item.dict + " " : ""}/Length ${item.stream.size} >>\nstream\n`);
      push(item.stream);
      push("\nendstream\nendobj\n");
    } else {
      push(`${item.text}\nendobj\n`);
    }
  }
  const xrefStart = offset;
  push(`xref\n0 ${nextId}\n${xref.join("")}trailer\n<< /Size ${nextId} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`);
  return new Blob(chunks, { type: "application/pdf" });
}
