import assert from "node:assert/strict";
import test from "node:test";
import {
  captureErrorKind,
  fitsWorkingCanvas,
  innerComposition,
  migrationRecord,
  peakWorkingBytes,
  planOutputSize,
  sameDocumentUrl,
  sanitizeStoredError,
  shouldRestoreDocument,
  shotsToDelete,
  withoutPageUrl,
  workingTileHeight,
} from "../extension/capture-rules.js";
import { a4Layout, onePageLayout, PDF_TILE_LIMIT, rasterTiles } from "../extension/pdf.js";

test("a footer below an inner scroller is kept once, under the new rows", () => {
  const layout = innerComposition(900, 820, 1400);
  assert.equal(layout.anchor, 820);
  assert.equal(layout.footer, 80);
  assert.equal(layout.footerY, 2220);
  assert.equal(layout.height, 2300);
});

test("1262×24000 stays native", () => {
  const planned = planOutputSize(1262, 24000);
  assert.deepEqual({ width: planned.width, height: planned.height, scaled: planned.scaled }, { width: 1262, height: 24000, scaled: false });
  assert.ok(workingTileHeight(1262) * 1262 <= 8_000_000);
  assert.ok(peakWorkingBytes(1262) < 1262 * 24000 * 4);
});

test("2400×7300 stays native", () => {
  const planned = planOutputSize(2400, 7300);
  assert.equal(planned.scaled, false);
  assert.equal(planned.width, 2400);
  assert.equal(planned.height, 7300);
  assert.equal(fitsWorkingCanvas(2400, 7300), false);
});

test("900×7000 stays native", () => {
  const planned = planOutputSize(900, 7000);
  assert.equal(planned.scaled, false);
  assert.equal(planned.width, 900);
  assert.equal(planned.height, 7000);
});

test("only a side past 32767 is reduced, and the reason is recorded", () => {
  const planned = planOutputSize(40000, 1000);
  assert.equal(planned.scaled, true);
  assert.equal(planned.reason, "browser-edge");
  assert.equal(planned.width, 32767);
  assert.ok(planned.height < 1000);
});

test("both PDF formats keep every pixel of a 4200×6000 capture in bounded rasters", () => {
  const width = 4200;
  const height = 6000;
  const a4 = a4Layout(width, height);
  assert.equal(a4[0].height, Math.floor(width * 841.89 / 595.28));
  for (const pages of [[onePageLayout(width, height)], a4]) {
    const tiles = pages.flatMap((page) => [...rasterTiles(width, page)]);
    assert.equal(tiles.reduce((sum, tile) => sum + tile.width * tile.height, 0), width * height);
    assert.ok(tiles.every((tile) => tile.width * tile.height <= PDF_TILE_LIMIT.maxPixels));
  }
});

test("fragment navigation stays on the same document and is not restored after a real navigation", () => {
  assert.equal(sameDocumentUrl("https://example.test/inbox#top", "https://example.test/inbox#end"), true);
  assert.equal(sameDocumentUrl("https://example.test/inbox", "https://example.test/other"), false);
  assert.equal(shouldRestoreDocument({ navigated: false, docUrl: "https://example.test/a", currentDoc: "https://example.test/a" }), true);
  assert.equal(shouldRestoreDocument({ navigated: true, docUrl: "https://example.test/a", currentDoc: "https://example.test/a" }), false);
  assert.equal(shouldRestoreDocument({ navigated: false, docUrl: "https://example.test/a", currentDoc: "https://example.test/b" }), false);
  assert.equal(shouldRestoreDocument({ navigated: false, docUrl: "https://example.test/a", currentDoc: "" }), false);
});

test("stored errors are codes, not addresses", () => {
  assert.equal(sanitizeStoredError("Detached while handling command."), "cancelled");
  assert.equal(sanitizeStoredError("The page changed while it was being captured."), "navigated");
  assert.equal(sanitizeStoredError("Error at https://secret.example/inbox?x=1"), "failed");
  assert.equal(sanitizeStoredError("https://secret.example/inbox"), "failed");
});

test("failed captures do not evict successful screenshots", () => {
  const records = [
    { key: "a", created: 1, ok: true },
    { key: "b", created: 2, ok: true },
    { key: "c", created: 3, ok: true },
    { key: "d", created: 4, ok: true },
    { key: "e", created: 5, ok: true },
    { key: "bad", created: 9, ok: false },
  ];
  assert.deepEqual(shotsToDelete(records), []);
  const sixth = shotsToDelete([...records, { key: "f", created: 6, ok: true }]);
  assert.deepEqual(sixth, ["a"]);
  const errors = shotsToDelete([
    { key: "a", created: 1, ok: true },
    { key: "bad", created: 9, ok: false },
    { key: "older", created: 8, ok: false },
  ]);
  assert.deepEqual(errors, ["older"]);
});

test("saved records drop the page address", () => {
  const cleaned = withoutPageUrl({ title: "Inbox", url: "https://mail.example/secret", blob: true });
  assert.equal(cleaned.title, "Inbox");
  assert.equal("url" in cleaned, false);
  assert.equal(withoutPageUrl({ title: "Inbox" }).title, "Inbox");
});

test("cancellation and navigation become named errors", () => {
  assert.equal(captureErrorKind("The debugger was detached"), "cancelled");
  assert.equal(captureErrorKind("Debugger is not attached to the tab"), "cancelled");
  assert.equal(captureErrorKind("navigated"), "navigated");
  assert.equal(captureErrorKind("inspector disconnected"), "cancelled");
});

test("legacy records lose the address, the stack, and the raw error", () => {
  const cleaned = migrationRecord({
    title: "Inbox",
    url: "https://secret.example/a",
    stack: "Error\n    at https://secret.example/a:1:1",
    error: "Error at https://secret.example/a",
    blob: true,
    created: 4,
  });
  assert.equal(cleaned.title, "Inbox");
  assert.equal(cleaned.blob, true);
  assert.equal(cleaned.errorCode, "failed");
  assert.equal("error" in cleaned, false);
  assert.equal("url" in cleaned, false);
  assert.equal("stack" in cleaned, false);
});

test("working memory stays below the finished image", () => {
  for (const width of [900, 1262, 2400, 4200]) {
    const tile = workingTileHeight(width);
    assert.ok(tile >= 1);
    assert.ok(tile * width <= 8_000_000);
    assert.ok(peakWorkingBytes(width) <= 8_000_000 * 4);
  }
  assert.ok(peakWorkingBytes(1262) < 1262 * 24000 * 4);
  assert.ok(peakWorkingBytes(2400) < 2400 * 7300 * 4);
});
