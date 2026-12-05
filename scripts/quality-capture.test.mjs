import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import test from "node:test";
import puppeteer from "puppeteer-core";
import { fileURLToPath } from "node:url";
import { peakWorkingBytes, workingTileHeight } from "../extension/capture-rules.js";

const ext = process.env.PAGE_TO_PDF_EXT || fileURLToPath(new URL("../extension/", import.meta.url));

function tallPage(height) {
  const bar = 10;
  const foot = 20;
  const mid = Math.max(0, height - bar - foot);
  return `<!doctype html><html><head><meta charset="utf-8"><title>Tall ${height}</title>
    <style>html,body{margin:0;background:#fff}</style></head><body>
    <div id="bar" style="height:${bar}px;background:#000"></div>
    <p style="margin:0;height:10px;font:10px/10px Arial,sans-serif;color:#111">Readable 10px</p>
    <div style="height:${Math.max(0, mid - 10)}px"></div>
    <div id="end" style="height:${foot}px;background:#cc2200"></div>
    </body></html>`;
}

async function resolveChrome() {
  if (process.env.PAGE_TO_PDF_NO_CHROME === "1") return null;
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  for (const candidate of ["/usr/bin/google-chrome", "/usr/bin/chromium", "/opt/pw-browsers/chromium-1248/chrome-linux64/chrome"]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

test("native pixels on 1262×24000, 2400×7300, and 900×7000", { timeout: 300000 }, async (t) => {
  const executablePath = await resolveChrome();
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") throw new Error("Chrome is required for the release quality test.");
    t.skip("No Chrome or Chromium found.");
    return;
  }
  const pages = {
    "/h24000": tallPage(24000),
    "/h7300": tallPage(7300),
    "/h7000": tallPage(7000),
  };
  const server = http.createServer((req, res) => {
    const name = new URL(req.url || "/", "http://127.0.0.1").pathname;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(pages[name] || pages["/h7000"]);
  });
  let browser;
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address();
    const origin = `http://127.0.0.1:${port}`;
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
        "--enable-precise-memory-info",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--no-first-run",
        "--window-size=1280,900",
      ],
    });
    const extensionId = await browser.installExtension(ext);
    const workerTarget = await browser.waitForTarget(
      (target) => target.type() === "service_worker" && target.url().includes(extensionId),
      { timeout: 15000 },
    );
    const worker = await workerTarget.worker();
    const page = (await browser.pages())[0] || (await browser.newPage());
    const session = await page.createCDPSession();
    const { windowId } = await session.send("Browser.getWindowForTarget");

    async function setInner(width, height) {
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const inner = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
        if (Math.abs(inner.w - width) <= 2 && Math.abs(inner.h - height) <= 8) return inner;
        const { bounds } = await session.send("Browser.getWindowBounds", { windowId });
        await session.send("Browser.setWindowBounds", {
          windowId,
          bounds: {
            width: Math.max(200, (bounds.width || inner.w) + (width - inner.w)),
            height: Math.max(200, (bounds.height || inner.h) + (height - inner.h)),
            windowState: "normal",
          },
        });
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      return page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    }

    async function captureActive() {
      await page.bringToFront();
      return worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        const before = globalThis.performance?.memory?.usedJSHeapSize || 0;
        const started = Date.now();
        const shot = await globalThis.__capture(tab);
        const after = globalThis.performance?.memory?.usedJSHeapSize || 0;
        return {
          id: shot.id,
          incomplete: shot.incomplete,
          truncated: shot.truncated,
          path: shot.capture?.path || "",
          slices: shot.capture?.slices || 0,
          ms: Date.now() - started,
          heapBefore: before,
          heapAfter: after,
        };
      });
    }

    async function inspect(id) {
      return worker.evaluate(async (shotId) => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open("wholepage");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const shot = await new Promise((resolve, reject) => {
          const tx = db.transaction("shots", "readonly");
          const request = tx.objectStore("shots").get(shotId);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        db.close();
        const bitmap = await createImageBitmap(shot.blob);
        const top = new OffscreenCanvas(Math.min(bitmap.width, 80), 30);
        const topCtx = top.getContext("2d", { willReadFrequently: true });
        topCtx.drawImage(bitmap, 0, 0, top.width, top.height, 0, 0, top.width, top.height);
        let bar = 0;
        for (let y = 0; y < top.height; y += 1) {
          const pixel = topCtx.getImageData(4, y, 1, 1).data;
          if (pixel[0] < 40 && pixel[1] < 40 && pixel[2] < 40) bar += 1;
          else break;
        }
        const foot = new OffscreenCanvas(20, 16);
        const footCtx = foot.getContext("2d", { willReadFrequently: true });
        footCtx.drawImage(bitmap, 8, Math.max(0, bitmap.height - 12), 12, 12, 0, 0, 12, 12);
        const footer = Array.from(footCtx.getImageData(2, 2, 1, 1).data);
        const width = bitmap.width;
        const height = bitmap.height;
        bitmap.close();
        return {
          width,
          height,
          bar,
          footer,
          scaled: Boolean(shot.scaled),
          reason: shot.scaleReason || "",
          url: shot.url ?? null,
          error: shot.error ?? null,
          stack: shot.stack ?? null,
          bytes: shot.blob.size,
          incomplete: Boolean(shot.incomplete),
          truncated: Boolean(shot.truncated),
        };
      }, id);
    }

    const only = process.env.PAGE_TO_PDF_CASE || "";
    const cases = [
      ["/h24000", 1262, 900, 24000],
      ["/h7300", 2400, 800, 7300],
      ["/h7000", 900, 800, 7000],
    ].filter((item) => !only || item[0] === only);
    for (const [route, width, viewH, height] of cases) {
      const inner = await setInner(width, viewH);
      await page.goto(`${origin}${route}`, { waitUntil: "load" });
      await page.bringToFront();
      const captured = await captureActive();
      const shot = await inspect(captured.id);
      console.log(
        `QUALITY ${route} viewport ${inner.w}x${inner.h} image ${shot.width}x${shot.height} path=${captured.path} slices=${captured.slices} incomplete=${captured.incomplete} truncated=${captured.truncated} bar=${shot.bar}`,
      );
      assert.equal(captured.incomplete, false, `${route} incomplete ${shot.width}x${shot.height}`);
      assert.equal(shot.scaled, false, `${route} scaled: ${shot.reason}`);
      assert.equal(shot.reason, "");
      assert.equal(shot.url, null);
      assert.equal(shot.error, null);
      assert.equal(shot.stack, null);
      assert.ok(Math.abs(shot.width - inner.w) <= 4, `${route} width ${shot.width} vs viewport ${inner.w}`);
      assert.ok(Math.abs(shot.height - height) <= 80, `${route} height ${shot.height}, wanted ${height}`);
      assert.ok(shot.bar >= 8 && shot.bar <= 12, `${route} 10px bar became ${shot.bar}px`);
      assert.ok(shot.footer[0] > 180 && shot.footer[1] < 80, `${route} footer ${shot.footer}`);
      const peak = peakWorkingBytes(shot.width);
      console.log(
        `QUALITY ${route} ${shot.width}x${shot.height} bar=${shot.bar}px bytes=${shot.bytes} ms=${captured.ms} peakTile=${peak} heap ${captured.heapBefore}->${captured.heapAfter}`,
      );
      const rows = Math.min(shot.height, workingTileHeight(shot.width));
      assert.ok(rows * shot.width <= 8_000_000, "one working tile exceeds its pixel budget");
      if (shot.height > workingTileHeight(shot.width)) {
        assert.ok(peak < shot.width * shot.height * 4, "working tile is the whole image");
      }
      for (const extra of await browser.pages()) {
        if (extra !== page && extra.url().includes("result.html")) await extra.close().catch(() => {});
      }
    }

    const synthetic = await worker.evaluate(async () => {
      const canvas = new OffscreenCanvas(4200, 6000);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 4200, 6000);
      ctx.fillStyle = "#111111";
      ctx.fillRect(0, 0, 4200, 10);
      ctx.fillStyle = "#cc2200";
      ctx.fillRect(0, 5990, 4200, 10);
      const blob = await canvas.convertToBlob({ type: "image/png" });
      canvas.width = 0;
      canvas.height = 0;
      const id = crypto.randomUUID();
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("wholepage");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction("shots", "readwrite");
        tx.objectStore("shots").put(
          {
            blob,
            width: 4200,
            height: 6000,
            title: "Fixture",
            url: "https://secret.example/migrated",
            created: Date.now(),
          },
          id,
        );
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return id;
    });
    const resultTarget = await browser.newPage();
    await resultTarget.goto(`chrome-extension://${extensionId}/result.html?id=${synthetic}`, { waitUntil: "load" });
    await resultTarget.waitForSelector("#a4:not([disabled])", { timeout: 20000 });
    const meta = await resultTarget.$eval("#meta", (node) => node.textContent || "");
    const bodyText = await resultTarget.evaluate(() => document.body.innerText);
    assert.match(meta, /4200 × 6000/);
    assert.doesNotMatch(bodyText, /secret\.example/);
    await resultTarget.evaluate(() => {
      const create = URL.createObjectURL;
      URL.createObjectURL = (blob) => {
        if (blob.type === "application/pdf") window.testPdf = blob;
        return create(blob);
      };
    });
    for (const selector of ["#a4", "#pdf"]) {
      await resultTarget.click(selector);
      await resultTarget.waitForFunction(() => window.testPdf, { timeout: 90000 });
      const { status, pdf } = await resultTarget.evaluate(async () => {
        const blob = window.testPdf;
        window.testPdf = null;
        return {
          status: document.querySelector("#status").textContent,
          pdf: new TextDecoder("latin1").decode(await blob.arrayBuffer()),
        };
      });
      assert.equal(status, "");
      assert.doesNotMatch(pdf, /\/DCTDecode/);
      const tiles = [...pdf.matchAll(/\/Subtype \/Image \/Width (\d+) \/Height (\d+).*?\/FlateDecode/g)];
      assert.ok(tiles.length > 1);
      assert.equal(tiles.reduce((sum, match) => sum + Number(match[1]) * Number(match[2]), 0), 4200 * 6000);
    }
    console.log("QUALITY 4200x6000 capture uses native lossless tiles for both PDF formats");
    await resultTarget.close();
    for (const extra of await browser.pages()) {
      if (extra.url().includes("result.html")) await extra.close().catch(() => {});
    }

    await worker.evaluate(async () => {
      await new Promise((resolve, reject) => {
        const del = indexedDB.deleteDatabase("wholepage");
        del.onsuccess = () => resolve();
        del.onerror = () => reject(del.error);
        del.onblocked = () => resolve();
      });
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("wholepage", 2);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains("shots")) request.result.createObjectStore("shots");
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction("shots", "readwrite");
        tx.objectStore("shots").put(
          {
            title: "Legacy",
            url: "https://secret.example/old",
            stack: "at https://secret.example/old:1",
            error: "Error at https://secret.example/old",
            created: 1,
          },
          "legacy",
        );
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    });
    const legacy = await browser.newPage();
    await legacy.goto(`chrome-extension://${extensionId}/result.html?id=legacy`, { waitUntil: "load" });
    await legacy.waitForFunction(
      () => /Couldn't capture the page|Не вдалося зняти/i.test(document.body.innerText),
      { timeout: 15000 },
    );
    const legacyText = await legacy.evaluate(() => document.body.innerText);
    assert.doesNotMatch(legacyText, /secret\.example|stack/i);
    console.log("QUALITY legacy record migrated to an error code without the page address");
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.closeAllConnections?.();
    server.close();
  }
});
