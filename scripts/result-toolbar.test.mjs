import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import puppeteer from "puppeteer-core";

const extension = process.env.PAGE_TO_PDF_EXT || fileURLToPath(new URL("../extension/", import.meta.url));
const previewFixture = fs.readFileSync(new URL("../tests/fixtures/redemption-history.html", import.meta.url), "utf8");
const evidenceDir = process.env.PAGE_TO_PDF_TOOLBAR_EVIDENCE;
const desktopWidths = [1280, 1440, 1920, 2560];
const narrowWidths = [320, 390, 650, 768, 900, 901, 980, 981, 1050, 1051];

function findChrome() {
  if (process.env.PAGE_TO_PDF_NO_CHROME === "1") return null;
  return [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium",
    "/opt/pw-browsers/chromium-1248/chrome-linux64/chrome"].find((file) => file && fs.existsSync(file));
}

async function openResult(executablePath, ext, lang, source, { dpr = 1, cards = 10 } = {}) {
  const browser = await puppeteer.launch({
    executablePath,
    headless: false,
    pipe: true,
    enableExtensions: true,
    env: { ...process.env, LANG: lang === "fr" ? "fr_FR.UTF-8" : "en_US.UTF-8" },
    args: ["--no-sandbox", "--headless=new", "--disable-background-networking",
      `--lang=${lang}`, `--accept-lang=${lang}`],
  });
  try {
    const errors = [];
    const externalRequests = [];
    const id = await browser.installExtension(ext);
    const origin = `chrome-extension://${id}`;
    const page = await browser.newPage();
    if (!source) {
      await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: dpr });
      await page.setContent(previewFixture);
      await page.evaluate(async (cards) => {
        document.body.dataset.mode = "clean";
        const main = document.querySelector("main");
        for (let n = 7; n <= cards; n += 1) {
          const card = main.querySelector("article").cloneNode(true);
          card.querySelector("h2").textContent = `Gift ${n}`;
          main.append(card);
        }
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, cards);
      source = Buffer.from(await page.screenshot({ fullPage: true }));
    }
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("request", (request) => {
      if (request.url().startsWith("http")) externalRequests.push(request.url());
    });
    await page.goto(`${origin}/result.html`);
    page.on("dialog", (dialog) => dialog.dismiss());
    const shotId = await storeFixture(page, source);
    const url = `${origin}/result.html?id=${shotId}`;
    await page.goto(url);
    await page.waitForSelector("#copy:not([disabled])");
    return { source, browser, page, origin, url, errors, externalRequests };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

async function storeFixture(page, source) {
  return page.evaluate(async (png) => {
    const { putShot } = await import(chrome.runtime.getURL("idb.js"));
    const blob = new Blob([Uint8Array.fromBase64(png)], { type: "image/png" });
    const bitmap = await createImageBitmap(blob);
    const key = crypto.randomUUID();
    await putShot(key, {
      blob, width: bitmap.width, height: bitmap.height, title: "Redemption history",
      created: Date.now(),
    });
    bitmap.close();
    return key;
  }, source.toString("base64"));
}

async function snapshot(page, width, filename) {
  await page.setViewport({ width, height: width < 480 ? 844 : 900 });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  if (filename && evidenceDir) {
    fs.mkdirSync(evidenceDir, { recursive: true });
    await page.screenshot({ path: path.join(evidenceDir, filename) });
  }
}

async function assertLayout(page, width) {
  const layout = await page.evaluate(() => {
    const toolbar = document.querySelector(".toolbar");
    const controls = ["pdf", "a4", "png", "copy", "delete", "crop", "redact"]
      .map((id) => document.getElementById(id))
      .concat(document.querySelector("summary"), ...document.querySelectorAll("[data-ai-url]"));
    const rects = controls.map((element) => element.getBoundingClientRect());
    return {
      overflow: document.documentElement.scrollWidth > innerWidth,
      height: toolbar.offsetHeight,
      groups: [...toolbar.children].map((group) => [group.offsetWidth, group.offsetHeight]),
      sizes: rects.map(({ height, width, left, right }) => ({ height, width, left, right })),
      overlaps: rects.some((rect, i) => rects.slice(i + 1).some((next) =>
        rect.left < next.right && next.left < rect.right && rect.top < next.bottom && next.top < rect.bottom)),
      preview: document.querySelector("#shot").getBoundingClientRect().width,
    };
  });
  assert.equal(layout.overflow, false, `horizontal overflow at ${width}px`);
  assert.equal(layout.overlaps, false, `overlapping actions at ${width}px`);
  assert.ok(layout.sizes.every((button) => button.height >= 28 && button.height <= 32
    && button.width > 0 && button.left >= 0 && button.right <= width), `controls clipped at ${width}px`);
  if (desktopWidths.includes(width)) {
    assert.ok(layout.height >= 60 && layout.height <= 72,
      `toolbar height ${layout.height} at ${width}px; group sizes: ${JSON.stringify(layout.groups)}`);
    assert.ok(layout.sizes[1].right < layout.sizes[2].left && layout.sizes[3].right < layout.sizes[8].left,
      "PNG exports are separated from PDF exports and AI services");
    assert.ok(layout.sizes[4].left > 0.85 * width, "management actions are clustered with exports");
    assert.ok(layout.preview > 920, "preview is still limited by the old 920px cap");
  }
  return layout.height;
}

async function waitForStatus(page, pattern) {
  await page.waitForFunction((pattern) => new RegExp(pattern).test(document.querySelector("#status").textContent), {}, pattern);
}

test("result toolbar separates exports and keeps copy, privacy and deletion local", { timeout: 90000 }, async (t) => {
  const executablePath = findChrome();
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") assert.fail("Chrome is required for the result toolbar regression");
    return t.skip("No Chrome or Chromium found");
  }
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), "ptp-toolbar-"));
  const result = await openResult(executablePath, extension, "en-US");
  const { source, browser, page, origin, errors, externalRequests } = result;

  try {
    if (evidenceDir && process.env.PAGE_TO_PDF_TOOLBAR_BASELINE) {
      const baseline = await openResult(executablePath, process.env.PAGE_TO_PDF_TOOLBAR_BASELINE, "en-US", source);
      try {
        await snapshot(baseline.page, 1440, "toolbar-before-1440.png");
        await snapshot(baseline.page, 390, "toolbar-before-390.png");
      } finally {
        await baseline.browser.close();
      }
    }
    assert.equal(await page.$eval("#storage-note", (node) => node.textContent), "Stored in this browser");
    const dimensions = `${source.readUInt32BE(16)} × ${source.readUInt32BE(20)}`;
    assert.equal(await page.$eval("#meta", (node) => node.textContent), `Redemption history · ${dimensions}`);
    assert.deepEqual(await page.$$eval(".group-heading small", (labels) => labels.map((node) => node.textContent)),
      ["Save as PDF", "Save or copy image"]);
    assert.deepEqual(await page.$$eval(".toolbar button.primary", (buttons) => buttons.map((button) => button.id)),
      ["copy"]);
    assert.equal(await page.$eval("#ai-label", (label) => label.textContent), "Open in AI");
    assert.deepEqual(await page.$$eval("[data-ai-url]", (buttons) => buttons.map((button) => [
      button.title, button.getAttribute("aria-label"),
      button.firstElementChild.complete && button.firstElementChild.naturalWidth > 0,
    ])), ["ChatGPT", "Claude", "Gemini", "Grok", "Perplexity"].map((name) => [name, name, true]));
    for (const width of [...desktopWidths, ...narrowWidths]) {
      const filename = desktopWidths.includes(width) || width === 390 ? `toolbar-after-${width}.png` : undefined;
      await snapshot(page, width, filename);
      console.log(`TOOLBAR en-US ${width}px: ${await assertLayout(page, width)}px high, no overflow`);
    }

    await snapshot(page, 390);
    await page.keyboard.press("Tab");
    for (const name of ["pdf", "a4", "png", "copy", "ChatGPT", "Claude", "Gemini", "Grok",
      "Perplexity", "crop", "redact", "SUMMARY"]) {
      assert.deepEqual(await page.evaluate(() => {
        const button = document.activeElement;
        return [button.id || button.title || button.tagName, button.matches(":focus-visible")];
      }), [name, true]);
      if (name !== "SUMMARY") await page.keyboard.press("Tab");
    }
    assert.equal(await page.evaluate(() => document.activeElement.tagName), "SUMMARY");
    await page.keyboard.press("Enter");
    assert.ok(await page.$(".privacy[open]"));
    assert.match(await page.$eval(".privacy-panel p", (node) => node.textContent), /five successful screenshots/);
    assert.equal(await page.$eval(".privacy-panel", (node) => {
      const rect = node.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth;
    }), true);
    await page.keyboard.press("Tab");
    assert.deepEqual(await page.evaluate(() => {
      const { href, target, rel } = document.activeElement;
      return { href, target, rel };
    }), { href: "https://khomichenko.com/privacy-policy/#page-to-pdf", target: "_blank", rel: "noreferrer" });
    await page.keyboard.press("Escape");
    assert.equal(await page.$(".privacy[open]"), null);
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.id), "delete");

    await snapshot(page, 1440);
    await page.bringToFront();
    await browser.defaultBrowserContext().overridePermissions(origin, ["clipboard-read", "clipboard-write"]);
    await browser.defaultBrowserContext().setDownloadBehavior({ policy: "allow", downloadPath: downloads });
    const tabCount = (await browser.pages()).length;
    await page.click("#copy");
    await waitForStatus(page, "^Image copied\\. Paste into your AI chat with Ctrl\\+V\\.$");
    const copied = await page.evaluate(async (png) => {
      const [item] = await navigator.clipboard.read();
      const blob = await item.getType("image/png");
      async function pixels(image) {
        const bitmap = await createImageBitmap(image);
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext("2d");
        ctx.drawImage(bitmap, 0, 0);
        const digest = await crypto.subtle.digest("SHA-256", ctx.getImageData(0, 0, bitmap.width, bitmap.height).data);
        return [bitmap.width, bitmap.height, new Uint8Array(digest).toBase64()];
      }
      return {
        clipboard: await pixels(blob),
        stored: await pixels(new Blob([Uint8Array.fromBase64(png)], { type: "image/png" })),
      };
    }, source.toString("base64"));
    assert.deepEqual(copied.clipboard, copied.stored);
    assert.deepEqual(fs.readdirSync(downloads), []);
    assert.equal((await browser.pages()).length, tabCount);
    await snapshot(page, 1440, "toolbar-copy-confirmation.png");

    await page.evaluate(() => {
      Object.defineProperty(navigator, "userAgentData", { value: { platform: "macOS" }, configurable: true });
    });
    await page.click("#copy");
    await waitForStatus(page, "^Image copied\\. Paste into your AI chat with Cmd\\+V\\.$");

    await page.evaluate(() => {
      Clipboard.prototype.write = async () => { throw new DOMException("denied", "NotAllowedError"); };
    });
    await page.click("#copy");
    await waitForStatus(page, "Could not copy the image.*Download.*PNG");
    assert.deepEqual(fs.readdirSync(downloads), []);
    assert.equal((await browser.pages()).length, tabCount);
    await snapshot(page, 390, "toolbar-clipboard-failure.png");

    async function download(id, filename) {
      await page.waitForSelector(`${id}:not(:disabled)`);
      await page.click(id);
      const file = path.join(downloads, filename);
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        if (fs.existsSync(file)) return fs.readFileSync(file);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const status = await page.$eval("#status", (node) => node.textContent);
      assert.fail(`Missing download: ${filename}. Result status: ${status || "(empty)"}`);
    }

    const png = await download("#png", "Redemption history.png");
    assert.deepEqual(png, source);
    const pdf = await download("#pdf", "Redemption history.pdf");
    const a4 = await download("#a4", "Redemption history-a4.pdf");
    for (const file of [pdf, a4]) assert.equal(file.subarray(0, 5).toString(), "%PDF-");
    assert.match(pdf.toString("latin1"), /\/Type \/Pages \/Count 1\b/);
    const pages = a4.toString("latin1").match(/\/Type \/Pages \/Count (\d+)/);
    assert.ok(Number(pages?.[1]) > 1, `A4 page count ${pages?.[1]} for a ${dimensions} PNG (${a4.length} bytes)`);
    console.log(`TOOLBAR exports: original ${dimensions} PNG, single-page PDF, ${pages[1]}-page A4 PDF`);
    assert.equal((await browser.pages()).length, tabCount);

    await page.click("#delete");
    await waitForStatus(page, "Screenshot deleted from this browser");
    assert.equal(await page.$("#shot:not([hidden])"), null);
    await page.reload();
    await page.waitForSelector(".error");
    assert.match(await page.$eval(".error", (error) => error.textContent), /already gone/);
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  } finally {
    await browser.close();
    fs.rmSync(downloads, { recursive: true, force: true });
  }

  const foreignLocale = await openResult(executablePath, extension, "fr", source);
  try {
    const { page } = foreignLocale;
    assert.match(await page.evaluate(() => chrome.i18n.getUILanguage()), /^fr/i);
    assert.equal(await page.evaluate(() => document.documentElement.lang), "en");
    assert.deepEqual(await page.$$eval(".actions .label", (labels) => labels.map((node) => node.textContent)),
      ["One page", "A4", "Download", "Copy"]);
    assert.equal(await page.$eval("summary", (node) => node.textContent), "Privacy");
    assert.equal(await page.$eval("#delete", (node) => node.textContent), "Delete");
    await enterCrop(page);
    assert.equal(await page.$eval("#crop-apply", (node) => node.textContent), "Apply");
    assert.equal(await page.$eval("#crop-cancel", (node) => node.textContent), "Cancel");
    assert.match(await page.$eval("#crop-dimensions", (node) => node.textContent), / px$/);
    assert.deepEqual(foreignLocale.errors, []);
    assert.deepEqual(foreignLocale.externalRequests, []);
  } finally {
    await foreignLocale.browser.close();
  }
});

const cropEvidence = process.env.PAGE_TO_PDF_CROP_EVIDENCE;

async function cropScreenshot(page, name) {
  if (!cropEvidence) return;
  fs.mkdirSync(cropEvidence, { recursive: true });
  await page.screenshot({ path: path.join(cropEvidence, `crop-${name}.png`) });
}

async function visibleImage(page) {
  return page.$eval("#shot", (image) => {
    const { left, top, width, height } = image.getBoundingClientRect();
    return { left, top, width, height, nativeWidth: image.naturalWidth, nativeHeight: image.naturalHeight, src: image.src };
  });
}

async function dragImage(page, left, top, right, bottom) {
  const image = await visibleImage(page);
  const x = (value) => image.left + value * image.width / image.nativeWidth;
  const y = (value) => image.top + value * image.height / image.nativeHeight;
  await page.mouse.move(x(left), y(top));
  await page.mouse.down();
  await page.mouse.move(x(right), y(bottom), { steps: 4 });
  await page.mouse.up();
}

async function assertExportsLocked(page, locked) {
  assert.deepEqual(await page.$$eval("#png, #copy, #pdf, #a4", (buttons) => buttons.map((button) => button.disabled)),
    Array(4).fill(locked));
}

async function enterCrop(page) {
  await page.focus("#crop");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#crop-bar:not([hidden])");
}

async function imagePixels(page, spec) {
  return page.evaluate(async ({ image, type = "image/png", rectangle, clipboard }) => {
    let blob;
    if (clipboard) {
      const [item] = await navigator.clipboard.read();
      blob = await item.getType("image/png");
    } else if (image) {
      blob = new Blob([Uint8Array.fromBase64(image)], { type });
    } else {
      blob = await (await fetch(document.querySelector("#shot").src)).blob();
    }
    const bitmap = await (rectangle ? createImageBitmap(blob, ...rectangle) : createImageBitmap(blob));
    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d");
      ctx.drawImage(bitmap, 0, 0);
      const { width, height } = bitmap;
      const { data } = ctx.getImageData(0, 0, width, height);
      const digest = await crypto.subtle.digest("SHA-256", data);
      const samples = [0.15, 0.45, 0.8].map((fraction) => {
        const start = (Math.floor(height * fraction) * width + Math.floor(width / 2)) * 4;
        return Array.from(data.subarray(start, start + 3));
      });
      return { width, height, digest: new Uint8Array(digest).toBase64(), samples };
    } finally {
      bitmap.close();
    }
  }, spec);
}

async function readDownload(page, downloads, button, filename) {
  const file = path.join(downloads, filename);
  await page.waitForSelector(`${button}:not(:disabled)`);
  await page.click(button);
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (fs.existsSync(file)) return fs.readFileSync(file);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Missing crop export: ${filename}`);
}

test("crop exports the exact selected pixels and protects the original", { timeout: 90000 }, async (t) => {
  const executablePath = findChrome();
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") assert.fail("Chrome is required for the crop regression");
    return t.skip("No Chrome or Chromium found");
  }
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), "ptp-crop-"));
  const { browser, page, origin, source, errors, externalRequests } =
    await openResult(executablePath, extension, "en-US", undefined, { dpr: 2 });
  try {
    await page.setViewport({ width: 1440, height: 1100, deviceScaleFactor: 2 });
    await page.bringToFront();
    await browser.defaultBrowserContext().overridePermissions(origin, ["clipboard-read", "clipboard-write"]);
    await browser.defaultBrowserContext().setDownloadBehavior({ policy: "allow", downloadPath: downloads });
    await page.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.setZoom(tab.id, 1.25);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const original = await visibleImage(page);
    const encodedOriginal = source.toString("base64");
    assert.ok(original.nativeWidth >= 2800 && original.width < original.nativeWidth / 2, "expected a scaled HiDPI fixture");
    assert.equal(await page.$("#crop-reset:not([hidden])"), null);

    await enterCrop(page);
    await assertExportsLocked(page, true);
    assert.equal(await page.$eval("#crop-dimensions", (node) => node.textContent),
      `${original.nativeWidth} × ${original.nativeHeight} px`);
    await page.click("#crop-apply");
    assert.equal((await visibleImage(page)).src, original.src, "full selection should reuse the original");
    assert.equal(await page.$("#crop-reset:not([hidden])"), null);

    await enterCrop(page);
    const current = await visibleImage(page);
    await page.mouse.click(current.left + 50, current.top + 50);
    assert.equal(await page.$eval("#crop-apply", (node) => node.disabled), true);
    assert.equal(await page.$eval("#crop-dimensions", (node) => node.textContent), "Select an area.");
    await assertExportsLocked(page, true);
    await page.keyboard.press("Escape");
    assert.equal((await visibleImage(page)).src, original.src);

    await enterCrop(page);
    await dragImage(page, 780, 425, 1480, 1605);
    const selected = await page.$eval("#crop-surface", (element) => {
      const img = document.querySelector("#shot");
      const edge = (property, length) => Math.round(parseFloat(element.style.getPropertyValue(property)) * length / 100);
      return [edge("--left", img.naturalWidth), edge("--top", img.naturalHeight),
        edge("--right", img.naturalWidth), edge("--bottom", img.naturalHeight)];
    });
    assert.ok(selected.every((value, i) => Math.abs(value - [780, 425, 1480, 1605][i]) <= 2),
      `incorrect scaled selection: ${selected}`);

    const handle = '[data-resize="se"]';
    const box = await (await page.$(handle)).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    const movedRight = await page.$eval("#crop-surface", (element) =>
      Math.round(parseFloat(element.style.getPropertyValue("--right")) * document.querySelector("#shot").naturalWidth / 100));
    assert.ok(movedRight > selected[2], "pointer handle extends the crop");
    await page.focus(handle);
    assert.equal(await page.$eval(handle, (element) => element === document.activeElement), true);
    await page.keyboard.press("ArrowDown");
    selected[2] = movedRight;
    selected[3] += 1;
    const [left, top, right, bottom] = selected;
    const width = right - left;
    const height = bottom - top;
    assert.equal(await page.$eval("#crop-dimensions", (node) => node.textContent), `${width} × ${height} px`);
    await cropScreenshot(page, "selection");

    const expected = await imagePixels(page, { image: encodedOriginal, rectangle: [left, top, width, height] });
    await page.click("#crop-apply");
    await waitForStatus(page, "Crop applied");
    assert.deepEqual(await imagePixels(page, {}), expected);
    const storedHash = await page.evaluate(async () => {
      const { getShot } = await import(chrome.runtime.getURL("idb.js"));
      const id = new URLSearchParams(location.search).get("id");
      const { blob } = await getShot(id);
      const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
      return new Uint8Array(digest).toBase64();
    });
    assert.equal(storedHash, createHash("sha256").update(source).digest("base64"), "crop modified the stored original");
    assert.match(await page.$eval("#meta", (node) => node.textContent), new RegExp(`${width} × ${height}`));
    await cropScreenshot(page, "applied");
    const applied = await visibleImage(page);

    await page.click("#copy");
    await waitForStatus(page, "Image copied");
    assert.deepEqual(await imagePixels(page, { clipboard: true }), expected);
    assert.deepEqual(fs.readdirSync(downloads), []);
    const png = await readDownload(page, downloads, "#png", "Redemption history.png");
    assert.deepEqual(await imagePixels(page, { image: png.toString("base64") }), expected);

    const pdf = await readDownload(page, downloads, "#pdf", "Redemption history.pdf");
    const a4 = await readDownload(page, downloads, "#a4", "Redemption history-a4.pdf");
    const sliceHeight = Math.floor(width * 841.89 / 595.28);
    for (const [file, heights] of [[pdf, [height]], [a4, [sliceHeight, height - sliceHeight]]]) {
      const rasters = inspectPdfImages(file, heights.map((h) => [width, h]));
      let offset = 0;
      for (const raster of rasters) {
        const sourcePixels = await imagePixels(page, { image: encodedOriginal, rectangle: [left, top + offset, width, raster.height] });
        assert.equal(rasterDigest(raster), sourcePixels.digest);
        offset += raster.height;
      }
    }

    await enterCrop(page);
    await dragImage(page, 50, 50, 180, 200);
    await page.click("#crop-cancel");
    assert.equal((await visibleImage(page)).src, applied.src);
    await assertExportsLocked(page, false);

    await enterCrop(page);
    await dragImage(page, 50, 50, 51, 51);
    assert.equal(await page.$eval("#crop-dimensions", (node) => node.textContent), "1 × 1 px");
    await page.click("#crop-apply");
    await waitForStatus(page, "Crop applied");
    assert.deepEqual(await imagePixels(page, {}), await imagePixels(page, {
      image: encodedOriginal, rectangle: [left + 50, top + 50, 1, 1],
    }));

    await page.click("#crop-reset");
    await waitForStatus(page, "Original screenshot restored");
    await assertExportsLocked(page, false);
    assert.deepEqual(await imagePixels(page, {}), await imagePixels(page, { image: encodedOriginal }));
    await cropScreenshot(page, "restored");

    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await enterCrop(page);
    const small = await visibleImage(page);
    await dragImage(page, 450, 200, 2400, 1600);
    await cropScreenshot(page, "narrow");
    assert.ok(small.width < small.nativeWidth);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.evaluate(() => {
      const original = OffscreenCanvas.prototype.convertToBlob;
      OffscreenCanvas.prototype.convertToBlob = async function (...args) {
        OffscreenCanvas.prototype.convertToBlob = original;
        throw new Error("Simulated encoder failure");
      };
    });
    await page.locator("#crop-apply").click();
    await page.waitForFunction(() => document.querySelector("#crop-status").textContent.includes("Could not crop"));
    await assertExportsLocked(page, true);
    await page.keyboard.press("Escape");
    await assertExportsLocked(page, false);
    assert.deepEqual(await imagePixels(page, {}), await imagePixels(page, { image: encodedOriginal }));
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
    console.log(`CROP exact PNG and clipboard, single/A4 image samples, 1px repeated crop, reset, error recovery. HiDPI ${original.nativeWidth} × ${original.nativeHeight}.`);
  } finally {
    await browser.close();
    fs.rmSync(downloads, { recursive: true, force: true });
  }
});

test("long crop keeps the controls reachable and PNG canvas allocations bounded", { timeout: 90000 }, async (t) => {
  const executablePath = findChrome();
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") assert.fail("Chrome is required for the long crop regression");
    return t.skip("No Chrome or Chromium found");
  }
  const { browser, page, errors, source } = await openResult(executablePath, extension, "en-US", undefined, { cards: 35 });
  try {
    await page.setViewport({ width: 1280, height: 850 });
    await page.click("#crop");
    const img = await visibleImage(page);
    const x = img.left + 100;
    await page.mouse.move(x, img.top + 120);
    await page.mouse.down();
    await page.mouse.move(x + 120, 600);
    await page.mouse.wheel({ deltaY: 1500 });
    await page.waitForFunction(() => scrollY > 1000);
    await page.mouse.up();
    const height = Number((await page.$eval("#crop-dimensions", (node) => node.textContent)).match(/× (\d+)/)?.[1]);
    assert.ok(height > 1500, "selection didn't follow scrolling");
    assert.equal(await page.$eval("#crop-bar", (bar) => Math.round(bar.getBoundingClientRect().top)), 0);
    await page.click("#crop-cancel");
    await page.evaluate(() => window.scrollTo(0, 0));

    await page.click("#crop");
    await page.focus('[data-resize="nw"]');
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowUp");
    assert.equal(await page.$eval("#crop-dimensions", (node) => node.textContent),
      `${img.nativeWidth} × ${img.nativeHeight} px`, "resize must stay within the image");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    await page.evaluate(() => {
      window.allocatedBands = [];
      window.OffscreenCanvas = new Proxy(OffscreenCanvas, {
        construct(target, args) {
          window.allocatedBands.push(args);
          return Reflect.construct(target, args);
        },
      });
    });
    await page.click("#crop-apply");
    await waitForStatus(page, "Crop applied");
    const bands = await page.evaluate(() => window.allocatedBands);
    assert.ok(bands.length >= 2 && bands.every(([width, rows]) => width * rows <= 8_000_000), JSON.stringify(bands));
    const preview = await visibleImage(page);
    assert.deepEqual([preview.nativeWidth, preview.nativeHeight], [img.nativeWidth - 1, img.nativeHeight - 1]);
    const seam = bands[0][1] - 2;
    assert.deepEqual(await imagePixels(page, { rectangle: [140, seam, 12, 8] }),
      await imagePixels(page, { image: source.toString("base64"), rectangle: [141, seam + 1, 12, 8] }));
    assert.deepEqual(errors, []);
    console.log(`CROP long ${preview.nativeWidth} × ${preview.nativeHeight}; ${bands.length} bands, largest ${Math.max(...bands.map(([w, h]) => w * h))} pixels.`);
  } finally {
    await browser.close();
  }
});

const redactEvidence = process.env.PAGE_TO_PDF_REDACT_EVIDENCE;

async function redactScreenshot(page, name) {
  if (!redactEvidence) return;
  fs.mkdirSync(redactEvidence, { recursive: true });
  await page.screenshot({ path: path.join(redactEvidence, `redact-${name}.png`) });
}

async function enterRedact(page) {
  await page.focus("#redact");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#redact-bar:not([hidden])");
}

async function getBoxes(page) {
  return page.$$eval(".redaction-box", (boxes) => {
    const { naturalWidth: width, naturalHeight: height } = document.querySelector("#shot");
    return boxes.map(({ style }) => [
      Math.round(parseFloat(style.left) * width / 100),
      Math.round(parseFloat(style.top) * height / 100),
      Math.round((100 - parseFloat(style.right)) * width / 100),
      Math.round((100 - parseFloat(style.bottom)) * height / 100),
    ]);
  });
}

async function previewPng(page) {
  return Buffer.from(await page.$eval("#shot", async ({ src }) =>
    new Uint8Array(await (await fetch(src)).arrayBuffer()).toBase64()), "base64");
}

// Independently replace the RGBA bytes in the fixture to model the expected
// output, or generate a second original whose sensitive pixels differ.
async function overwriteFixture(page, source, boxes, color) {
  return Buffer.from(await page.evaluate(async ({ source, boxes, color }) => {
    const original = await createImageBitmap(new Blob([Uint8Array.fromBase64(source)], { type: "image/png" }));
    const canvas = new OffscreenCanvas(original.width, original.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(original, 0, 0);
    original.close();
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (const [left, top, right, bottom] of boxes) {
      for (let y = top; y < bottom; y += 1) {
        for (let x = left; x < right; x += 1) pixels.data.set(color, (y * canvas.width + x) * 4);
      }
    }
    ctx.putImageData(pixels, 0, 0);
    return new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()).toBase64();
  }, { source: source.toString("base64"), boxes, color }), "base64");
}

async function collectRedactedExports(page, directory) {
  await page.waitForSelector("#copy:not(:disabled)");
  await page.click("#copy");
  await waitForStatus(page, "Image copied");
  const clipboard = await imagePixels(page, { clipboard: true });
  const png = await readDownload(page, directory, "#png", "Redemption history-redacted.png");
  const pdf = await readDownload(page, directory, "#pdf", "Redemption history-redacted.pdf");
  const a4 = await readDownload(page, directory, "#a4", "Redemption history-redacted-a4.pdf");
  return { clipboard, png, pdf, a4 };
}

function inspectPdfImages(pdf, sizes) {
  const text = pdf.toString("latin1");
  assert.match(text, /^%PDF-1\.4/);
  assert.doesNotMatch(text, /\/(Annots|EmbeddedFiles?|Filespec|OCG|OCProperties|Metadata|SMask)\b/);
  const images = [...text.matchAll(/\/Subtype \/Image \/Width (\d+) \/Height (\d+).*?\/Length (\d+) >>\nstream\n/g)];
  assert.equal([...text.matchAll(/\d+ 0 obj\n/g)].length, 2 + sizes.length * 3,
    "PDF contains objects other than its catalog, pages, draw streams and raster images");
  assert.deepEqual(images.map((match) => [Number(match[1]), Number(match[2])]), sizes);
  return images.map((match) => {
    const [, widthText, heightText, length] = match;
    const width = Number(widthText);
    const height = Number(heightText);
    assert.ok(match[0].includes(`/Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${width} >>`));
    const start = match.index + match[0].length;
    const bytes = pdf.subarray(start, start + Number(length));
    const data = inflateSync(bytes);
    const stride = width * 3 + 1;
    assert.equal(data.length, stride * height);
    const rgba = Buffer.alloc(width * height * 4, 255);
    for (let y = 0; y < height; y += 1) {
      const filter = data[y * stride];
      assert.ok(filter === 1 || filter === 2, `invalid filter ${filter}`);
      for (let x = 0; x < width; x += 1) {
        const pixel = (y * width + x) * 4;
        for (let channel = 0; channel < 3; channel += 1) {
          const prior = filter === 1 ? (x && rgba[pixel - 4 + channel]) : (y && rgba[pixel - 4 * width + channel]);
          rgba[pixel + channel] = data[y * stride + 1 + x * 3 + channel] + prior;
        }
      }
    }
    return { width, height, rgba, bytes };
  });
}

function rasterDigest(raster) {
  return createHash("sha256").update(raster.rgba).digest("base64");
}

test("redaction exports are independent of the original pixels beneath the rectangles", { timeout: 90000 }, async (t) => {
  const executablePath = findChrome();
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") assert.fail("Chrome is required for the redaction regression");
    return t.skip("No Chrome or Chromium found");
  }
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), "ptp-redact-"));
  const { browser, page, origin, source, errors, externalRequests } =
    await openResult(executablePath, extension, "en-US", undefined, { dpr: 2 });
  try {
    await page.setViewport({ width: 1440, height: 1100, deviceScaleFactor: 2 });
    await page.bringToFront();
    const context = browser.defaultBrowserContext();
    await context.overridePermissions(origin, ["clipboard-read", "clipboard-write"]);
    await context.setDownloadBehavior({ policy: "allow", downloadPath: downloads });
    await page.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.setZoom(tab.id, 1.25);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });

    await enterCrop(page);
    await dragImage(page, 650, 300, 1300, 1550);
    await page.click("#crop-apply");
    await waitForStatus(page, "Crop applied");
    await page.click("#zoom-native");
    const basePng = await previewPng(page);
    const base = await visibleImage(page);
    assert.ok(base.nativeHeight > 1.5 * base.nativeWidth);

    await enterRedact(page);
    await assertExportsLocked(page, true);
    assert.equal(await page.$eval("#redact-apply", (button) => button.disabled), true);
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    assert.equal((await getBoxes(page)).length, 1, "keyboard selection was not added");
    await page.keyboard.press("Escape");
    assert.equal((await visibleImage(page)).src, base.src);

    // Bounds are in source pixels. The first rectangle touches the top and left
    // edges, the second overlaps it, and the third is one pixel.
    const draws = [[160, 155, -8, -8], [90, 90, 325, 235]];
    async function drawFromTop(draw, count) {
      await page.evaluate(async () => {
        window.scrollTo({ left: 0, top: 0, behavior: "instant" });
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      await dragImage(page, ...draw);
      assert.equal((await getBoxes(page)).length, count, `Pointer redaction ${count} did not commit`);
    }
    async function drawSinglePixel() {
      // Browser zoom and DPR can quantize a one-pixel mouse drag. Use the
      // keyboard to select exactly one source pixel below the pointer regions.
      const scroll = await page.evaluate(async () => {
        const position = scrollY;
        window.scrollTo({ top: 600, behavior: "instant" });
        document.querySelector("#crop-surface").focus({ preventScroll: true });
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return position;
      });
      await page.keyboard.press("Enter");
      await page.waitForSelector('#crop-surface .crop-handles:not([hidden]) [data-resize="se"]', { visible: true });
      const { nativeWidth } = await visibleImage(page);
      await page.keyboard.down("Shift");
      // The initial selection spans one eighth of the source width. Shift
      // moves the handle 100 source pixels and clamps at a width of one.
      for (let remaining = nativeWidth; remaining > 0; remaining -= 800) {
        await page.keyboard.press("ArrowLeft");
      }
      await page.keyboard.press("ArrowUp");
      await page.keyboard.up("Shift");
      await page.keyboard.press("Enter");
      await page.evaluate((position) => window.scrollTo({ top: position, behavior: "instant" }), scroll);
    }
    async function drawRegions() {
      await enterRedact(page);
      await drawFromTop(draws[0], 1);
      await drawFromTop(draws[1], 2);
      await drawSinglePixel();
      return getBoxes(page);
    }
    await enterRedact(page);
    await drawFromTop(draws[0], 1);
    await redactScreenshot(page, "selection");
    await drawFromTop(draws[1], 2);
    await drawSinglePixel();
    const boxes = await getBoxes(page);
    assert.equal(boxes.length, 3);
    assert.deepEqual(boxes[0].slice(0, 2), [0, 0]);
    assert.ok(boxes[1][0] < boxes[0][2] && boxes[1][1] < boxes[0][3]);
    assert.deepEqual([boxes[2][2] - boxes[2][0], boxes[2][3] - boxes[2][1]], [1, 1]);
    assert.ok(boxes[2][1] >= Math.max(boxes[0][3], boxes[1][3]), `one-pixel region must be outside the pointer regions: ${JSON.stringify(boxes)}`);
    await redactScreenshot(page, "multiple");
    await dragImage(page, 200, 310, 280, 360);
    await page.click("#redact-undo");
    assert.deepEqual(await getBoxes(page), boxes);

    await page.evaluate(() => {
      const original = window.OffscreenCanvas;
      window.OffscreenCanvas = new Proxy(original, {
        construct() {
          window.OffscreenCanvas = original;
          throw new Error("Simulated redaction allocation failure");
        },
      });
    });
    await page.click("#redact-apply");
    await page.waitForFunction(() => document.querySelector("#redact-status").textContent.includes("Could not apply"));
    await assertExportsLocked(page, true);
    assert.equal((await visibleImage(page)).src, base.src);
    assert.deepEqual(await getBoxes(page), boxes);
    await page.$$eval("#png, #copy, #pdf, #a4", (buttons) => buttons.forEach((button) => button.click()));
    assert.deepEqual(fs.readdirSync(downloads), []);

    const expected = await overwriteFixture(page, basePng, boxes, [0, 0, 0, 255]);
    const expectedPixels = await imagePixels(page, { image: expected.toString("base64") });
    await page.click("#redact-apply");
    await waitForStatus(page, "Redactions applied");
    await assertExportsLocked(page, false);
    assert.deepEqual(await imagePixels(page, {}), expectedPixels);
    assert.equal(await page.$("#crop-reset:not([hidden])"), null);
    assert.match(await page.$eval("#storage-note", (node) => node.textContent), /Original stored locally/);
    await redactScreenshot(page, "applied");

    const first = await collectRedactedExports(page, downloads);
    assert.deepEqual(first.clipboard, expectedPixels);
    assert.deepEqual(await imagePixels(page, { image: first.png.toString("base64") }), expectedPixels);
    const { width, height } = expectedPixels;
    const sliceHeight = Math.floor(width * 841.89 / 595.28);
    const pdfRasters = inspectPdfImages(first.pdf, [[width, height]]);
    const a4Rasters = inspectPdfImages(first.a4, [[width, sliceHeight], [width, height - sliceHeight]]);
    assert.equal(rasterDigest(pdfRasters[0]), expectedPixels.digest);
    const a4Digest = createHash("sha256");
    for (const raster of a4Rasters) a4Digest.update(raster.rgba);
    assert.equal(a4Digest.digest("base64"), expectedPixels.digest);
    for (const raster of [pdfRasters[0], a4Rasters[0]]) {
      const start = (20 * width + 20) * 4;
      assert.deepEqual([...raster.rgba.subarray(start, start + 4)], [0, 0, 0, 255]);
    }

    const redacted = await visibleImage(page);
    await enterRedact(page);
    await dragImage(page, 225, 310, 350, 390);
    await page.click("#redact-cancel");
    assert.equal((await visibleImage(page)).src, redacted.src, "Cancel changed an applied redaction");

    // A Crop applied after Redact reads only the flattened preview.
    await enterCrop(page);
    await dragImage(page, 40, 40, 430, 480);
    await page.click("#crop-apply");
    await waitForStatus(page, "Crop applied");
    assert.notEqual((await visibleImage(page)).src, redacted.src);
    assert.equal(await page.$("#crop-reset:not([hidden])"), null);
    const black = await imagePixels(page, { rectangle: [0, 0, 20, 20] });
    assert.deepEqual(black.samples.flat(), Array(9).fill(0));

    await enterRedact(page);
    await dragImage(page, 65, 80, 135, 180);
    await page.click("#redact-apply");
    await waitForStatus(page, "Redactions applied");
    assert.deepEqual((await imagePixels(page, { rectangle: [0, 0, 20, 20] })).samples.flat(), Array(9).fill(0));
    await page.click("#restore-original");
    await page.waitForSelector("#restore-dialog[open]");
    await page.keyboard.press("Escape");
    assert.equal(await page.$("#restore-dialog[open]"), null);
    assert.deepEqual((await imagePixels(page, { rectangle: [0, 0, 20, 20] })).samples.flat(), Array(9).fill(0));
    await page.reload();
    await waitForStatus(page, "redacted preview ended");
    assert.equal(await page.$("#shot:not([hidden])"), null);
    await assertExportsLocked(page, true);
    await page.click("#restore-original");
    await page.click('#restore-dialog button[value="restore"]');
    await waitForStatus(page, "Previously concealed information is visible again");
    const restored = await previewPng(page);
    assert.deepEqual(restored, source, "the stored capture must stay byte-for-byte intact");

    // Change only concealed pixels, then compare the complete output files.
    const variant = await overwriteFixture(page, basePng, boxes, [30, 185, 65, 255]);
    assert.notEqual((await imagePixels(page, { image: variant.toString("base64") })).digest,
      (await imagePixels(page, { image: basePng.toString("base64") })).digest);
    const variantId = await storeFixture(page, variant);
    await page.goto(`${origin}/result.html?id=${variantId}`);
    await page.waitForSelector("#redact:not(:disabled)");
    await page.click("#zoom-native");
    assert.deepEqual(await drawRegions(), boxes);
    await page.click("#redact-apply");
    await waitForStatus(page, "Redactions applied");
    const other = path.join(downloads, "variant");
    fs.mkdirSync(other);
    await context.setDownloadBehavior({ policy: "allow", downloadPath: other });
    const second = await collectRedactedExports(page, other);
    assert.deepEqual(second, first);
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);

    if (redactEvidence) {
      fs.writeFileSync(path.join(redactEvidence, "verified-redacted.png"), first.png);
      fs.writeFileSync(path.join(redactEvidence, "verified-redacted.pdf"), first.pdf);
      fs.writeFileSync(path.join(redactEvidence, "verified-redacted-a4.pdf"), first.a4);
      const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
      fs.writeFileSync(path.join(redactEvidence, "redaction-verification.json"), JSON.stringify({
        chrome: await browser.version(),
        originals: [sha(basePng), sha(variant)],
        workingImage: { width, height, rectangles: boxes, rgbaSha256Base64: expectedPixels.digest },
        identicalAcrossOriginals: {
          clipboardRGBA: first.clipboard.digest,
          png: sha(first.png), pdf: sha(first.pdf), a4Pdf: sha(first.a4),
        },
        embeddedRasters: { singlePage: pdfRasters.map(({ bytes }) => sha(bytes)), a4: a4Rasters.map(({ bytes }) => sha(bytes)) },
      }, null, 2) + "\n");
    }
    console.log("REDACT matched every RGBA pixel, checked both PDF raster streams and matched all four exports across distinct originals.");
  } finally {
    await browser.close();
    fs.rmSync(downloads, { recursive: true, force: true });
  }
});

test("long redactions stay black across PNG bands and recover from a partial encoding failure", { timeout: 90000 }, async (t) => {
  const executablePath = findChrome();
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") assert.fail("Chrome is required for the long redaction regression");
    return t.skip("No Chrome or Chromium found");
  }
  const { browser, page, errors } = await openResult(executablePath, extension, "en-US", undefined, { cards: 35 });
  try {
    await page.setViewport({ width: 1280, height: 850 });
    await enterRedact(page);
    const original = await visibleImage(page);
    const x = original.left + 105;
    await page.mouse.move(x, original.top + 120);
    await page.mouse.down();
    await page.mouse.move(x + 180, 610);
    await page.mouse.wheel({ deltaY: 6000 });
    await page.waitForFunction(() => scrollY > 5000);
    await page.mouse.up();
    const [[left, top, right, bottom]] = await getBoxes(page);
    assert.equal(await page.$eval("#redact-bar", (bar) => Math.round(bar.getBoundingClientRect().top)), 0);
    assert.ok(right > left + 100 && bottom > top + 5500, "redaction did not follow the scrolling pointer");

    await page.evaluate(() => {
      let failSecondBand = true;
      window.allocatedBands = [];
      window.OffscreenCanvas = new Proxy(OffscreenCanvas, {
        construct(target, args) {
          window.allocatedBands.push(args);
          if (failSecondBand && window.allocatedBands.length === 2) {
            failSecondBand = false;
            throw new Error("Simulated failure after writing the first band");
          }
          return Reflect.construct(target, args);
        },
      });
    });
    await page.click("#redact-apply");
    await page.waitForFunction(() => document.querySelector("#redact-status").textContent.includes("Could not apply"));
    assert.equal((await visibleImage(page)).src, original.src);
    await assertExportsLocked(page, true);
    await page.click("#redact-apply");
    await waitForStatus(page, "Redactions applied");
    const bands = await page.evaluate(() => window.allocatedBands);
    assert.ok(bands.length >= 4 && bands.every(([width, rows]) => width * rows <= 8_000_000), JSON.stringify(bands));
    const seam = bands[0][1];
    assert.ok(seam > top && seam < bottom);
    const aroundSeam = await imagePixels(page, { rectangle: [left + 12, seam - 5, 20, 10] });
    const expected = await page.evaluate(async () => {
      const pixels = new Uint8Array(20 * 10 * 4);
      for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
      return new Uint8Array(await crypto.subtle.digest("SHA-256", pixels)).toBase64();
    });
    assert.equal(aroundSeam.digest, expected);
    assert.deepEqual(errors, []);
    console.log(`REDACT long ${original.nativeWidth} × ${original.nativeHeight}, ${Math.max(...bands.map(([width, rows]) => width * rows))} pixels per band, recovered after an interrupted encode.`);
  } finally {
    await browser.close();
  }
});

const zoomEvidence = process.env.PAGE_TO_PDF_ZOOM_EVIDENCE;

async function zoomScreenshot(page, name) {
  if (!zoomEvidence) return;
  fs.mkdirSync(zoomEvidence, { recursive: true });
  await page.screenshot({ path: path.join(zoomEvidence, `zoom-${name}.png`) });
}

async function assertFit(page) {
  await page.waitForFunction(() => {
    const frame = document.querySelector(".shot-frame");
    const root = document.documentElement;
    const main = getComputedStyle(document.querySelector("main"));
    const gutter = parseFloat(main.paddingLeft) + parseFloat(main.paddingRight);
    return Math.abs(frame.getBoundingClientRect().width - (root.getBoundingClientRect().width - gutter)) < 1;
  }, { timeout: 5000 }).catch(async (error) => {
    const state = await page.evaluate(() => ({
      viewport: document.documentElement.getBoundingClientRect().width,
      scrollWidth: document.documentElement.scrollWidth,
      frame: document.querySelector(".shot-frame").getBoundingClientRect().width,
      image: document.querySelector("#shot").naturalWidth,
      level: document.querySelector("#zoom-level").textContent,
    }));
    throw new Error(`Fit geometry: ${JSON.stringify(state)}`, { cause: error });
  });
  assert.equal(await page.$eval("#zoom-fit", (button) => button.getAttribute("aria-pressed")), "true");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
}

async function selectionEdges(page) {
  return page.$eval("#crop-surface", (element) =>
    ["--left", "--top", "--right", "--bottom"].map((name) => element.style.getPropertyValue(name)));
}

async function viewingPoint(page) {
  return page.evaluate(() => {
    const image = document.querySelector("#shot");
    const bounds = image.getBoundingClientRect();
    const width = document.documentElement.getBoundingClientRect().width;
    const height = document.documentElement.clientHeight;
    const top = document.querySelector(".top");
    const group = document.querySelector("#zoom-controls");
    const occlusion = Math.max(top.getBoundingClientRect().bottom,
      (group.closest(".edit-bar") || group.parentElement).getBoundingClientRect().bottom);
    return {
      x: (width / 2 - bounds.left) * image.naturalWidth / bounds.width,
      y: ((height + occlusion) / 2 - bounds.top) * image.naturalHeight / bounds.height,
      scrollX, scrollY, controls: group.getBoundingClientRect().right,
      viewportWidth: width,
    };
  });
}

test("Zoom and Fit preserve the viewing position, native scale and edit coordinates", { timeout: 90000 }, async (t) => {
  const executablePath = findChrome();
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") assert.fail("Chrome is required for the zoom regression");
    return t.skip("No Chrome or Chromium found");
  }

  const { browser, page, origin, errors } = await openResult(executablePath, extension, "en-US", undefined, { dpr: 2 });
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), "ptp-zoom-"));
  try {
    await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 2 });
    await assertFit(page);
    const original = await visibleImage(page);
    assert.ok(original.nativeWidth > 2800 && original.nativeHeight > 4500);
    const expectedLabel = await page.evaluate(() => {
      const img = document.querySelector("#shot");
      return new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 2 })
        .format(img.getBoundingClientRect().width / img.naturalWidth);
    });
    assert.equal(await page.$eval("#zoom-level", (output) => output.textContent), expectedLabel);
    await zoomScreenshot(page, "fit");

    await page.focus("#zoom-native");
    await page.keyboard.press("Tab");
    assert.equal(await page.$eval("#zoom-fit", (button) => button.matches(":focus-visible")), true);
    await page.click("#zoom-native");
    assert.equal((await visibleImage(page)).width, original.nativeWidth);
    assert.equal(await page.$eval("#zoom-level", (output) => output.textContent), "100%");
    await page.evaluate(() => window.scrollTo(480, 750));
    const before = await viewingPoint(page);
    assert.ok(before.scrollX > 0 && before.scrollY > 0);
    assert.ok(before.controls <= before.viewportWidth, "horizontal pan hid the zoom controls");
    await zoomScreenshot(page, "native");

    await page.click("#zoom-in");
    const after = await viewingPoint(page);
    assert.ok(Math.abs(after.x - before.x) < 2 && Math.abs(after.y - before.y) < 2,
      `view jumped from ${JSON.stringify(before)} to ${JSON.stringify(after)}`);
    assert.equal(await page.$eval("#zoom-level", (output) => output.textContent), "125%");
    await zoomScreenshot(page, "increased");

    async function zoomToLimit(id) {
      await page.$eval(id, (button) => {
        for (let n = 0; n < 20 && !button.disabled; n += 1) button.click();
      });
      assert.equal(await page.$eval(id, (button) => button.disabled), true);
    }
    await zoomToLimit("#zoom-in");
    assert.equal(await page.$eval("#zoom-level", (output) => output.textContent), "400%");
    await zoomToLimit("#zoom-out");
    assert.equal(await page.$eval("#zoom-level", (output) => output.textContent), "10%");
    assert.equal((await visibleImage(page)).src, original.src);

    await page.click("#zoom-fit");
    await assertFit(page);
    await page.evaluate(() => window.scrollTo(0, 500));
    const resizeBefore = await viewingPoint(page);
    await page.setViewport({ width: 980, height: 930, deviceScaleFactor: 2 });
    await assertFit(page);
    const resized = await viewingPoint(page);
    assert.ok(resized.scrollY > 0 && Math.abs(resized.y - resizeBefore.y) < 120,
      `resizing jumped away from the viewed region: ${resizeBefore.y} → ${resized.y}`);

    await page.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.setZoom(tab.id, 1.25);
    });
    await assertFit(page);
    assert.ok(await page.evaluate(() => devicePixelRatio > 2), "expected browser zoom with HiDPI");
    await page.evaluate(() => window.scrollTo(0, 0));
    await enterCrop(page);
    const originalBlob = await previewPng(page);
    await dragImage(page, 250, 200, 900, 1500);
    const selected = await selectionEdges(page);
    assert.ok(selected.every(Boolean));
    assert.ok(await page.$("#crop-bar #zoom-controls"));
    await page.click("#zoom-in");
    await page.evaluate(() => window.scrollBy(35, 70));
    assert.deepEqual(await selectionEdges(page), selected);
    assert.equal(await page.$eval(".crop-handles", (handle) => {
      const image = document.querySelector("#shot").getBoundingClientRect();
      const overlay = handle.getBoundingClientRect();
      const { style } = handle.parentElement;
      const x = image.left + image.width * parseFloat(style.getPropertyValue("--left")) / 100;
      const y = image.top + image.height * parseFloat(style.getPropertyValue("--top")) / 100;
      return Math.abs(overlay.left - x) < 1 && Math.abs(overlay.top - y) < 1;
    }), true);
    const handle = '[data-resize="se"]';
    await page.focus(handle);
    await page.keyboard.press("ArrowRight");
    const edges = await selectionEdges(page);
    assert.notEqual(edges[2], selected[2], "zoom broke keyboard handle adjustment");
    assert.deepEqual(edges.filter((_, index) => index !== 2), selected.filter((_, index) => index !== 2));
    const rect = edges.map((edge, index) => Math.round(parseFloat(edge) / 100
      * (index % 2 === 0 ? original.nativeWidth : original.nativeHeight)));
    const [left, top, right, bottom] = rect;
    const expectedCrop = await imagePixels(page, {
      image: originalBlob.toString("base64"), rectangle: [left, top, right - left, bottom - top],
    });
    await zoomScreenshot(page, "editing");
    const editLevel = await page.$eval("#zoom-level", (output) => output.textContent);
    await page.click("#crop-apply");
    await waitForStatus(page, "Crop applied");
    assert.equal(await page.$eval("#zoom-level", (output) => output.textContent), editLevel);
    assert.deepEqual(await imagePixels(page, {}), expectedCrop);

    await page.click("#zoom-native");
    await page.evaluate(() => window.scrollTo(0, 0));
    const unredacted = await previewPng(page);
    await enterRedact(page);
    await dragImage(page, 60, 50, 180, 160);
    const firstRect = await getBoxes(page);
    assert.equal(firstRect.length, 1);
    await page.click("#zoom-fit");
    await assertFit(page);
    assert.deepEqual(await getBoxes(page), firstRect);
    await dragImage(page, 190, 170, 290, 260);
    const boxes = await getBoxes(page);
    assert.equal(boxes.length, 2);
    assert.deepEqual(boxes[0], firstRect[0]);
    const flattened = await overwriteFixture(page, unredacted, boxes, [0, 0, 0, 255]);
    const expected = await imagePixels(page, { image: flattened.toString("base64") });
    await assertExportsLocked(page, true);
    await page.click("#redact-apply");
    await waitForStatus(page, "Redactions applied");
    await assertFit(page);
    assert.deepEqual(await imagePixels(page, {}), expected);

    const context = browser.defaultBrowserContext();
    await context.overridePermissions(origin, ["clipboard-read", "clipboard-write"]);
    await context.setDownloadBehavior({ policy: "allow", downloadPath: downloads });
    const first = await collectRedactedExports(page, downloads);
    assert.deepEqual(first.clipboard, expected);
    assert.deepEqual(await imagePixels(page, { image: first.png.toString("base64") }), expected);
    const other = path.join(downloads, "zoomed");
    fs.mkdirSync(other);
    await context.setDownloadBehavior({ policy: "allow", downloadPath: other });
    const redacted = await visibleImage(page);
    await zoomToLimit("#zoom-in");
    await page.evaluate(() => window.scrollTo(40, 250));
    assert.equal((await visibleImage(page)).src, redacted.src);
    assert.deepEqual(await collectRedactedExports(page, other), first, "zoom changed a clipboard or file export");

    await page.reload();
    await waitForStatus(page, "redacted preview ended");
    assert.deepEqual(await page.$$eval("#zoom-controls button", (buttons) => buttons.map(({ disabled }) => disabled)),
      [true, true, true, true], "zoom is available without a preview");
    assert.equal(await page.$("#shot:not([hidden])"), null);
    await page.click("#restore-original");
    await page.click('#restore-dialog button[value="restore"]');
    await waitForStatus(page, "Previously concealed information is visible again");
    await assertFit(page);
    assert.deepEqual(await previewPng(page), originalBlob);

    const tinyPNG = await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(16, 12);
      const context = canvas.getContext("2d");
      context.fillStyle = "#2449d8";
      context.fillRect(0, 0, 16, 12);
      return new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()).toBase64();
    });
    const tiny = await storeFixture(page, Buffer.from(tinyPNG, "base64"));
    await page.goto(`${origin}/result.html?id=${tiny}`);
    await page.waitForSelector("#zoom-fit:not(:disabled)");
    await assertFit(page);
    assert.ok((await visibleImage(page)).width / 16 > 4);
    assert.equal(await page.$eval("#zoom-in", (button) => button.disabled), true);
    await page.click("#zoom-native");
    assert.equal((await visibleImage(page)).width, 16);
    assert.equal(await page.$eval("#zoom-level", (output) => output.textContent), "100%");
    assert.deepEqual(errors, []);
    console.log("ZOOM Fit, min/max, native, HiDPI, browser zoom, pan, selection stability, restore guard and all four export comparisons passed.");
  } finally {
    await browser.close();
    fs.rmSync(downloads, { recursive: true, force: true });
  }
});

test("PDF limits use English and an encoding failure preserves the working image", { timeout: 90000 }, async (t) => {
  const executablePath = findChrome();
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") assert.fail("Chrome is required for PDF limits");
    return t.skip("No Chrome or Chromium found");
  }
  for (const [lang, notice, failure] of [
    ["en-US", /Page fitted to the PDF size limit/, /Could not create the PDF/],
    ["fr", /Page fitted to the PDF size limit/, /Could not create the PDF/],
  ]) {
    const { browser, page, origin, errors } = await openResult(executablePath, extension, lang);
    try {
      const id = await page.evaluate(async () => {
        const { putShot } = await import(chrome.runtime.getURL("idb.js"));
        const canvas = new OffscreenCanvas(120, 3000);
        const ctx = canvas.getContext("2d", { alpha: false });
        ctx.fillStyle = "#2a649f";
        ctx.fillRect(0, 0, 120, 3000);
        const id = crypto.randomUUID();
        await putShot(id, { title: "Tall", blob: await canvas.convertToBlob(), created: Date.now() });
        return id;
      });
      await page.goto(`${origin}/result.html?id=${id}`);
      await page.waitForSelector("#pdf:not(:disabled)");
      const working = await visibleImage(page);
      await page.evaluate(() => {
        const create = URL.createObjectURL;
        URL.createObjectURL = (blob) => {
          if (blob.type === "application/pdf") window.finishedPdf = blob;
          return create(blob);
        };
        window.originalCanvas = OffscreenCanvas;
        window.OffscreenCanvas = class {
          constructor() { throw new Error("Injected PDF allocation failure"); }
        };
      });
      await page.click("#pdf");
      await page.waitForFunction(() => document.querySelector("#status").textContent);
      assert.match(await page.$eval("#status", (node) => node.textContent), failure);
      assert.equal(await page.evaluate(() => Boolean(window.finishedPdf)), false);
      assert.deepEqual(await visibleImage(page), working);
      await assertExportsLocked(page, false);
      await page.evaluate(() => { window.OffscreenCanvas = window.originalCanvas; });
      await page.click("#pdf");
      await page.waitForFunction(() => Boolean(window.finishedPdf));
      assert.match(await page.$eval("#status", (node) => node.textContent), notice);
      assert.match(await page.evaluate(async () => window.finishedPdf.text()), /\/MediaBox \[0 0 576 14400\]/);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
});

test("PDF encoding releases bounded canvases and uses the size fallback only when allowed", { timeout: 90000 }, async (t) => {
  const executablePath = findChrome();
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") assert.fail("Chrome is required for PDF encoding");
    return t.skip("No Chrome or Chromium found");
  }
  const { browser, page, errors } = await openResult(executablePath, extension, "en-US");
  try {
    const result = await page.evaluate(async () => {
      const { exportPdf, PdfSizeError } = await import(chrome.runtime.getURL("pdf-export.js"));
      async function makeImage(width, height, noise) {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext("2d", { alpha: false });
        if (noise) {
          const pixels = ctx.getImageData(0, 0, width, height);
          let seed = 0x12345678;
          for (let i = 0; i < pixels.data.length; i += 1) {
            if (i % 4 === 3) continue;
            seed ^= seed << 13;
            seed ^= seed >>> 17;
            seed ^= seed << 5;
            pixels.data[i] = seed & 255;
          }
          ctx.putImageData(pixels, 0, 0);
        }
        const url = URL.createObjectURL(await canvas.convertToBlob());
        const image = new Image();
        try {
          image.src = url;
          await image.decode();
          return image;
        } finally {
          URL.revokeObjectURL(url);
          canvas.width = 0;
        }
      }
      const entropy = await makeImage(320, 192, true);
      const wide = await makeImage(9000, 500, false);
      const canvases = [];
      const Canvas = OffscreenCanvas;
      const pixels = [];
      window.OffscreenCanvas = class extends Canvas {
        constructor(width, height) {
          super(width, height);
          pixels.push(width * height);
          canvases.push(this);
        }
      };
      const lossless = await exportPdf(entropy, false);
      const budget = Math.floor(lossless.blob.size * 0.85);
      const compressed = await exportPdf(entropy, false, { budget });
      const rejected = async (options) => {
        try {
          await exportPdf(entropy, false, options);
          return false;
        } catch (error) {
          return error instanceof PdfSizeError;
        }
      };
      const redactedBlocked = await rejected({ budget, losslessOnly: true });
      const overBudgetBlocked = await rejected({ budget: 1 });
      const native = await exportPdf(wide, false);
      return {
        lossless: lossless.compressed, compressed: compressed.compressed, redactedBlocked, overBudgetBlocked,
        fallbackPdf: await compressed.blob.text(), widePdf: await native.blob.text(),
        peakPixels: Math.max(...pixels), released: canvases.every((canvas) => canvas.width === 0),
      };
    });
    assert.equal(result.lossless, false);
    assert.equal(result.compressed, true);
    assert.equal(result.redactedBlocked, true);
    assert.equal(result.overBudgetBlocked, true);
    assert.match(result.fallbackPdf, /\/Width 320 \/Height 192.*?\/DCTDecode/);
    const tiles = [...result.widePdf.matchAll(/\/Subtype \/Image \/Width (\d+) \/Height (\d+).*?\/FlateDecode/g)];
    assert.equal(tiles.reduce((sum, match) => sum + Number(match[1]) * Number(match[2]), 0), 4_500_000);
    assert.ok(tiles.some((match) => Number(match[1]) === 8192));
    assert.ok(tiles.some((match) => Number(match[1]) === 808));
    assert.ok(result.peakPixels > 1_950_000 && result.peakPixels <= 2_000_000);
    assert.equal(result.released, true);
    assert.deepEqual(errors, []);
    console.log(`PDF peak temporary canvas ${result.peakPixels} pixels (one tile, all canvas backing stores released)`);
  } finally {
    await browser.close();
  }
});
