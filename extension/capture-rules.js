/** Decisions the capture loop and the tests share. No Chrome APIs. */

/** One canvas side Chrome can encode. This is not a quality target. */
export const OUTPUT_MAX_EDGE = 32767;

/** Memory for one working canvas. The finished screenshot can be larger. */
export const WORKING_CANVAS = { maxEdge: 16384, maxPixels: 8_000_000 };

export function isForeignTab(expectedTabId, activeTabId) {
  return expectedTabId == null || activeTabId !== expectedTabId;
}

/** True when the stitch stopped before the measured end of the page. */
export function captureIsIncomplete(coveredCss, targetCss) {
  if (!Number.isFinite(coveredCss) || !Number.isFinite(targetCss) || targetCss <= 0) return false;
  return coveredCss < targetCss - 2;
}

/**
 * Final PNG size. Native pixels stay native. Scale only when one side is past
 * the browser encode limit, and say why.
 */
export function planOutputSize(width, height, maxEdge = OUTPUT_MAX_EDGE) {
  const srcW = Math.max(1, Math.round(width));
  const srcH = Math.max(1, Math.round(height));
  let scale = 1;
  let reason = "";
  if (srcW > maxEdge) {
    scale = maxEdge / srcW;
    reason = "browser-edge";
  }
  if (srcH * scale > maxEdge) {
    scale = Math.min(scale, maxEdge / srcH);
    reason = "browser-edge";
  }
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));
  return {
    width: outW,
    height: outH,
    scale: outW / srcW,
    scaled: outW !== srcW || outH !== srcH,
    reason,
  };
}

/** How many rows one working canvas may hold for this width. */
export function workingTileHeight(width, limit = WORKING_CANVAS) {
  const safeWidth = Math.max(1, Math.round(width));
  const byPixels = Math.max(1, Math.floor(limit.maxPixels / safeWidth));
  return Math.max(1, Math.min(limit.maxEdge, byPixels));
}

export function fitsWorkingCanvas(width, height, limit = WORKING_CANVAS) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  return w <= limit.maxEdge && h <= limit.maxEdge && w * h <= limit.maxPixels;
}

/** Peak RGBA bytes of one working tile, not of the finished image. */
export function peakWorkingBytes(width, limit = WORKING_CANVAS) {
  const w = Math.max(1, Math.round(width));
  return workingTileHeight(w, limit) * w * 4;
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
  if (/navigat|page changed|сторінка змін/i.test(text)) return "navigated";
  if (/detach|cancel|aborted|inspector disconnected|target closed|interrupted|перерв|not attached|no such target|no target with/i.test(text)) return "cancelled";
  if (/cannot access a |extensions gallery|cannot be scripted|webstore/i.test(text)) return "blocked";
  if (/permission|activeTab|captureVisibleTab/i.test(text)) return "visible";
  return "raw";
}

/** A short code. Never a stack trace and never a page address. */
export function sanitizeStoredError(message) {
  const kind = captureErrorKind(message);
  if (kind === "navigated") return "navigated";
  if (kind === "cancelled") return "cancelled";
  if (kind === "blocked") return "blocked";
  if (kind === "visible") return "visible";
  return "failed";
}

export function migrationRecord(value) {
  const next = withoutPageUrl(value);
  if (!next || typeof next !== "object") return next;
  const cleaned = { ...next };
  delete cleaned.url;
  delete cleaned.stack;
  if (cleaned.error || cleaned.errorCode) {
    cleaned.errorCode = sanitizeStoredError(cleaned.errorCode || cleaned.error);
    delete cleaned.error;
  }
  return cleaned;
}

/** Hash-only changes stay on the same document. */
export function sameDocumentUrl(left, right) {
  try {
    const a = new URL(String(left || ""));
    const b = new URL(String(right || ""));
    a.hash = "";
    b.hash = "";
    return a.href === b.href;
  } catch {
    return String(left || "") === String(right || "");
  }
}

/** Do not run cleanup on a document the capture did not start. */
export function shouldRestoreDocument({ navigated, docUrl, currentDoc }) {
  if (navigated) return false;
  if (!currentDoc) return false;
  if (docUrl && currentDoc !== docUrl) return false;
  return true;
}
