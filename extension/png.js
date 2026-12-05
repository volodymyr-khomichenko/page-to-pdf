import { workingTileHeight } from "./capture-rules.js";

function crc32(bytes) {
  let c = ~0;
  for (let i = 0; i < bytes.length; i += 1) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

export function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  const signed = new Uint8Array(4 + data.length);
  signed.set(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc32(signed));
  return out;
}

/** Encode native-size RGBA rows using one bounded working canvas at a time. */
export async function encodePainted(width, height, paint) {
  const stream = new CompressionStream("deflate");
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const compressed = [];
  const pump = (async () => {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      compressed.push(value);
    }
  })();
  // The reader may reject before the writer settles. Observe it immediately.
  pump.catch(() => {});
  const bandLimit = workingTileHeight(width);
  let written = 0;
  try {
    while (written < height) {
      const bandH = Math.min(bandLimit, height - written);
      const canvas = new OffscreenCanvas(width, bandH);
      try {
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("Could not allocate a PNG working canvas");
        paint(ctx, written, bandH);
        const pixels = ctx.getImageData(0, 0, width, bandH).data;
        const stride = width * 4;
        for (let y = 0; y < bandH; y += 1) {
          const row = new Uint8Array(1 + stride);
          row.set(pixels.subarray(y * stride, (y + 1) * stride), 1);
          await writer.ready;
          await writer.write(row);
        }
      } finally {
        canvas.width = 0;
      }
      written += bandH;
    }
    await writer.close();
    await pump;
  } catch (error) {
    await writer.abort(error).catch(() => {});
    throw error;
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", ihdr)];
  for (const part of compressed) {
    const chunkSize = 1024 * 1024;
    for (let i = 0; i < part.length; i += chunkSize) parts.push(pngChunk("IDAT", part.subarray(i, i + chunkSize)));
  }
  parts.push(pngChunk("IEND", new Uint8Array()));
  return new Blob(parts, { type: "image/png" });
}
