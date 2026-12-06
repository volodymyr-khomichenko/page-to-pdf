import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import manifest from "../extension/manifest.json" with { type: "json" };

const origin = new URL(process.env.PREVIEW_ORIGIN || "http://localhost:3000");
const output = path.resolve(process.argv[2] || "artifacts");
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "ptp-preview-"));
const expectedName = `page-to-pdf-${manifest.version_name}.zip`;
const production = "https://page-to-pdf-screenshot.vercel.app";
await fs.mkdir(output, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH,
  pipe: true,
  headless: false,
  enableExtensions: true,
  args: ["--no-sandbox", "--headless=new", "--disable-background-networking"],
});

try {
  const page = await browser.newPage();
  await page.setCacheEnabled(false);
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("response", (response) => {
    if (new URL(response.url()).origin === origin.origin && response.status() >= 400) {
      browserErrors.push(`${response.status()} ${response.url()}`);
    }
  });
  const report = { chrome: await browser.version(), version: manifest.version_name, viewports: [], firstView: {} };
  const privacyLink = `https://khomichenko.com/privacy-policy/#page-to-pdf`;
  for (const [lang, route, title, label] of [
    ["en", "/", /Page to AI — Full Page Screenshot/, "Download Chrome Extension"],
    ["uk", "/uk", /Page to AI — знімок усієї сторінки/, "Завантажити розширення Chrome"],
  ]) {
    const url = new URL(route, origin);
    const response = await fetch(url, { headers: { accept: "text/html" } });
    const serverHtml = await response.text();
    assert.equal(response.status, 200);
    assert.match(serverHtml, /<meta property="og:site_name" content="Page to AI"/);
    assert.match(serverHtml, lang === "en" ? /social-en\.jpg/ : /social-uk\.jpg/);
    assert.doesNotMatch(serverHtml, /grok-app-builder\/extensions\.js/);
    await page.goto(url.href, { waitUntil: "networkidle0" });
    const metadata = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      title: document.title,
      description: document.querySelector("meta[name='description']").content,
      canonical: document.querySelector("link[rel='canonical']").href,
      alternates: Array.from(document.querySelectorAll("link[rel='alternate'][hreflang]"), (link) => [link.hreflang, link.href]),
      robots: document.querySelector("meta[name='robots']").content,
      og: Array.from(document.querySelectorAll("meta[property='og:image']"), (meta) => meta.content),
      socialSize: ["width", "height"].map((attr) => document.querySelector(`meta[property='og:image:${attr}']`).content),
      headings: document.querySelectorAll("h1").length,
      sections: document.querySelectorAll("h2").length,
      downloads: Array.from(document.querySelectorAll("a[download]"), (link) => ({
        label: link.textContent.trim(), file: link.download, path: link.pathname,
      })),
    }));
    assert.equal(metadata.lang, lang);
    assert.match(metadata.title, title);
    report.firstView[lang] = await page.evaluate(async () => {
      await document.fonts.ready;
      const hero = document.querySelector(".ai-hero-figure img");
      await hero.decode();
      const transfers = performance.getEntriesByType("resource");
      return {
        heroImageBytes: transfers.find((item) => item.name === hero.src)?.encodedBodySize,
        webFontBytes: transfers.filter((item) => item.name.endsWith(".woff2"))
          .reduce((total, item) => total + item.encodedBodySize, 0),
      };
    });
    const { heroImageBytes, webFontBytes } = report.firstView[lang];
    assert.ok(heroImageBytes > 0 && heroImageBytes < 50 * 1024);
    assert.ok(webFontBytes > 0);

    assert.ok(metadata.description.length >= 80);
    assert.equal(metadata.canonical, production + route);
    assert.deepEqual(metadata.alternates, [["en", production + "/"], ["uk", production + "/uk"], ["x-default", production + "/"]]);
    assert.equal(metadata.robots, "noindex, nofollow");
    assert.equal(metadata.og.length, 1);
    assert.deepEqual(metadata.socialSize, ["1200", "630"]);
    const og = await fetch(metadata.og[0]);
    assert.equal(og.status, 200);
    const socialSize = await page.evaluate(async (src) => {
      const photo = new Image();
      photo.src = src;
      await photo.decode();
      return [photo.naturalWidth, photo.naturalHeight];
    }, metadata.og[0]);
    assert.deepEqual(socialSize, [1200, 630]);
    assert.equal(metadata.headings, 1);
    assert.equal(metadata.sections, 6);
    assert.deepEqual(metadata.downloads, Array(2).fill({ label, file: expectedName, path: "/__page-to-ai/download" }));
    assert.equal(await page.$eval(".ai-version", (node) => node.textContent), manifest.version_name);

    for (const width of [320, 390, 768, 1024, 1440, 1920]) {
      await page.setViewport({ width, height: width <= 390 ? 844 : 1000, isMobile: width <= 390, hasTouch: width <= 390 });
      await page.waitForFunction((viewport) => innerWidth === viewport && document.querySelector(".ai-site"), {}, width);
      await page.evaluate(() => document.fonts.ready);
      const layout = await page.evaluate(() => {
        const site = document.querySelector(".ai-site");
        const controls = [...site.querySelectorAll("a:not(.ai-skip), summary")].filter((element) => element.getClientRects().length);
        const images = [...site.querySelectorAll("img")];
        const width = document.documentElement.clientWidth;
        return {
          fits: site.scrollWidth <= width && document.documentElement.scrollWidth <= width,
          controlsFit: controls.every((control) => {
            const box = control.getBoundingClientRect();
            return box.left >= 0 && box.right <= width;
          }),
          heroReady: images[1].complete && images[1].naturalWidth > 0,
          roboto: [...document.fonts].some((font) => font.family.includes("Page to AI Roboto") && font.status === "loaded"),
        };
      });
      assert.deepEqual(layout, { fits: true, controlsFit: true, heroReady: true, roboto: true }, `${lang}, ${width}px`);
      report.viewports.push({ lang, width, ...layout });
      if (width === 390 || width === 1440) {
        await page.screenshot({ path: path.join(output, `${lang}-${width}-hero.png`) });
        await page.evaluate(async () => {
          for (const photo of document.querySelectorAll("img")) {
            photo.scrollIntoView({ block: "center" });
            await photo.decode();
          }
          scrollTo(0, 0);
        });
        await page.screenshot({ path: path.join(output, `${lang}-${width}-full.png`), fullPage: true });
      }
    }
    await page.reload({ waitUntil: "networkidle0" });
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("href")), "#main");
    await page.keyboard.press("Enter");
    assert.equal(new URL(page.url()).hash, "#main");
    await page.click(".ai-hero a[href='#how-it-works']");
    assert.equal(new URL(page.url()).hash, "#how-it-works");
    for (const section of ["features", "privacy"]) {
      await page.click(`a[href="#${section}"]`);
      assert.equal(new URL(page.url()).hash, `#${section}`);
    }
    assert.equal(await page.$eval(`a[href="${privacyLink}"]`, (anchor) => anchor.target), "_blank");
    assert.equal(await page.$eval(".ai-footer a", (anchor) => anchor.href), "https://khomichenko.com/");
    const faqs = await page.$$(".ai-faq summary");
    assert.equal(faqs.length, 8);
    for (const faq of faqs) {
      await faq.focus();
      await page.keyboard.press("Enter");
      assert.equal(await faq.evaluate((summary) => summary.parentElement.open), true);
      await page.keyboard.press("Enter");
      assert.equal(await faq.evaluate((summary) => summary.parentElement.open), false);
    }
    const next = lang === "en" ? "/uk" : "/";
    await page.click(".ai-language a");
    await page.waitForFunction((route) => location.pathname === route, {}, next);
    assert.equal(await page.evaluate(() => document.documentElement.lang), lang === "en" ? "uk" : "en");
  }

  await browser.defaultBrowserContext().setDownloadBehavior({ policy: "allow", downloadPath: scratch });
  await page.click("a[download]");
  const downloaded = path.join(scratch, expectedName);
  for (let i = 0; i < 100; i++) {
    if (await fs.stat(downloaded).catch(() => null)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const bytes = await fs.readFile(downloaded);
  const { bytes: developmentZip } = (await import("./dev-extension-package.mjs")).packDevelopmentExtension();
  assert.deepEqual(bytes, developmentZip);
  execFileSync("unzip", ["-tq", downloaded]);
  execFileSync("unzip", ["-q", downloaded, "-d", scratch]);
  const folder = path.join(scratch, "page-to-pdf");
  const downloadedManifest = JSON.parse(await fs.readFile(path.join(folder, "manifest.json"), "utf8"));
  assert.deepEqual(downloadedManifest, manifest);
  const id = await browser.installExtension(folder);
  const workerTarget = await browser.waitForTarget((target) => target.type() === "service_worker" && target.url().includes(id));
  const worker = await workerTarget.worker();
  assert.equal(await worker.evaluate(() => chrome.runtime.getManifest().version_name), manifest.version_name);
  assert.deepEqual(browserErrors, []);
  report.archive = { filename: expectedName, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), loadedUnpacked: true };
  report.browserErrors = browserErrors;
  await fs.writeFile(path.join(output, "landing-verification.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(`Verified ${report.viewports.length} localized layouts, metadata, keyboard controls, download, and unpacked Chrome installation.`);
  console.log(JSON.stringify(report.archive));
} finally {
  await browser.close();
  await fs.rm(scratch, { recursive: true, force: true });
}
