import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { verifyStaging } from "./verify-staging.mjs";

const origin = new URL(process.env.PREVIEW_ORIGIN || "http://127.0.0.1:3002");
const info = await verifyStaging(origin);
const archive = Buffer.from(await (await fetch(new URL(info.download, origin))).arrayBuffer());
assert.equal(createHash("sha256").update(archive).digest("hex"), info.sha256);

const dir = await mkdtemp(path.join(os.tmpdir(), "page-to-ai-preview-"));
let browser;
try {
  const zip = path.join(dir, "extension.zip");
  await writeFile(zip, archive);
  execFileSync("unzip", ["-tq", zip]);
  execFileSync("unzip", ["-q", zip, "-d", dir]);
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH,
    pipe: true,
    headless: false,
    enableExtensions: true,
    args: ["--no-sandbox", "--headless=new", "--disable-background-networking"],
  });
  const id = await browser.installExtension(path.join(dir, "page-to-pdf"));
  const target = await browser.waitForTarget((item) => item.type() === "service_worker" && item.url().includes(id));
  const worker = await target.worker();
  const installed = await worker.evaluate(() => chrome.runtime.getManifest());
  assert.equal(installed.name, "Page to AI — Full Page Screenshot & PDF");
  assert.equal(installed.version, info.version);
  assert.equal(installed.version_name, info.version);
  console.log(JSON.stringify({ ...info, chrome: await browser.version(), installed: true }));
} finally {
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
}
