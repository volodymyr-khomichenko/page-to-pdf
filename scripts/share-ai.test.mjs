import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import puppeteer from "puppeteer-core";

const ext = fileURLToPath(new URL("../extension/", import.meta.url));
const services = [
  ["chatgpt", "https://chatgpt.com/"],
  ["gemini", "https://gemini.google.com/"],
  ["grok", "https://grok.com/"],
  ["claude", "https://claude.ai/"],
];

async function resolveChrome() {
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  for (const candidate of ["/usr/bin/google-chrome", "/usr/bin/chromium", "/opt/pw-browsers/chromium-1248/chrome-linux64/chrome"]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

test("share to AI copies the original PNG and opens the chat", { timeout: 120000 }, async (t) => {
  const executablePath = await resolveChrome();
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") throw new Error("Chrome is required for the release share test.");
    t.skip("No Chrome or Chromium found.");
    return;
  }
  const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), "ptp-share-"));
  const report = [];
  let browser;
  try {
    browser = await puppeteer.launch({
      executablePath,
      headless: false,
      defaultViewport: null,
      pipe: true,
      enableExtensions: true,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--headless=new",
        "--force-device-scale-factor=1",
        "--silent-debugger-extension-api",
        "--no-first-run",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--window-size=1280,800",
      ],
    });
    const extensionId = await browser.installExtension(ext);
    const workerTarget = await browser.waitForTarget(
      (target) => target.type() === "service_worker" && target.url().includes(extensionId),
      { timeout: 15000 },
    );
    const worker = await workerTarget.worker();
    const origin = `chrome-extension://${extensionId}`;
    await browser.defaultBrowserContext().overridePermissions(origin, ["clipboard-read", "clipboard-write"]);

    async function storeShot(width, height, title) {
      return worker.evaluate(async (spec) => {
        const canvas = new OffscreenCanvas(spec.width, spec.height);
        const ctx = canvas.getContext("2d", { alpha: true });
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, spec.width, spec.height);
        ctx.fillStyle = "#2449D8";
        ctx.fillRect(0, 0, Math.min(24, spec.width), Math.min(24, spec.height));
        ctx.fillStyle = "#cc2200";
        ctx.fillRect(spec.width - 8, spec.height - 8, 8, 8);
        const blob = await canvas.convertToBlob({ type: "image/png" });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const id = crypto.randomUUID();
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open("wholepage");
          request.onupgradeneeded = () => request.result.createObjectStore("shots");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        await new Promise((resolve, reject) => {
          const tx = db.transaction("shots", "readwrite");
          tx.objectStore("shots").put({
            blob: new Blob([bytes], { type: "image/png" }),
            width: spec.width,
            height: spec.height,
            title: spec.title,
            url: "https://example.test/share",
            created: Date.now(),
          }, id);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        db.close();
        return { id, bytes: bytes.byteLength, width: spec.width, height: spec.height };
      }, { width, height, title });
    }

    const page = await browser.newPage();
    const client = await page.createCDPSession();
    await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
    const small = await storeShot(48, 32, "Small");
    await page.goto(`${origin}/result.html?id=${small.id}`, { waitUntil: "load" });
    await page.waitForSelector("[data-ai=chatgpt]:not([disabled])", { timeout: 15000 });
    const before = await page.$eval("#status", (node) => node.textContent);
    assert.match(before, /clipboard/i);

    await page.setViewport({ width: 1280, height: 800 });
    const wide = await page.evaluate(() => {
      const bar = document.querySelector(".toolbar").getBoundingClientRect();
      const button = document.querySelector("#copy").getBoundingClientRect();
      const label = parseFloat(getComputedStyle(document.querySelector(".group-label")).fontSize);
      const icon = document.querySelector("[data-ai=chatgpt] img").getBoundingClientRect();
      const hint = document.querySelector(".hint").textContent;
      const grokRight = document.querySelector("[data-ai=grok]").getBoundingClientRect().right;
      return { height: bar.height, button: button.height, label, icon: icon.width, hint, groups: document.querySelectorAll(".divider").length, grokRight, width: window.innerWidth };
    });
    assert.ok(wide.height <= 72, `toolbar ${wide.height}px`);
    assert.ok(wide.button >= 28 && wide.button <= 32, `button ${wide.button}`);
    assert.ok(wide.label >= 11 && wide.label <= 12);
    assert.ok(wide.icon >= 14 && wide.icon <= 16);
    assert.equal(wide.groups, 2);
    assert.ok(wide.grokRight <= wide.width + 1, `Grok ends at ${wide.grokRight} of ${wide.width}`);
    assert.match(wide.hint, /Click → Paste/);
    assert.match(wide.hint, /Ctrl/);
    assert.match(wide.hint, /⌘/);
    assert.equal(await page.$eval("#share-label", (node) => node.textContent), "Open in AI");
    await page.hover(".info");
    assert.equal(await page.$eval(".tip", (node) => getComputedStyle(node).display), "block");
    assert.match(await page.$eval(".tip", (node) => node.textContent), /copy your screenshot/);
    await page.focus(".info");
    assert.equal(await page.$eval(".tip", (node) => getComputedStyle(node).display), "block");
    await page.setViewport({ width: 390, height: 844 });
    const narrow = await page.evaluate(() => document.querySelector(".toolbar").getBoundingClientRect().height);
    assert.ok(narrow > 32, `narrow toolbar ${narrow}`);
    await page.setViewport({ width: 1280, height: 800 });
    report.push(`layout: ${wide.height}px toolbar, buttons ${wide.button}px, narrow ${narrow}px`);

    const filesBeforeCopy = new Set(fs.readdirSync(downloadDir));
    const tabsBeforeCopy = (await browser.pages()).length;
    await page.click("#copy");
    await page.waitForFunction(() => document.querySelector("#status")?.textContent === "Copied to clipboard.", { timeout: 15000 });
    const copied = await page.evaluate(async () => {
      const items = await navigator.clipboard.read();
      const blob = await items.find((item) => item.types.includes("image/png")).getType("image/png");
      const bitmap = await createImageBitmap(blob);
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return size;
    });
    assert.equal(copied.width, small.width);
    assert.equal(copied.height, small.height);
    assert.equal((await browser.pages()).length, tabsBeforeCopy);
    assert.equal(fs.readdirSync(downloadDir).filter((name) => !filesBeforeCopy.has(name)).length, 0);
    report.push("copy-png: clipboard only, no download, no tab");

    for (const [name, url] of services) {
      await page.bringToFront();
      await page.click("#share-label");
      await page.click(`[data-ai=${name}]`);
      try {
        await page.waitForFunction(
          () => document.querySelector("#status")?.textContent === "Screenshot copied!",
          { timeout: 25000 },
        );
      } catch (error) {
        const status = await page.$eval("#status", (node) => node.textContent);
        const focus = await page.evaluate(() => document.hasFocus());
        throw new Error(`${error.message}; status=${status}; focus=${focus}`);
      }
      const status = await page.$eval("#status", (node) => node.textContent);
      const target = await browser.waitForTarget((item) => item.url().startsWith(new URL(url).origin), { timeout: 15000 });
      const opened = target.url();
      const openedPage = await target.page();
      if (openedPage) await openedPage.close().catch(() => {});
      assert.ok(opened.startsWith(new URL(url).origin), `${name} opened ${opened || "nothing"}`);
      await page.bringToFront();
      await page.click("#share-label");
      const pasted = await page.evaluate(async () => {
        const items = await navigator.clipboard.read();
        const image = items.find((item) => item.types.includes("image/png"));
        if (!image) return { type: items[0]?.types?.join(",") || "empty" };
        const blob = await image.getType("image/png");
        const bitmap = await createImageBitmap(blob);
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(bitmap, 0, 0);
        const top = ctx.getImageData(1, 1, 1, 1).data;
        const corner = ctx.getImageData(bitmap.width - 2, bitmap.height - 2, 1, 1).data;
        const result = {
          type: "image/png",
          bytes: blob.size,
          width: bitmap.width,
          height: bitmap.height,
          top: [top[0], top[1], top[2]],
          corner: [corner[0], corner[1], corner[2]],
        };
        bitmap.close();
        return result;
      });
      assert.equal(status, "Screenshot copied!");
      assert.equal(pasted.type, "image/png");
      assert.equal(pasted.width, small.width);
      assert.equal(pasted.height, small.height);
      assert.deepEqual(pasted.top, [36, 73, 216]);
      assert.deepEqual(pasted.corner, [204, 34, 0]);
      report.push(`${name}: clipboard ${pasted.width}x${pasted.height} image/png ${pasted.bytes}B, tab ${opened}`);
    }

    async function download(selector) {
      const before = new Set(fs.readdirSync(downloadDir));
      await page.click(selector);
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        const created = fs.readdirSync(downloadDir).filter((name) => !name.endsWith(".crdownload") && !before.has(name));
        if (created.length) return created[0];
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`no download for ${selector}`);
    }
    const pngFile = await download("#png");
    const oneFile = await download("#pdf");
    const a4File = await download("#a4");
    assert.equal(fs.readFileSync(path.join(downloadDir, pngFile)).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(fs.readFileSync(path.join(downloadDir, oneFile)).subarray(0, 5).toString(), "%PDF-");
    assert.equal(fs.readFileSync(path.join(downloadDir, a4File)).subarray(0, 5).toString(), "%PDF-");
    report.push(`exports: ${pngFile}, ${oneFile}, ${a4File}`);

    const tabsBeforeOpen = (await browser.pages()).length;
    await page.evaluate(() => {
      chrome.tabs.create = async () => {
        throw new Error("blocked");
      };
    });
    await page.bringToFront();
    await page.click("[data-ai=claude]");
    await page.waitForFunction(
      () => /did not open/.test(document.querySelector("#status")?.textContent || ""),
      { timeout: 15000 },
    );
    assert.equal((await browser.pages()).length, tabsBeforeOpen);
    report.push(`tab-error: ${await page.$eval("#status", (node) => node.textContent)}`);

    await page.evaluate(() => {
      Clipboard.prototype.write = async () => {
        throw new DOMException("denied", "NotAllowedError");
      };
    });
    const beforeFiles = new Set(fs.readdirSync(downloadDir));
    const tabsBefore = (await browser.pages()).length;
    await page.click("#copy");
    await page.waitForFunction(
      () => /Download the PNG/.test(document.querySelector("#status")?.textContent || ""),
      { timeout: 15000 },
    );
    const failed = await page.$eval("#status", (node) => node.textContent);
    assert.match(failed, /Download the PNG/);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const extra = fs.readdirSync(downloadDir).filter((name) => !beforeFiles.has(name) && !name.endsWith(".crdownload"));
    assert.equal(extra.length, 0);
    await page.click("[data-ai=chatgpt]");
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal((await browser.pages()).length, tabsBefore);
    report.push(`clipboard-error: ${failed}; no download, no tab`);

    const tall = await storeShot(900, 7000, "Tall");
    await page.goto(`${origin}/result.html?id=${tall.id}`, { waitUntil: "load" });
    await page.waitForSelector("[data-ai=grok]:not([disabled])");
    await page.bringToFront();
    await page.click("[data-ai=grok]");
    await page.waitForFunction(
      () => document.querySelector("#status")?.textContent === "Screenshot copied!",
      { timeout: 20000 },
    );
    const tallStatus = await page.$eval("#status", (node) => node.textContent);
    const grokTarget = await browser.waitForTarget((item) => item.url().startsWith("https://grok.com"), { timeout: 15000 }).catch(() => null);
    if (grokTarget) {
      const grokPage = await grokTarget.page();
      if (grokPage) await grokPage.close().catch(() => {});
    }
    await page.bringToFront();
    await page.click("#share-label");
    let tallResult = tallStatus;
    if (tallStatus === "Screenshot copied!") {
      const size = await page.evaluate(async () => {
        const items = await navigator.clipboard.read();
        const blob = await items.find((item) => item.types.includes("image/png")).getType("image/png");
        const bitmap = await createImageBitmap(blob);
        const result = { width: bitmap.width, height: bitmap.height, bytes: blob.size };
        bitmap.close();
        return result;
      });
      assert.equal(size.width, 900);
      assert.equal(size.height, 7000);
      tallResult = `clipboard kept ${size.width}x${size.height}, ${size.bytes} bytes PNG`;
    } else {
      tallResult = `clipboard refused the tall image; PNG download fallback shown`;
    }
    report.push(`large: ${tallResult}`);
    console.log(report.map((line) => `RESULT ${line}`).join("\n"));
  } finally {
    if (browser) await browser.close().catch(() => {});
    fs.rmSync(downloadDir, { recursive: true, force: true });
  }
});
