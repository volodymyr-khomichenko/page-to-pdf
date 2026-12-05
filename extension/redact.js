import { encodePainted } from "./png.js";

/** Build a new PNG from painted rows. Only the flattened pixels go to the encoder. */
export function redactImage(image, rectangles) {
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (!rectangles.length || !rectangles.every(({ left, top, right, bottom }) =>
    [left, top, right, bottom].every(Number.isInteger)
    && left >= 0 && top >= 0 && right <= width && bottom <= height
    && left < right && top < bottom)) {
    throw new RangeError("Invalid redaction area");
  }

  return encodePainted(width, height, (ctx, top, rows) => {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, 0, top, width, rows, 0, 0, width, rows);
    ctx.fillStyle = "#000";
    for (const rect of rectangles) {
      const start = Math.max(top, rect.top);
      const end = Math.min(top + rows, rect.bottom);
      if (start < end) ctx.fillRect(rect.left, start - top, rect.right - rect.left, end - start);
    }
  });
}
