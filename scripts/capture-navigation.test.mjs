import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import http from "node:http";
import { fileURLToPath } from "node:url";
import test from "node:test";
import puppeteer from "puppeteer-core";

const extension = process.env.PAGE_TO_PDF_EXT || fileURLToPath(new URL("../extension/", import.meta.url));
const fixture = `<!doctype html><title>Capture navigation fixture</title>
<style>body{margin:0;min-height:2800px}header{height:35px}</style>
<header style="position: sticky !important; top: 0">Sticky header</header>
<textarea id="draft"></textarea><p id="notice"></p>
<script>
  window.pageInstance = crypto.randomUUID();
  window.addEventListener("scroll", () => {
    if (!window.captureNavigation || !document.querySelector("#wp-progress") ||
        document.querySelector("header").style.position !== "relative") return;
    const method = window.captureNavigation;
    window.captureNavigation = null;
    const draft = document.querySelector("#draft");
    draft.value += " updated";
    document.querySelector("#notice").textContent = "Page update preserved";
    document.querySelector("header").style.setProperty("--site-update", "preserved");
    document.documentElement.style.setProperty("--site-update", "preserved");
    if (method === "reload") {
      location.reload();
    } else if (method === "hash") {
      location.hash = "captured";
    } else {
      history[method]({ captureFixture: method }, "", "?route=" + method);
    }
  });
</script>`;

test("Full Page restores its own document after History API navigation and leaves a replacement untouched", {
  timeout: 60000,
}, async (t) => {
  const executablePath = process.env.PAGE_TO_PDF_NO_CHROME !== "1" &&
    [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium"].find((file) => file && existsSync(file));
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === "1") assert.fail("Chrome is required for capture navigation regression coverage");
    return t.skip("No Chrome or Chromium found");
  }
  const server = http.createServer((_, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(fixture);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  let browser;
  try {
    browser = await puppeteer.launch({
      executablePath, headless: false, pipe: true, enableExtensions: true,
      defaultViewport: { width: 960, height: 640 },
      args: ["--headless=new", "--no-sandbox", "--silent-debugger-extension-api"],
    });
    const id = await browser.installExtension(extension);
    const target = await browser.waitForTarget((target) =>
      target.type() === "service_worker" && target.url().startsWith(`chrome-extension://${id}/`));
    const worker = await target.worker();
    const page = await browser.newPage();
    let sourceTabId;

    async function capture() {
      await page.bringToFront();
      sourceTabId = await worker.evaluate(async () =>
        (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);
      return worker.evaluate(async (tabId) => {
        const tab = await chrome.tabs.get(tabId);
        try {
          const result = await globalThis.__capture(tab);
          return { id: result.id, height: result.height };
        } catch (error) {
          return { error: error.message };
        }
      }, sourceTabId);
    }

    async function assertDebuggerDetached() {
      const rejection = await worker.evaluate(async (tabId) => {
        try {
          await chrome.debugger.sendCommand({ tabId }, "Page.getFrameTree");
          return "";
        } catch (error) {
          return error.message;
        }
      }, sourceTabId);
      assert.match(rejection, /debugger is not attached/i);
    }

    async function prepare(method) {
      await page.goto(origin);
      return page.evaluate((method) => {
        window.scrollTo(0, 170);
        const draft = document.querySelector("#draft");
        draft.value = "Unsaved draft";
        draft.focus({ preventScroll: true });
        draft.setSelectionRange(1, 4);
        window.captureNavigation = method;
        return window.pageInstance;
      }, method);
    }

    async function pageState() {
      return page.evaluate(() => {
        const draft = document.querySelector("#draft");
        const header = document.querySelector("header");
        return {
          instance: window.pageInstance,
          draft: draft.value,
          focused: draft === document.activeElement,
          notice: document.querySelector("#notice").textContent,
          headerPosition: header.style.getPropertyValue("position"),
          headerPriority: header.style.getPropertyPriority("position"),
          headerTop: header.style.top,
          headerUpdate: header.style.getPropertyValue("--site-update"),
          rootUpdate: document.documentElement.style.getPropertyValue("--site-update"),
          rootScrollBehavior: document.documentElement.style.scrollBehavior,
          progress: Boolean(document.querySelector("#wp-progress, #wp-hide-style")),
          captureId: document.documentElement.dataset.wpCapture || null,
          scroll: window.scrollY,
        };
      });
    }

    for (const method of ["replaceState", "pushState", "hash"]) {
      const instance = await prepare(method);
      const outcome = await capture();
      if (method === "hash") {
        assert.ok(outcome.id, outcome.error);
        assert.equal(new URL(page.url()).hash, "#captured");
      } else {
        assert.match(outcome.error, /page changed/i);
        assert.equal(new URL(page.url()).searchParams.get("route"), method);
        assert.equal(await page.evaluate(() => history.state.captureFixture), method);
      }
      assert.deepEqual(await pageState(), {
        instance, draft: "Unsaved draft updated", focused: true, notice: "Page update preserved",
        headerPosition: "sticky", headerPriority: "important", headerTop: "0px", headerUpdate: "preserved",
        rootUpdate: "preserved", rootScrollBehavior: "", progress: false, captureId: null, scroll: 170,
      });
      await assertDebuggerDetached();

      if (outcome.error) {
        await page.bringToFront();
        await page.keyboard.type("!");
        assert.match((await pageState()).draft, /!/);
        const recovery = await capture();
        assert.ok(recovery.id, recovery.error);
        assert.equal(recovery.height, 2800);
        assert.equal((await pageState()).progress, false);
        await assertDebuggerDetached();
      }
    }

    // Remain on the other tab. A background requestAnimationFrame must not
    // keep the debugger attached until the user returns.
    const other = await browser.newPage();
    await page.bringToFront();
    await prepare(null);
    const original = await pageState();
    const switching = capture();
    await page.waitForFunction(() =>
      Number(document.querySelector("#wp-progress")?.shadowRoot?.querySelector(".fill")?.style.width.replace("%", "")) > 0);
    await other.bringToFront();
    const cancelled = await Promise.race([
      switching,
      new Promise((_, reject) => setTimeout(() => reject(new Error("Tab switch stalled")), 4000).unref()),
    ]);
    assert.match(cancelled.error, /another tab/i);
    assert.deepEqual(await pageState(), original);
    await assertDebuggerDetached();
    assert.equal(await other.evaluate(() => document.visibilityState), "visible");
    const retried = await capture();
    assert.ok(retried.id, retried.error);
    assert.equal(retried.height, 2800);
    await assertDebuggerDetached();
    await page.bringToFront();

    const replaced = await prepare("reload");
    const reloaded = page.waitForNavigation({ waitUntil: "load" });
    const outcome = await capture();
    await reloaded;
    assert.match(outcome.error, /page changed|navigat|interrupted|context/i);
    const replacement = await pageState();
    assert.notEqual(replacement.instance, replaced);
    assert.equal(replacement.progress, false);
    assert.equal(replacement.captureId, null);
    assert.equal(replacement.headerPosition, "sticky");
    assert.equal(replacement.scroll, 0, "cleanup must not scroll a replacement document");
    await assertDebuggerDetached();
  } finally {
    await browser?.close();
    server.closeAllConnections?.();
    server.close();
  }
});
