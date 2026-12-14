import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const extension = process.env.PAGE_TO_PDF_EXT || fileURLToPath(new URL("../extension/", import.meta.url));
const fixture = fs.readFileSync(new URL("../tests/fixtures/redemption-history.html", import.meta.url));
const colors = {
  footer: "#a81840", innerFooter: "#d07022", fixedHeader: "#2849bd",
  stickyHeader: "#7153a5", sidebar: "#176f78", chat: "#b457c7", card: "#dbe8ff", border: "#acbfe3",
};

test("bottom overlays leave captured rows intact and restore the source tab", { timeout: 90000 }, async (t) => {
  const executablePath = process.env.PAGE_TO_PDF_NO_CHROME !== "1"
    && [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium"].find((file) => file && fs.existsSync(file));
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") assert.fail("Chrome is required for the bottom overlay regression");
    return t.skip("No Chrome or Chromium found");
  }

  const server = http.createServer((_, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(fixture);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;

  try {
    browser = await puppeteer.launch({
      executablePath, headless: false, pipe: true, enableExtensions: true,
      args: ["--headless=new", "--no-sandbox", "--silent-debugger-extension-api",
        "--disable-background-timer-throttling", "--disable-renderer-backgrounding"],
    });
    const extensionId = await browser.installExtension(extension);
    const workerTarget = await browser.waitForTarget(
      (target) => target.type() === "service_worker" && target.url().includes(extensionId),
    );
    const worker = await workerTarget.worker();
    const page = await browser.newPage();
    await page.setViewport({ width: 960, height: 700, deviceScaleFactor: 1 });

    async function snapshot() {
      return page.evaluate(() => ({
        scroll: [window.scrollX, window.scrollY, document.querySelector("main").scrollTop],
        styles: [...document.querySelectorAll("html, header, #sticky-top, aside, footer, #inner-footer, #chat")]
          .map((element) => [element.getAttribute("style"), getComputedStyle(element).position]),
        progress: Boolean(document.querySelector("#wp-progress, #wp-hide-style, .wp-capturing")),
        marks: [...document.querySelectorAll("*")].flatMap((element) =>
          element.getAttributeNames().filter((name) => name.startsWith("data-wp-"))),
      }));
    }

    async function open(mode) {
      await page.goto(`${origin}/${mode}`);
      await page.bringToFront();
      await page.evaluate(() => {
        window.scrollTo({ top: 173, behavior: "instant" });
        document.querySelector("main").scrollTo({ top: 117, behavior: "instant" });
      });
      return snapshot();
    }

    async function capture() {
      await page.bringToFront();
      return worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        return globalThis.__capture(tab);
      });
    }

    async function inspect(id, save) {
      const result = await worker.evaluate(async ({ id, colors, save }) => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open("wholepage");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const shot = await new Promise((resolve, reject) => {
          const request = db.transaction("shots").objectStore("shots").get(id);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        db.close();
        const bitmap = await createImageBitmap(shot.blob);
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext("2d");
        context.drawImage(bitmap, 0, 0);
        const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
        const color = (x, y) => {
          const start = (y * bitmap.width + x) * 4;
          return "#" + pixels.slice(start, start + 3).reduce((hex, value) => hex + value.toString(16).padStart(2, "0"), "");
        };
        const runs = (x, rgb) => {
          const matches = [];
          for (let y = 0; y < bitmap.height; y++) {
            if (color(x, y) !== rgb) continue;
            const end = y;
            while (y + 1 < bitmap.height && color(x, y + 1) === rgb) y++;
            matches.push([end, y + 1]);
          }
          return matches;
        };
        return {
          width: bitmap.width, height: bitmap.height, scaled: shot.scaled,
          footer: runs(650, colors.footer), innerFooter: runs(650, colors.innerFooter),
          fixedHeader: runs(650, colors.fixedHeader), stickyHeader: runs(650, colors.stickyHeader),
          // Sample the background to the right of the sidebar label. Font metrics
          // differ between desktop Linux and the CI runner.
          sidebar: runs(100, colors.sidebar), chat: runs(910, colors.chat),
          card: color(650, 660), borders: runs(650, colors.border),
          png: save ? new Uint8Array(await shot.blob.arrayBuffer()).toBase64() : null,
        };
      }, { id, colors, save: Boolean(save) });
      if (save) {
        fs.mkdirSync(path.dirname(save), { recursive: true });
        fs.writeFileSync(save, Buffer.from(result.png, "base64"));
      }
      return result;
    }

    const before = await open("fixed");
    const cardBorders = await page.$$eval("article", (cards) =>
      cards.map((card) => {
        const top = Math.round(card.getBoundingClientRect().top + window.scrollY);
        return [top, top + 8];
      }),
    );
    const fixed = await capture();
    const pixels = await inspect(fixed.id, process.env.PAGE_TO_PDF_FIXED_EVIDENCE);
    assert.deepEqual(pixels.footer, [], "fixed footer covered content in the stitched image");
    assert.equal(pixels.card, colors.card, "third gift card was obscured");
    assert.deepEqual(pixels.fixedHeader, [[0, 40]]);
    assert.equal(pixels.stickyHeader.length, 1);
    assert.equal(pixels.sidebar.length, 1);
    assert.deepEqual(pixels.chat, [], "floating chat covered the first frame");
    assert.deepEqual(pixels.borders, cardBorders, "card rows shifted or repeated at a seam");
    const documentHeight = () => page.evaluate(() => document.documentElement.scrollHeight);
    assert.deepEqual([pixels.width, pixels.height, pixels.scaled, fixed.incomplete], [960, await documentHeight(), false, false]);
    assert.deepEqual(await snapshot(), before);

    const stickyBefore = await open("sticky");
    const sticky = await capture();
    const stickyPixels = await inspect(sticky.id);
    assert.deepEqual(stickyPixels.footer, [[sticky.height - 84, sticky.height]]);
    assert.equal(stickyPixels.card, colors.card);
    assert.deepEqual(await snapshot(), stickyBefore);

    const innerBefore = await open("inner");
    const inner = await capture();
    const innerPixels = await inspect(inner.id);
    assert.equal(inner.capture.path, "inner-scroll");
    assert.deepEqual(innerPixels.footer, []);
    assert.deepEqual(innerPixels.innerFooter, [[inner.height - 130, inner.height - 70]]);
    assert.equal(inner.incomplete, false);
    assert.deepEqual(await snapshot(), innerBefore);

    await open("short");
    const short = await capture();
    assert.equal(short.capture.path, "viewport");
    assert.deepEqual((await inspect(short.id)).footer, []);

    await open("clean");
    const clean = await capture();
    const cleanPixels = await inspect(clean.id);
    assert.deepEqual([clean.width, clean.height, clean.incomplete], [960, await documentHeight(), false]);
    assert.equal(cleanPixels.card, colors.card);
    assert.deepEqual(cleanPixels.footer, []);

    const recoveryBefore = await open("sticky");
    const cancelled = assert.rejects(capture(), /interrupted|detach/i);
    await page.waitForFunction(() => document.querySelector("#bottom").style.position === "relative" &&
      getComputedStyle(document.querySelector("#chat")).opacity === "0");
    await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      await chrome.debugger.detach({ tabId: tab.id });
    });
    await cancelled;
    assert.deepEqual(await snapshot(), recoveryBefore);

    const failureBefore = await open("fixed");
    await worker.evaluate(() => {
      const send = chrome.debugger.sendCommand;
      chrome.debugger.sendCommand = (...args) => {
        if (args[1] !== "Page.captureScreenshot") return send(...args);
        chrome.debugger.sendCommand = send;
        return Promise.reject(new Error("Injected screenshot failure"));
      };
    });
    await assert.rejects(capture(), /Injected screenshot failure/);
    assert.deepEqual(await snapshot(), failureBefore);
    const recovered = await capture();
    assert.equal(recovered.incomplete, false);
    assert.deepEqual((await inspect(recovered.id)).footer, []);
    assert.deepEqual(await snapshot(), failureBefore);
  } finally {
    await browser?.close();
    server.close();
  }
});
