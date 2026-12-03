import { buildPdf, a4Layout, fitA4Slice, fitOnePageImage } from "./pdf.js";
import { sanitizeStoredError } from "./capture-rules.js";
import { deleteShot, getShot } from "./idb.js";

const status = document.querySelector("#status");
const meta = document.querySelector("#meta");
const storageNote = document.querySelector("#storage-note");
const image = document.querySelector("#shot");
const pngButton = document.querySelector("#png");
const copyButton = document.querySelector("#copy");
const pdfButton = document.querySelector("#pdf");
const a4Button = document.querySelector("#a4");
const deleteButton = document.querySelector("#delete");
const controls = [pngButton, copyButton, pdfButton, a4Button, deleteButton];

const id = new URLSearchParams(location.search).get("id");
let shot = null;
let bitmap = null;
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
  for (const button of controls) button.disabled = true;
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
  let pageH = (pageW * bitmap.height) / bitmap.width;
  let narrow = pageW;
  if (pageH > 14400) {
    const fit = 14400 / pageH;
    pageH = 14400;
    narrow = pageW * fit;
  }
  const fitted = fitOnePageImage(bitmap.width, bitmap.height);
  const encoded = await jpegBytes(bitmap, 0, 0, bitmap.width, bitmap.height, fitted.width, fitted.height);
  if (fitted.scaled) {
    status.hidden = false;
    status.textContent = t("pdfScaled");
  }
  return new Blob([buildPdf([{ ...encoded, pageW: narrow, pageH }])], { type: "application/pdf" });
}

async function a4Pdf() {
  const pages = [];
  let reduced = false;
  for (const slice of a4Layout(bitmap.width, bitmap.height)) {
    const fitted = fitA4Slice(bitmap.width, slice.height);
    if (fitted.scaled) reduced = true;
    const encoded = await jpegBytes(bitmap, 0, slice.y, bitmap.width, slice.height, fitted.width, fitted.height);
    pages.push({ ...encoded, pageW: slice.pageW, pageH: slice.pageH, drawH: slice.drawH });
  }
  if (reduced) {
    status.hidden = false;
    status.textContent = t("a4Scaled");
  }
  return new Blob([buildPdf(pages)], { type: "application/pdf" });
}

async function withBusy(button, work) {
  const label = button.querySelector(".label") || button;
  const previous = label.textContent;
  for (const node of controls) node.disabled = true;
  label.textContent = t("preparing");
  try {
    await work();
  } catch (error) {
    status.hidden = false;
    status.textContent = error?.message || t("saveFailed");
  } finally {
    label.textContent = previous;
    if (shot) for (const node of controls) node.disabled = false;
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
  if (!shot || copying) return;
  const current = shot;
  copying = true;
  status.textContent = "";
  try {
    await copyPng(current.blob);
    if (shot === current) status.textContent = t("copied", pasteShortcut());
  } catch {
    if (shot === current) status.textContent = t("copyFailed");
  } finally {
    copying = false;
  }
});

pngButton.addEventListener("click", () => {
  withBusy(pngButton, async () => {
    downloadBlob(shot.blob, `${shot.title}.png`);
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
  deleteButton.disabled = true;
  try {
    await deleteShot(id);
    if (image.src.startsWith("blob:")) URL.revokeObjectURL(image.src);
    bitmap?.close?.();
    shot = null;
    bitmap = null;
    image.removeAttribute("src");
    image.hidden = true;
    meta.textContent = "";
    storageNote.hidden = true;
    status.hidden = false;
    status.textContent = t("shotDeleted");
    for (const button of controls) button.disabled = true;
  } catch (error) {
    status.hidden = false;
    status.textContent = error?.message || t("saveFailed");
    deleteButton.disabled = false;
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
      bitmap = await createImageBitmap(stored.blob);
      const notes = [`${bitmap.width} × ${bitmap.height}`];
      if (stored.scaled) notes.push(t("scaledEdge"));
      if (stored.truncated) notes.push(t("truncatedNote"));
      if (stored.incomplete) notes.push(t("incompleteNote"));
      meta.textContent = `${stored.title} · ${notes.join(" · ")}`;
      const path = document.querySelector("#capture-path");
      if (path && stored.capture) {
        path.dataset.capturePath = stored.capture.path || "";
        path.textContent = stored.capture.line || "";
      }
      image.src = URL.createObjectURL(stored.blob);
      image.hidden = false;
      status.textContent = "";
      storageNote.hidden = false;
      for (const button of controls) button.disabled = false;
    })
    .catch((error) => {
      fail(error?.message || t("openFailed"));
    });
}
