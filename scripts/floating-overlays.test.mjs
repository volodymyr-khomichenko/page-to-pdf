import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { fileURLToPath } from "node:url";
import test from "node:test";
import puppeteer, { TargetCloseError } from "puppeteer-core";
import { openCapturePopup } from "./capture-popup.mjs";

const fixture = readFileSync(new URL("../tests/fixtures/floating-overlays.html", import.meta.url), "utf8");
const extension = process.env.PAGE_TO_PDF_EXT || fileURLToPath(new URL("../extension/", import.meta.url));

async function serve(handle) {
  const server = http.createServer(handle);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return { server, origin: "http://127.0.0.1:" + server.address().port };
}

test("Full Page suppresses floating overlays and preserves source pixels while Visible Area keeps the page as shown", {
  timeout: 60000,
}, async (t) => {
  const executablePath = process.env.PAGE_TO_PDF_NO_CHROME !== "1" &&
    [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium"].find((file) => file && existsSync(file));
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") assert.fail("Chrome is required for floating overlay coverage");
    return t.skip("No Chrome or Chromium found");
  }

  const frames = await serve((request, response) => {
    const color = request.url === "/widget" ? "#ea39cb" : "#ba601d";
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<title>Support frame</title><body style="background:${color}">`);
  });
  const site = await serve((_, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(fixture.replaceAll("FRAME_ORIGIN", frames.origin));
  });
  let browser;
  try {
    browser = await puppeteer.launch({
      executablePath, headless: false, pipe: true, enableExtensions: true,
      defaultViewport: { width: 960, height: 640, deviceScaleFactor: 1 },
      args: ["--headless=new", "--no-sandbox", "--silent-debugger-extension-api"],
    });
    const id = await browser.installExtension(extension);
    const source = await browser.newPage();
    const resultPrefix = `chrome-extension://${id}/result.html?id=`;
    async function capture(mode) {
      const previous = browser.targets();
      const popup = await openCapturePopup(browser, id, source);
      const result = browser.waitForTarget((target) => target.url().startsWith(resultPrefix) && !previous.includes(target));
      await popup.click(`[data-mode="${mode}"]`).catch((error) => {
        if (!(error instanceof TargetCloseError)) throw error;
      });
      const page = await (await result).asPage();
      await page.waitForSelector("#copy:not(:disabled), .error");
      assert.equal(await page.$(".error"), null, await page.evaluate(() => document.querySelector(".error")?.innerText));
      const image = await page.$eval("#shot", async (element) => {
        const { naturalWidth: width, naturalHeight: height } = element;
        const context = new OffscreenCanvas(width, height).getContext("2d");
        context.drawImage(element, 0, 0);
        const pixels = context.getImageData(0, 0, width, height).data;
        const data = new Uint32Array(pixels.buffer);
        const sha = new Uint8Array(await crypto.subtle.digest("SHA-256", pixels));
        return {
          width, height, hash: Array.from(sha).join(","),
          support: data.includes(0xffcb39ea),
          article: data.includes(0xff1d60ba),
          nav: data.includes(0xffae6644),
          aside: data.includes(0xff7e7116),
          footer: data.includes(0xffac5f95),
        };
      });
      await page.close();
      await source.bringToFront();
      return image;
    }

    async function pageState() {
      return source.evaluate(() => ({
        height: document.documentElement.scrollHeight,
        scroll: scrollY,
        markers: Boolean(document.querySelector("#wp-progress, #wp-hide-style") ||
          document.documentElement.pageToAiCaptureStyles || document.documentElement.pageToAiFixedPositions),
        styles: [...document.querySelectorAll("nav, aside, footer, .fixture-overlay:not(.late-widget, #drift-widget-reused)")].map((el) =>
          [el.getAttribute("style"), getComputedStyle(el).position, getComputedStyle(el).opacity]),
      }));
    }

    await source.goto(site.origin);
    await source.evaluate(() => window.scrollTo(0, 38));
    const before = await pageState();
    const crossOrigin = await source.$eval("#support-frame-wrapper iframe", (frame) =>
      new URL(frame.src).origin !== location.origin && frame.contentDocument === null);
    assert.equal(crossOrigin, true);

    const visible = await capture("visible");
    assert.deepEqual([visible.width, visible.height, visible.support], [960, 640, true]);
    assert.deepEqual(await pageState(), before);

    const full = await capture("full");
    assert.deepEqual([full.width, full.height], [960, before.height]);
    assert.equal(full.support, false);
    assert.ok(full.article && full.nav && full.aside && full.footer, "legitimate page content was hidden");
    assert.deepEqual(await pageState(), before);
    const late = await source.$eval(".late-widget", (el) =>
      [window.lateWidgetAt, el.getAttribute("style"), getComputedStyle(el).opacity]);
    assert.ok(late[0] > 0 && late[0] < 99, "the widget must appear after capture of the first slice");
    assert.deepEqual(late.slice(1), ["--fixture: dynamic;", "1"]);
    const reused = await source.evaluate(() => {
      const el = window.reusedWidget;
      document.body.append(el);
      return [el.getAttribute("style"), getComputedStyle(el).opacity];
    });
    assert.deepEqual(reused, ["--fixture: reused", "1"]);

    await source.goto(site.origin + "/reference");
    assert.equal(full.hash, (await capture("full")).hash, "Full Page changed pixels compared with the clean reference");

    await source.goto(site.origin + "/short");
    const single = await capture("full");
    assert.equal(single.height, 640);
    assert.equal(single.support, false, "the first and only frame must suppress overlays");
  } finally {
    await browser?.close();
    site.server.close();
    frames.server.close();
  }
});
