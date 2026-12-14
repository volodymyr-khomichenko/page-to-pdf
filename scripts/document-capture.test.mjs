import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import test from "node:test";
import puppeteer from "puppeteer-core";

const html = fs.readFileSync(new URL("../tests/fixtures/feed.html", import.meta.url));
const ext = process.env.PAGE_TO_PDF_EXT || fileURLToPath(new URL("../extension/", import.meta.url));

async function resolveChrome() {
  if (process.env.PAGE_TO_PDF_NO_CHROME === "1") return null;
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  try {
    const bundled = await puppeteer.executablePath();
    if (typeof bundled === "string" && fs.existsSync(bundled)) return bundled;
  } catch {
    /* puppeteer-core ships no browser unless one was installed for it */
  }
  for (const candidate of [
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/opt/pw-browsers/chromium-1248/chrome-linux64/chrome",
  ]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

test("document stitch keeps each feed row once and the fixed header only at the top", { timeout: 90000 }, async (t) => {
  const executablePath = await resolveChrome();
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") throw new Error("Chrome is required for the document capture test.");
    t.skip(
      "No Chrome or Chromium found. Set CHROME_PATH, or install Google Chrome (/usr/bin/google-chrome) or Chromium (/usr/bin/chromium).",
    );
    return;
  }
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
  let browser;
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address();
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
        "--window-size=1440,900",
      ],
    });
    const extensionId = await browser.installExtension(ext);
    const workerTarget = await browser.waitForTarget(
      (target) => target.type() === "service_worker" && target.url().includes(extensionId),
      { timeout: 15000 },
    );
    const worker = await workerTarget.worker();
    const page = (await browser.pages())[0] || (await browser.newPage());
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" });
    const session = await page.createCDPSession();
    const { windowId } = await session.send("Browser.getWindowForTarget");
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const inner = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
      if (inner.w === 1440 && inner.h === 900) break;
      const { bounds } = await session.send("Browser.getWindowBounds", { windowId });
      await session.send("Browser.setWindowBounds", {
        windowId,
        bounds: {
          width: (bounds.width || inner.w) + (1440 - inner.w),
          height: (bounds.height || inner.h) + (900 - inner.h),
          windowState: "normal",
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    await page.reload({ waitUntil: "load" });
    const metrics = await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
      doc: (document.scrollingElement || document.documentElement).scrollHeight,
    }));
    assert.equal(metrics.width, 1440);
    assert.equal(metrics.height, 900);
    const captured = await worker.evaluate(async () => {
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return globalThis.__capture(tabs[0]);
    });
    assert.equal(captured.capture.path, "viewport-stitch");
    assert.equal(captured.width, metrics.width);
    assert.ok(
      Math.abs(captured.height - metrics.doc) <= 2,
      `png ${captured.height} != document ${metrics.doc}`,
    );
    const report = await worker.evaluate(async (id) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("wholepage");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const shot = await new Promise((resolve, reject) => {
        const tx = db.transaction("shots", "readonly");
        const request = tx.objectStore("shots").get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const bitmap = await createImageBitmap(shot.blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0);
      const height = bitmap.height;
      const bitmapWidth = bitmap.width;
      bitmap.close();
      let orange = 0;
      let orangeRuns = 0;
      let inOrange = false;
      for (let y = 0; y < height; y += 1) {
        const pixel = ctx.getImageData(20, y, 1, 1).data;
        const hit = Math.abs(pixel[0] - 255) + Math.abs(pixel[1] - 97) + Math.abs(pixel[2] - 84) < 40;
        if (hit) {
          orange += 1;
          if (!inOrange) orangeRuns += 1;
        }
        inOrange = hit;
      }
      const colors = [];
      for (let n = 1; n <= 40; n += 1) {
        colors.push([20 + ((n * 47) % 200), 20 + ((n * 89) % 200), 20 + ((n * 131) % 200)]);
      }
      const hits = colors.map(() => 0);
      const column = ctx.getImageData(42, 0, 1, height).data;
      let current = -1;
      let length = 0;
      const close = () => {
        if (current >= 0 && length >= 8) hits[current] += 1;
        current = -1;
        length = 0;
      };
      for (let y = 0; y < height; y += 1) {
        const i = y * 4;
        let hit = -1;
        for (let n = 0; n < colors.length; n += 1) {
          const distance =
            Math.abs(column[i] - colors[n][0]) +
            Math.abs(column[i + 1] - colors[n][1]) +
            Math.abs(column[i + 2] - colors[n][2]);
          if (distance <= 30) {
            hit = n;
            break;
          }
        }
        if (hit === current) length += 1;
        else {
          close();
          current = hit;
          length = hit >= 0 ? 1 : 0;
        }
      }
      close();
      const runs = (x, rgb) => {
        let count = 0;
        let inside = false;
        let length = 0;
        const finish = () => {
          if (inside && length >= 8) count += 1;
          inside = false;
          length = 0;
        };
        for (let y = 0; y < height; y += 1) {
          const pixel = ctx.getImageData(x, y, 1, 1).data;
          const hit =
            Math.abs(pixel[0] - rgb[0]) + Math.abs(pixel[1] - rgb[1]) + Math.abs(pixel[2] - rgb[2]) <= 36;
          if (hit) {
            inside = true;
            length += 1;
          } else finish();
        }
        finish();
        return count;
      };
      return {
        orange,
        orangeRuns,
        hits,
        totop: runs(Math.round(bitmapWidth / 2), [154, 160, 166]),
        chat: runs(bitmapWidth - 40, [0, 187, 119]),
      };
    }, captured.id);
    assert.equal(report.orangeRuns, 1, "fixed header repeated down the page");
    assert.ok(report.orange >= 80 && report.orange <= 92, `header band ${report.orange}px`);
    assert.deepEqual(report.hits, Array.from({ length: 40 }, () => 1));
    assert.equal(report.totop, 0, "back-to-top button covered content");
    assert.equal(report.chat, 0, "chat widget covered content");
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
  }
});
