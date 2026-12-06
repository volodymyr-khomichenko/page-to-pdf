import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import manifest from "../extension/manifest.json" with { type: "json" };

const origin = new URL(process.env.PREVIEW_ORIGIN || "http://127.0.0.1:3002");
const output = path.resolve(process.argv[2] || "artifacts");
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "ptp-preview-"));
const expectedName = `page-to-ai-${manifest.version_name}.zip`;
const staging = process.env.STAGING_URL
  ? await (await fetch(new URL("/build-info.json", origin))).json()
  : null;
const site = staging ? new URL(process.env.STAGING_URL).origin : "https://page-to-pdf-screenshot.vercel.app";
const downloadPath = staging ? staging.download : `/downloads/${expectedName}`;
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
    ["en", "/", /Page to AI — Full Page Screenshot & PDF/, "Download for Chrome"],
    ["uk", "/uk", /Page to AI — Full Page Screenshot & PDF \| Знімок сторінки/, "Завантажити для Chrome"],
  ]) {
    const url = new URL(route, origin);
    const response = await fetch(url, { headers: { accept: "text/html" } });
    const serverHtml = await response.text();
    assert.equal(response.status, 200);
    assert.match(serverHtml, /<meta property="og:site_name" content="Page to AI"/);
    assert.match(serverHtml, lang === "en" ? /social-en[^"]*\.jpg/ : /social-uk[^"]*\.jpg/);
    assert.doesNotMatch(serverHtml, /grok-app-builder\/extensions\.js/);
    await page.goto(url.href, { waitUntil: "networkidle0" });
    const metadata = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      title: document.title,
      description: document.querySelector("meta[name='description']").content,
      canonical: document.querySelector("link[rel='canonical']").href,
      alternates: Array.from(document.querySelectorAll("link[rel='alternate'][hreflang]"), (link) => [link.hreflang, link.href]),
      robots: document.querySelector("meta[name='robots']")?.content ?? "",
      og: Array.from(document.querySelectorAll("meta[property='og:image']"), (meta) => meta.content),
      socialSize: ["width", "height"].map((attr) => document.querySelector(`meta[property='og:image:${attr}']`).content),
      headings: document.querySelectorAll("h1").length,
      sections: document.querySelectorAll("h2").length,
      downloads: Array.from(document.querySelectorAll("a[download]"), (link) => ({
        label: link.textContent.trim(), file: link.download, path: link.pathname,
      })),
    }));
    assert.equal(metadata.lang, lang);
    assert.ok(metadata.title.startsWith(manifest.name));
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
    assert.equal(metadata.canonical, site + route);
    assert.deepEqual(metadata.alternates, [["en", site + "/"], ["uk", site + "/uk"], ["x-default", site + "/"]]);
    if (staging) {
      assert.match(metadata.robots, /noindex/i);
      assert.equal(await page.$eval(".ai-install-note time", (node) => node.dateTime), staging.date);
    } else {
      assert.doesNotMatch(metadata.robots, /noindex/i);
    }
    assert.equal(metadata.og.length, 1);
    assert.deepEqual(metadata.socialSize, ["1200", "630"]);
    assert.equal(new URL(metadata.og[0]).origin, site);
    const localCard = new URL(new URL(metadata.og[0]).pathname, origin).href;
    const og = await fetch(localCard);
    assert.equal(og.status, 200);
    const socialSize = await page.evaluate(async (src) => {
      const photo = new Image();
      photo.src = src;
      await photo.decode();
      return [photo.naturalWidth, photo.naturalHeight];
    }, localCard);
    assert.deepEqual(socialSize, [1200, 630]);
    assert.equal(metadata.headings, 1);
    assert.equal(metadata.sections, 4);
    assert.deepEqual(metadata.downloads, Array(2).fill({
      label: staging ? (lang === "en" ? "Download Chrome Extension" : "Завантажити розширення Chrome") : label,
      file: expectedName, path: downloadPath,
    }));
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
    for (const section of ["privacy", "installation"]) {
      await page.click(`a[href="#${section}"]`);
      assert.equal(new URL(page.url()).hash, `#${section}`);
    }
    assert.equal(await page.$eval(`a[href="${privacyLink}"]`, (anchor) => anchor.target), "_blank");
    assert.equal(await page.$eval(".ai-footer a", (anchor) => anchor.href), "https://khomichenko.com/");
    const faqs = await page.$$(".ai-faq summary");
    assert.equal(faqs.length, 4);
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

  console.log("Verified both landing pages and their navigation.");
  await browser.defaultBrowserContext().setDownloadBehavior({ policy: "allow", downloadPath: scratch });
  await page.click("a[download]");
  const downloaded = path.join(scratch, expectedName);
  for (let i = 0; i < 100; i++) {
    if (await fs.stat(downloaded).catch(() => null)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const bytes = await fs.readFile(downloaded);
  const { bytes: expectedZip } = (await import("./pack-extension.mjs")).packExtension();
  assert.deepEqual(bytes, expectedZip);
  const alias = await fetch(new URL("/page-to-pdf.zip", origin));
  assert.equal(alias.status, 200);
  assert.deepEqual(Buffer.from(await alias.arrayBuffer()), bytes);
  execFileSync("unzip", ["-tq", downloaded]);
  execFileSync("unzip", ["-q", downloaded, "-d", scratch]);
  const folder = path.join(scratch, "page-to-pdf");
  const downloadedManifest = JSON.parse(await fs.readFile(path.join(folder, "manifest.json"), "utf8"));
  assert.deepEqual(downloadedManifest, manifest);
  const id = await browser.installExtension(folder);
  const workerTarget = await browser.waitForTarget((target) => target.type() === "service_worker" && target.url().includes(id));
  const worker = await workerTarget.worker();
  assert.deepEqual(await worker.evaluate(() => {
    const { version, name } = chrome.runtime.getManifest();
    return { version, name };
  }), { version: manifest.version_name, name: manifest.name });
  console.log("Installed the downloaded candidate in Chrome.");
  if (process.env.PAGE_TO_AI_UPGRADE_ZIP) {
    const upgradePath = path.join(scratch, "previous");
    await fs.mkdir(upgradePath);
    execFileSync("unzip", ["-q", process.env.PAGE_TO_AI_UPGRADE_ZIP, "-d", upgradePath]);
    const existingFolder = path.join(upgradePath, "page-to-pdf");
    const existingId = await browser.installExtension(existingFolder);
    const oldTarget = await browser.waitForTarget((target) => target.type() === "service_worker" && target.url().includes(existingId));
    const oldWorker = await oldTarget.worker();
    const before = await oldWorker.evaluate(() => chrome.runtime.getManifest().version_name);
    const result = await browser.newPage();
    const extensionOrigin = `chrome-extension://${existingId}`;
    await result.goto(`${extensionOrigin}/result.html`);
    await result.evaluate(async () => {
      const { putShot } = await import(chrome.runtime.getURL("idb.js"));
      const canvas = new OffscreenCanvas(36, 24);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#2449d8";
      ctx.fillRect(0, 0, 36, 24);
      await putShot("upgrade-evidence", { blob: await canvas.convertToBlob(), title: "Saved before update", created: Date.now() });
    });
    console.log(`Stored an image with ${before} before replacing the unpacked files.`);
    await fs.cp(folder, existingFolder, { recursive: true, force: true });
    const manager = await browser.newPage();
    await manager.goto("chrome://extensions");
    await manager.waitForFunction((id) =>
      document.querySelector("extensions-manager")?.shadowRoot.querySelector("extensions-item-list")
        ?.shadowRoot.getElementById(id), {}, existingId);
    await manager.evaluate((id) => {
      const root = document.querySelector("extensions-manager").shadowRoot;
      const toggle = root.querySelector("extensions-toolbar").shadowRoot.getElementById("devMode");
      if (!toggle.checked) toggle.click();
      const card = root.querySelector("extensions-item-list").shadowRoot.getElementById(id);
      card.shadowRoot.getElementById("dev-reload-button").click();
    }, existingId);
    await manager.waitForFunction(({ id, version }) => {
      const root = document.querySelector("extensions-manager")?.shadowRoot;
      const card = root?.querySelector("extensions-item-list")?.shadowRoot.getElementById(id);
      return card?.shadowRoot.getElementById("version")?.textContent.trim() === version;
    }, {}, { id: existingId, version: manifest.version });
    const updatedResult = await browser.newPage();
    await updatedResult.goto(`${extensionOrigin}/result.html?id=upgrade-evidence`);
    const updated = await updatedResult.evaluate(() => ({
      id: chrome.runtime.id, name: chrome.runtime.getManifest().name, version: chrome.runtime.getManifest().version,
    }));
    assert.deepEqual(updated, { id: existingId, name: manifest.name, version: manifest.version });
    await updatedResult.waitForSelector("#copy:not(:disabled)");
    assert.match(await updatedResult.title(), /^Page to AI/);
    assert.match(await updatedResult.$eval("#meta", (node) => node.textContent), /Saved before update · 36 × 24/);
    report.upgrade = { before, after: manifest.version, sameId: true, savedScreenshotRetained: true };
  }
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
