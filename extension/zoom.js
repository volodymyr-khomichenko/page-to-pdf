const steps = [0.1, 0.125, 0.167, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4];

function clamp(value, max) {
  return Math.min(max, Math.max(0, value));
}

/** Size and position the preview only. Source pixels and edit coordinates stay in the result view. */
export function createPreviewZoom({ group, frame, toolbarBottom }) {
  const out = group.querySelector("#zoom-out");
  const next = group.querySelector("#zoom-in");
  const native = group.querySelector("#zoom-native");
  const fit = group.querySelector("#zoom-fit");
  const level = group.querySelector("#zoom-level");
  const format = new Intl.NumberFormat(document.documentElement.lang, { style: "percent", maximumFractionDigits: 2 });
  const root = document.documentElement;
  const main = frame.closest("main");
  let image = null;
  let mode = "fit";
  let scale = 1;

  // The root's layout width excludes the reserved scrollbar gutter even when
  // a short image doesn't need a scrollbar.
  function viewportWidth() {
    return root.getBoundingClientRect().width;
  }

  function anchor() {
    if (!image) return null;
    const bounds = image.getBoundingClientRect();
    const x = viewportWidth() / 2;
    const top = Math.max(0, toolbarBottom());
    const y = (Math.min(top, root.clientHeight) + root.clientHeight) / 2;
    return {
      left: clamp((x - bounds.left) / bounds.width * image.naturalWidth, image.naturalWidth),
      top: clamp((y - bounds.top) / bounds.height * image.naturalHeight, image.naturalHeight),
      x, y,
      atTop: window.scrollY === 0,
    };
  }

  function restoreAnchor(point, crop) {
    if (!image || !point) return;
    const bounds = image.getBoundingClientRect();
    const left = clamp(point.left - (crop?.left || 0), image.naturalWidth);
    const top = clamp(point.top - (crop?.top || 0), image.naturalHeight);
    window.scrollTo({
      left: window.scrollX + bounds.left + left / image.naturalWidth * bounds.width - point.x,
      top: point.atTop ? 0 : window.scrollY + bounds.top + top / image.naturalHeight * bounds.height - point.y,
      behavior: "instant",
    });
  }

  function layout(point) {
    const viewport = viewportWidth();
    document.body.style.setProperty("--preview-viewport", `${viewport}px`);

    if (image) {
      const style = getComputedStyle(main);
      const frameStyle = getComputedStyle(frame);
      const border = parseFloat(frameStyle.borderLeftWidth) + parseFloat(frameStyle.borderRightWidth);
      const gutter = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + border;
      if (mode === "fit") scale = Math.max(1, viewport - gutter) / image.naturalWidth;
      const width = image.naturalWidth * scale;
      frame.style.width = `${width + border}px`;
      document.body.style.setProperty("--preview-page-width", `${Math.max(viewport, width + gutter)}px`);
      const actual = image.getBoundingClientRect().width / image.naturalWidth;
      const label = format.format(actual);
      if (level.textContent !== label) level.textContent = label;
      restoreAnchor(point);
    } else {
      document.body.style.removeProperty("--preview-page-width");
      frame.style.removeProperty("width");
      level.textContent = "—";
    }

    out.disabled = !image || scale <= steps[0];
    next.disabled = !image || scale >= steps.at(-1);
    fit.disabled = native.disabled = !image;
    fit.setAttribute("aria-pressed", String(Boolean(image) && mode === "fit"));
    native.setAttribute("aria-pressed", String(Boolean(image) && mode === "manual" && scale === 1));
  }

  function setMode(nextMode, value) {
    if (!image) return;
    const point = anchor();
    mode = nextMode;
    if (mode === "manual") scale = value;
    layout(point);
  }

  out.addEventListener("click", () => {
    const value = steps.findLast((step) => step < scale - 0.00001) ?? steps[0];
    setMode("manual", value);
  });
  next.addEventListener("click", () => {
    const value = steps.find((step) => step > scale + 0.00001) ?? steps.at(-1);
    setMode("manual", value);
  });
  native.addEventListener("click", () => setMode("manual", 1));
  fit.addEventListener("click", () => setMode("fit"));

  let viewport = -1;
  new ResizeObserver(() => {
    const width = viewportWidth();
    if (viewport === width) return;
    viewport = width;
    layout(anchor());
  }).observe(root);

  return {
    setImage(nextImage) {
      image = nextImage;
      layout();
    },
    anchor,
    restoreAnchor,
  };
}
