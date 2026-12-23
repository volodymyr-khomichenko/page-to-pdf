import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import http from "node:http";
import { fileURLToPath } from "node:url";
import test from "node:test";
import puppeteer from "puppeteer-core";
import { openCapturePopup } from "./capture-popup.mjs";

const extension = process.env.PAGE_TO_PDF_EXT || fileURLToPath(new URL("../extension/", import.meta.url));
const height = 1600;

for (const dpr of [1, 2]) {
  test(`Full Page native rows at browser zoom on DPR ${dpr}`, { timeout: 150000 }, async (t) => {
    const executablePath = process.env.PAGE_TO_PDF_NO_CHROME !== "1" &&
      [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium"].find((file) => file && existsSync(file));
    if (!executablePath) {
      if (process.env.REQUIRE_BROWSER === "1") assert.fail("Chrome is required for capture zoom coverage");
      return t.skip("No Chrome or Chromium found");
    }
    const server = http.createServer((_, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<!doctype html><body style="margin:0"><canvas style="display:block;width:80px;height:${height}px"></canvas>`);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    let browser;
    try {
      browser = await puppeteer.launch({
        executablePath, headless: false, pipe: true, enableExtensions: true, defaultViewport: null,
        args: ["--headless=new", "--no-sandbox", "--silent-debugger-extension-api", "--window-size=960,760",
          "--force-device-scale-factor=" + dpr],
      });
      const id = await browser.installExtension(extension);
      const worker = await (await browser.waitForTarget((target) =>
        target.type() === "service_worker" && target.url().startsWith(`chrome-extension://${id}/`))).worker();
      const source = await browser.newPage();
      await source.goto("http://127.0.0.1:" + server.address().port);
      const popup = await openCapturePopup(browser, id, source);
      await popup.close();
      const tab = await worker.evaluate(async () => {
        const visible = chrome.tabs.captureVisibleTab;
        globalThis.calls = [];
        chrome.tabs.captureVisibleTab = (...args) => {
          globalThis.calls.push(performance.now());
          return visible(...args);
        };
        return (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
      });
      for (const zoom of [0.8, 1, 1.25, 1.5, 1.75, 2]) {
        await source.bringToFront();
        await worker.evaluate((tabId, zoom) => chrome.tabs.setZoom(tabId, zoom), tab.id, zoom);
        await source.waitForFunction((scale) => Math.abs(devicePixelRatio - scale) < 0.001, {}, dpr * zoom);
        // Encode the physical row number so even one skipped or repeated line fails.
        await source.evaluate((height) => {
          const canvas = document.querySelector("canvas");
          canvas.width = Math.round(80 * devicePixelRatio);
          canvas.height = Math.round(height * devicePixelRatio);
          const ctx = canvas.getContext("2d");
          for (let y = 0; y < canvas.height; y++) {
            ctx.fillStyle = `rgb(${y & 255}, ${y >> 8}, 0)`;
            ctx.fillRect(0, y, canvas.width, 1);
          }
        }, height);
        const shot = await worker.evaluate((tab) => globalThis.__capture(tab), tab);
        t.diagnostic(`${zoom * 100}% ${shot.width}×${shot.height} ${shot.capture.line}`);
        assert.equal(shot.capture.path, "viewport-stitch");
        assert.equal(shot.incomplete, false);
        assert.equal(shot.width, 960 * dpr);
        assert.equal(shot.height, Math.round(height * zoom * dpr));
        const result = await (await browser.waitForTarget((target) => target.url().endsWith("result.html?id=" + shot.id))).asPage();
        await result.waitForSelector("#copy:not(:disabled)");
        const mismatch = await result.$eval("#shot", (img) => {
          const ctx = new OffscreenCanvas(1, img.naturalHeight).getContext("2d");
          ctx.drawImage(img, -20, 0);
          const pixels = ctx.getImageData(0, 0, 1, img.naturalHeight).data;
          for (let y = 0; y < img.naturalHeight; y++) {
            const row = pixels[y * 4] + pixels[y * 4 + 1] * 256;
            if (row !== y) return { y, row };
          }
          return null;
        });
        assert.equal(mismatch, null);
        await result.close();
      }
      assert.deepEqual(await worker.evaluate(() => globalThis.calls), []);
      if (dpr === 1) {
        // Request a genuinely oversized CDP surface. Exercise Chrome's real
        // fallback API and quota with the toolbar's activeTab grant.
        await source.bringToFront();
        const fallback = await worker.evaluate(async (tab) => {
          const send = chrome.debugger.sendCommand;
          chrome.debugger.sendCommand = (target, method, params) =>
            send(target, method, method === "Page.captureScreenshot" ? {
              ...params, captureBeyondViewport: true, clip: { x: 0, y: 0, width: 960, height: 1500, scale: 1 },
            } : params);
          const shot = await globalThis.__capture(tab);
          return { path: shot.capture.path, height: shot.height, calls: globalThis.calls };
        }, tab);
        assert.equal(fallback.path, "scroll-stitch");
        assert.equal(fallback.height, height * 2);
        assert.ok(fallback.calls.length >= 3);
        for (let i = 2; i < fallback.calls.length; i++) {
          assert.ok(fallback.calls[i] - fallback.calls[i - 2] >= 1000, "more than two calls in a second");
        }
      }
    } finally {
      await browser?.close();
      server.close();
    }
  });
}
