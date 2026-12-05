// Development measurements only. This does not publish or package a release.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import puppeteer from "puppeteer-core";

const [before, after, output] = process.argv.slice(2);
if (!before || !output || !process.env.CHROME_PATH) {
  throw new Error("Provide before/after extension directories (or - for after), an output directory and CHROME_PATH");
}
await fs.mkdir(output, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH,
  headless: false,
  pipe: true,
  enableExtensions: true,
  args: ["--no-sandbox", "--headless=new", "--disable-background-networking"],
});

try {
  const fixtures = [
    { name: "dashboard", width: 1262, height: 1900, dpr: 2 },
    { name: "long-ledger", width: 1262, height: 24000, dpr: 1 },
    { name: "narrow", width: 320, height: 180, dpr: 1 },
  ];
  const html = await fs.readFile(new URL("../tests/fixtures/pdf-dashboard.html", import.meta.url), "utf8");
  const compositor = await browser.newPage();
  for (const fixture of fixtures) {
    const source = await browser.newPage();
    const viewportHeight = Math.min(fixture.height, 1000);
    await source.setViewport({ width: fixture.width, height: viewportHeight, deviceScaleFactor: fixture.dpr });
    await source.setContent(html, { waitUntil: "load" });
    await source.bringToFront();
    assert.equal(await source.$eval("tbody", (body) => body.rows.length), 1500);
    await source.evaluate(() => document.fonts.ready);
    const tiles = [];
    for (let y = 0; y < fixture.height; y += viewportHeight) {
      const scroll = await source.evaluate(async (row) => {
        scrollTo(0, row);
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return scrollY;
      }, y);
      assert.equal(scroll, y, "fixture source must scroll through all capture rows");
      tiles.push(Buffer.from(await source.screenshot()).toString("base64"));
    }
    await source.close();
    const encoded = await compositor.evaluate(async ({ layers, width, height, step }) => {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d", { alpha: false });
      for (const [index, layer] of layers.entries()) {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.fromBase64(layer)], { type: "image/png" }));
        ctx.drawImage(bitmap, 0, index * step);
        bitmap.close();
      }
      // Verify the dense ledger actually reached the final viewport.
      if (height >= 24000) {
        const tail = ctx.getImageData(30, height - 80, 230, 80).data;
        const hasText = tail.some((value, index) => index % 4 === 0 && value < 128);
        if (!hasText) throw new Error("Long fixture is missing ledger text at the end");
      }
      const blob = await canvas.convertToBlob({ type: "image/png" });
      canvas.width = 0;
      return new Uint8Array(await blob.arrayBuffer()).toBase64();
    }, { layers: tiles, width: fixture.width * fixture.dpr, height: fixture.height * fixture.dpr,
      step: viewportHeight * fixture.dpr });
    fixture.png = Buffer.from(encoded, "base64");
    await fs.writeFile(path.join(output, fixture.name + "-source.png"), fixture.png);
  }
  await compositor.close();

  const results = {};
  for (const [label, extension] of [["before", before], ["after", after]]) {
    if (extension === "-") continue;
    const id = await browser.installExtension(path.resolve(extension));
    const origin = `chrome-extension://${id}`;
    const page = await browser.newPage();
    await page.goto(`${origin}/result.html`);
    results[label] = {};
    for (const fixture of fixtures) {
      const stored = await page.evaluate(async ([name, png]) => {
        const { putShot } = await import(chrome.runtime.getURL("idb.js"));
        const id = crypto.randomUUID();
        await putShot(id, { title: name, blob: new Blob([Uint8Array.fromBase64(png)], { type: "image/png" }), created: Date.now() });
        return id;
      }, [fixture.name, fixture.png.toString("base64")]);
      await page.goto(`${origin}/result.html?id=${stored}`);
      await page.waitForSelector("#pdf:not(:disabled)");
      await page.evaluate(() => {
        const create = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (blob) => {
          if (blob.type === "application/pdf") window.pdfElapsed = performance.now() - window.pdfStarted;
          return create(blob);
        };
        document.addEventListener("click", (event) => {
          if (event.target.closest("#pdf, #a4")) {
            window.pdfElapsed = undefined;
            window.pdfStarted = performance.now();
          }
        }, true);
      });
      results[label][fixture.name] = {};
      const folder = path.join(output, label, fixture.name);
      await fs.mkdir(folder, { recursive: true });
      await browser.defaultBrowserContext().setDownloadBehavior({ policy: "allow", downloadPath: folder });
      for (const [mode, filename] of [["pdf", fixture.name + ".pdf"], ["a4", fixture.name + "-a4.pdf"]]) {
        const file = path.join(folder, filename);
        const samples = [];
        for (let repeat = 0; repeat < 3; repeat++) {
          await fs.rm(file, { force: true });
          await page.waitForSelector(`#${mode}:not(:disabled)`);
          await page.click(`#${mode}`);
          await page.waitForFunction(() => Number.isFinite(window.pdfElapsed), { timeout: 90000 });
          samples.push(Math.round(await page.evaluate(() => window.pdfElapsed)));
          for (let attempt = 0; attempt < 200; attempt++) {
            try { await fs.access(file); break; } catch { await new Promise((resolve) => setTimeout(resolve, 50)); }
          }
        }
        const pdf = await fs.readFile(file);
        assert.match(pdf.toString("latin1"), /^%PDF/);
        const objects = [...pdf.toString("latin1").matchAll(/\/Subtype \/Image \/Width (\d+) \/Height (\d+)/g)];
        const pages = Number(pdf.toString("latin1").match(/\/Type \/Pages \/Count (\d+)/)?.[1]);
        results[label][fixture.name][mode] = {
          width: fixture.png.readUInt32BE(16), height: fixture.png.readUInt32BE(20),
          bytes: pdf.length, pages, rasters: objects.length,
          embeddedPixels: objects.reduce((total, [, w, h]) => total + Number(w) * Number(h), 0),
          firstRaster: objects[0]?.slice(1).map(Number),
          medianMilliseconds: samples.sort((a, b) => a - b)[1],
        };
      }
    }
    await page.close();
    // IDs differ for the two unpacked checkouts. Leave each worker isolated.
  }
  await fs.writeFile(path.join(output, "measurements.json"), JSON.stringify({ chrome: await browser.version(), ...results }, null, 2) + "\n");
  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser.close();
}
