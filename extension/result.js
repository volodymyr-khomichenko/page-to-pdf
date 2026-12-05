import { buildPdf, a4Layout, fitA4Slice, fitOnePageImage } from "./pdf.js";
import { sanitizeStoredError } from "./capture-rules.js";
import { deleteShot, getShot } from "./idb.js";
import { createRectangleSelection, cropImage, cropSize } from "./crop.js";
import { redactImage } from "./redact.js";
import { createPreviewZoom } from "./zoom.js";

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
const cropReset = document.querySelector("#crop-reset");
const restoreButton = document.querySelector("#restore-original");
const restoreDialog = document.querySelector("#restore-dialog");
const cropSurface = document.querySelector("#crop-surface");
const cropDimensions = document.querySelector("#crop-dimensions");
const redactionBoxes = document.querySelector("#redaction-boxes");
const redactCount = document.querySelector("#redact-count");
const redactUndo = document.querySelector("#redact-undo");
const editors = Object.fromEntries(["crop", "redact"].map((name) => [name, {
  button: document.getElementById(name),
  bar: document.getElementById(`${name}-bar`),
  apply: document.getElementById(`${name}-apply`),
  cancel: document.getElementById(`${name}-cancel`),
  status: document.getElementById(`${name}-status`),
}]));

const id = new URLSearchParams(location.search).get("id");
const restoreKey = `redacted:${id}`;
const rectangles = [];
let shot = null;
let view = null;
let busy = false;
let editMode = "";
let copying = false;
let restoreOnLoad = false;

function t(key, substitutions) {
  return chrome.i18n.getMessage(key, substitutions) || key;
}

document.documentElement.lang = chrome.i18n.getUILanguage().split("-")[0] === "uk" ? "uk" : "en";
document.title = t("resultTitle");
for (const node of document.querySelectorAll("[data-i18n]")) {
  node.textContent = t(node.dataset.i18n);
}
for (const node of document.querySelectorAll("[data-aria-label], [data-crop-label]")) {
  node.setAttribute("aria-label", t(node.dataset.ariaLabel || node.dataset.cropLabel));
}
image.alt = t("shotAlt");

const zoomGroup = document.querySelector("#zoom-controls");
const zoomHome = zoomGroup.parentElement;
const header = document.querySelector(".top");
const zoom = createPreviewZoom({
  group: zoomGroup,
  frame: image.parentElement,
  toolbarBottom: () => Math.max(
    header.getBoundingClientRect().bottom,
    (zoomGroup.closest(".edit-bar") || zoomHome).getBoundingClientRect().bottom,
  ),
});

function hasSelection() {
  const { width, height } = cropSize(selection.rect);
  return Boolean(width && height);
}

const selection = createRectangleSelection(cropSurface, {
  onChange({ width, height }) {
    if (editMode === "crop") {
      cropDimensions.textContent = width && height ? t("cropDimensions", [String(width), String(height)]) : t("cropEmpty");
    } else if (editMode === "redact") {
      const count = rectangles.length + Number(Boolean(width && height));
      const message = t("redactCount", String(count));
      if (redactCount.textContent !== message) redactCount.textContent = message;
    }
    updateControls();
  },
  onCommit(rect) {
    rectangles.push(rect);
    const box = document.createElement("div");
    box.className = "redaction-box";
    box.style.inset = `${rect.top / view.height * 100}% ${(1 - rect.right / view.width) * 100}% ${(1 - rect.bottom / view.height) * 100}% ${rect.left / view.width * 100}%`;
    redactionBoxes.append(box);
  },
});

function updateControls() {
  const interacting = busy || Boolean(editMode) || restoreDialog.open;
  const locked = !view || interacting;
  for (const button of exports) button.disabled = locked || (copying && button !== copyButton);
  for (const editor of Object.values(editors)) {
    editor.button.disabled = locked || copying;
    editor.cancel.disabled = busy;
  }
  cropReset.disabled = locked || copying || Boolean(view?.redacted);
  cropReset.hidden = !view?.cropped || view.redacted || Boolean(editMode);
  restoreButton.hidden = !(restoreOnLoad || view?.redacted) || Boolean(editMode);
  restoreButton.disabled = interacting || copying || !shot;
  deleteButton.disabled = !shot || interacting || copying;
  cropSurface.inert = busy;
  editors.crop.apply.disabled = busy || !hasSelection();
  editors.redact.apply.disabled = busy || !(rectangles.length || hasSelection());
  redactUndo.disabled = editors.redact.apply.disabled;
}

function updateMeta() {
  const notes = [`${view.width} × ${view.height}`];
  if (shot.scaled) notes.push(t("scaledEdge"));
  if (shot.truncated) notes.push(t("truncatedNote"));
  if (shot.incomplete) notes.push(t("incompleteNote"));
  meta.textContent = `${shot.title} · ${notes.join(" · ")}`;
}

async function showPreview(blob, { cropped = false, redacted = false, restore = false } = {}) {
  const url = URL.createObjectURL(blob);
  const next = new Image();
  next.id = image.id;
  next.alt = image.alt;
  next.draggable = false;
  next.src = url;
  try {
    await next.decode();
    // Record the reload guard before making a redacted image available to exports.
    if (redacted) sessionStorage.setItem(restoreKey, "1");
    if (restore) sessionStorage.removeItem(restoreKey);
  } catch (error) {
    next.removeAttribute("src");
    URL.revokeObjectURL(url);
    throw error;
  }
  const previous = view;
  view = { blob, url, cropped, redacted, width: next.naturalWidth, height: next.naturalHeight };
  image.replaceWith(next);
  image.removeAttribute("src");
  image = next;
  zoom.setImage(image);
  if (previous) URL.revokeObjectURL(previous.url);
  storageNote.textContent = t(redacted ? "redactSession" : cropped ? "cropSession" : "localStorageNote");
  storageNote.hidden = false;
  updateMeta();
}

function finishEditing() {
  const editor = editors[editMode];
  selection.stop();
  rectangles.length = 0;
  redactionBoxes.replaceChildren();
  editMode = "";
  editor.bar.hidden = true;
  document.body.classList.remove("editing");
  zoomHome.insertBefore(zoomGroup, storageNote);
  editor.button.setAttribute("aria-expanded", "false");
  updateControls();
  editor.button.focus({ preventScroll: true });
}

for (const [mode, editor] of Object.entries(editors)) {
  editor.button.addEventListener("click", () => {
    if (editor.button.disabled) return;
    editMode = mode;
    status.textContent = "";
    editor.bar.hidden = false;
    editor.status.textContent = "";
    document.body.classList.add("editing");
    editor.bar.querySelector(".edit-actions").prepend(zoomGroup);
    editor.button.setAttribute("aria-expanded", "true");
    selection.start(image, { bar: editor.bar, multiple: mode === "redact" });
    (mode === "redact" ? cropSurface : editor.apply).focus({ preventScroll: true });
  });
  editor.cancel.addEventListener("click", () => {
    if (editMode === mode && !busy) finishEditing();
  });
}
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !editMode || busy || event.defaultPrevented) return;
  event.preventDefault();
  finishEditing();
});

async function applyEdit(editor, render, flags, success, failure, crop) {
  busy = true;
  editor.status.textContent = t("preparing");
  updateControls();
  try {
    const blob = await render();
    const point = zoom.anchor();
    await showPreview(blob, flags);
    busy = false;
    finishEditing();
    zoom.restoreAnchor(point, crop);
    status.textContent = t(success);
  } catch {
    busy = false;
    editor.status.textContent = t(failure);
    updateControls();
    editor.apply.focus({ preventScroll: true });
  }
}

editors.crop.apply.addEventListener("click", () => {
  if (editors.crop.apply.disabled || editMode !== "crop") return;
  const rect = selection.rect;
  if (rect.left === 0 && rect.top === 0 && rect.right === view.width && rect.bottom === view.height) {
    finishEditing();
    return;
  }
  applyEdit(editors.crop, () => cropImage(image, rect), { cropped: true, redacted: view.redacted }, "cropApplied", "cropFailed", rect);
});

editors.redact.apply.addEventListener("click", () => {
  if (editors.redact.apply.disabled || editMode !== "redact") return;
  const pending = hasSelection() ? [...rectangles, selection.rect] : [...rectangles];
  applyEdit(editors.redact, () => redactImage(image, pending), { cropped: view.cropped, redacted: true }, "redactApplied", "redactFailed");
});

redactUndo.addEventListener("click", () => {
  if (redactUndo.disabled || editMode !== "redact") return;
  if (hasSelection()) {
    selection.clear();
    cropSurface.focus({ preventScroll: true });
    return;
  }
  rectangles.pop();
  redactionBoxes.lastElementChild?.remove();
  selection.clear();
  if (redactUndo.disabled) cropSurface.focus({ preventScroll: true });
});

cropReset.addEventListener("click", async () => {
  if (cropReset.disabled || view?.redacted) return;
  await withBusy(cropReset, async () => {
    try {
      await showPreview(shot.blob);
      window.scrollTo(0, 0);
      status.textContent = t("cropRestored");
    } catch {
      status.textContent = t("cropRestoreFailed");
    }
  });
  if (cropReset.hidden) editors.crop.button.focus({ preventScroll: true });
});

restoreButton.addEventListener("click", () => {
  if (restoreButton.disabled) return;
  restoreDialog.returnValue = "cancel";
  restoreDialog.showModal();
  updateControls();
});

restoreDialog.addEventListener("close", async () => {
  if (restoreDialog.returnValue !== "restore" || busy || !shot || !(restoreOnLoad || view?.redacted)) {
    updateControls();
    restoreButton.focus({ preventScroll: true });
    return;
  }
  busy = true;
  updateControls();
  try {
    await showPreview(shot.blob, { restore: true });
    restoreOnLoad = false;
    window.scrollTo(0, 0);
    status.textContent = t("originalVisible");
  } catch {
    status.textContent = t("restoreFailed");
  } finally {
    busy = false;
    updateControls();
    (restoreButton.hidden ? editors.redact.button : restoreButton).focus({ preventScroll: true });
  }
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

function exportName(extension) {
  return `${shot.title}${view.redacted ? "-redacted" : ""}${extension}`;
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
    downloadBlob(view.blob, exportName(".png"));
  });
});

pdfButton.addEventListener("click", () => {
  withBusy(pdfButton, async () => {
    downloadBlob(await onePagePdf(), exportName(".pdf"));
  });
});

a4Button.addEventListener("click", () => {
  withBusy(a4Button, async () => {
    downloadBlob(await a4Pdf(), exportName("-a4.pdf"));
  });
});

deleteButton.addEventListener("click", async () => {
  if (deleteButton.disabled) return;
  busy = true;
  updateControls();
  try {
    await deleteShot(id);
    if (view) URL.revokeObjectURL(view.url);
    restoreOnLoad = false;
    view = null;
    shot = null;
    image.removeAttribute("src");
    image.hidden = true;
    zoom.setImage(null);
    meta.textContent = "";
    storageNote.hidden = true;
    status.textContent = t("shotDeleted");
    sessionStorage.removeItem(restoreKey);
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
      restoreOnLoad = sessionStorage.getItem(restoreKey) === "1";
      if (!restoreOnLoad) await showPreview(stored.blob);
      const path = document.querySelector("#capture-path");
      if (path && stored.capture) {
        path.dataset.capturePath = stored.capture.path || "";
        path.textContent = stored.capture.line || "";
      }
      status.textContent = restoreOnLoad ? t("redactReload") : "";
      updateControls();
    })
    .catch((error) => {
      fail(error?.message || t("openFailed"));
    });
}
