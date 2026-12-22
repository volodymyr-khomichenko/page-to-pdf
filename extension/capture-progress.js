// These functions run in the captured tab through Runtime.evaluate.
export async function mountCaptureProgress({ logo, font, heading, help }) {
  const captureId = document.documentElement.dataset.wpCapture;
  const host = document.createElement("div");
  host.id = "wp-progress";
  const shadow = host.attachShadow({ mode: "open" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host { all: initial !important; display: contents !important; }
    dialog {
      all: initial;
      position: fixed;
      inset: 0;
      box-sizing: border-box;
      width: 100vw;
      height: 100vh;
      max-width: none;
      max-height: none;
      display: grid;
      place-items: center;
      overflow: auto;
      padding: 20px;
      background: #F4F6FA;
      color: #111827;
      color-scheme: light;
      text-align: center;
      font: 400 16px/1.45 "Page to AI Roboto", Roboto, Arial, sans-serif;
      cursor: wait;
    }
    dialog::backdrop { background: #F4F6FA; }
    .content { width: min(340px, 100%); }
    canvas { display: block; margin: 0 auto 18px; }
    h1 { margin: 0; font-size: 26px; line-height: 1.2; font-weight: 700; }
    .help { margin: 8px 0 24px; color: #526071; }
    .track { height: 4px; overflow: hidden; border-radius: 3px; background: #DCE1EA; }
    .fill { width: 0%; height: 100%; border-radius: inherit; background: #2449D8; }
    .percent { margin: 8px 0 0; font-size: 13px; font-weight: 700; font-variant-numeric: tabular-nums; }
  `);
  shadow.adoptedStyleSheets = [sheet];

  const bytes = (base64) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const face = new FontFace("Page to AI Roboto", bytes(font), { weight: "100 900" });
  const [bitmap] = await Promise.all([
    createImageBitmap(new Blob([bytes(logo)], { type: "image/png" })),
    face.load(),
  ]);
  if (!captureId || document.documentElement.dataset.wpCapture !== captureId) {
    bitmap.close();
    throw new Error("Capture interrupted");
  }
  document.fonts.add(face);
  host.captureFont = face;

  const dialog = document.createElement("dialog");
  dialog.id = "wp-progress";
  dialog.setAttribute("aria-labelledby", "capture-heading");
  dialog.setAttribute("aria-describedby", "capture-help");
  dialog.addEventListener("cancel", (event) => event.preventDefault());
  const content = document.createElement("div");
  content.className = "content";

  const image = document.createElement("canvas");
  image.width = bitmap.width;
  image.height = bitmap.height;
  image.getContext("2d").drawImage(bitmap, 0, 0);
  bitmap.close();
  image.setAttribute("role", "img");
  image.setAttribute("aria-label", "Page to AI");

  const title = document.createElement("h1");
  title.id = "capture-heading";
  title.textContent = heading;
  const description = document.createElement("p");
  description.id = "capture-help";
  description.className = "help";
  description.textContent = help;

  const track = document.createElement("div");
  track.className = "track";
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-labelledby", "capture-heading");
  track.setAttribute("aria-valuenow", "0");
  const fill = document.createElement("div");
  fill.className = "fill";
  track.append(fill);
  const label = document.createElement("p");
  label.className = "percent";
  label.setAttribute("aria-hidden", "true");
  label.textContent = "0%";

  content.append(image, title, description, track, label);
  dialog.append(content);
  shadow.append(dialog);
  document.documentElement.append(host);
  dialog.showModal();
}

export function displayCaptureProgress(percent) {
  const view = document.getElementById("wp-progress")?.shadowRoot;
  const dialog = view?.querySelector("dialog");
  if (!dialog) return;
  const track = view.querySelector(".track");
  const value = String(percent);
  if (track.getAttribute("aria-valuenow") !== value) {
    track.setAttribute("aria-valuenow", value);
    view.querySelector(".fill").style.width = value + "%";
    view.querySelector(".percent").textContent = value + "%";
  }
  dialog.style.removeProperty("display");
}

export function hideCaptureProgress() {
  const dialog = document.getElementById("wp-progress")?.shadowRoot?.querySelector("dialog");
  dialog?.style.setProperty("display", "none", "important");
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 40))));
}

export function removeCaptureProgress() {
  const host = document.getElementById("wp-progress");
  if (!host?.captureFont) return;
  host.shadowRoot?.querySelector("dialog")?.close();
  document.fonts.delete(host.captureFont);
  host.remove();
}

// Reserve 100% until the assembled PNG has actually been stored.
export function capturePercent(covered, total) {
  return Math.min(99, Math.max(0, Math.floor(100 * covered / Math.max(1, total))));
}
