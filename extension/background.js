import { beginPageCapture, findMarkedScroller, framesNeedWait, hideOverlays, pageElements, preparePage, restorePage } from "./page-fns.js";
import { chooseScrollMode, contentBox, captureOverlap, seamBandCss, innerScrollTarget, matchBandOffset, nextInnerStrip, sidebarColumns, viewportArea } from "./scroll-plan.js";
import { captureErrorKind, captureIsIncomplete, fitsWorkingCanvas, innerComposition, isForeignTab, planOutputSize, sameDocumentUrl, sanitizeStoredError, shouldRestoreDocument, workingTileHeight } from "./capture-rules.js";
import { putShot } from "./idb.js";

let captureLock = 0;
const aborted = new Set();
const detaching = new Set();
const jobs = new Map();

function t(key, substitutions) {
  return chrome.i18n.getMessage(key, substitutions) || key;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function pngSize(bytes) {
  if (bytes.length < 24) return null;
  const width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
  const height = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
  return { width: width >>> 0, height: height >>> 0 };
}

function paeth(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const dl = Math.abs(estimate - left);
  const du = Math.abs(estimate - up);
  const dul = Math.abs(estimate - upLeft);
  if (dl <= du && dl <= dul) return left;
  if (du <= dul) return up;
  return upLeft;
}

/** Chrome's bitmap cache turns a cropped screenshot back into the full viewport. Decode the file ourselves. */
async function decodePng(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  const parts = [];
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    const start = offset + 8;
    if (type === "IHDR") {
      width = view.getUint32(start);
      height = view.getUint32(start + 4);
      colorType = bytes[start + 9];
      if (bytes[start + 8] !== 8 || bytes[start + 12] !== 0) throw new Error("png");
    } else if (type === "IDAT") {
      parts.push(bytes.subarray(start, start + length));
    } else if (type === "IEND") {
      break;
    }
    offset = start + length + 4;
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!width || !height || !channels) throw new Error("png");
  let packed = 0;
  for (const part of parts) packed += part.length;
  const compressed = new Uint8Array(packed);
  let cursor = 0;
  for (const part of parts) {
    compressed.set(part, cursor);
    cursor += part.length;
  }
  const inflated = new Uint8Array(
    await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer(),
  );
  const stride = width * channels;
  const expected = height * (stride + 1);
  if (inflated.length < expected) throw new Error("png");
  const out = new Uint8ClampedArray(width * height * 4);
  let src = 0;
  let previous = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[src];
    src += 1;
    const current = new Uint8Array(stride);
    for (let i = 0; i < stride; i += 1) {
      const left = i >= channels ? current[i - channels] : 0;
      const up = previous[i];
      const upLeft = i >= channels ? previous[i - channels] : 0;
      let value = inflated[src + i];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) value += paeth(left, up, upLeft);
      current[i] = value & 255;
    }
    src += stride;
    const dest = y * width * 4;
    if (channels === 4) out.set(current, dest);
    else {
      for (let x = 0; x < width; x += 1) {
        out[dest + x * 4] = current[x * 3];
        out[dest + x * 4 + 1] = current[x * 3 + 1];
        out[dest + x * 4 + 2] = current[x * 3 + 2];
        out[dest + x * 4 + 3] = 255;
      }
    }
    previous = current;
  }
  return new ImageData(out, width, height);
}

async function encodeImageData(image) {
  const { width, height, data } = image;
  const stream = new CompressionStream("deflate");
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const compressed = [];
  const pump = (async () => {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      compressed.push(value);
    }
  })();
  const stride = width * 4;
  for (let y = 0; y < height; y += 1) {
    const row = new Uint8Array(1 + stride);
    row.set(data.subarray(y * stride, (y + 1) * stride), 1);
    await writer.ready;
    await writer.write(row);
  }
  await writer.close();
  await pump;
  let size = 0;
  for (const part of compressed) size += part.length;
  const idat = new Uint8Array(size);
  let offset = 0;
  for (const part of compressed) {
    idat.set(part, offset);
    offset += part.length;
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [signature, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", new Uint8Array())];
  let length = 0;
  for (const part of parts) length += part.length;
  const bytes = new Uint8Array(length);
  let cursor = 0;
  for (const part of parts) {
    bytes.set(part, cursor);
    cursor += part.length;
  }
  return bytes;
}

async function cropPng(bytes, rect) {
  const size = pngSize(bytes);
  if (!size) return bytes;
  const x = Math.max(0, Math.min(size.width - 1, rect.x));
  const y = Math.max(0, Math.min(size.height - 1, rect.y));
  const width = Math.max(1, Math.min(size.width - x, rect.width));
  const height = Math.max(1, Math.min(size.height - y, rect.height));
  if (x === 0 && y === 0 && width >= size.width - 1 && height >= size.height - 1) return bytes;
  const image = await decodePng(bytes);
  const out = new Uint8ClampedArray(width * height * 4);
  const stride = image.width * 4;
  const rowBytes = width * 4;
  for (let row = 0; row < height; row += 1) {
    const from = (y + row) * stride + x * 4;
    out.set(image.data.subarray(from, from + rowBytes), row * rowBytes);
  }
  return encodeImageData(new ImageData(out, width, height));
}

async function loadPng(bytes) {
  const image = await decodePng(bytes);
  const canvas = new OffscreenCanvas(image.width, image.height);
  canvas.getContext("2d", { willReadFrequently: true }).putImageData(image, 0, 0);
  canvas.close = () => {};
  return canvas;
}

function blockedUrl(url = "") {
  return /^(chrome|chrome-extension|edge|about|devtools|view-source|chrome-untrusted):/i.test(url)
    || url.startsWith("https://chrome.google.com/webstore")
    || url.startsWith("https://chromewebstore.google.com");
}

function humanError(error) {
  const message = String(error?.message || error || "");
  const kind = captureErrorKind(message);
  if (kind === "navigated") return t("captureNavigated");
  if (kind === "cancelled") return t("captureInterrupted");
  if (kind === "blocked") return t("blockedPage");
  if (kind === "visible") return t("visibleDenied");
  if (!message || /^(Error|TypeError|DOMException)\b/.test(message)) return t("captureFailed");
  return message;
}

function safeName(title) {
  const cleaned = (title || t("pageFallback"))
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned || t("pageFallback");
}

async function send(tabId, method, params) {
  try {
    return await chrome.debugger.sendCommand({ tabId }, method, params);
  } catch (error) {
    if (captureErrorKind(error?.message || error) === "cancelled") throw new Error(t("captureInterrupted"));
    throw error;
  }
}

async function evaluate(tabId, fn, extras = [], arg) {
  const prelude = extras.map((helper) => helper.toString()).join("\n");
  const invocation = arg === undefined ? "()" : `(${JSON.stringify(arg)})`;
  const expression = `${prelude}\n(${fn.toString()})${invocation}`;
  const result = await send(tabId, "Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    const detail = result.exceptionDetails.exception?.description || result.exceptionDetails.text;
    throw new Error(detail || t("pageRefused"));
  }
  return result.result?.value;
}

async function attach(tabId) {
  await chrome.debugger.attach({ tabId }, "1.3");
}

async function detach(tabId) {
  detaching.add(tabId);
  try {
    await chrome.debugger.detach({ tabId });
  } catch {
    /* already detached */
  } finally {
    detaching.delete(tabId);
  }
}

function throwIfAborted(tabId) {
  if (jobs.get(tabId)?.navigated) throw new Error(t("captureNavigated"));
  if (aborted.has(tabId)) throw new Error(t("captureInterrupted"));
}

async function restore(tabId) {
  const job = jobs.get(tabId);
  if (job?.navigated) return;
  if (aborted.has(tabId)) {
    try {
      await chrome.tabs.get(tabId);
    } catch {
      return;
    }
  }
  try {
    await attach(tabId);
  } catch (error) {
    const message = String(error?.message || error);
    if (!/already attached/i.test(message)) return;
  }
  try {
    const currentDoc = await evaluate(tabId, () => document.documentElement.dataset.wpDoc || "");
    if (!shouldRestoreDocument({ navigated: false, docUrl: job?.docUrl || "", currentDoc: currentDoc || "" })) return;
    await evaluate(tabId, restorePage, [findMarkedScroller]);
  } catch {
    /* the tab is gone or the user dismissed the debugger bar */
  } finally {
    await detach(tabId);
  }
}

async function captureThisTab(tab) {
  throwIfAborted(tab.id);
  const current = await chrome.tabs.get(tab.id);
  const [active] = await chrome.tabs.query({ active: true, windowId: current.windowId });
  if (isForeignTab(tab.id, active?.id)) throw new Error(t("wrongTab"));
  const dataUrl = await chrome.tabs.captureVisibleTab(current.windowId, { format: "png" });
  const [still] = await chrome.tabs.query({ active: true, windowId: current.windowId });
  if (isForeignTab(tab.id, still?.id)) throw new Error(t("wrongTab"));
  const comma = String(dataUrl || "").indexOf(",");
  if (comma < 0) throw new Error(t("noImage"));
  return base64ToBytes(dataUrl.slice(comma + 1));
}

async function shotToPng(bytesList) {
  const sizes = bytesList.map((bytes) => pngSize(bytes) || { width: 0, height: 0 });
  if (!sizes[0]?.width) throw new Error(t("noImage"));
  const width = sizes[0].width;
  const height = sizes.reduce((sum, size) => sum + size.height, 0);
  const planned = planOutputSize(width, height);
  if (!planned.scaled && bytesList.length === 1 && fitsWorkingCanvas(width, height)) {
    return { blob: new Blob([bytesList[0]], { type: "image/png" }), width, height, scaled: false, reason: "" };
  }
  const blob = await encodePng(sizes, planned.width, planned.height, planned.scale, async (index) => {
    const bytes = bytesList[index];
    bytesList[index] = null;
    return loadPng(bytes);
  });
  return { blob, width: planned.width, height: planned.height, scaled: planned.scaled, reason: planned.reason };
}

function crc32(bytes) {
  let c = ~0;
  for (let i = 0; i < bytes.length; i += 1) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  const signed = new Uint8Array(4 + data.length);
  signed.set(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc32(signed));
  return out;
}

async function encodePng(sizes, outW, outH, scale, takeBitmap) {
  const stream = new CompressionStream("deflate");
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const compressed = [];
  const pump = (async () => {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      compressed.push(value);
    }
  })();
  let sourceY = 0;
  const parts = [];
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, outW);
  ihdrView.setUint32(4, outH);
  ihdr[8] = 8;
  ihdr[9] = 6;
  parts.push(signature, pngChunk("IHDR", ihdr));
  const bandLimit = workingTileHeight(outW);
  for (let i = 0; i < sizes.length; i += 1) {
    const bitmap = await takeBitmap(i);
    const srcH = sizes[i].height;
    const next = i === sizes.length - 1 ? outH : Math.round((sourceY + srcH) * scale);
    const tileH = Math.max(1, next - Math.round(sourceY * scale));
    let written = 0;
    while (written < tileH) {
      const bandH = Math.min(bandLimit, tileH - written);
      const canvas = new OffscreenCanvas(outW, bandH);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const srcTop = (written / tileH) * srcH;
      const srcBand = (bandH / tileH) * srcH;
      const srcTopPx = Math.max(0, Math.min(bitmap.height - 1, Math.round(srcTop)));
      const srcBandPx = Math.max(1, Math.min(bitmap.height - srcTopPx, Math.round(srcBand || bandH)));
      if (scale === 1 && bitmap.width === outW && srcBandPx === bandH) {
        ctx.drawImage(bitmap, 0, srcTopPx, outW, bandH, 0, 0, outW, bandH);
      } else {
        ctx.drawImage(bitmap, 0, srcTopPx, bitmap.width, srcBandPx, 0, 0, outW, bandH);
      }
      const pixels = ctx.getImageData(0, 0, outW, bandH).data;
      const stride = outW * 4;
      for (let y = 0; y < bandH; y += 1) {
        const row = new Uint8Array(1 + stride);
        row.set(pixels.subarray(y * stride, (y + 1) * stride), 1);
        await writer.ready;
        await writer.write(row);
      }
      canvas.width = 0;
      canvas.height = 0;
      written += bandH;
    }
    bitmap.close?.();
    if (bitmap.width) {
      bitmap.width = 0;
      bitmap.height = 0;
    }
    sourceY += srcH;
  }
  await writer.close();
  await pump;
  for (const part of compressed) {
    const chunkSize = 1024 * 1024;
    for (let i = 0; i < part.length; i += chunkSize) {
      parts.push(pngChunk("IDAT", part.subarray(i, i + chunkSize)));
    }
  }
  parts.push(pngChunk("IEND", new Uint8Array()));
  const blob = new Blob(parts, { type: "image/png" });
  if (!blob.size) throw new Error(t("imageTooBig"));
  return blob;
}

async function settleScroll(tabId, target) {
  const want = Math.max(0, Math.round(target));
  let last = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    last = await evaluate(
      tabId,
      (requested) =>
        new Promise((resolve) => {
          const marked = findMarkedScroller();
          const root = marked || document.scrollingElement || document.documentElement;
          const viewport = marked ? marked.clientHeight : window.innerHeight;
          const maxScroll = Math.max(0, root.scrollHeight - viewport);
          const y = Math.min(requested, maxScroll);
          if (marked) marked.scrollTo({ top: y, behavior: "instant" });
          else window.scrollTo({ left: 0, top: y, behavior: "instant" });
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              setTimeout(() => {
                const now = findMarkedScroller() || document.scrollingElement || document.documentElement;
                const scrollTop = now.scrollTop || 0;
                resolve({
                  scrollY: marked ? scrollTop : window.scrollY || 0,
                  scrollTop,
                  y,
                  maxScroll,
                  viewport,
                  inner: Boolean(marked),
                  settled: Math.abs(scrollTop - y) <= 1,
                });
              }, 48);
            }),
          );
        }),
      [findMarkedScroller],
      want,
    );
    if (last?.settled && (last.inner || Math.abs(last.scrollY - last.y) <= 1)) return last;
  }
  if (!last) throw new Error(t("scrollFailed"));
  return last;
}

async function showProgress(tabId, n, total, phase) {
  const step =
    phase === "prepare"
      ? "Reading this page"
      : phase === "finish"
        ? "Putting the screenshot together"
        : "Part " + n + " of " + total;
  const ratio =
    phase === "prepare" ? 0.08 : phase === "finish" ? 1 : Math.max(0.08, Math.min(1, n / Math.max(1, total)));
  const badge = phase === "prepare" ? "…" : phase === "finish" ? "✓" : `${n}/${total}`.slice(0, 4);
  await chrome.action.setTitle({ tabId, title: "Screenshot in progress. Do not move the mouse or scroll." });
  await chrome.action.setBadgeText({ tabId, text: badge });
  await send(tabId, "Runtime.evaluate", {
    expression: `(() => {
      const held = window.scrollY || 0;
      let style = document.getElementById("wp-progress-style");
      if (!style) {
        style = document.createElement("style");
        style.id = "wp-progress-style";
        style.textContent = "#wp-progress{position:fixed !important;inset:0 !important;width:100vw !important;height:100vh !important;max-width:none !important;max-height:none !important;margin:0 !important;padding:24px !important;border:0 !important;transform:none !important;background:#ffffff !important;color:#111827 !important;display:flex !important;align-items:center !important;justify-content:center !important;cursor:wait !important;z-index:2147483647 !important}#wp-progress::backdrop{background:#ffffff !important}html.wp-capturing,html.wp-capturing *{cursor:wait !important}";
        document.documentElement.appendChild(style);
      }
      document.documentElement.classList.add("wp-capturing");
      let el = document.getElementById("wp-progress");
      if (!el || el.tagName !== "DIALOG" || !el.querySelector("#wp-progress-step")) {
        if (el) el.remove();
        el = document.createElement("dialog");
        el.id = "wp-progress";
        el.setAttribute("role", "status");
        const card = document.createElement("div");
        card.style.cssText = "width:min(480px,calc(100vw - 48px));background:#2449D8;color:#ffffff;border-radius:3px;padding:32px 32px 24px;box-sizing:border-box;font:700 16px/1.4 Roboto,Arial,sans-serif;text-align:center;cursor:wait";
        card.innerHTML = '<div style="font-size:28px;line-height:1.25;font-weight:700">Screenshot in progress</div><div style="margin-top:14px;font-size:16px;line-height:1.45;font-weight:500">Do not move the mouse. Do not scroll, click, or switch tabs.</div><div id="wp-progress-step" style="margin-top:12px;font-size:14px;letter-spacing:.04em;text-transform:uppercase;font-weight:700"></div><div style="margin-top:18px;height:6px;background:rgba(255,255,255,.28);border-radius:3px;overflow:hidden"><div id="wp-progress-fill" style="display:block;height:100%;width:0;background:#ffffff;border-radius:3px"></div></div>';
        el.appendChild(card);
        document.documentElement.appendChild(el);
      }
      if (typeof el.showModal === "function" && !el.open) el.showModal();
      el.style.setProperty("display", "flex", "important");
      el.style.setProperty("visibility", "visible", "important");
      const stepEl = el.querySelector("#wp-progress-step");
      const fill = el.querySelector("#wp-progress-fill");
      if (stepEl) stepEl.textContent = ${JSON.stringify(step)};
      if (fill) fill.style.width = "${Math.round(ratio * 100)}%";
      if (Math.abs((window.scrollY || 0) - held) > 1) window.scrollTo(0, held);
      return true;
    })()`,
    returnByValue: true,
  });
}

async function concealProgress(tabId) {
  await send(tabId, "Runtime.evaluate", {
    expression: `(() => {
      const el = document.getElementById("wp-progress");
      if (el) {
        el.style.setProperty("display", "none", "important");
        el.style.setProperty("visibility", "hidden", "important");
      }
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 40))));
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
}

async function clearProgress(tabId) {
  await send(tabId, "Runtime.evaluate", {
    expression: `(() => {
      document.getElementById("wp-progress")?.remove();
      document.getElementById("wp-progress-style")?.remove();
      document.documentElement.classList.remove("wp-capturing");
    })()`,
    returnByValue: true,
  });
}

function surfaceTooTall(bytes, viewport) {
  const size = pngSize(bytes);
  return Boolean(size && viewport > 0 && size.height > viewport * 1.35);
}

async function grabViewport(tabId) {
  const result = await send(tabId, "Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: false,
  });
  if (!result?.data) throw new Error(t("noImage"));
  return base64ToBytes(result.data);
}

async function cropSlice(bytes, cssTop, cssHeight, cssViewport) {
  const size = pngSize(bytes);
  if (!size || cssViewport < 1 || cssHeight < 1) return bytes;
  const px = size.height / cssViewport;
  const top = Math.max(0, Math.round(cssTop * px));
  const height = Math.max(1, Math.min(size.height - top, Math.round(cssHeight * px)));
  if (top === 0 && height >= size.height - 2) return bytes;
  return cropPng(bytes, { x: 0, y: top, width: size.width, height });
}

async function cropDevicePixels(bytes, rect) {
  return cropPng(bytes, rect);
}

const SEAM_BLEND = 0;
const SEAM_WINDOW = 16;
const SEAM_THRESHOLD = 12;

async function fadeBytes(prevBytes, frameBytes, cut, blend) {
  const prev = await loadPng(prevBytes);
  const frame = await loadPng(frameBytes);
  const width = prev.width;
  if (frame.width !== width || cut < blend || cut > frame.height || prev.height < blend) {
    prev.close();
    frame.close();
    return prevBytes;
  }
  const canvas = new OffscreenCanvas(width, prev.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(prev, 0, 0);
  const old = ctx.getImageData(0, prev.height - blend, width, blend);
  const scratch = new OffscreenCanvas(width, blend);
  const scratchCtx = scratch.getContext("2d", { willReadFrequently: true });
  scratchCtx.drawImage(frame, 0, cut - blend, width, blend, 0, 0, width, blend);
  const incoming = scratchCtx.getImageData(0, 0, width, blend);
  const before = old.data;
  const after = incoming.data;
  for (let row = 0; row < blend; row += 1) {
    const alpha = (row + 1) / (blend + 1);
    const keep = 1 - alpha;
    const start = row * width * 4;
    for (let i = start; i < start + width * 4; i += 4) {
      before[i] = before[i] * keep + after[i] * alpha;
      before[i + 1] = before[i + 1] * keep + after[i + 1] * alpha;
      before[i + 2] = before[i + 2] * keep + after[i + 2] * alpha;
    }
  }
  ctx.putImageData(old, 0, prev.height - blend);
  prev.close();
  frame.close();
  return encodeImageData(ctx.getImageData(0, 0, width, prev.height));
}

async function joinFrame(previousBytes, frameBytes, expectedCss, viewportCss, overlapCss) {
  const view = await imageGray(frameBytes);
  const scale = view.height / Math.max(1, viewportCss);
  const expectedCut = Math.round(Math.max(0, expectedCss) * scale);
  let cut = Math.max(0, Math.min(view.height - 1, expectedCut));
  if (previousBytes && expectedCss > 8) {
    const previous = await imageGray(previousBytes);
    const bandH = Math.min(
      previous.height - 1,
      Math.max(8, Math.round(seamBandCss(overlapCss || expectedCss) * scale)),
    );
    if (bandH >= 8 && expectedCut > bandH && bandH < view.height && previous.width === view.width) {
      const band = previous.gray.subarray((previous.height - bandH) * previous.width);
      const match = matchBandOffset({
        band,
        bandWidth: previous.width,
        bandHeight: bandH,
        frame: view.gray,
        frameWidth: view.width,
        frameHeight: view.height,
        expectedTop: expectedCut - bandH,
        windowPx: SEAM_WINDOW,
        threshold: SEAM_THRESHOLD,
      });
      if (match.matched) cut = match.cut;
    }
  }
  const blend = Math.max(0, Math.min(SEAM_BLEND, cut));
  const prevOut =
    previousBytes && blend >= 2 ? await fadeBytes(previousBytes, frameBytes, cut, blend) : previousBytes;
  const rows = await cropDevicePixels(frameBytes, {
    x: 0,
    y: cut,
    width: view.width,
    height: Math.max(1, view.height - cut),
  });
  return { rows, prevOut, height: view.height - cut };
}

function paintStrip(ctx, bitmap, x, y, blend) {
  const width = bitmap.width;
  const fresh = bitmap.height - blend;
  if (blend >= 2 && y >= blend && x >= 0) {
    const old = ctx.getImageData(x, y - blend, width, blend);
    const scratch = new OffscreenCanvas(width, blend);
    const scratchCtx = scratch.getContext("2d", { willReadFrequently: true });
    scratchCtx.drawImage(bitmap, 0, 0, width, blend, 0, 0, width, blend);
    const incoming = scratchCtx.getImageData(0, 0, width, blend);
    const before = old.data;
    const after = incoming.data;
    for (let row = 0; row < blend; row += 1) {
      const alpha = (row + 1) / (blend + 1);
      const keep = 1 - alpha;
      const start = row * width * 4;
      for (let i = start; i < start + width * 4; i += 4) {
        before[i] = before[i] * keep + after[i] * alpha;
        before[i + 1] = before[i + 1] * keep + after[i + 1] * alpha;
        before[i + 2] = before[i + 2] * keep + after[i + 2] * alpha;
      }
    }
    ctx.putImageData(old, x, y - blend);
  }
  if (fresh > 0) ctx.drawImage(bitmap, 0, blend, width, fresh, x, y, width, fresh);
}

function paintInner(ctx, scene) {
  const { outScale, layout, placed, decoded, fullWidth } = scene;
  const first = decoded.get(0);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, Math.round(fullWidth * outScale), Math.round(layout.height * outScale));
  ctx.drawImage(
    first,
    0,
    0,
    first.width,
    layout.anchor,
    0,
    0,
    Math.round(first.width * outScale),
    Math.round(layout.anchor * outScale),
  );
  let y = layout.anchor * outScale;
  let stripWidth = 0;
  let stripColumn = 0;
  for (const strip of placed) {
    const bitmap = decoded.get(strip.index);
    const skip = strip.blend || 0;
    const blend = scene.blendSeams && outScale > 0.999 ? skip : 0;
    const drawH = Math.max(1, strip.height - skip);
    if (!stripWidth) {
      stripWidth = strip.width;
      stripColumn = strip.column;
    }
    if (blend >= 2) {
      paintStrip(ctx, bitmap, strip.column, y, blend);
    } else {
      ctx.drawImage(
        bitmap,
        0,
        skip,
        strip.width,
        drawH,
        Math.round(strip.column * outScale),
        Math.round(y),
        Math.round(strip.width * outScale),
        Math.max(1, Math.round(drawH * outScale)),
      );
    }
    y += drawH * outScale;
  }
  if (stripWidth >= 2 && layout.extra > 0) {
    const sides = sidebarColumns(fullWidth, stripColumn, stripWidth);
    const fromY = layout.anchor * outScale;
    const listBottom = layout.footerY * outScale;
    const stretch = (side) => {
      if (!side || listBottom <= fromY) return;
      ctx.drawImage(
        first,
        side.x,
        Math.max(0, layout.anchor - 1),
        side.width,
        1,
        Math.round(side.x * outScale),
        Math.round(fromY),
        Math.max(1, Math.round(side.width * outScale)),
        Math.max(1, Math.round(listBottom - fromY)),
      );
    };
    stretch(sides.left);
    stretch(sides.right);
  }
  if (layout.footer > 0) {
    ctx.drawImage(
      first,
      0,
      layout.anchor,
      first.width,
      layout.footer,
      0,
      Math.round(layout.footerY * outScale),
      Math.round(first.width * outScale),
      Math.max(1, Math.round(layout.footer * outScale)),
    );
  }
}

async function encodePainted(width, height, paint) {
  const stream = new CompressionStream("deflate");
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const compressed = [];
  const pump = (async () => {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      compressed.push(value);
    }
  })();
  const bandLimit = workingTileHeight(width);
  let written = 0;
  while (written < height) {
    const bandH = Math.min(bandLimit, height - written);
    const canvas = new OffscreenCanvas(width, bandH);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.translate(0, -written);
    paint(ctx);
    const pixels = ctx.getImageData(0, 0, width, bandH).data;
    const stride = width * 4;
    for (let y = 0; y < bandH; y += 1) {
      const row = new Uint8Array(1 + stride);
      row.set(pixels.subarray(y * stride, (y + 1) * stride), 1);
      await writer.ready;
      await writer.write(row);
    }
    canvas.width = 0;
    canvas.height = 0;
    written += bandH;
  }
  await writer.close();
  await pump;
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", ihdr)];
  for (const part of compressed) {
    const chunkSize = 1024 * 1024;
    for (let i = 0; i < part.length; i += chunkSize) parts.push(pngChunk("IDAT", part.subarray(i, i + chunkSize)));
  }
  parts.push(pngChunk("IEND", new Uint8Array()));
  const blob = new Blob(parts, { type: "image/png" });
  if (!blob.size) throw new Error(t("imageTooBig"));
  return blob;
}

async function composeInner(tiles, cssWidth) {
  const sizes = tiles.map((tile) => pngSize(tile.bytes));
  if (!sizes[0]?.width) throw new Error(t("noImage"));
  const fullWidth = sizes[0].width;
  const scale = fullWidth / Math.max(1, cssWidth);
  const anchor = Math.max(1, Math.min(sizes[0].height, tiles[0].scrollerBottom || sizes[0].height));
  let extra = 0;
  const placed = [];
  for (let i = 1; i < tiles.length; i += 1) {
    const column = tiles[i].pixelX == null ? Math.round((tiles[i].x || 0) * scale) : tiles[i].pixelX;
    placed.push({
      index: i,
      column,
      width: sizes[i].width,
      height: sizes[i].height,
      blend: tiles[i].blend || 0,
    });
    extra += sizes[i].height - (tiles[i].blend || 0);
  }
  const layout = innerComposition(sizes[0].height, anchor, extra);
  const planned = planOutputSize(fullWidth, layout.height);
  const outScale = planned.scaled ? planned.scale : 1;
  const width = planned.width;
  const height = planned.height;
  const first = await loadPng(tiles[0].bytes);
  tiles[0].bytes = null;
  const decoded = new Map();
  decoded.set(0, first);
  for (const strip of placed) {
    decoded.set(strip.index, await loadPng(tiles[strip.index].bytes));
    tiles[strip.index].bytes = null;
  }
  try {
    if (!planned.scaled && fitsWorkingCanvas(width, height)) {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      paintInner(ctx, { width, height, outScale, layout, placed, decoded, fullWidth, blendSeams: true });
      const blob = new Blob([await encodeImageData(ctx.getImageData(0, 0, width, height))], { type: "image/png" });
      return { blob, width, height, scaled: false, reason: "" };
    }
    const blob = await encodePainted(width, height, (ctx) => {
      paintInner(ctx, { width, height, outScale, layout, placed, decoded, fullWidth });
    });
    return { blob, width, height, scaled: planned.scaled, reason: planned.reason };
  } finally {
    for (const bitmap of decoded.values()) bitmap.close?.();
  }
}

async function readScroller(tabId) {
  return evaluate(
    tabId,
    () => {
      const el = findMarkedScroller();
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return {
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
        clientLeft: el.clientLeft,
        clientTop: el.clientTop,
        clientWidth: el.clientWidth,
        clientHeight: el.clientHeight,
        offsetWidth: el.offsetWidth,
        scrollHeight: el.scrollHeight,
        scrollTop: el.scrollTop || 0,
      };
    },
    [findMarkedScroller],
  );
}

async function imageGray(bytes) {
  const bitmap = await loadPng(bytes);
  const width = bitmap.width;
  const height = bitmap.height;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  const data = ctx.getImageData(0, 0, width, height).data;
  bitmap.close();
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    gray[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }
  return { gray, width, height };
}

function deviceBox(box, scaleX, scaleY) {
  const x0 = Math.round(box.left * scaleX);
  const x1 = Math.round((box.left + box.width) * scaleX);
  const y0 = Math.round(box.top * scaleY);
  const y1 = Math.round((box.top + box.height) * scaleY);
  return { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };
}

async function captureInner(tabId, info) {
  const CAP = 30000;
  const tiles = [];
  const hidden = [];
  const viewport = Math.max(1, info.viewportHeight || 800);
  let raw = info.scrollerBox;
  let box = contentBox({
    left: raw.left,
    top: raw.top,
    clientLeft: raw.clientLeft,
    clientTop: raw.clientTop,
    clientWidth: raw.clientWidth || raw.width,
    clientHeight: raw.clientHeight || raw.height,
    offsetWidth: raw.offsetWidth || raw.width,
  });
  let clientHeight = Math.max(1, box.height);
  let previousScrollTop = 0;
  let truncated = false;
  const overlap = captureOverlap(clientHeight);
  const estimated = Math.max(
    1,
    Math.ceil(Math.min(raw.scrollHeight, CAP) / Math.max(1, clientHeight - overlap)),
  );

  await showProgress(tabId, 1, estimated);
  await settleScroll(tabId, 0);
  const opened = await readScroller(tabId);
  if (!opened) {
    await clearProgress(tabId);
    const hiddenCount = await hideForSlice(tabId, true);
    return {
      image: await shotToPng([await grabViewport(tabId)]),
      hidden: [hiddenCount],
      slices: 1,
      path: "inner-scroll",
      truncated: false,
      incomplete: true,
    };
  }
  raw = opened;
  box = contentBox(opened);
  clientHeight = Math.max(1, box.height);
  await waitForSlice(tabId);
  await sleep(90);
  await concealProgress(tabId);
  hidden.push(await hideForSlice(tabId, true));
  const first = await grabViewport(tabId);
  await showProgress(tabId, 1, estimated);
  const firstSize = pngSize(first);
  const scaleX = firstSize ? firstSize.width / Math.max(1, info.cssWidth) : info.dpr || 1;
  const scaleY = firstSize ? firstSize.height / viewport : info.dpr || 1;
  const firstRect = deviceBox(box, scaleX, scaleY);
  tiles.push({
    bytes: first,
    full: true,
    scrollerBottom: firstRect.y + firstRect.height,
  });
  let previousView = await imageGray(await cropDevicePixels(first, firstRect));

  let guard = 0;
  let reachedEnd = false;
  while (guard < 80) {
    guard += 1;
    throwIfAborted(tabId);
    const live = (await readScroller(tabId)) || raw;
    raw = live;
    box = contentBox(live);
    clientHeight = Math.max(1, box.height);
    const maxScroll = Math.max(0, live.scrollHeight - clientHeight);
    const overlap = captureOverlap(clientHeight);
    const target = innerScrollTarget(previousScrollTop, clientHeight, maxScroll, overlap);
    if (target == null) {
      reachedEnd = true;
      break;
    }
    const outputCss = viewport + Math.max(0, previousScrollTop);
    if (outputCss >= CAP) {
      truncated = true;
      break;
    }
    await showProgress(tabId, tiles.length + 1, estimated);
    await settleScroll(tabId, target);
    await waitForSlice(tabId);
    await sleep(90);
    await concealProgress(tabId);
    const hiddenCount = await hideForSlice(tabId, true);
    const fresh = await readScroller(tabId);
    if (!fresh || Math.abs((fresh.scrollTop || 0) - target) > 2) {
      break;
    }
    raw = fresh;
    box = contentBox(fresh);
    clientHeight = Math.max(1, box.height);
    const scrollTop = fresh.scrollTop || 0;
    const frame = await grabViewport(tabId);
    await showProgress(tabId, tiles.length + 1, estimated);
    const rect = deviceBox(box, scaleX, scaleY);
    const viewBytes = await cropDevicePixels(frame, rect);
    const view = await imageGray(viewBytes);
    const bandH = Math.round(seamBandCss(overlap) * scaleY);
    const expectedCut = Math.round((previousScrollTop + clientHeight - scrollTop) * scaleY);
    const fallbackStrip = nextInnerStrip({
      clientHeight,
      scrollHeight: (fresh || live).scrollHeight,
      scrollTop,
      previousScrollTop,
      dpr: scaleY,
    });
    let cut = fallbackStrip ? Math.max(0, fallbackStrip.cropTop) : Math.max(0, expectedCut);
    if (previousView && bandH >= 8 && bandH < previousView.height && expectedCut > bandH) {
      const band = previousView.gray.subarray((previousView.height - bandH) * previousView.width);
      const match = matchBandOffset({
        band,
        bandWidth: previousView.width,
        bandHeight: bandH,
        frame: view.gray,
        frameWidth: view.width,
        frameHeight: view.height,
        expectedTop: expectedCut - bandH,
        windowPx: SEAM_WINDOW,
        threshold: SEAM_THRESHOLD,
      });
      if (match.matched) cut = match.cut;
    }
    const blend = Math.max(0, Math.min(SEAM_BLEND, cut));
    if (view.height - cut >= 2) {
      tiles.push({
        bytes: await cropDevicePixels(viewBytes, {
          x: 0,
          y: Math.max(0, cut - blend),
          width: view.width,
          height: view.height - Math.max(0, cut - blend),
        }),
        x: box.left,
        pixelX: rect.x,
        blend,
      });
      hidden.push(hiddenCount);
    } else if (scrollTop >= maxScroll - 1) {
      reachedEnd = true;
      break;
    }
    previousView = view;
    previousScrollTop = scrollTop;
    if (scrollTop >= maxScroll - 1) {
      reachedEnd = true;
      break;
    }
  }
  await showProgress(tabId, tiles.length, tiles.length, "finish");
  const image = await composeInner(tiles, info.cssWidth);
  await clearProgress(tabId);
  return {
    image,
    hidden,
    slices: tiles.length,
    path: "inner-scroll",
    truncated,
    incomplete: !truncated && !reachedEnd,
  };
}

async function waitForSlice(tabId) {
  const pending = await evaluate(tabId, framesNeedWait);
  if (!pending) return;
  let inflight = 0;
  let idleAt = Date.now();
  const onEvent = (source, method) => {
    if (source.tabId !== tabId) return;
    if (method === "Network.requestWillBeSent") {
      inflight += 1;
      idleAt = Date.now() + 100000;
    } else if (method === "Network.loadingFinished" || method === "Network.loadingFailed") {
      inflight = Math.max(0, inflight - 1);
      if (inflight === 0) idleAt = Date.now();
    }
  };
  chrome.debugger.onEvent.addListener(onEvent);
  try {
    await send(tabId, "Network.enable", {});
  } catch {
    /* network domain is optional */
  }
  const deadline = Date.now() + 6000;
  const started = Date.now();
  let stableSince = started;
  let lastWaiting = pending;
  try {
    while (Date.now() < deadline) {
      const still = await evaluate(tabId, framesNeedWait);
      const idle = inflight === 0 && Date.now() - idleAt >= 500;
      if (!still && idle) return;
      if (still !== lastWaiting) {
        lastWaiting = still;
        stableSince = Date.now();
      }
      if (idle && Date.now() - stableSince >= 1600 && Date.now() - started >= 1600) return;
      await sleep(150);
    }
  } finally {
    chrome.debugger.onEvent.removeListener(onEvent);
    try {
      await send(tabId, "Network.disable", {});
    } catch {
      /* already off */
    }
  }
}

async function hideForSlice(tabId, bottomOnly) {
  const report = await evaluate(tabId, hideOverlays, [pageElements], { bottomOnly });
  if (report?.count) {
    console.info("[page-to-pdf] hidden", report.count, (report.names || []).join(", "));
    await send(tabId, "Runtime.evaluate", {
      expression: "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
      awaitPromise: true,
      returnByValue: true,
    });
  }
  return report?.count || 0;
}

async function captureSurface(tabId, info) {
  const cssHeight = Math.max(1, Math.round(info.cssHeight));
  const viewport = Math.max(1, info.viewportHeight || 800);
  const overlap = captureOverlap(viewport);
  const tiles = [];
  const hidden = [];
  let committed = 0;
  let previousBytes = null;
  let guard = 0;
  let reachable = cssHeight;
  const total = Math.max(1, Math.ceil(cssHeight / Math.max(1, viewport - overlap)));
  while (committed < cssHeight - 1 && guard < 80) {
    guard += 1;
    throwIfAborted(tabId);
    const target = committed === 0 ? 0 : Math.max(0, committed - overlap);
    await showProgress(tabId, tiles.length + 1, total);
    const pos = await settleScroll(tabId, target);
    if (!pos.settled) break;
    await waitForSlice(tabId);
    const actual = pos.inner ? pos.scrollTop : pos.scrollY;
    const docEnd = Math.min(cssHeight, actual + pos.viewport);
    reachable = Math.min(cssHeight, (Number(pos.maxScroll) || 0) + pos.viewport);
    if (committed > 0 && docEnd <= committed + 1) break;
    await sleep(90);
    await concealProgress(tabId);
    hidden.push(await hideForSlice(tabId, committed === 0));
    const tile = await grabViewport(tabId);
    await showProgress(tabId, tiles.length + 1, total);
    if (surfaceTooTall(tile, pos.viewport)) {
      console.info("[page-to-pdf] surface taller than the viewport, using scroll-stitch");
      return null;
    }
    if (!previousBytes) {
      const keep = Math.max(1, docEnd - actual);
      const first = await cropSlice(tile, 0, keep, pos.viewport);
      tiles.push(first);
      previousBytes = first;
      committed = actual + keep;
      continue;
    }
    const joined = await joinFrame(previousBytes, tile, committed - actual, pos.viewport, overlap);
    if (joined.height < 2) break;
    // previousBytes is the full frame used to match the seam. Writing it back
    // would replace the cropped strip with that whole viewport.
    if (joined.prevOut !== previousBytes) tiles[tiles.length - 1] = joined.prevOut;
    tiles.push(joined.rows);
    previousBytes = tile;
    committed = docEnd;
  }
  if (!tiles.length) return null;
  await showProgress(tabId, tiles.length, tiles.length, "finish");
  const image = await shotToPng(tiles);
  await clearProgress(tabId);
  return {
    image,
    hidden,
    slices: tiles.length,
    path: "viewport-stitch",
    incomplete: captureIsIncomplete(committed, reachable),
  };
}

async function scrollStitch(tab, cssHeight, info) {
  let tracked = tab;
  if (tracked.windowId == null) tracked = await chrome.tabs.get(tab.id);
  let switched = false;
  const onActivated = (activeInfo) => {
    if (activeInfo.tabId === tracked.id) return;
    if (tracked.windowId == null || activeInfo.windowId === tracked.windowId) switched = true;
  };
  chrome.tabs.onActivated.addListener(onActivated);
  const viewportGuess = Math.max(1, info?.viewportHeight || 800);
  const overlap = captureOverlap(viewportGuess);
  const slices = [];
  const hidden = [];
  let committed = 0;
  let previousBytes = null;
  let guard = 0;
  let reachable = cssHeight;
  try {
    const total = Math.max(1, Math.ceil(cssHeight / Math.max(1, viewportGuess - overlap)));
    while (committed < cssHeight - 1 && guard < 80) {
      guard += 1;
      if (switched) throw new Error(t("wrongTab"));
      throwIfAborted(tracked.id);
      const target = committed === 0 ? 0 : Math.max(0, committed - overlap);
      await attach(tracked.id);
      let pos;
      try {
        await showProgress(tracked.id, slices.length + 1, total);
        const settled = await settleScroll(tracked.id, target);
        await waitForSlice(tracked.id);
        pos = {
          y: settled.inner ? settled.scrollTop : settled.scrollY,
          viewport: settled.viewport,
          height: Math.min(cssHeight, settled.maxScroll + settled.viewport),
          settled: settled.settled !== false,
        };
        await concealProgress(tracked.id);
        if (pos.settled) hidden.push(await hideForSlice(tracked.id, committed === 0));
      } finally {
        await detach(tracked.id);
      }
      const docEnd = Math.min(pos.height, pos.y + pos.viewport);
      reachable = pos.height;
      if (!pos.settled) break;
      if (committed > 0 && docEnd <= committed + 1) break;
      await sleep(90);
      if (switched) throw new Error(t("wrongTab"));
      const bytes = await captureThisTab(tracked);
      if (!previousBytes) {
        const keep = Math.max(1, docEnd - pos.y);
        const first = await cropSlice(bytes, 0, keep, pos.viewport);
        slices.push(first);
        previousBytes = first;
        committed = pos.y + keep;
        continue;
      }
      const joined = await joinFrame(previousBytes, bytes, committed - pos.y, pos.viewport, overlap);
      if (joined.height < 2) break;
      if (joined.prevOut !== previousBytes) slices[slices.length - 1] = joined.prevOut;
      slices.push(joined.rows);
      previousBytes = bytes;
      committed = docEnd;
    }
    if (!slices.length) throw new Error(t("stitchFailed"));
    await attach(tracked.id);
    try {
      await showProgress(tracked.id, slices.length, slices.length, "finish");
    } catch {
      /* the tab may already be gone */
    }
    const image = await shotToPng(slices);
    await clearProgress(tracked.id).catch(() => {});
    await detach(tracked.id);
    return {
      image,
      hidden,
      slices: slices.length,
      path: "scroll-stitch",
      incomplete: captureIsIncomplete(committed, reachable),
    };
  } finally {
    chrome.tabs.onActivated.removeListener(onActivated);
  }
}

async function assertSameDocument(tabId, docUrl) {
  if (jobs.get(tabId)?.navigated) throw new Error(t("captureNavigated"));
  let attachedHere = false;
  try {
    await attach(tabId);
    attachedHere = true;
  } catch (error) {
    if (!/already attached/i.test(String(error?.message || error))) throw new Error(t("captureNavigated"));
  }
  try {
    const still = await evaluate(tabId, () => document.documentElement.dataset.wpDoc || "");
    if (still !== docUrl) throw new Error(t("captureNavigated"));
  } finally {
    if (attachedHere) await detach(tabId);
  }
}

async function openResult(id) {
  await chrome.tabs.create({
    url: chrome.runtime.getURL(`result.html?id=${encodeURIComponent(id)}`),
  });
}

async function capture(tab) {
  if (!tab?.id) throw new Error(t("noTab"));
  if (captureLock) throw new Error(t("alreadyBusy"));
  const tabId = tab.id;
  let prepared = false;
  try {
    captureLock = tabId;
    aborted.delete(tabId);
    startKeepAlive();
    await chrome.action.setBadgeBackgroundColor({ tabId, color: "#2449D8" }).catch(() => {});
    await chrome.action.setBadgeText({ tabId, text: "…" }).catch(() => {});
    if (!tab.url && !tab.pendingUrl) {
      try {
        tab = await chrome.tabs.get(tabId);
      } catch {
        /* the click already identified the tab */
      }
    }
    if (blockedUrl(tab.url || tab.pendingUrl || "")) {
      throw new Error(t("blockedPage"));
    }
    throwIfAborted(tabId);
    await attach(tabId);
    prepared = true;
    const job = { url: tab.url || tab.pendingUrl || "", navigated: false };
    jobs.set(tabId, job);
    job.docUrl = await evaluate(tabId, beginPageCapture, [], crypto.randomUUID());
    await showProgress(tabId, 1, 1, "prepare");
    const info = await evaluate(tabId, preparePage, [viewportArea, chooseScrollMode, findMarkedScroller, pageElements]);
    const started = Date.now();
    console.info(
      "[page-to-pdf] page",
      info.cssWidth,
      info.cssHeight,
      info.fullHeight,
      info.viewportHeight,
      info.scrollMode,
      info.scroller,
    );
    let shot = null;
    try {
      await send(tabId, "Page.enable");
      throwIfAborted(tabId);
      if (info.scrollMode === "viewport") {
        await showProgress(tabId, 1, 1);
        await concealProgress(tabId);
        const hiddenCount = await hideForSlice(tabId, true);
        const tile = await grabViewport(tabId);
        await clearProgress(tabId);
        shot = { image: await shotToPng([tile]), hidden: [hiddenCount], slices: 1, path: "viewport", incomplete: false };
      } else if (info.scrollMode === "inner") {
        shot = await captureInner(tabId, info);
      } else {
        shot = await captureSurface(tabId, info);
      }
    } finally {
      await detach(tabId);
    }
    if (!shot) shot = await scrollStitch(tab, info.cssHeight, info);
    const image = shot.image;
    const captureMeta = {
      path: shot.path,
      scroller: info.scroller || "document",
      slices: shot.slices,
      hidden: shot.hidden || [],
      ms: Date.now() - started,
    };
    captureMeta.line = `path=${captureMeta.path} scroller=${captureMeta.scroller} slices=${captureMeta.slices} hidden=${captureMeta.hidden.join(",")} ms=${captureMeta.ms}`;
    console.info("[page-to-pdf]", captureMeta.line);
    await assertSameDocument(tabId, job.docUrl);
    throwIfAborted(tabId);
    const id = crypto.randomUUID();
    await putShot(id, {
      blob: image.blob,
      width: image.width,
      height: image.height,
      scaled: image.scaled,
      scaleReason: image.reason || "",
      truncated: Boolean(info.truncated || shot.truncated),
      incomplete: Boolean(shot.incomplete),
      title: safeName(tab.title),
      created: Date.now(),
      capture: captureMeta,
    });
    await openResult(id);
    return { id, width: image.width, height: image.height, capture: captureMeta, incomplete: Boolean(shot.incomplete), truncated: Boolean(info.truncated || shot.truncated) };
  } finally {
    if (prepared) {
      try {
        await restore(tabId);
      } catch {
        /* page may have closed */
      }
    }
    if (captureLock === tabId) captureLock = 0;
    jobs.delete(tabId);
    aborted.delete(tabId);
    stopKeepAlive();
    chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
    chrome.action.setTitle({ tabId, title: t("actionTitle") }).catch(() => {});
  }
}

async function releaseStuckDebuggers() {
  try {
    const targets = await chrome.debugger.getTargets();
    await Promise.all(
      targets
        .filter((target) => target.attached && target.tabId)
        .map((target) => chrome.debugger.detach({ tabId: target.tabId }).catch(() => {})),
    );
  } catch {
    /* debugger unavailable during startup */
  }
}

let keepAliveTimer = null;

function startKeepAlive() {
  stopKeepAlive();
  const tick = () => {
    chrome.runtime.getPlatformInfo().catch(() => {});
  };
  tick();
  keepAliveTimer = setInterval(tick, 20000);
}

function stopKeepAlive() {
  if (keepAliveTimer) clearInterval(keepAliveTimer);
  keepAliveTimer = null;
}

releaseStuckDebuggers();

async function assertOwnTab(tab) {
  const current = await chrome.tabs.get(tab.id);
  const [active] = await chrome.tabs.query({ active: true, windowId: current.windowId });
  if (isForeignTab(tab.id, active?.id)) throw new Error(t("wrongTab"));
  return { id: current.id, activeId: active.id };
}

globalThis.__capture = capture;
globalThis.__assertOwnTab = assertOwnTab;
globalThis.__captureVisible = captureThisTab;

chrome.action.onClicked.addListener((tab) => {
  capture(tab).catch(async (error) => {
    const id = crypto.randomUUID();
    const message = humanError(error);
    try {
      await putShot(id, { errorCode: sanitizeStoredError(message), title: safeName(tab.title), created: Date.now() });
      await openResult(id);
    } catch {
      /* nowhere to report */
    }
  });
});

chrome.tabs.onUpdated.addListener((tabId, info) => {
  const job = jobs.get(tabId);
  if (!job || !info.url || sameDocumentUrl(info.url, job.url)) return;
  job.navigated = true;
  aborted.add(tabId);
});

chrome.debugger.onDetach.addListener((source) => {
  if (!source.tabId || detaching.has(source.tabId)) return;
  aborted.add(source.tabId);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  aborted.add(tabId);
});
