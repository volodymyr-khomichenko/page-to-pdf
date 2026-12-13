import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import puppeteer from "puppeteer-core";

import { fileURLToPath } from "node:url";

const ext = process.env.PAGE_TO_PDF_EXT || fileURLToPath(new URL("../extension/", import.meta.url));
const redPng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const pages = {
  "/long": `<!doctype html><html><head><meta charset="utf-8"><title>Dashboard</title>
    <style>
      html,body{margin:0;background:#fff}
      header{position:sticky;top:0;height:64px;background:#2449D8;z-index:5}
      img{display:block;width:140px;height:80px;object-fit:fill}
      main{display:flex}
      article{width:900px}
      aside{width:280px;background:#111827}
      footer{height:48px;background:#cc2200}
    </style></head><body>
    <header id="bar" style="position: sticky !important; top: 0"></header>
    <img id="pic" alt="" data-src="${redPng}">
    <main><article style="height:3600px"></article><aside></aside></main>
    <footer id="end"></footer>
    </body></html>`,
  "/inner": `<!doctype html><html><head><meta charset="utf-8"><title>Inbox</title>
    <style>
      html,body{margin:0;height:100%;overflow:hidden;background:#fff}
      #list{height:100%;overflow:auto}
      .row{height:64px}
    </style></head><body><div id="list"></div>
    <script>
      const list = document.getElementById("list");
      for (let n = 1; n <= 24; n += 1) {
        const row = document.createElement("div");
        row.className = "row";
        row.style.background = "rgb(" + (20 + (n * 47) % 200) + "," + (20 + (n * 89) % 200) + "," + (20 + (n * 131) % 200) + ")";
        list.appendChild(row);
      }
    </script></body></html>`,
  "/zoom": `<!doctype html><html><head><meta charset="utf-8"><title>Zoom</title>
    <style>html,body{margin:0;background:#fff} footer{height:40px;background:#cc2200}</style></head>
    <body><div style="height:1500px"></div><footer></footer></body></html>`,
  "/locked": `<!doctype html><html><head><meta charset="utf-8"><title>Locked</title></head>
    <body style="margin:0;height:4200px;background:#fff">
      <div style="height:80px;background:#00aa00"></div>
      <div style="height:4040px"></div>
      <div style="height:80px;background:#cc2200"></div>
      <script>addEventListener("scroll", () => scrollTo(0, 0), true);</script>
    </body></html>`,
  "/shadow": `<!doctype html><html><head><meta charset="utf-8"><title>Shadow</title>
    <style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}#host{display:block;height:calc(100% - 48px)}footer{height:48px;background:#cc2200}</style>
    </head><body>
    <div id="host"></div><footer id="end"></footer>
    <script>
      const root = document.getElementById("host").attachShadow({ mode: "open" });
      root.innerHTML = '<style>#list{height:100%;overflow:auto}.row{height:40px}</style><div id="list"></div>';
      const list = root.getElementById("list");
      for (let n = 1; n <= 30; n += 1) {
        const row = document.createElement("div");
        row.className = "row";
        row.style.background = "rgb(" + (n * 8) + "," + (30 + n) + "," + (180 - n) + ")";
        list.appendChild(row);
      }
    </script></body></html>`,
  "/small": `<!doctype html><html><head><meta charset="utf-8"><title>Small</title></head>
    <body style="margin:0;background:#fff"><div style="height:180px;background:#2244aa"></div></body></html>`,
  "/other": `<!doctype html><html><head><meta charset="utf-8"><title>Other</title></head>
    <body style="margin:0;background:#111">Other tab</body></html>`,
  "/anchor": `<!doctype html><html><head><meta charset="utf-8"><title>Anchor</title></head>
    <body style="margin:0;background:#fff">
      <div style="height:2200px"></div>
      <div id="end" style="height:80px;background:#cc2200"></div>
    </body></html>`,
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

test("qa capture: pages, zoom, exports, delete, lock, restore", { timeout: 180000 }, async (t) => {
  const executablePath = await resolveChrome();
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") throw new Error("Chrome is required for the release capture test.");
    t.skip("No Chrome or Chromium found.");
    return;
  }
  const server = http.createServer((req, res) => {
    const body = pages[req.url] || pages["/small"];
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(body);
  });
  const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), "ptp-qa-"));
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

    async function captureActive() {
      await page.bringToFront();
      return worker.evaluate(async () => {
        const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        return globalThis.__capture(tabs[0]);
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
        if (!shot?.blob) return { missing: true, shot };
        const bitmap = await createImageBitmap(shot.blob);
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(bitmap, 0, 0);
        const height = bitmap.height;
        const width = bitmap.width;
        bitmap.close();
        const at = (x, y) => Array.from(ctx.getImageData(Math.min(width - 1, x), Math.min(height - 1, y), 1, 1).data);
        const runs = (x, rgb) => {
          let count = 0;
          let length = 0;
          let inside = false;
          const finish = () => {
            if (inside && length >= 8) count += 1;
            inside = false;
            length = 0;
          };
          for (let y = 0; y < height; y += 1) {
            const pixel = ctx.getImageData(x, y, 1, 1).data;
            const hit = Math.abs(pixel[0] - rgb[0]) + Math.abs(pixel[1] - rgb[1]) + Math.abs(pixel[2] - rgb[2]) <= 40;
            if (hit) {
              inside = true;
              length += 1;
            } else finish();
          }
          finish();
          return count;
        };
        return {
          width,
          height,
          incomplete: Boolean(shot.incomplete),
          truncated: Boolean(shot.truncated),
          header: runs(20, [36, 73, 216]),
          footer: runs(20, [204, 34, 0]),
          sample: at(20, 100),
          path: shot.capture?.path || "",
        };
      }, id);
    }

    await page.goto(`${origin}/long`, { waitUntil: "load" });
    await page.evaluate(() => window.scrollTo(0, 320));
    const captured = await captureActive();
    const restored = await page.evaluate(() => ({
      y: window.scrollY,
      progress: Boolean(document.getElementById("wp-progress")),
      capturing: document.documentElement.classList.contains("wp-capturing"),
      src: document.querySelector("#pic")?.getAttribute("src") || "",
      srcset: document.querySelector("#pic")?.hasAttribute("srcset") || false,
      loading: document.querySelector("#pic")?.getAttribute("loading") || "",
      sticky: getComputedStyle(document.querySelector("header")).position,
      style: document.querySelector("header")?.getAttribute("style") || "",
    }));
    assert.equal(captured.incomplete, false, "full dashboard was marked incomplete");
    assert.equal(captured.truncated, false);
    assert.ok(Math.abs(restored.y - 320) <= 2, `scroll restored to ${restored.y}`);
    assert.equal(restored.progress, false);
    assert.equal(restored.capturing, false);
    assert.equal(restored.src, "", "promoted image src was left behind");
    assert.equal(restored.srcset, false, "promoted image srcset was left behind");
    assert.equal(restored.loading, "", "promoted loading attribute was left behind");
    assert.equal(restored.sticky, "sticky");
    assert.match(restored.style, /position:\s*sticky\s*!important/i, restored.style);
    const dash = await inspect(captured.id);
    assert.equal(dash.header, 1, "sticky header repeated");
    assert.equal(dash.footer, 1, "footer missing or repeated");
    assert.ok(dash.sample[0] > 200 && dash.sample[0] > dash.sample[1] && dash.sample[0] > dash.sample[2], `lazy image pixel ${dash.sample}`);
    assert.ok(dash.height > 3400, `dashboard too short ${dash.height}`);
    assert.ok(dash.width > 1000, `dashboard was downscaled to ${dash.width}`);

    const resultTarget = await browser.waitForTarget(
      (target) => target.type() === "page" && target.url().includes("result.html"),
      { timeout: 10000 },
    );
    const result = await resultTarget.page();
    await result.waitForSelector("#png:not([disabled])", { timeout: 10000 });
    const storageNote = await result.$eval("#storage-note", (node) => node.textContent);
    assert.match(storageNote, /stored in this browser/i);
    const meta = await result.$eval("#meta", (node) => node.textContent);
    assert.doesNotMatch(meta, /30,000|not reached/i);
    const client = await result.createCDPSession();
    await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
    async function download(selector) {
      const before = new Set(fs.readdirSync(downloadDir));
      await result.click(selector);
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        const created = fs.readdirSync(downloadDir).filter((name) => !name.endsWith(".crdownload") && !before.has(name));
        if (created.length) return path.join(downloadDir, created[0]);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`no download for ${selector}`);
    }
    const pngFile = await download("#png");
    const oneFile = await download("#pdf");
    const a4File = await download("#a4");
    assert.equal(fs.readFileSync(pngFile).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    const onePdf = fs.readFileSync(oneFile).toString("latin1");
    const a4Pdf = fs.readFileSync(a4File).toString("latin1");
    const boxes = (text) => [...text.matchAll(/\/MediaBox \[0 0 ([0-9.]+) ([0-9.]+)\]/g)].map((match) => match.slice(1));
    const oneBoxes = boxes(onePdf);
    const a4Boxes = boxes(a4Pdf);
    assert.equal(oneBoxes.length, 1);
    assert.equal(oneBoxes[0][0], "595.28");
    assert.notEqual(oneBoxes[0][1], "841.89");
    assert.ok(a4Boxes.length >= 2, `expected several A4 pages, got ${a4Boxes.length}`);
    for (const box of a4Boxes) {
      assert.equal(box[0], "595.28");
      assert.equal(box[1], "841.89");
    }
    await result.click("#delete");
    await result.waitForFunction(() => /deleted/i.test(document.querySelector("#status")?.textContent || ""), {
      timeout: 5000,
    });
    const gone = await worker.evaluate(async (shotId) => {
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
      return shot;
    }, captured.id);
    assert.equal(gone, null);

    await page.goto(`${origin}/inner`, { waitUntil: "load" });
    const inbox = await captureActive();
    assert.equal(inbox.capture.path, "inner-scroll");
    assert.equal(inbox.incomplete, false);
    const inboxShot = await inspect(inbox.id);
    assert.ok(inboxShot.height > inboxShot.width, "inner list was not expanded");

    await page.goto(`${origin}/zoom`, { waitUntil: "load" });
    await page.bringToFront();
    const zoomSet = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      try {
        await chrome.tabs.setZoom(tab.id, 1.25);
        return await chrome.tabs.getZoom(tab.id);
      } catch (error) {
        return String(error?.message || error);
      }
    });
    if (typeof zoomSet !== "number") {
      await page.evaluate(() => {
        document.documentElement.style.zoom = "1.25";
      });
    }
    const zoomed = await captureActive();
    assert.equal(zoomed.incomplete, false, "zoomed page marked incomplete");
    const zoomShot = await inspect(zoomed.id);
    assert.equal(zoomShot.footer, 1, "zoomed footer missing or repeated");
    if (typeof zoomSet === "number") {
      await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        await chrome.tabs.setZoom(tab.id, 1);
      });
    }

    await page.goto(`${origin}/locked`, { waitUntil: "load" });
    const locked = await captureActive();
    assert.equal(locked.incomplete, true, "locked scroll reached the bottom");
    const lockedPage = await browser.waitForTarget(
      (target) => target.type() === "page" && target.url().includes(locked.id),
      { timeout: 10000 },
    );
    const lockedResult = await lockedPage.page();
    await lockedResult.waitForSelector("#copy:not(:disabled)");
    const note = await lockedResult.$eval("#meta", (node) => node.textContent);
    assert.match(note, /not reached/i);

    await page.goto(`${origin}/small`, { waitUntil: "load" });
    await page.bringToFront();
    const concurrent = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const first = globalThis.__capture(tab);
      let second = "";
      try {
        await globalThis.__capture(tab);
      } catch (error) {
        second = String(error?.message || error);
      }
      const done = await first;
      return { second, incomplete: done.incomplete, truncated: done.truncated };
    });
    assert.match(concurrent.second, /already running/i);
    assert.equal(concurrent.incomplete, false);
    assert.equal(concurrent.truncated, false);

    await page.bringToFront();
    const smallId = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return tab.id;
    });
    const other = await browser.newPage();
    await other.goto(`${origin}/other`, { waitUntil: "load" });
    await other.bringToFront();
    const foreign = await worker.evaluate(async (tabId) => {
      try {
        await globalThis.__assertOwnTab({ id: tabId });
        return "";
      } catch (error) {
        return String(error?.message || error);
      }
    }, smallId);
    assert.match(foreign, /another tab/i);
    await page.bringToFront();

    await page.goto(`${origin}/long`, { waitUntil: "load" });
    await page.evaluate(() => window.scrollTo(0, 400));
    await page.bringToFront();
    const cancelled = worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const pending = globalThis.__capture(tab);
      await new Promise((resolve) => setTimeout(resolve, 600));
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
    const cancelResult = await cancelled;
    const afterCancel = await page.evaluate(() => ({
      progress: Boolean(document.getElementById("wp-progress")),
      capturing: document.documentElement.classList.contains("wp-capturing"),
      y: window.scrollY,
    }));
    assert.equal(afterCancel.progress, false, "progress stayed after cancel");
    assert.equal(afterCancel.capturing, false);
    if (!cancelResult.ok) {
      assert.match(cancelResult.message, /interrupted/i);
      assert.ok(Math.abs(afterCancel.y - 400) <= 4, `scroll after cancel ${afterCancel.y}`);
    }

    await page.goto(`${origin}/shadow`, { waitUntil: "load" });
    await page.evaluate(() => {
      document.body.style.scrollBehavior = "smooth";
      document.getElementById("host").shadowRoot.getElementById("list").scrollTop = 40;
    });
    const shadow = await captureActive();
    assert.equal(shadow.capture.path, "inner-scroll");
    assert.equal(shadow.incomplete, false, "shadow list was reported complete incorrectly");
    const shadowShot = await worker.evaluate(async (shotId) => {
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
      const colors = [];
      let last = "";
      for (let y = 4; y < bitmap.height; y += 8) {
        const pixel = ctx.getImageData(24, y, 1, 1).data;
        const key = `${pixel[0]},${pixel[1]},${pixel[2]}`;
        if (key !== last) {
          colors.push(key);
          last = key;
        }
      }
      const height = bitmap.height;
      bitmap.close();
      return { height, colors, url: shot.url ?? null, incomplete: shot.incomplete };
    }, shadow.id);
    const rows = shadowShot.colors.filter((color) => !color.startsWith("204,"));
    assert.equal(new Set(rows).size, rows.length, `duplicated shadow rows ${rows.join(" | ")}`);
    assert.ok(rows.length >= 20, `missing shadow rows ${rows.length}`);
    assert.ok(shadowShot.colors.at(-1).startsWith("204,"), `footer missing ${shadowShot.colors.at(-1)}`);
    assert.equal(shadowShot.url, null);
    assert.ok(shadowShot.height > 900, `shadow capture too short ${shadowShot.height}`);
    const shadowState = await page.evaluate(() => {
      const list = document.getElementById("host").shadowRoot.getElementById("list");
      return {
        scroll: list.scrollTop,
        marked: list.hasAttribute("data-wp-scroller"),
        doc: document.documentElement.dataset.wpDoc || "",
        behavior: document.body.style.scrollBehavior,
        progress: Boolean(document.getElementById("wp-progress")),
      };
    });
    assert.ok(Math.abs(shadowState.scroll - 40) <= 2, `shadow scroll restored to ${shadowState.scroll}`);
    assert.equal(shadowState.marked, false);
    assert.equal(shadowState.doc, "");
    assert.equal(shadowState.behavior, "smooth");
    assert.equal(shadowState.progress, false);

    await page.goto(`${origin}/long`, { waitUntil: "load" });
    await page.evaluate(() => window.scrollTo(0, 180));
    await page.bringToFront();
    const hashed = worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const pending = globalThis.__capture(tab);
      await new Promise((resolve) => setTimeout(resolve, 400));
      try {
        const saved = await pending;
        return { ok: true, id: saved?.id || "", message: "" };
      } catch (error) {
        return { ok: false, id: "", message: String(error?.message || error) };
      }
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    await page.evaluate(() => { location.hash = "end"; });
    const hashResult = await hashed;
    const afterHash = await page.evaluate(() => ({
      y: window.scrollY,
      progress: Boolean(document.getElementById("wp-progress")),
      doc: document.documentElement.dataset.wpDoc || "",
    }));
    assert.equal(hashResult.ok, true, `fragment change was treated as navigation: ${hashResult.message}`);
    assert.equal(afterHash.progress, false);
    assert.equal(afterHash.doc, "");
    assert.ok(Math.abs(afterHash.y - 180) <= 4, `scroll after fragment ${afterHash.y}`);

    await page.goto(`${origin}/long`, { waitUntil: "load" });
    await page.bringToFront();
    const moved = await worker.evaluate(async (nextUrl) => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const pending = globalThis.__capture(tab);
      await new Promise((resolve) => setTimeout(resolve, 500));
      await chrome.tabs.update(tab.id, { url: nextUrl });
      try {
        const saved = await pending;
        return `saved ${saved?.id || ""}`;
      } catch (error) {
        return String(error?.message || error);
      }
    }, `${origin}/anchor#end`);
    assert.match(moved, /changed|navigat/i, moved);
    await page.waitForSelector("#end", { timeout: 10000 });
    await page.waitForFunction(() => document.getElementById("end").getBoundingClientRect().top < 900, { timeout: 5000 });
    const destination = await page.evaluate(() => {
      const end = document.getElementById("end");
      return {
        top: end.getBoundingClientRect().top,
        progress: Boolean(document.getElementById("wp-progress")),
        doc: document.documentElement.dataset.wpDoc || "",
        marked: Boolean(document.querySelector("[data-wp-scroller], [data-wp-img], [data-wp-sticky]")),
      };
    });
    assert.equal(destination.progress, false, "progress was painted onto the destination");
    assert.equal(destination.doc, "");
    assert.equal(destination.marked, false);
    assert.ok(destination.top < 900, `fragment destination scroll was overwritten, #end at ${destination.top}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.closeAllConnections?.();
    server.close();
    fs.rmSync(downloadDir, { recursive: true, force: true });
  }
});
