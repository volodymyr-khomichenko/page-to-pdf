import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import puppeteer from "puppeteer-core";
import { PDF_PAGE_LIMIT, PDF_TILE_LIMIT } from "../extension/pdf.js";

const ext = process.env.PAGE_TO_PDF_EXT || fileURLToPath(new URL("../extension/", import.meta.url));
const pages = {
  "/long": `<!doctype html><html><head><meta charset="utf-8"><title>Long</title>
    <style>html,body{margin:0;background:#fff} footer{height:36px;background:#cc2200}</style></head>
    <body><div style="height:2200px"></div><footer></footer></body></html>`,
  "/small": `<!doctype html><html><head><meta charset="utf-8"><title>Small</title></head>
    <body style="margin:0;background:#fff"><div style="height:120px;background:#2244aa"></div></body></html>`,
  "/other": `<!doctype html><html><head><meta charset="utf-8"><title>Other</title></head>
    <body style="margin:0;background:#00ff00">Other</body></html>`,
};

async function resolveChrome() {
  if (process.env.PAGE_TO_PDF_NO_CHROME === "1") return null;
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  for (const candidate of ["/usr/bin/google-chrome", "/usr/bin/chromium", "/opt/pw-browsers/chromium-1248/chrome-linux64/chrome"]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

test("final qa: close, switch, cancel, tall pdf, delete", { timeout: 180000 }, async (t) => {
  const executablePath = await resolveChrome();
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") throw new Error("Chrome is required for the release QA test.");
    t.skip("No Chrome or Chromium found.");
    return;
  }
  const report = [];
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(pages[req.url] || pages["/small"]);
  });
  const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), "ptp-final-"));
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
        "--no-first-run",
        "--window-size=1280,800",
      ],
    });
    const extensionId = await browser.installExtension(ext);
    const workerTarget = await browser.waitForTarget(
      (target) => target.type() === "service_worker" && target.url().includes(extensionId),
      { timeout: 15000 },
    );
    const worker = await workerTarget.worker();
    const page = (await browser.pages())[0] || (await browser.newPage());

    await page.goto(`${origin}/long`, { waitUntil: "load" });
    await page.bringToFront();
    const closingId = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return tab.id;
    });
    const closing = worker.evaluate(async (tabId) => {
      try {
        const tab = await chrome.tabs.get(tabId);
        await globalThis.__capture(tab);
        return { ok: true, message: "" };
      } catch (error) {
        return { ok: false, message: String(error?.message || error) };
      }
    }, closingId);
    await new Promise((resolve) => setTimeout(resolve, 40));
    await page.close();
    const closed = await closing;
    const again = await browser.newPage();
    await again.goto(`${origin}/small`, { waitUntil: "load" });
    await again.bringToFront();
    const afterClose = await worker.evaluate(async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        const shot = await globalThis.__capture(tab);
        return { ok: true, id: shot.id, message: "" };
      } catch (error) {
        return { ok: false, id: "", message: String(error?.message || error) };
      }
    });
    assert.equal(afterClose.ok, true, `lock stuck after close: ${afterClose.message}`);
    report.push(`close-tab: first=${closed.ok ? "finished" : closed.message}; next capture=${afterClose.id}`);

    const live = await browser.newPage();
    await live.goto(`${origin}/long`, { waitUntil: "load" });
    await live.bringToFront();
    const liveId = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return { id: tab.id, windowId: tab.windowId };
    });
    const other = await browser.newPage();
    await other.goto(`${origin}/other`, { waitUntil: "load" });
    const switching = worker.evaluate(async (tabId) => {
      try {
        const tab = await chrome.tabs.get(tabId);
        const shot = await globalThis.__capture(tab);
        return { ok: true, id: shot.id, path: shot.capture?.path || "", message: "" };
      } catch (error) {
        return { ok: false, id: "", path: "", message: String(error?.message || error) };
      }
    }, liveId.id);
    for (let i = 0; i < 5; i += 1) {
      await other.bringToFront();
      await live.bringToFront();
    }
    const switched = await switching;
    await other.bringToFront();
    const refused = await worker.evaluate(async (tab) => {
      try {
        await globalThis.__captureVisible(tab);
        return "";
      } catch (error) {
        return String(error?.message || error);
      }
    }, liveId);
    assert.match(refused, /another tab/i);
    if (switched.ok) {
      const colors = await worker.evaluate(async (shotId) => {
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
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(bitmap, 0, 0);
        let green = 0;
        let footer = 0;
        for (let y = 0; y < bitmap.height; y += 8) {
          const pixel = ctx.getImageData(8, y, 1, 1).data;
          if (pixel[1] > 240 && pixel[0] < 20 && pixel[2] < 20) green += 1;
          if (Math.abs(pixel[0] - 204) + Math.abs(pixel[1] - 34) + Math.abs(pixel[2] - 0) <= 40) footer += 1;
        }
        bitmap.close();
        return { green, footer, height: bitmap.height };
      }, switched.id);
      assert.equal(colors.green, 0, "switched tab was captured");
      assert.ok(colors.footer > 0, "original page footer missing");
      report.push(`switch-tabs: kept original ${switched.path}, footer rows=${colors.footer}, foreign green=${colors.green}; visible-tab refused`);
    } else {
      report.push(`switch-tabs: cancelled (${switched.message}); visible-tab refused`);
    }
    await live.bringToFront();
    const afterSwitch = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      try {
        const shot = await globalThis.__capture(tab);
        return shot.id;
      } catch (error) {
        return String(error?.message || error);
      }
    });
    assert.match(afterSwitch, /^[0-9a-f-]{36}$/i, `could not capture after switching: ${afterSwitch}`);

    await live.goto(`${origin}/long`, { waitUntil: "load" });
    await live.bringToFront();
    const cancelPromise = worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const pending = globalThis.__capture(tab);
      await new Promise((resolve) => setTimeout(resolve, 350));
      try {
        await chrome.debugger.detach({ tabId: tab.id });
      } catch {
        /* already detached */
      }
      try {
        await pending;
        return { ok: true, message: "" };
      } catch (error) {
        return { ok: false, message: String(error?.message || error) };
      }
    });
    const cancelled = await cancelPromise;
    const restarted = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      try {
        const shot = await globalThis.__capture(tab);
        return { ok: true, id: shot.id, message: "" };
      } catch (error) {
        return { ok: false, id: "", message: String(error?.message || error) };
      }
    });
    assert.equal(restarted.ok, true, `restart failed: ${restarted.message}; cancel=${cancelled.message}`);
    report.push(`cancel-then-restart: first=${cancelled.ok ? "finished" : cancelled.message}; second=${restarted.id}`);

    const tall = await worker.evaluate(async () => {
      const width = 800;
      const height = 16000;
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d", { alpha: false });
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#2449D8";
      ctx.fillRect(0, 0, width, 48);
      ctx.fillStyle = "#cc2200";
      ctx.fillRect(0, height - 48, width, 48);
      const blob = await canvas.convertToBlob({ type: "image/png" });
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
          blob,
          width,
          height,
          title: "Tall",
          url: "https://example.test/tall",
          created: Date.now(),
        }, id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return { id, width, height, bytes: blob.size };
    });
    const result = await browser.newPage();
    const client = await result.createCDPSession();
    await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
    await result.goto(`chrome-extension://${extensionId}/result.html?id=${tall.id}`, { waitUntil: "load" });
    await result.waitForSelector("#png:not([disabled])", { timeout: 20000 });
    async function download(selector) {
      const before = new Set(fs.readdirSync(downloadDir));
      await result.click(selector);
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        const created = fs
          .readdirSync(downloadDir)
          .filter((name) => !name.endsWith(".crdownload") && !before.has(name));
        if (created.length) return path.join(downloadDir, created[0]);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`no download for ${selector}`);
    }
    const pngFile = await download("#png");
    const oneFile = await download("#pdf");
    const a4File = await download("#a4");
    const pngReady = await result.$eval("#png", (node) => ({
      disabled: node.disabled,
      busy: /Preparing/i.test(node.textContent || ""),
    }));
    assert.equal(pngReady.disabled, false);
    assert.equal(pngReady.busy, false);
    assert.equal(fs.readFileSync(pngFile).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    const onePdf = fs.readFileSync(oneFile).toString("latin1");
    const a4Pdf = fs.readFileSync(a4File).toString("latin1");
    assert.ok(onePdf.startsWith("%PDF-1.4"));
    assert.ok(a4Pdf.startsWith("%PDF-1.4"));
    const boxes = (text) => [...text.matchAll(/\/MediaBox \[0 0 ([0-9.]+) ([0-9.]+)\]/g)].map((match) => match.slice(1));
    const oneBoxes = boxes(onePdf);
    const a4Boxes = boxes(a4Pdf);
    assert.equal(oneBoxes.length, 1);
    assert.ok(Number(oneBoxes[0][1]) <= PDF_PAGE_LIMIT);
    assert.ok(Math.abs(Number(oneBoxes[0][0]) / Number(oneBoxes[0][1]) - tall.width / tall.height) < 1e-9);
    for (const pdf of [onePdf, a4Pdf]) {
      const rasters = [...pdf.matchAll(/\/Subtype \/Image \/Width (\d+) \/Height (\d+).*?\/Filter \/FlateDecode/g)];
      assert.ok(rasters.length > 1);
      assert.equal(rasters.reduce((rows, match) => rows + Number(match[2]), 0), tall.height);
      assert.ok(rasters.every((match) => Number(match[1]) === tall.width &&
        Number(match[1]) * Number(match[2]) <= PDF_TILE_LIMIT.maxPixels));
      assert.doesNotMatch(pdf, /\/DCTDecode/);
    }
    assert.ok(a4Boxes.length > 1);
    for (const box of a4Boxes) {
      assert.equal(box[0], "595.28");
      assert.equal(box[1], "841.89");
    }
    const scalingNote = await result.$eval("#status", (node) => node.textContent);
    assert.equal(scalingNote, "");
    report.push(
      `exports: png=${fs.statSync(pngFile).size}B pdf=${fs.statSync(oneFile).size}B native=${tall.width}x${tall.height} a4pages=${a4Boxes.length}`,
    );

    await result.click("#delete");
    await result.waitForFunction(() => /deleted/i.test(document.querySelector("#status")?.textContent || ""), {
      timeout: 5000,
    });
    await result.reload({ waitUntil: "load" });
    await result.waitForSelector("body");
    const reloaded = await result.evaluate(() => document.body.innerText);
    assert.match(reloaded, /already gone/i);
    const stored = await worker.evaluate(async (shotId) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("wholepage");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const shot = await new Promise((resolve, reject) => {
        const tx = db.transaction("shots", "readonly");
        const request = tx.objectStore("shots").get(shotId);
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return Boolean(shot);
    }, tall.id);
    assert.equal(stored, false);
    report.push("delete-reload: screenshot gone after reload");
    console.log(report.map((line) => `RESULT ${line}`).join("\n"));
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.closeAllConnections?.();
    server.close();
    fs.rmSync(downloadDir, { recursive: true, force: true });
  }
});
