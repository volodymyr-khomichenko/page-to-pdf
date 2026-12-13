import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { landingContent } from "../src/components/page-to-ai-copy.ts";
import { openCapturePopup } from "./capture-popup.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(root, "src/assets/page-to-ai");
const store = path.join(root, "store-assets");
const brand = path.join(root, "public/brand");
const manifest = JSON.parse(await fs.readFile(path.join(root, "extension/manifest.json")));
const fixture = await fs.readFile(path.join(root, "tests/fixtures/landing-dashboard.html"));
const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(fixture);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

async function showcase(lang) {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH,
    pipe: true,
    headless: false,
    enableExtensions: true,
    env: { ...process.env, LANG: lang === "uk" ? "uk_UA.UTF-8" : "en_US.UTF-8" },
    args: ["--headless=new", "--no-sandbox", "--silent-debugger-extension-api",
      "--disable-background-networking", `--lang=${lang}`, `--accept-lang=${lang}`],
  });
  try {
    const id = await browser.installExtension(path.join(root, "extension"));
    const source = await browser.newPage();
    await source.setViewport({ width: 1120, height: 680 });
    await source.goto(`http://127.0.0.1:${server.address().port}/`);
    await source.bringToFront();

    async function screenshot(page, name, clip) {
      await page.screenshot({ path: path.join(output, `${name}.webp`), type: "webp", quality: 88, clip });
    }
    const frame = { x: 0, y: 0, width: 1120, height: 390 };
    const dashboardFrame = await source.screenshot({ encoding: "base64", clip: frame });
    const popup = await openCapturePopup(browser, id, source);
    await popup.evaluate(async () => { await document.fonts.ready; });
    const popupFrame = await popup.$eval("body", (body) => ({
      x: 0, y: 0, width: body.offsetWidth, height: body.offsetHeight,
    }));
    const selector = await popup.screenshot({ encoding: "base64", clip: popupFrame });
    await popup.click('[data-mode="full"]');
    const resultTarget = await browser.waitForTarget((item) => item.url().includes(`chrome-extension://${id}/result.html?id=`));
    const result = await resultTarget.page();
    await result.bringToFront();
    await result.setViewport({ width: 1120, height: 700 });
    await result.waitForSelector("#copy:not(:disabled)");
    const image = await result.$eval("#shot", (node) => {
      const box = node.getBoundingClientRect();
      return { left: box.left, top: box.top, width: box.width, height: node.naturalHeight };
    });
    assert.ok(image.height > 680, "Expected a full-page result");
    const build = await result.evaluate(() => ({
      locale: chrome.i18n.getUILanguage(),
      version: chrome.runtime.getManifest().version,
      name: chrome.runtime.getManifest().name,
      title: document.title,
    }));
    assert.ok(build.locale.startsWith(lang));
    assert.equal(build.version, manifest.version);
    assert.equal(build.name, manifest.name);
    assert.match(build.title, /^Page to AI/);
    console.log(JSON.stringify(build));
    await screenshot(result, `result-${lang}`, { x: 0, y: 0, width: 1120, height: 696 });
    if (lang === "en") {
      await result.setViewport({ width: 1280, height: 800 });
      await result.screenshot({ path: path.join(store, "screenshot-1280x800.png") });
      await result.setViewport({ width: 1120, height: 700 });
    }

    await result.click("#crop");
    const cropBox = await result.$eval("#shot", (node) => {
      const box = node.getBoundingClientRect();
      return { left: box.left, top: box.top, width: box.width };
    });
    await result.mouse.move(cropBox.left + 31, cropBox.top + 72);
    await result.mouse.down();
    await result.mouse.move(cropBox.left + cropBox.width - 31, cropBox.top + 513, { steps: 8 });
    await result.mouse.up();
    await result.waitForSelector("#crop-apply:not(:disabled)");
    await result.evaluate(() => window.scrollTo(0, 0));
    const prepareClip = await result.$eval(".meta-row", (row) => ({
      x: 0, y: Math.ceil(row.getBoundingClientRect().top), width: innerWidth, height: 405,
    }));
    const instruction = await result.$eval("#crop-help", (node) => {
      const { left, top, right, bottom } = node.getBoundingClientRect();
      return { left, top, right, bottom };
    });
    assert.ok(instruction.left >= prepareClip.x && instruction.right <= prepareClip.x + prepareClip.width &&
      instruction.top >= prepareClip.y && instruction.bottom <= prepareClip.y + prepareClip.height,
    `Crop instruction is outside the ${lang} screenshot`);
    await screenshot(result, `prepare-${lang}`, prepareClip);
    await result.click("#crop-cancel");

    await result.click("#redact");
    const redactBox = await result.$eval("#shot", (node) => {
      const box = node.getBoundingClientRect();
      return { left: box.left, top: box.top, width: box.width };
    });
    await result.mouse.move(redactBox.left + redactBox.width * 0.87, redactBox.top + 18);
    await result.mouse.down();
    await result.mouse.move(redactBox.left + redactBox.width * 0.985, redactBox.top + 46, { steps: 6 });
    await result.mouse.up();
    await result.waitForSelector("#redact-apply:not(:disabled)");
    await result.click("#redact-apply");
    await result.waitForSelector("#copy:not(:disabled)");
    const origin = `chrome-extension://${id}`;
    await browser.defaultBrowserContext().overridePermissions(origin, ["clipboard-read", "clipboard-write"]);
    await result.click("#copy");
    await result.waitForFunction(() => /Image copied|Зображення скопійовано/i.test(document.querySelector("#status").textContent));
    await screenshot(result, `share-${lang}`, { x: 0, y: 0, width: 1120, height: 425 });

    const social = await browser.newPage();
    await social.setViewport({ width: frame.width, height: frame.height });
    await social.setContent(`<!doctype html><meta charset="utf-8"><style>
      body{margin:0}
      .selector{position:absolute;top:16px;right:20px;width:340px;border:1px solid #dce1ea;border-radius:3px;box-shadow:0 4px 12px #11182726}
    </style>
    <img src="data:image/png;base64,${dashboardFrame}" width="1120" height="390" alt="">
    <img class="selector" src="data:image/png;base64,${selector}" alt="">`);
    await social.evaluate(() => Promise.all(Array.from(document.images, (image) => image.decode())));
    await screenshot(social, lang === "en" ? "capture" : "capture-uk", frame);

    await social.setViewport({ width: 1200, height: 630 });
    const [icon, dashboard, latin, cyrillic] = await Promise.all([
      fs.readFile(path.join(brand, "page-to-ai.svg"), "base64"),
      fs.readFile(path.join(output, `result-${lang}.webp`), "base64"),
      fs.readFile(path.join(output, "roboto-latin-wght-normal.woff2"), "base64"),
      fs.readFile(path.join(output, "roboto-cyrillic-wght-normal.woff2"), "base64"),
    ]);
    const [line, emphasis] = landingContent[lang].headline;
    await social.setContent(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><style>
      @font-face{font-family:Roboto;src:url(data:font/woff2;base64,${latin});font-weight:100 900}
      @font-face{font-family:Roboto;src:url(data:font/woff2;base64,${cyrillic});font-weight:100 900;unicode-range:U+0400-052F}
      *{box-sizing:border-box}
      body{margin:0;font:700 32px/1.12 Roboto,Arial,sans-serif;color:#111827;background:white}
      .brand{margin:55px 56px 0;display:flex;align-items:center;gap:13px}
      h1{width:480px;margin:66px 0 0 56px;font-size:64px;letter-spacing:-.05em}
      html[lang=uk] h1{font-size:53px}
      h1 span{display:block;color:#2449d8}
      .result{position:absolute;left:530px;top:124px;width:620px;padding:10px;background:#f7f9fd;border:1px solid #dce1ea;border-radius:3px}
      .result img{display:block;width:100%;border:1px solid #dce1ea;border-radius:3px}
    </style>
    <div class="brand"><img src="data:image/svg+xml;base64,${icon}" width="34" height="34" alt="">Page to AI</div>
    <h1>${line}<span>${emphasis}</span></h1>
    <div class="result"><img src="data:image/webp;base64,${dashboard}" alt=""></div>`);
    await social.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(Array.from(document.images, (image) => image.decode()));
    });
    await social.screenshot({ path: path.join(output, `social-${lang}.jpg`), type: "jpeg", quality: 90 });
    if (lang === "en") {
      await social.screenshot({ path: path.join(root, "public/og.png") });

      const [promo, illustration] = await Promise.all([
        fs.readFile(path.join(brand, "promo-440x280.svg"), "utf8"),
        fs.readFile(path.join(brand, "dashboard-preview.svg"), "base64"),
      ]);
      await social.setViewport({ width: 440, height: 280 });
      await social.setContent(`<!doctype html><meta charset="utf-8"><style>
        @font-face{font-family:Roboto;src:url(data:font/woff2;base64,${latin});font-weight:100 900}
        body{margin:0}svg{display:block}
      </style>${promo.replace('href="page-to-ai.svg"', `href="data:image/svg+xml;base64,${icon}"`)
        .replace('href="dashboard-preview.svg"', `href="data:image/svg+xml;base64,${illustration}"`)}`);
      await social.evaluate(() => document.fonts.ready);
      const storePromo = path.join(store, "promo-small-440x280.png");
      await social.screenshot({ path: storePromo });
      await fs.copyFile(storePromo, path.join(brand, "promo-440x280.png"));
    }
  } finally {
    await browser.close();
  }
}

try {
  for (const locale of ["en", "uk"]) await showcase(locale);
} finally {
  server.close();
}
