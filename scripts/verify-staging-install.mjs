import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import puppeteer from "puppeteer-core";
import { formatPreviewTimestamp } from "./staging-project.mjs";
import { verifyStaging } from "./verify-staging.mjs";

const origin = new URL(process.env.PREVIEW_ORIGIN || "http://127.0.0.1:3002");
const info = await verifyStaging(origin);

const dir = await mkdtemp(path.join(os.tmpdir(), "page-to-ai-preview-"));
let browser;
try {
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH,
    pipe: true,
    headless: false,
    enableExtensions: true,
    args: ["--no-sandbox", "--headless=new", "--disable-background-networking"],
  });
  await browser.defaultBrowserContext().setDownloadBehavior({ policy: "allow", downloadPath: dir });
  const page = await browser.newPage();
  await page.goto(origin.href);
  await page.evaluate(async () => { await document.fonts.ready; });
  const expectedText = ["Page to AI", "Full Page Screenshot & PDF", "Download latest ZIP",
    `Version ${info.version}`, `Last updated ${formatPreviewTimestamp(info.updatedAt)}`];
  for (const width of [1440, 320]) {
    await page.setViewport({ width, height: 800 });
    const layout = await page.evaluate(() => {
      const link = document.querySelector("a[download]");
      const bounds = link.getBoundingClientRect();
      return {
        text: document.body.innerText.trim().split(/\n+/),
        controls: document.querySelectorAll("a, button, input, select, textarea, [tabindex]").length,
        logo: document.querySelector("header img").naturalWidth,
        roboto: [...document.fonts].some((font) => font.family === "Roboto" && font.status === "loaded"),
        fits: document.documentElement.scrollWidth === innerWidth && bounds.height >= 48,
      };
    });
    assert.deepEqual(layout, { text: expectedText, controls: 1, logo: 48, roboto: true, fits: true });
  }
  await page.emulateTimezone("America/Los_Angeles");
  await page.reload();
  assert.deepEqual(await page.$eval("time", (time) => [time.dateTime, time.textContent]),
    [info.updatedAt, formatPreviewTimestamp(info.updatedAt)]);
  await page.keyboard.press("Tab");
  assert.equal(await page.$eval("a[download]", (link) => link.matches(":focus-visible")), true);
  await page.keyboard.press("Enter");
  const zip = path.join(dir, `page-to-ai-${info.version}.zip`);
  for (let attempt = 0; attempt < 100 && !existsSync(zip); attempt += 1) await setTimeout(100);
  assert.ok(existsSync(zip), "Chrome did not download the expected ZIP");
  assert.equal(createHash("sha256").update(await readFile(zip)).digest("hex"), info.sha256);
  execFileSync("unzip", ["-tq", zip]);
  execFileSync("unzip", ["-q", zip, "-d", dir]);
  const id = await browser.installExtension(path.join(dir, "page-to-pdf"));
  const target = await browser.waitForTarget((item) => item.type() === "service_worker" && item.url().includes(id));
  const worker = await target.worker();
  const installed = await worker.evaluate(() => chrome.runtime.getManifest());
  assert.equal(installed.name, "Page to AI — Full Page Screenshot & PDF");
  assert.equal(installed.version, info.version);
  assert.equal(installed.version_name, info.version);
  console.log(JSON.stringify({ ...info, chrome: await browser.version(), downloaded: true, installed: true }));
} finally {
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
}
