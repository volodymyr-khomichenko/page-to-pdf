import { buildPdf, a4Layout, fitA4Slice, fitOnePageImage } from "./pdf.js";
import { sanitizeStoredError } from "./capture-rules.js";
import { deleteShot, getShot } from "./idb.js";
import { createCropSelection, cropImage } from "./crop.js";

const status = document.querySelector("#status");
const meta = document.querySelector("#meta");
const storageNote = document.querySelector("#storage-note");
let image = document.querySelector("#shot");
const pngButton = document.querySelector("#png");
const copyButton = document.querySelector("#copy");
const pdfButton = document.querySelector("#pdf");
const a4Button = document.querySelector("#a4");
const deleteButton = document.querySelector("#delete");
const exports = [pngButton, copyButton, pdfButton, a4Button];
const cropButton = document.querySelector("#crop");
const cropReset = document.querySelector("#crop-reset");
const cropApply = document.querySelector("#crop-apply");
const cropCancel = document.querySelector("#crop-cancel");
const cropBar = document.querySelector("#crop-bar");
const cropSurface = document.querySelector("#crop-surface");
const cropDimensions = document.querySelector("#crop-dimensions");
const cropStatus = document.querySelector("#crop-status");

const id = new URLSearchParams(location.search).get("id");
let shot = null;
let view = null;
let busy = false;
let cropping = false;
let copying = false;

function t(key, substitutions) {
  return chrome.i18n.getMessage(key, substitutions) || key;
}

document.documentElement.lang = chrome.i18n.getUILanguage().split("-")[0] === "uk" ? "uk" : "en";
document.title = t("resultTitle");
for (const node of document.querySelectorAll("[data-i18n]")) {
  node.textContent = t(node.dataset.i18n);
}
image.alt = t("shotAlt");
for (const handle of cropSurface.querySelectorAll("[data-crop-label]")) {
  handle.setAttribute("aria-label", t(handle.dataset.cropLabel));
}

const selection = createCropSelection(cropSurface, cropBar, ({ width, height }) => {
  cropDimensions.textContent = width && height ? t("cropDimensions", [String(width), String(height)]) : t("cropEmpty");
  updateControls();
});

function updateControls() {
  const locked = !view || busy || cropping;
  for (const button of exports) button.disabled = locked || (copying && button !== copyButton);
  cropButton.disabled = cropReset.disabled = deleteButton.disabled = locked || copying;
  cropReset.hidden = !view?.cropped || cropping;
  cropCancel.disabled = busy;
  cropSurface.inert = busy;
  const rect = selection.rect;
  cropApply.disabled = busy || !rect || rect.left === rect.right || rect.top === rect.bottom;
}

function updateMeta() {
  const notes = [`${view.width} × ${view.height}`];
  if (shot.scaled) notes.push(t("scaledEdge"));
  if (shot.truncated) notes.push(t("truncatedNote"));
  if (shot.incomplete) notes.push(t("incompleteNote"));
  meta.textContent = `${shot.title} · ${notes.join(" · ")}`;
}

async function showPreview(blob, cropped = false) {
  const url = URL.createObjectURL(blob);
  const next = new Image();
  next.id = image.id;
  next.alt = image.alt;
  next.draggable = false;
  next.src = url;
  try {
    await next.decode();
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  const previous = view;
  view = { blob, url, cropped, width: next.naturalWidth, height: next.naturalHeight };
  image.replaceWith(next);
  image.removeAttribute("src");
  image = next;
  if (previous) URL.revokeObjectURL(previous.url);
  storageNote.textContent = t(cropped ? "cropSession" : "localStorageNote");
  updateMeta();
}

cropButton.addEventListener("click", () => {
  if (cropButton.disabled) return;
  cropping = true;
  status.textContent = "";
  cropBar.hidden = false;
  cropStatus.textContent = "";
  document.body.classList.add("cropping");
  cropButton.setAttribute("aria-expanded", "true");
  selection.start(image);
  cropApply.focus({ preventScroll: true });
});

function finishCrop() {
  selection.stop();
  cropping = false;
  cropBar.hidden = true;
  document.body.classList.remove("cropping");
  cropButton.setAttribute("aria-expanded", "false");
  updateControls();
  cropButton.focus({ preventScroll: true });
}

function cancelCrop() {
  if (cropping && !busy) finishCrop();
}

cropCancel.addEventListener("click", cancelCrop);
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !cropping || busy || event.defaultPrevented) return;
  event.preventDefault();
  cancelCrop();
});

cropApply.addEventListener("click", async () => {
  if (cropApply.disabled || !cropping) return;
  const rect = selection.rect;
  if (rect.left === 0 && rect.top === 0 && rect.right === view.width && rect.bottom === view.height) {
    finishCrop();
    return;
  }

  busy = true;
  cropStatus.textContent = t("preparing");
  updateControls();
  try {
    await showPreview(await cropImage(image, rect), true);
    busy = false;
    finishCrop();
    window.scrollTo(0, 0);
    status.textContent = t("cropApplied");
  } catch {
    busy = false;
    cropStatus.textContent = t("cropFailed");
    updateControls();
    cropApply.focus({ preventScroll: true });
  }
});

cropReset.addEventListener("click", async () => {
  if (cropReset.disabled) return;
  await withBusy(cropReset, async () => {
    try {
      await showPreview(shot.blob);
      window.scrollTo(0, 0);
      status.textContent = t("cropRestored");
    } catch {
      status.textContent = t("cropRestoreFailed");
    }
  });
  if (cropReset.hidden) cropButton.focus({ preventScroll: true });
});

const privacy = document.querySelector(".privacy");
privacy.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !privacy.open) return;
  privacy.open = false;
  privacy.querySelector("summary").focus();
});

function downloadBlob(blob, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 15000);
}

function fail(message) {
  status.hidden = true;
  image.hidden = true;
  const box = document.createElement("div");
  box.className = "error";
  box.innerHTML = `<h1>${t("failedTitle")}</h1><p></p>`;
  box.querySelector("p").textContent = message;
  document.querySelector("main").append(box);
  updateControls();
}

async function jpegBytes(source, sx, sy, sw, sh, destW = sw, destH = sh) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(destW));
  canvas.height = Math.max(1, Math.round(destH));
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  if (!blob) throw new Error(t("pdfTooBig"));
  return {
    jpeg: new Uint8Array(await blob.arrayBuffer()),
    imgW: canvas.width,
    imgH: canvas.height,
  };
}

async function onePagePdf() {
  const pageW = 595.28;
  let pageH = (pageW * view.height) / view.width;
  let narrow = pageW;
  if (pageH > 14400) {
    const fit = 14400 / pageH;
    pageH = 14400;
    narrow = pageW * fit;
  }
  const fitted = fitOnePageImage(view.width, view.height);
  const encoded = await jpegBytes(image, 0, 0, view.width, view.height, fitted.width, fitted.height);
  if (fitted.scaled) {
    status.hidden = false;
    status.textContent = t("pdfScaled");
  }
  return new Blob([buildPdf([{ ...encoded, pageW: narrow, pageH }])], { type: "application/pdf" });
}

async function a4Pdf() {
  const pages = [];
  let reduced = false;
  for (const slice of a4Layout(view.width, view.height)) {
    const fitted = fitA4Slice(view.width, slice.height);
    if (fitted.scaled) reduced = true;
    const encoded = await jpegBytes(image, 0, slice.y, view.width, slice.height, fitted.width, fitted.height);
    pages.push({ ...encoded, pageW: slice.pageW, pageH: slice.pageH, drawH: slice.drawH });
  }
  if (reduced) {
    status.hidden = false;
    status.textContent = t("a4Scaled");
  }
  return new Blob([buildPdf(pages)], { type: "application/pdf" });
}

async function withBusy(button, work) {
  if (button.disabled || !view) return;
  const label = button.querySelector(".label") || button;
  const previous = label.textContent;
  busy = true;
  updateControls();
  label.textContent = t("preparing");
  try {
    await work();
  } catch (error) {
    status.hidden = false;
    status.textContent = error?.message || t("saveFailed");
  } finally {
    label.textContent = previous;
    busy = false;
    updateControls();
  }
}

async function copyPng(blob) {
  const png = blob.type === "image/png" ? blob : blob.slice(0, blob.size, "image/png");
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

function pasteShortcut() {
  const platform = navigator.userAgentData?.platform || navigator.platform;
  if (/mac|iphone|ipad/i.test(platform)) return "Cmd+V";
  if (/win|linux|cros|chrome os/i.test(platform)) return "Ctrl+V";
  return t("pasteKeys");
}

copyButton.addEventListener("click", async () => {
  if (copyButton.disabled || copying) return;
  const current = view;
  copying = true;
  updateControls();
  status.textContent = "";
  try {
    await copyPng(current.blob);
    if (view === current) status.textContent = t("copied", pasteShortcut());
  } catch {
    if (view === current) status.textContent = t("copyFailed");
  } finally {
    copying = false;
    updateControls();
  }
});

pngButton.addEventListener("click", () => {
  withBusy(pngButton, async () => {
    downloadBlob(view.blob, `${shot.title}.png`);
  });
});

pdfButton.addEventListener("click", () => {
  withBusy(pdfButton, async () => {
    downloadBlob(await onePagePdf(), `${shot.title}.pdf`);
  });
});

a4Button.addEventListener("click", () => {
  withBusy(a4Button, async () => {
    downloadBlob(await a4Pdf(), `${shot.title}-a4.pdf`);
  });
});

deleteButton.addEventListener("click", async () => {
  if (deleteButton.disabled) return;
  busy = true;
  updateControls();
  try {
    await deleteShot(id);
    URL.revokeObjectURL(view.url);
    view = null;
    shot = null;
    image.removeAttribute("src");
    image.hidden = true;
    meta.textContent = "";
    storageNote.hidden = true;
    status.textContent = t("shotDeleted");
  } catch (error) {
    status.textContent = error?.message || t("saveFailed");
  } finally {
    busy = false;
    updateControls();
  }
});

if (!id) {
  fail(t("shotMissing"));
} else {
  getShot(id)
    .then(async (stored) => {
      if (!stored) {
        fail(t("shotGone"));
        return;
      }
      if (stored.errorCode || stored.error) {
        const code = stored.errorCode || sanitizeStoredError(stored.error);
        const key = {
          navigated: "captureNavigated",
          cancelled: "captureInterrupted",
          blocked: "blockedPage",
          visible: "visibleDenied",
        }[code] || "captureFailed";
        fail(t(key));
        return;
      }
      shot = stored;
      await showPreview(stored.blob);
      const path = document.querySelector("#capture-path");
      if (path && stored.capture) {
        path.dataset.capturePath = stored.capture.path || "";
        path.textContent = stored.capture.line || "";
      }
      status.textContent = "";
      storageNote.hidden = false;
      updateControls();
    })
    .catch((error) => {
      fail(error?.message || t("openFailed"));
    });
}
