import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { packExtension } from "./pack-extension.mjs";

test("candidate ZIPs preserve the manual upgrade path and the Store layout", () => {
  const manual = packExtension();
  const store = packExtension({ store: true });
  assert.deepEqual(manual.bytes, packExtension().bytes);
  assert.equal(manual.name, `page-to-ai-${manual.manifest.version}.zip`);
  assert.equal(manual.manifest.version_name, manual.manifest.version);
  assert.equal(manual.manifest.name, "Page to AI — Full Page Screenshot & PDF");
  assert.equal(manual.manifest.action.default_popup, "popup.html");

  const manualEntries = unzipSync(manual.bytes);
  const storeEntries = unzipSync(store.bytes);
  assert.deepEqual(Object.keys(storeEntries).filter((file) => file.startsWith("_locales/")),
    ["_locales/en/messages.json"]);
  for (const file of ["popup.html", "popup.css", "popup.js", "fonts/roboto-latin-wght-normal.woff2",
    "fonts/roboto-OFL.txt"]) {
    assert.ok(storeEntries[file], `Missing packaged selector asset: ${file}`);
  }
  const serviceIcons = Array.from(strFromU8(storeEntries["result.html"]).matchAll(/src="(icons\/ai\/[^"]+)"/g),
    ([, file]) => file);
  assert.equal(serviceIcons.length, 5);
  for (const file of [...serviceIcons, "icons/ai/LICENSE.txt"]) {
    assert.ok(storeEntries[file], `Missing packaged AI control asset: ${file}`);
  }
  assert.deepEqual(Object.keys(manualEntries).sort(), [
    ...Object.keys(storeEntries).map((name) => `page-to-pdf/${name}`),
    "page-to-pdf/README.txt",
  ].sort());
  assert.deepEqual(JSON.parse(strFromU8(storeEntries["manifest.json"])), manual.manifest);
  for (const [name, bytes] of Object.entries(storeEntries)) {
    assert.deepEqual(manualEntries[`page-to-pdf/${name}`], bytes);
  }
});

test("packaged icons match website assets at each native Chrome size", () => {
  const { bytes, manifest } = packExtension();
  const files = unzipSync(bytes);
  for (const size of [16, 32, 48, 128]) {
    const icon = Buffer.from(files[`page-to-pdf/${manifest.icons[size]}`]);
    assert.equal(icon.toString("ascii", 12, 16), "IHDR");
    assert.deepEqual([icon.readUInt32BE(16), icon.readUInt32BE(20)], [size, size]);
    assert.deepEqual(icon, readFileSync(new URL(`../public/brand/icon${size}.png`, import.meta.url)));
  }
});
