import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import http from "node:http";
import { fileURLToPath } from "node:url";
import test from "node:test";
import puppeteer, { TargetCloseError } from "puppeteer-core";
import { openCapturePopup } from "./capture-popup.mjs";

async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

async function verifyCrop({ page, info }) {
  const zoom = async () => page.$eval("#shot", (image) => ({
    css: image.getBoundingClientRect().toJSON(),
    width: image.naturalWidth,
    height: image.naturalHeight,
  }));
  const selection = () => page.$eval("#crop-surface", (surface) => {
    const image = document.querySelector("#shot");
    const edge = (name, side) => Math.round(parseFloat(surface.style.getPropertyValue(`--${name}`)) * side / 100);
    return {
      left: edge("left", image.naturalWidth), right: edge("right", image.naturalWidth),
      top: edge("top", image.naturalHeight), bottom: edge("bottom", image.naturalHeight),
    };
  });
  const enter = async () => {
    await page.locator("#crop").click();
    await page.waitForSelector("#crop-apply:not(:disabled)");
  };
  await enter();
  assert.deepEqual(await page.$$eval("[data-resize]", (buttons) =>
    Object.fromEntries(buttons.filter((button) => !button.hidden).map((button) =>
      [button.dataset.resize, getComputedStyle(button).cursor]))),
  { nw: "nwse-resize", n: "ns-resize", ne: "nesw-resize", e: "ew-resize", se: "nwse-resize",
    s: "ns-resize", sw: "nesw-resize", w: "ew-resize" });
  const fit = await zoom();
  assert.ok(fit.css.width < fit.width, "the initial selection should be drawn in a scaled preview");
  const point = (image, x, y) => ({ x: image.css.left + x * image.css.width / image.width,
    y: image.css.top + y * image.css.height / image.height });
  await drag(page, point(fit, 64, 64), point(fit, 280, 230));
  const drawn = await selection();
  for (const [edge, expected] of Object.entries({ left: 64, top: 64, right: 280, bottom: 230 })) {
    assert.ok(Math.abs(drawn[edge] - expected) <= 1, `scaled ${edge}: ${drawn[edge]}`);
  }
  await page.locator("#zoom-native").click();
  await page.waitForSelector('#zoom-native[aria-pressed="true"]');
  await page.evaluate(() => window.scrollTo(0, 0));
  assert.deepEqual(await selection(), drawn);
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await page.setViewport({ ...viewport, height: 850 });
  // Measure each actual pointer target, including the three bottom handles.
  for (const direction of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) {
    const start = await page.$eval(`[data-resize="${direction}"]`, (handle) => {
      const { x, y, width, height } = handle.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    });
    const end = { x: start.x + 12, y: start.y + 16 };
    await drag(page, start, end);
    const expected = { ...drawn };
    if (direction.includes("s")) expected.bottom += 16;
    if (direction.includes("n")) expected.top += 16;
    if (direction.includes("e")) expected.right += 12;
    if (direction.includes("w")) expected.left += 12;
    assert.deepEqual(await selection(), expected, direction);
    const moved = { x: direction === "n" || direction === "s" ? start.x : end.x,
      y: direction === "e" || direction === "w" ? start.y : end.y };
    await drag(page, moved, start);
    assert.deepEqual(await selection(), drawn, direction + " reverse");
  }
  await page.setViewport(viewport);
  const east = await page.$eval('[data-resize="e"]', (handle) => {
    const { x, y, width, height } = handle.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  });
  await drag(page, east, { x: east.x + 32, y: east.y + 24 });
  const widened = await selection();
  assert.deepEqual(widened, { ...drawn, right: drawn.right + 32 });
  await page.focus('[data-resize="s"]');
  await page.keyboard.press("ArrowDown");
  await page.focus('[data-resize="n"]');
  await page.keyboard.press("ArrowDown");
  await page.focus('[data-resize="w"]');
  await page.keyboard.press("ArrowRight");
  const resized = await selection();
  assert.deepEqual(resized, { ...widened, bottom: widened.bottom + 1, top: widened.top + 1, left: widened.left + 1 });

  const native = await zoom();
  const center = point(native, (resized.left + resized.right) / 2, (resized.top + resized.bottom) / 2);
  await drag(page, center, { x: center.x + 24, y: center.y + 16 });
  assert.deepEqual(await selection(), {
    left: resized.left + 24, right: resized.right + 24, top: resized.top + 16, bottom: resized.bottom + 16,
  });
  await page.focus("[data-move]");
  await page.keyboard.down("Shift");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.up("Shift");
  assert.deepEqual(await selection(), { left: 0, top: 0, right: resized.right - resized.left,
    bottom: resized.bottom - resized.top });
  await page.locator("#crop-cancel").click();
  assert.deepEqual(await page.$eval("#shot", (image) => [image.naturalWidth, image.naturalHeight]),
    [info.width, info.height]);

  await enter();
  await page.keyboard.down("Shift");
  await page.focus('[data-resize="e"]');
  await page.keyboard.press("ArrowLeft");
  await page.focus('[data-resize="s"]');
  await page.keyboard.press("ArrowUp");
  await page.keyboard.up("Shift");
  await page.locator("#crop-apply").click();
  await page.waitForFunction(({ width, height }) => {
    const image = document.querySelector("#shot");
    return image.naturalWidth === width - 100 && image.naturalHeight === height - 100;
  }, {}, info);
  await page.waitForSelector("#copy:not(:disabled)");
}

async function assertClipboardMatchesPreview(page) {
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const png = await item.getType("image/png");
    const preview = await (await fetch(document.querySelector("#shot").src)).blob();
    const decode = async (blob) => {
      const bitmap = await createImageBitmap(blob);
      const { width, height } = bitmap;
      const context = new OffscreenCanvas(width, height).getContext("2d");
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      return context.getImageData(0, 0, width, height);
    };
    const copiedImage = await decode(png);
    const currentImage = await decode(preview);
    const matches = copiedImage.width === currentImage.width && copiedImage.height === currentImage.height &&
      copiedImage.data.every((value, index) => value === currentImage.data[index]);
    const pixels = new Uint32Array(copiedImage.data.buffer);
    return { matches, hasRedaction: pixels.includes(0xff000000) };
  });
  assert.deepEqual(copied, { matches: true, hasRedaction: true });
}

async function verifyQuickShare(page, browser, fixtureUrl, destinations) {
  await page.evaluate((fixture) => {
    const create = chrome.tabs.create.bind(chrome.tabs);
    window.launches = [];
    chrome.tabs.create = async (options) => {
      window.launches.push({
        options,
        confirmed: document.querySelector("#copy").hasAttribute("data-copied") &&
          document.querySelector("#status").textContent.startsWith("Image copied."),
      });
      if (window.rejectTab) throw new Error("Test tab creation failure");
      // Exercise real tab creation while keeping test requests and screenshots local.
      return create({ ...options, url: fixture + "/ai-fixture" });
    };

    const write = navigator.clipboard.write;
    navigator.clipboard.write = () => new Promise((_, reject) => {
      window.rejectShare = () => {
        navigator.clipboard.write = write;
        reject(new Error("Test clipboard failure"));
      };
    });
  }, fixtureUrl);
  const button = (url) => `[data-ai-url="${url}"]`;
  const first = button(destinations[0]);
  const openTabs = (await browser.pages()).length;
  await page.focus(first);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => Boolean(window.rejectShare));
  await page.evaluate((selector) => document.querySelector(selector).click(), first);
  assert.equal(await page.$$eval("[data-ai-url]:disabled", (buttons) => buttons.length), 5);
  assert.deepEqual(await page.evaluate(() => window.launches), []);
  assert.equal(await page.$("#copy[data-copied]"), null);
  await page.evaluate(() => window.rejectShare());
  await page.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Could not copy the image."));
  assert.equal((await browser.pages()).length, openTabs);
  assert.deepEqual(await page.evaluate(() => window.launches), []);

  for (const url of destinations) {
    const opened = browser.waitForTarget((target) => target.url() === fixtureUrl + "/ai-fixture");
    await page.locator(button(url)).click();
    const tab = await (await opened).asPage();
    assert.equal((await browser.pages()).length, openTabs + 1);
    await tab.close();
    await page.bringToFront();
    await page.waitForSelector(button(url) + ":not(:disabled)");
    await assertClipboardMatchesPreview(page);
  }
  assert.deepEqual(await page.evaluate(() => window.launches),
    destinations.map((url) => ({ options: { url }, confirmed: true })));

  await page.evaluate(() => { window.rejectTab = true; });
  await page.locator(first).click();
  await page.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Image copied, but "));
  assert.equal((await browser.pages()).length, openTabs);
  assert.ok(await page.$("#copy[data-copied]"));
  await assertClipboardMatchesPreview(page);
}

async function verifyCopy(page) {
  await page.locator("#redact").click();
  assert.equal(await page.$$eval("[data-ai-url]:disabled", (buttons) => buttons.length), 5);
  await page.focus("#crop-surface");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.locator("#redact-apply").click();
  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("Redactions applied"));
  const appearance = () => page.$eval("#copy", (button) => {
    const { width, height } = button.getBoundingClientRect();
    return {
      label: button.innerText.trim(),
      color: getComputedStyle(button).backgroundColor,
      icon: getComputedStyle(button.querySelector(".copy-icon")).visibility,
      check: getComputedStyle(button.querySelector(".copied-icon")).visibility,
      width, height,
    };
  });
  const initial = await appearance();
  assert.equal(initial.label, "COPY");
  assert.equal(initial.color, "rgb(36, 73, 216)");
  assert.equal(initial.icon, "visible");
  assert.equal(initial.check, "hidden");
  await page.evaluate(() => {
    const write = navigator.clipboard.write;
    navigator.clipboard.write = () => new Promise((resolve, reject) => {
      window.rejectCopy = () => {
        navigator.clipboard.write = write;
        reject(new Error("Test clipboard failure"));
      };
    });
  });
  await page.locator("#copy").click();
  await page.waitForFunction(() => Boolean(window.rejectCopy));
  assert.deepEqual(await appearance(), initial);
  await page.evaluate(() => window.rejectCopy());
  await page.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Could not copy the image."));
  assert.deepEqual(await appearance(), initial);

  await page.evaluate(() => {
    const button = document.querySelector("#copy");
    window.copyTransitions = [];
    new MutationObserver(() => window.copyTransitions.push(performance.now()))
      .observe(button, { attributeFilter: ["data-copied"] });
  });
  await page.locator("#copy").click();
  await page.waitForSelector("#copy[data-copied]");
  assert.deepEqual(await appearance(), { ...initial, label: "COPIED", color: "rgb(22, 101, 52)", icon: "hidden", check: "visible" });
  await assertClipboardMatchesPreview(page);
  await page.waitForSelector("#copy:not([data-copied])", { timeout: 6000 });
  const [shown, cleared] = await page.evaluate(() => window.copyTransitions);
  assert.ok(cleared - shown >= 2990);
  assert.deepEqual(await appearance(), initial);
}

test("both Chrome capture modes support Crop, Redact and clipboard feedback and Quick Share", { timeout: 60_000 }, async (t) => {
  const executablePath = process.env.PAGE_TO_PDF_NO_CHROME === "1" ? null :
    [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium"].find((file) => file && existsSync(file));
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") throw new Error("Chrome is required for the capture selector test.");
    t.skip("No Chrome or Chromium found.");
    return;
  }
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Capture modes</title><style>
      body{margin:0}section{height:700px}
      section:nth-of-type(1){background:#cc0000}section:nth-of-type(2){background:#008000}
      section:nth-of-type(3){background:#0000cc}
    </style><section></section><section></section><section></section>`);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  let browser;
  try {
    browser = await puppeteer.launch({
      executablePath, pipe: true, headless: false, enableExtensions: true,
      defaultViewport: { width: 840, height: 540, deviceScaleFactor: 1 },
      args: ["--headless=new", "--no-sandbox", "--silent-debugger-extension-api"],
    });
    const id = await browser.installExtension(process.env.PAGE_TO_PDF_EXT ||
      fileURLToPath(new URL("../extension/", import.meta.url)));
    const worker = await (await browser.waitForTarget(
      (item) => item.type() === "service_worker" && item.url().startsWith(`chrome-extension://${id}/`),
    )).worker();
    const origin = `chrome-extension://${id}`;
    await browser.defaultBrowserContext().overridePermissions(origin, ["clipboard-read", "clipboard-write"]);
    const results = () => browser.targets().filter((item) => item.url().startsWith(`${origin}/result.html?id=`));
    const source = (await browser.pages())[0];
    const fixtureUrl = `http://127.0.0.1:${server.address().port}`;
    await source.goto(fixtureUrl);
    const viewport = await source.evaluate(() => {
      window.scrollTo(0, 710);
      return { width: innerWidth * devicePixelRatio, height: innerHeight * devicePixelRatio };
    });
    assert.equal(await source.evaluate(() => scrollY), 710);
    await source.evaluate(() => {
      window.captureProgress = [];
      new MutationObserver(() => {
        const dialog = document.getElementById("wp-progress")?.shadowRoot?.querySelector("dialog");
        if (!dialog || dialog === window.observedCaptureDialog) return;
        window.observedCaptureDialog = dialog;
        const track = dialog.querySelector('[role="progressbar"]');
        const read = () => {
          const { x, y, width, height } = dialog.querySelector(".content").getBoundingClientRect();
          const { backgroundColor, fontFamily } = getComputedStyle(dialog);
          window.captureProgress.push({
            value: Number(track.getAttribute("aria-valuenow")),
            label: dialog.querySelector(".percent").textContent,
            heading: dialog.querySelector("h1").textContent,
            help: dialog.querySelector(".help").textContent,
            logo: dialog.querySelector("canvas").getContext("2d").getImageData(24, 4, 1, 1).data[3] > 0,
            bar: getComputedStyle(track).height,
            color: getComputedStyle(dialog.querySelector(".fill")).backgroundColor,
            backgroundColor,
            fontFamily,
            center: [Math.round(x + width / 2), Math.round(y + height / 2)],
            animations: dialog.getAnimations({ subtree: true }).length,
          });
        };
        read();
        new MutationObserver(read).observe(track, { attributeFilter: ["aria-valuenow"] });
      }).observe(document.documentElement, { childList: true });
    });
    assert.equal(await worker.evaluate(async () => (await chrome.commands.getAll())
      .find((command) => command.name === "capture-full-page")?.shortcut), "Alt+Shift+Y");

    let popup = await openCapturePopup(browser, id, source);
    assert.deepEqual(await popup.$$eval("button", (buttons) => buttons.map((button) =>
      [button.querySelector("strong").textContent, button.querySelector("small").textContent])),
    [["Full Page", "Capture the entire webpage."], ["Visible Area", "Capture what you see on screen."]]);
    assert.equal(results().length, 0);
    await popup.close();
    assert.equal(results().length, 0);

    const readResult = async (target) => {
      const page = await target.asPage();
      await page.waitForSelector("#copy:not(:disabled)", { timeout: 12000 });
      const info = await page.evaluate(() => {
        const image = document.querySelector("#shot");
        const canvas = new OffscreenCanvas(1, 1);
        const context = canvas.getContext("2d");
        context.drawImage(image, 32, 32, 1, 1, 0, 0, 1, 1);
        const disabled = ["crop", "redact", "zoom-native", "png", "copy", "pdf", "a4"]
          .filter((id) => document.getElementById(id).disabled);
        return {
          width: image.naturalWidth,
          height: image.naturalHeight,
          firstColor: [...context.getImageData(0, 0, 1, 1).data],
          path: document.querySelector("#capture-path").dataset.capturePath,
          disabled,
        };
      });
      assert.deepEqual(info.disabled, []);
      return { page, info };
    };

    popup = await openCapturePopup(browser, id, source);
    await source.evaluate(() => {
      window.captureScrollEvents = 0;
      window.addEventListener("scroll", () => { window.captureScrollEvents += 1; });
    });
    const nativeCapture = browser.waitForTarget((item) => item.url().startsWith(`${origin}/result.html?id=`));
    await popup.focus('[data-mode="visible"]');
    await popup.keyboard.press("Enter").catch((error) => {
      // Enter starts capture and closes the popup, sometimes before keyup is acknowledged.
      if (!(error instanceof TargetCloseError)) throw error;
    });
    const visible = await readResult(await nativeCapture);
    assert.equal(popup.isClosed(), true);
    assert.equal(visible.info.path, "visible-area");
    assert.deepEqual([visible.info.width, visible.info.height], [viewport.width, viewport.height]);
    assert.deepEqual(visible.info.firstColor, [0, 128, 0, 255]);
    assert.deepEqual(await source.evaluate(() => [scrollY, window.captureScrollEvents]), [710, 0]);
    assert.deepEqual(await source.evaluate(() => window.captureProgress), []);
    await verifyCrop(visible);
    await verifyCopy(visible.page);
    await verifyQuickShare(visible.page, browser, fixtureUrl, ["https://chatgpt.com/", "https://claude.ai/"]);
    await visible.page.close();

    popup = await openCapturePopup(browser, id, source);
    const fullCapture = browser.waitForTarget((item) => item.url().startsWith(`${origin}/result.html?id=`));
    await popup.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const button = document.querySelector('[data-mode="full"]');
      button.click();
      button.click();
      chrome.runtime.sendMessage({ type: "capture", mode: "full", tabId: tab.id });
    });
    const full = await readResult(await fullCapture);
    assert.equal(popup.isClosed(), true);
    assert.notEqual(full.info.path, "visible-area");
    assert.equal(full.info.height, 2100);
    assert.deepEqual(full.info.firstColor, [204, 0, 0, 255]);
    const progress = await source.evaluate(() => ({
      reports: window.captureProgress,
      overlay: Boolean(document.getElementById("wp-progress")),
      fonts: [...document.fonts].filter((font) => font.family === "Page to AI Roboto").length,
      scroll: scrollY,
    }));
    const values = progress.reports.map(({ value }) => value);
    assert.equal(values[0], 0);
    assert.equal(values[1], Math.floor(100 * viewport.height / full.info.height));
    assert.deepEqual(values.slice(-2), [99, 100]);
    assert.ok(values.every((value, index) => index === 0 || value > values[index - 1]));
    for (const report of progress.reports) {
      assert.deepEqual(report, {
        value: report.value, label: report.value + "%", heading: "Capturing your page...",
        help: "Your screenshot will be ready shortly.", logo: true, bar: "4px", color: "rgb(36, 73, 216)",
        backgroundColor: "rgb(244, 246, 250)", fontFamily: '"Page to AI Roboto", Roboto, Arial, sans-serif',
        center: progress.reports[0].center, animations: 0,
      });
    }
    assert.deepEqual(progress.reports[0].center, [viewport.width / 2, viewport.height / 2]);
    assert.equal(progress.overlay, false);
    assert.equal(progress.fonts, 0);
    assert.equal(progress.scroll, 710);
    const overlayPixels = await full.page.$eval("#shot", (image) => {
      const { naturalWidth: width, naturalHeight: height } = image;
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const pixels = new Uint32Array(context.getImageData(0, 0, width, height).data.buffer);
      return pixels.some((pixel) => pixel === 0xfffaf6f4);
    });
    assert.equal(overlayPixels, false, "progress background leaked into the captured PNG");
    await verifyCrop(full);
    await verifyCopy(full.page);
    await verifyQuickShare(full.page, browser, fixtureUrl, ["https://gemini.google.com/",
      "https://grok.com/", "https://www.perplexity.ai/"]);
    await full.page.setViewport({ width: 1120, height: 540 });
    await full.page.waitForFunction(() => {
      const toolbar = document.querySelector(".toolbar");
      return toolbar.clientWidth > 1000 && toolbar.scrollWidth <= toolbar.clientWidth &&
        document.querySelector("#delete").getBoundingClientRect().right <= toolbar.clientWidth;
    });
    assert.equal(results().length, 1);
  } finally {
    await browser?.close();
    server.close();
  }
});
