/** Decisions the capture loop and the tests share. No Chrome APIs. */

export const CAPTURE_PIXEL_LIMIT = { maxEdge: 8192, maxPixels: 16_000_000 };

export function isForeignTab(expectedTabId, activeTabId) {
  return expectedTabId == null || activeTabId !== expectedTabId;
}

/** True when the stitch stopped before the measured end of the page. */
export function captureIsIncomplete(coveredCss, targetCss) {
  if (!Number.isFinite(coveredCss) || !Number.isFinite(targetCss) || targetCss <= 0) return false;
  return coveredCss < targetCss - 2;
}

/** Shrink a capture or one-page export so the canvas stays inside a memory budget. */
export function fitCaptureSize(width, height, limit = CAPTURE_PIXEL_LIMIT) {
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
  return {
    width: outW,
    height: outH,
    scale: Math.min(outW / srcW, outH / srcH),
    scaled: outW !== srcW || outH !== srcH,
  };
}

/**
 * Inner-scroll layout. The first screen keeps the header and the first view
 * of the list. New list pixels are inserted above the footer, so the footer
 * appears once, at the bottom.
 */
export function innerComposition(firstHeight, scrollerBottom, extra) {
  const first = Math.max(1, Math.round(firstHeight));
  const anchor = Math.max(1, Math.min(first, Math.round(scrollerBottom || first)));
  const footer = Math.max(0, first - anchor);
  const grown = Math.max(0, Math.round(extra));
  return { anchor, footer, extra: grown, height: anchor + grown + footer, footerY: anchor + grown };
}

/** Page addresses are not part of the saved record. */
export function withoutPageUrl(value) {
  if (!value || typeof value !== "object") return value;
  if (!Object.prototype.hasOwnProperty.call(value, "url")) return value;
  const next = { ...value };
  delete next.url;
  return next;
}

/**
 * Failed captures must not push a successful screenshot out of the five
 * that stay on this computer. Only one error note is kept.
 */
export function shotsToDelete(records, limit = 5) {
  const rank = (items) =>
    [...items].sort(
      (a, b) => (Number(b.created) || 0) - (Number(a.created) || 0) || String(a.key).localeCompare(String(b.key)),
    );
  const ok = rank(records.filter((item) => item.ok));
  const bad = rank(records.filter((item) => !item.ok));
  return [...ok.slice(limit), ...bad.slice(1)].map((item) => item.key);
}

export function captureErrorKind(message) {
  const text = String(message || "");
  if (/navigat/i.test(text)) return "navigated";
  if (/detach|cancel|aborted|inspector disconnected|target closed/i.test(text)) return "cancelled";
  if (/cannot access a |extensions gallery|cannot be scripted|webstore/i.test(text)) return "blocked";
  if (/permission|activeTab|captureVisibleTab/i.test(text)) return "visible";
  return "raw";
}
