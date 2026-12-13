import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import http from "node:http";
import { fileURLToPath } from "node:url";
import test from "node:test";
import puppeteer from "puppeteer-core";
import { openCapturePopup } from "./capture-popup.mjs";

test("the Chrome action opens a capture selector and both choices use the result tab", { timeout: 60_000 }, async (t) => {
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
    const results = () => browser.targets().filter((item) => item.url().startsWith(`${origin}/result.html?id=`));
    const source = (await browser.pages())[0];
    await source.goto(`http://127.0.0.1:${server.address().port}/`);
    const viewport = await source.evaluate(() => {
      window.scrollTo(0, 710);
      return { width: innerWidth * devicePixelRatio, height: innerHeight * devicePixelRatio };
    });
    assert.equal(await source.evaluate(() => scrollY), 710);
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
    await popup.keyboard.press("Enter");
    const visible = await readResult(await nativeCapture);
    assert.equal(popup.isClosed(), true);
    assert.equal(visible.info.path, "visible-area");
    assert.deepEqual([visible.info.width, visible.info.height], [viewport.width, viewport.height]);
    assert.deepEqual(visible.info.firstColor, [0, 128, 0, 255]);
    assert.deepEqual(await source.evaluate(() => [scrollY, window.captureScrollEvents]), [710, 0]);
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
    assert.equal(results().length, 1);
  } finally {
    await browser?.close();
    server.close();
  }
});
