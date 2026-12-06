import assert from "node:assert/strict";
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

  const manualEntries = unzipSync(manual.bytes);
  const storeEntries = unzipSync(store.bytes);
  assert.deepEqual(Object.keys(manualEntries).sort(), [
    ...Object.keys(storeEntries).map((name) => `page-to-pdf/${name}`),
    "page-to-pdf/README.txt",
  ].sort());
  assert.deepEqual(JSON.parse(strFromU8(storeEntries["manifest.json"])), manual.manifest);
  for (const [name, bytes] of Object.entries(storeEntries)) {
    assert.deepEqual(manualEntries[`page-to-pdf/${name}`], bytes);
  }
});
