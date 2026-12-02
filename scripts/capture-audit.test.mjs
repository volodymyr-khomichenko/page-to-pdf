import assert from "node:assert/strict";
import test from "node:test";
import {
  captureErrorKind,
  fitCaptureSize,
  innerComposition,
  shotsToDelete,
  withoutPageUrl,
} from "../extension/capture-rules.js";

test("a footer below an inner scroller is kept once, under the new rows", () => {
  const layout = innerComposition(900, 820, 1400);
  assert.equal(layout.anchor, 820);
  assert.equal(layout.footer, 80);
  assert.equal(layout.footerY, 2220);
  assert.equal(layout.height, 2300);
});

test("a tall capture is scaled under the pixel budget", () => {
  const fitted = fitCaptureSize(8000, 20000);
  assert.equal(fitted.scaled, true);
  assert.ok(fitted.width * fitted.height <= 16_000_000);
  assert.ok(fitted.width <= 8192);
  assert.ok(fitted.height <= 8192);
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
  assert.equal(captureErrorKind("navigated"), "navigated");
  assert.equal(captureErrorKind("inspector disconnected"), "cancelled");
});
