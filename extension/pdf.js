const encoder = new TextEncoder();

export const A4 = { width: 595.28, height: 841.89 };

/** One canvas above this size can crash the tab while a single-page PDF is encoded. */
export const ONE_PAGE_PDF_LIMIT = { maxEdge: 8192, maxPixels: 8_000_000 };

/** Separate from the one-page PDF cap. An A4 slice stays sharp until this canvas budget. */
export const A4_SLICE_LIMIT = { maxEdge: 16384, maxPixels: 32_000_000 };

function fitBox(width, height, limit) {
  const srcW = Math.max(1, Math.round(width));
  const srcH = Math.max(1, Math.round(height));
  let scale = 1;
  if (srcW > limit.maxEdge) scale = limit.maxEdge / srcW;
  if (srcH * scale > limit.maxEdge) scale = Math.min(scale, limit.maxEdge / srcH);
  if (srcW * srcH * scale * scale > limit.maxPixels) {
    scale = Math.min(scale, Math.sqrt(limit.maxPixels / (srcW * srcH)));
  }
  let outW = Math.max(1, Math.floor(srcW * scale));
  let outH = Math.max(1, Math.floor(srcH * scale));
  if (outW * outH > limit.maxPixels) {
    outH = Math.max(1, Math.floor(limit.maxPixels / outW));
  }
  return { width: outW, height: outH, scaled: outW !== srcW || outH !== srcH };
}

/** Largest JPEG that stays inside the one-page PDF budget, keeping the aspect ratio. */
export function fitOnePageImage(width, height) {
  return fitBox(width, height, ONE_PAGE_PDF_LIMIT);
}

/** JPEG size for one A4 slice. Does not use the one-page PDF limit. */
export function fitA4Slice(width, height) {
  return fitBox(width, height, A4_SLICE_LIMIT);
}

function fmt(n) {
  return (Math.round(n * 100) / 100).toString();
}

function concat(chunks) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Every sheet is a full A4 page. A short last slice sits at the top; the rest stays white. */
export function a4Layout(imageWidth, imageHeight) {
  const width = Math.max(1, imageWidth);
  const height = Math.max(1, imageHeight);
  const slice = Math.max(1, Math.floor(width * (A4.height / A4.width)));
  const pages = [];
  for (let y = 0; y < height; y += slice) {
    const sh = Math.min(slice, height - y);
    pages.push({
      y,
      height: sh,
      pageW: A4.width,
      pageH: A4.height,
      drawH: A4.width * (sh / width),
    });
  }
  return pages;
}

/**
 * @param {{ jpeg: Uint8Array, imgW: number, imgH: number, pageW: number, pageH: number, drawH?: number }[]} pages
 * @returns {Uint8Array}
 */
export function buildPdf(pages) {
  if (!pages.length) throw new Error(chrome.i18n.getMessage("noPdfPages"));
  const chunks = [];
  let offset = 0;
  const push = (data) => {
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    chunks.push(bytes);
    offset += bytes.length;
  };

  push("%PDF-1.4\n");
  const objects = new Map();
  let nextId = 3;
  const items = pages.map((page) => {
    const pageId = nextId++;
    const contentId = nextId++;
    const imageId = nextId++;
    return { ...page, pageId, contentId, imageId };
  });
  const maxId = nextId - 1;
  const kids = items.map((item) => `${item.pageId} 0 R`).join(" ");
  objects.set(1, { text: "<< /Type /Catalog /Pages 2 0 R >>" });
  objects.set(2, {
    text: `<< /Type /Pages /Count ${items.length} /Kids [${kids}] >>`,
  });

  for (const item of items) {
    if (!item.jpeg?.length || item.imgW < 1 || item.imgH < 1) {
      throw new Error(chrome.i18n.getMessage("emptyPdfImage"));
    }
    const drawH = Number(item.drawH) > 0 ? Math.min(item.pageH, Number(item.drawH)) : item.pageH;
    const drawY = Math.max(0, item.pageH - drawH);
    objects.set(item.pageId, {
      text:
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(item.pageW)} ${fmt(item.pageH)}] ` +
        `/Contents ${item.contentId} 0 R /Resources << /XObject << /Im0 ${item.imageId} 0 R >> >> >>`,
    });
    const content = `q\n${fmt(item.pageW)} 0 0 ${fmt(drawH)} 0 ${fmt(drawY)} cm\n/Im0 Do\nQ\n`;
    objects.set(item.contentId, { stream: encoder.encode(content) });
    objects.set(item.imageId, {
      dict:
        `<< /Type /XObject /Subtype /Image /Width ${item.imgW} /Height ${item.imgH} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${item.jpeg.length} >>`,
      stream: item.jpeg,
    });
  }

  const xref = [0];
  for (let id = 1; id <= maxId; id += 1) {
    xref[id] = offset;
    const body = objects.get(id);
    if (body.stream) {
      push(`${id} 0 obj\n`);
      push(body.dict ? `${body.dict}\nstream\n` : `<< /Length ${body.stream.length} >>\nstream\n`);
      push(body.stream);
      push("\nendstream\nendobj\n");
    } else {
      push(`${id} 0 obj\n${body.text}\nendobj\n`);
    }
  }

  const xrefStart = offset;
  push(`xref\n0 ${maxId + 1}\n`);
  push("0000000000 65535 f \n");
  for (let id = 1; id <= maxId; id += 1) {
    push(`${String(xref[id]).padStart(10, "0")} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`);
  return concat(chunks);
}
