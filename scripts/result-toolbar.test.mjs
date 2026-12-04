import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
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

async function openResult(executablePath, ext, lang, source) {
  const browser = await puppeteer.launch({
    executablePath,
    headless: false,
    pipe: true,
    enableExtensions: true,
    env: { ...process.env, LANG: lang === "uk" ? "uk_UA.UTF-8" : "en_US.UTF-8" },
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
      await page.setViewport({ width: 1440, height: 900 });
      await page.setContent(previewFixture);
      await page.evaluate(async () => {
        document.body.dataset.mode = "clean";
        const main = document.querySelector("main");
        for (let n = 7; n <= 10; n += 1) {
          const card = main.querySelector("article").cloneNode(true);
          card.querySelector("h2").textContent = `Gift ${n}`;
          main.append(card);
        }
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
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
    const shotId = await page.evaluate(async (png) => {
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
    const url = `${origin}/result.html?id=${shotId}`;
    await page.goto(url);
    await page.waitForSelector("#copy:not([disabled])");
    return { source, browser, page, origin, url, errors, externalRequests };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

async function snapshot(page, width, filename) {
  await page.setViewport({ width, height: width < 480 ? 844 : 900 });
  if (filename && evidenceDir) {
    fs.mkdirSync(evidenceDir, { recursive: true });
    await page.screenshot({ path: path.join(evidenceDir, filename) });
  }
}

async function assertLayout(page, width) {
  const layout = await page.evaluate(() => {
    const toolbar = document.querySelector(".toolbar");
    const controls = ["pdf", "a4", "png", "copy", "delete"]
      .map((id) => document.getElementById(id))
      .concat(document.querySelector("summary"));
    const rects = controls.map((element) => element.getBoundingClientRect());
    return {
      overflow: document.documentElement.scrollWidth > innerWidth,
      height: toolbar.offsetHeight,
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
    assert.ok(layout.height >= 60 && layout.height <= 72, `toolbar height ${layout.height} at ${width}px`);
    assert.ok(layout.sizes[2].left > width / 3 && layout.sizes[2].right < 2 * width / 3, "PNG group is not centered");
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
    assert.equal(await page.$("[data-ai]"), null);
    for (const width of [...desktopWidths, ...narrowWidths]) {
      const filename = desktopWidths.includes(width) || width === 390 ? `toolbar-after-${width}.png` : undefined;
      await snapshot(page, width, filename);
      console.log(`TOOLBAR en-US ${width}px: ${await assertLayout(page, width)}px high, no overflow`);
    }

    await snapshot(page, 390);
    await page.keyboard.press("Tab");
    for (const id of ["pdf", "a4", "png", "copy", ""]) {
      assert.deepEqual(await page.evaluate(() => [document.activeElement.id, document.activeElement.matches(":focus-visible")]),
        [id, true]);
      if (id) await page.keyboard.press("Tab");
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

  const uk = await openResult(executablePath, extension, "uk", source);
  try {
    assert.equal(await uk.page.evaluate(() => document.documentElement.lang), "uk");
    assert.deepEqual(await uk.page.$$eval(".actions .label", (labels) => labels.map((node) => node.textContent)),
      ["Одна сторінка", "A4", "Завантажити", "Копіювати"]);
    assert.equal(await uk.page.$eval("summary", (node) => node.textContent), "Конфіденційність");
    assert.equal(await uk.page.$eval("#delete", (node) => node.textContent), "Видалити");
    for (const width of [...desktopWidths, ...narrowWidths]) {
      const filename = width === 390 || width === 1280 ? `toolbar-after-${width}-uk.png` : undefined;
      await snapshot(uk.page, width, filename);
      console.log(`TOOLBAR uk ${width}px: ${await assertLayout(uk.page, width)}px high, no overflow`);
    }
    await uk.page.bringToFront();
    await uk.browser.defaultBrowserContext().overridePermissions(uk.origin, ["clipboard-read", "clipboard-write"]);
    await uk.page.click("#copy");
    await waitForStatus(uk.page, "^Зображення скопійовано\\. Вставте його в чат із ШІ за допомогою Ctrl\\+V\\.$");
    await uk.page.click("summary");
    assert.match(await uk.page.$eval(".privacy-panel p", (node) => node.textContent), /до п’яти/);
    await snapshot(uk.page, 390, "toolbar-privacy-390-uk.png");
    assert.deepEqual(uk.errors, []);
    assert.deepEqual(uk.externalRequests, []);
  } finally {
    await uk.browser.close();
  }
});
