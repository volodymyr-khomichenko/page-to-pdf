import { fitsWorkingCanvas } from "./capture-rules.js";
import { encodePainted } from "./png.js";

function clamp(value, min, max) {
  return Math.max(min, Math.min(value, max));
}

function rectangle(start, end) {
  return {
    left: Math.min(start.x, end.x),
    top: Math.min(start.y, end.y),
    right: Math.max(start.x, end.x),
    bottom: Math.max(start.y, end.y),
  };
}

export function cropSize(rect) {
  return rect ? { width: rect.right - rect.left, height: rect.bottom - rect.top } : { width: 0, height: 0 };
}

/** Crop the already decoded preview at intrinsic resolution. */
export async function cropImage(image, rect) {
  const { width, height } = cropSize(rect);
  if (width <= 0 || height <= 0 || rect.left < 0 || rect.top < 0
    || rect.right > image.naturalWidth || rect.bottom > image.naturalHeight) {
    throw new RangeError("Invalid crop");
  }
  function paint(context, top, rows) {
    context.imageSmoothingEnabled = false;
    context.drawImage(image, rect.left, rect.top + top, width, rows, 0, 0, width, rows);
  }
  if (!fitsWorkingCanvas(width, height)) return encodePainted(width, height, paint);

  const canvas = new OffscreenCanvas(width, height);
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not allocate a crop canvas");
    paint(context, 0, height);
    return await canvas.convertToBlob({ type: "image/png" });
  } finally {
    canvas.width = 0;
  }
}

const arrows = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export function createRectangleSelection(surface, { onChange, onCommit }) {
  const handles = surface.querySelector(".crop-handles");
  const moveHandle = surface.querySelector("[data-move]");
  let image = null;
  let bar = null;
  let multiple = false;
  let width = 0;
  let height = 0;
  let rect = null;
  let drag = null;
  let frame = 0;

  function render() {
    const size = cropSize(rect);
    handles.hidden = !size.width || !size.height;
    moveHandle.hidden = multiple || handles.hidden || (size.width === width && size.height === height);
    const edges = handles.hidden ? { left: 0, top: 0, right: 0, bottom: 0 } : rect;
    surface.style.setProperty("--left", `${100 * edges.left / width}%`);
    surface.style.setProperty("--right", `${100 * edges.right / width}%`);
    surface.style.setProperty("--top", `${100 * edges.top / height}%`);
    surface.style.setProperty("--bottom", `${100 * edges.bottom / height}%`);
    onChange(size);
  }

  function point({ clientX, clientY }) {
    const box = image.getBoundingClientRect();
    return {
      x: clamp(Math.round((clientX - box.left) * width / box.width), 0, width),
      y: clamp(Math.round((clientY - box.top) * height / box.height), 0, height),
    };
  }

  function resize(previous, direction, dx, dy) {
    const next = { ...previous };
    if (direction.includes("w")) next.left = clamp(previous.left + dx, 0, previous.right - 1);
    if (direction.includes("e")) next.right = clamp(previous.right + dx, previous.left + 1, width);
    if (direction.includes("n")) next.top = clamp(previous.top + dy, 0, previous.bottom - 1);
    if (direction.includes("s")) next.bottom = clamp(previous.bottom + dy, previous.top + 1, height);
    return next;
  }

  function move(previous, dx, dy) {
    const size = cropSize(previous);
    const left = clamp(previous.left + dx, 0, width - size.width);
    const top = clamp(previous.top + dy, 0, height - size.height);
    return { left, top, right: left + size.width, bottom: top + size.height };
  }

  function updateDrag() {
    const end = point(drag.last);
    const { start, direction, moving, previous } = drag;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (direction) rect = resize(previous, direction, dx, dy);
    else if (moving) rect = move(previous, dx, dy);
    else rect = rectangle(start, end);
    render();
  }

  function scrollNearEdge() {
    if (!drag) return;
    const { clientX, clientY } = drag.last;
    const top = Math.max(0, bar.getBoundingClientRect().bottom);
    function delta(position, start, end) {
      const band = Math.min(48, (end - start) / 4);
      if (band <= 0) return 0;
      if (position < start + band) return -Math.min(30, (start + band - position) / 2);
      if (position > end - band) return Math.min(30, (position - end + band) / 2);
      return 0;
    }
    const dx = delta(clientX, 0, document.documentElement.clientWidth);
    const dy = delta(clientY, top, document.documentElement.clientHeight);
    if (dx || dy) window.scrollBy(dx, dy);
    frame = requestAnimationFrame(scrollNearEdge);
  }

  function endDrag({ restore = false } = {}) {
    if (!drag) return;
    const { id, previous } = drag;
    drag = null;
    cancelAnimationFrame(frame);
    if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
    if (restore) {
      rect = previous;
      render();
    }
  }

  function commit() {
    const { width, height } = cropSize(rect);
    if (!width || !height) return;
    const completed = rect;
    rect = null;
    onCommit(completed);
    render();
  }

  surface.addEventListener("pointerdown", (event) => {
    if (surface.inert || drag || !event.isPrimary || event.button !== 0) return;
    const handle = event.target.closest("[data-resize], [data-move]");
    drag = {
      id: event.pointerId,
      start: point(event),
      last: event,
      previous: rect,
      direction: handle?.dataset.resize,
      moving: handle === moveHandle,
    };
    surface.setPointerCapture(event.pointerId);
    handle?.focus({ preventScroll: true });
    if (!handle) updateDrag();
    frame = requestAnimationFrame(scrollNearEdge);
    event.preventDefault();
  });

  surface.addEventListener("pointermove", (event) => {
    if (event.pointerId !== drag?.id) return;
    drag.last = event;
    updateDrag();
  });

  surface.addEventListener("pointerup", (event) => {
    if (event.pointerId !== drag?.id) return;
    drag.last = event;
    updateDrag();
    endDrag();
    if (multiple) commit();
  });

  for (const type of ["pointercancel", "lostpointercapture"]) {
    surface.addEventListener(type, (event) => {
      if (event.pointerId === drag?.id) endDrag({ restore: true });
    });
  }

  window.addEventListener("scroll", () => {
    if (drag) updateDrag();
  }, { passive: true });

  surface.addEventListener("keydown", (event) => {
    const direction = event.target.dataset.resize;
    const moving = event.target === moveHandle;
    if (multiple && !drag && event.key === "Enter") {
      event.preventDefault();
      if (direction) {
        commit();
        surface.focus({ preventScroll: true });
      } else if (!rect || !cropSize(rect).width || !cropSize(rect).height) {
        const top = Math.min(height - 1, point({
          clientX: 0,
          clientY: bar.getBoundingClientRect().bottom + 16,
        }).y);
        rect = { left: 0, top, right: Math.max(1, Math.round(width / 8)), bottom: Math.min(height, top + 80) };
        render();
        handles.querySelector('[data-resize="se"]').focus();
      }
      return;
    }
    const delta = arrows[event.key];
    if (!delta || (!direction && !moving) || drag) return;
    event.preventDefault();
    const step = event.shiftKey ? 100 : 1;
    const dx = delta[0] * step;
    const dy = delta[1] * step;
    rect = moving ? move(rect, dx, dy) : resize(rect, direction, dx, dy);
    render();
  });

  return {
    start(nextImage, options) {
      image = nextImage;
      bar = options.bar;
      multiple = Boolean(options.multiple);
      width = image.naturalWidth;
      height = image.naturalHeight;
      rect = multiple ? null : { left: 0, top: 0, right: width, bottom: height };
      surface.dataset.mode = multiple ? "redact" : "crop";
      for (const edge of handles.querySelectorAll("[data-edge]")) edge.hidden = multiple;
      const help = multiple ? "redact-help redact-count" : "crop-help crop-dimensions";
      surface.setAttribute("aria-describedby", help);
      handles.setAttribute("aria-describedby", help);
      if (multiple) surface.tabIndex = 0;
      surface.hidden = false;
      render();
    },
    stop() {
      endDrag();
      surface.hidden = true;
      surface.removeAttribute("tabindex");
      image = null;
    },
    clear() {
      endDrag();
      rect = null;
      render();
    },
    get rect() { return rect; },
  };
}
