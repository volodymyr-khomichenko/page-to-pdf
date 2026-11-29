/** Decisions the capture loop and the tests share. No Chrome APIs. */

export function isForeignTab(expectedTabId, activeTabId) {
  return expectedTabId == null || activeTabId !== expectedTabId;
}

/** True when the stitch stopped before the measured end of the page. */
export function captureIsIncomplete(coveredCss, targetCss) {
  if (!Number.isFinite(coveredCss) || !Number.isFinite(targetCss) || targetCss <= 0) return false;
  return coveredCss < targetCss - 2;
}
