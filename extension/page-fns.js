import { removeCaptureProgress } from "./capture-progress.js";
import { sameDocumentUrl } from "./capture-rules.js";

/** The marked scroller, including one that lives in an open shadow root. */
export function findMarkedScroller(root = document) {
  function walk(node) {
    if (!node || typeof node.querySelector !== "function") return null;
    const direct = node.querySelector("[data-wp-scroller]");
    if (direct) return direct;
    if (typeof node.querySelectorAll !== "function") return null;
    for (const el of node.querySelectorAll("*")) {
      if (!el.shadowRoot) continue;
      const found = walk(el.shadowRoot);
      if (found) return found;
    }
    return null;
  }
  return walk(root);
}

export function* pageElements(root) {
  for (const el of root.querySelectorAll("*")) {
    yield el;
    if (el.shadowRoot) yield* pageElements(el.shadowRoot);
  }
}

export function beginPageCapture({ captureId, url }) {
  if (url && !sameDocumentUrl(location.href, url)) throw new Error("The page changed during capture.");
  const html = document.documentElement;
  html.dataset.wpCapture = captureId;
  html.dataset.wpScroll = JSON.stringify([window.scrollX, window.scrollY]);
  return location.href;
}

export async function preparePage() {
  const CAP = 30000;
  const html = document.documentElement;
  const documentRoot = document.scrollingElement || html;
  const captureId = html.dataset.wpCapture;
  const url = location.href;
  setCaptureStyle(html, rememberCaptureStyle(html), "scroll-behavior", "auto");

  function checkPreparing() {
    if (html.dataset.wpCapture !== captureId) throw new Error("Capture interrupted");
    if (!sameDocumentUrl(location.href, url)) throw new Error("The page changed during capture.");
  }

  function promoteImages() {
    const images = [];
    const walk = (node) => {
      if (!node?.querySelectorAll) return;
      for (const img of node.querySelectorAll("img")) images.push(img);
      for (const el of node.querySelectorAll("*")) {
        if (el.shadowRoot) walk(el.shadowRoot);
      }
    };
    walk(document);
    function setImageAttribute(img, name, value) {
      const current = img.getAttribute(name);
      if (current === value) return;
      const images = html.pageToAiCaptureImages ??= new Map();
      const attributes = images.get(img) || new Map();
      attributes.set(name, { original: current, applied: value });
      images.set(img, attributes);
      img.setAttribute(name, value);
    }
    for (const img of images) {
      const lazy =
        img.getAttribute("data-src") ||
        img.getAttribute("data-lazy-src") ||
        img.getAttribute("data-original");
      if (lazy && (!img.getAttribute("src") || String(img.src || "").startsWith("data:"))) {
        setImageAttribute(img, "src", lazy);
      }
      const srcset = img.getAttribute("data-srcset");
      if (srcset && !img.getAttribute("srcset")) setImageAttribute(img, "srcset", srcset);
      setImageAttribute(img, "loading", "eager");
    }
  }

  promoteImages();
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  function scrollerLabel(el) {
    if (!el || el === documentRoot || el === document.documentElement || el === document.body) return "document";
    const id = el.id ? `#${el.id}` : "";
    const cls = String(el.className || "").split(/\s+/).filter(Boolean)[0] || "";
    return `${el.tagName.toLowerCase()}${id}${cls ? `.${cls}` : ""}`;
  }

  function findScroller() {
    const scrollers = [];
    function walk(node) {
      if (!node?.querySelectorAll) return;
      for (const el of node.querySelectorAll("*")) {
        if (el.shadowRoot) walk(el.shadowRoot);
        const overflow = getComputedStyle(el).overflowY;
        if (overflow !== "auto" && overflow !== "scroll") continue;
        if (el === documentRoot || el === document.body || el === document.documentElement) continue;
        const rect = el.getBoundingClientRect();
        scrollers.push({
          index: scrollers.length,
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          clientHeight: el.clientHeight,
          scrollHeight: el.scrollHeight,
          el,
        });
      }
    }
    walk(document);
    const decision = chooseScrollMode({
      documentScrollHeight: documentRoot.scrollHeight,
      viewportWidth: vw,
      viewportHeight: vh,
      scrollers,
    });
    if (decision.mode !== "inner") {
      return { el: documentRoot, mode: decision.mode, name: "document", box: null };
    }
    const picked = scrollers[decision.index];
    return { el: picked.el, mode: "inner", name: scrollerLabel(picked.el), box: picked };
  }

  const scroller = findScroller();
  findMarkedScroller()?.removeAttribute("data-wp-scroller");
  if (scroller.mode === "inner") {
    scroller.el.setAttribute("data-wp-scroller", scroller.name);
    scroller.el.setAttribute("data-wp-saved-scroll", String(scroller.el.scrollTop || 0));
  }

  function normalizeSticky() {
    for (const el of pageElements(document)) {
      const style = getComputedStyle(el);
      if (style.position === "sticky") putStickyInFlow(el, style);
    }
  }
  normalizeSticky();
  const root = scroller.el;
  function scroll(top) {
    if (scroller.mode === "inner") root.scrollTo({ top, behavior: "instant" });
    else window.scrollTo({ left: 0, top, behavior: "instant" });
  }
  if (!document.getElementById("wp-hide-style")) {
    const style = document.createElement("style");
    style.id = "wp-hide-style";
    style.textContent =
      "html::-webkit-scrollbar,body::-webkit-scrollbar{width:0 !important;height:0 !important}" +
      "[data-wp-scroller]{scrollbar-width:none !important}" +
      "[data-wp-scroller]::-webkit-scrollbar{display:none !important;width:0 !important;height:0 !important}";
    document.documentElement.appendChild(style);
  }

  const step = Math.max(240, Math.floor(vh * 0.9));
  const maxSteps = Math.ceil(CAP / step) + 8;
  let y = 0;
  for (let i = 0; i < maxSteps && y < CAP; i += 1) {
    scroll(y);
    await new Promise((resolve) => setTimeout(resolve, 40));
    checkPreparing();
    promoteImages();
    const grown = root.scrollHeight;
    const goal = Math.min(grown, CAP);
    if (y + step >= goal) {
      scroll(Math.min(goal, CAP));
      await new Promise((resolve) => setTimeout(resolve, 40));
      checkPreparing();
      const again = root.scrollHeight;
      if (again <= grown + 8 || y + step >= CAP) break;
    }
    y += step;
  }
  scroll(0);

  const pending = [...document.images].filter((img) => !img.complete);
  await Promise.race([
    Promise.all(
      pending.map(
        (img) =>
          new Promise((resolve) => {
            img.addEventListener("load", resolve, { once: true });
            img.addEventListener("error", resolve, { once: true });
          }),
      ),
    ),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
  if (document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready,
      new Promise((resolve) => setTimeout(resolve, 700)),
    ]);
  }
  const warmStart = performance.now();
  checkPreparing();
  normalizeSticky();
  const hasFrame = Boolean(document.querySelector("iframe"));
  if (hasFrame) {
    const pause = Math.max(280, Math.floor((scroller.mode === "inner" ? root.clientHeight : vh) * 0.85));
    const warmLimit = Math.min(root.scrollHeight, CAP);
    for (let y = 0; y < warmLimit; y += pause) {
      if (performance.now() - warmStart > 8000) break;
      scroll(y);
      await new Promise((resolve) => setTimeout(resolve, 80));
      checkPreparing();
    }
  }
  window.scrollTo({ top: 0, behavior: "instant" });
  scroll(0);
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  );
  await new Promise((resolve) => setTimeout(resolve, 80));
  checkPreparing();
  if ((window.scrollY || 0) > 1 || (root.scrollTop || 0) > 1) {
    window.scrollTo({ top: 0, behavior: "instant" });
    scroll(0);
    await new Promise((resolve) => setTimeout(resolve, 80));
    checkPreparing();
  }

  const fullHeight = root.scrollHeight;
  let scrollerBox = null;
  if (scroller.mode === "inner") {
    const rect = scroller.el.getBoundingClientRect();
    scrollerBox = {
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
      clientLeft: scroller.el.clientLeft,
      clientTop: scroller.el.clientTop,
      clientWidth: scroller.el.clientWidth,
      clientHeight: scroller.el.clientHeight,
      offsetWidth: scroller.el.offsetWidth,
      scrollHeight: scroller.el.scrollHeight,
    };
  }
  return {
    cssWidth: vw,
    cssHeight: scroller.mode === "viewport" ? vh : Math.min(fullHeight, CAP),
    fullHeight,
    viewportHeight: vh,
    dpr: window.devicePixelRatio || 1,
    truncated: scroller.mode === "viewport" ? false : fullHeight > CAP,
    partial: false,
    scroller: scroller.name,
    scrollMode: scroller.mode,
    scrollerBox,
  };
}

export function rememberCaptureStyle(el) {
  const root = document.documentElement;
  const styles = root.pageToAiCaptureStyles ??= new Map();
  if (!styles.has(el)) styles.set(el, { original: el.getAttribute("style"), applied: new Map(), sticky: false, edge: false, hidden: false });
  return styles.get(el);
}

export function setCaptureStyle(el, record, property, value) {
  el.style.setProperty(property, value, "important");
  record.applied.set(property, value);
}

export function putStickyInFlow(el, style) {
  // Keep the original space in the layout and the positioning context for children.
  const original = rememberCaptureStyle(el);
  original.sticky = true;
  original.edge = [style.top, style.right, style.bottom, style.left].some((inset) => Math.abs(parseFloat(inset)) <= 24);
  setCaptureStyle(el, original, "position", "relative");
  for (const edge of ["top", "right", "bottom", "left"]) setCaptureStyle(el, original, edge, "auto");
}

export function hideOverlays({ firstSlice }) {
  const root = document.documentElement;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const previousFixed = firstSlice ? new WeakMap() : root.pageToAiFixedPositions || new WeakMap();
  root.pageToAiFixedPositions = previousFixed;
  const pinned = new Map();
  const widgetHints = [];
  const viewportEdge = Math.max(24, Math.min(72, Math.min(vw, vh) * 0.09));
  const navigation = "header, nav, aside, [role='banner'], [role='navigation'], [role='complementary']";
  const widgetIdentifiers = [
    /^(?:intercom[-_](?:app|container|frame|launcher|lightweight|messenger|widget)|crisp[-_](?:client|chatbox))/i,
    /^(?:drift[-_](?:frame|widget)|zendesk[-_](?:launcher|widget)|tawk[-_](?:chat|widget|iframe|launcher|min|max))/i,
    /^(?:(?:livechat|chat)[-_]widget|livechat[-_](?:compact|fullscreen)|(?:hubspot|hs)[-_]messages)/i,
    /^(?:onetrust[-_](?:banner|consent|pc)|cybotcookiebotdialog)/i,
  ];
  const widgetLabels = [
    /\b(?:chat(?:[ _-]?(?:bot|box|bubble|button|launcher|widget|window|with us|support))?|live[ _-]?chat)\b/i,
    /\b(?:support[ _-](?:launcher|bubble|widget|button)|cookie[ _-]?(?:banner|consent|notice|popup|preferences|policy))\b/i,
    /\b(?:promo|promotion|promotional|newsletter|offer|discount|sale)[ _-](?:banner|bar|modal|popup)\b/i,
    /\b(?:(?:sticky|floating)[ _-]?(?:cta|action|button)|(?:back|scroll)[ _-]?to[ _-]?top)\b/i,
  ];
  const vendorDomains = [
    "intercom.io", "intercomcdn.com", "crisp.chat", "drift.com", "driftt.com", "driftcdn.com",
    "zendesk.com", "zdassets.com", "zopim.com", "tawk.to", "livechatinc.com", "livechat-static.com",
    "hubspot.com", "hubspotusercontent.net", "usemessages.com",
  ];

  function hint(el) {
    const tokens = [el.id, ...(el.getAttribute("class") || "").split(/\s+/), el.getAttribute("name")];
    if (tokens.some((token) => token && widgetIdentifiers.some((pattern) => pattern.test(token)))) return 2;
    if (el.tagName === "IFRAME") {
      if (el.matches("#launcher, #webWidget") && /zendesk|messaging window|web widget/i.test(el.title)) return 2;
      try {
        const { hostname } = new URL(el.src);
        if (vendorDomains.some((domain) => hostname === domain || hostname.endsWith("." + domain))) return 2;
      } catch {
        // A frame without a URL can still have an identifying label.
      }
    }
    const labels = [...tokens, el.getAttribute("title"), el.getAttribute("aria-label"), el.getAttribute("data-testid")];
    return labels.some((value) => value && widgetLabels.some((pattern) => pattern.test(value.replaceAll("_", "-")))) ? 1 : 0;
  }

  // Walk the DOM once. Frames are classified from their outer element and URL.
  // Reading their documents is unnecessary, even when the widget is cross-origin.
  for (const el of pageElements(document)) {
    if (el === root || el === document.body || el.id === "wp-progress" || el.closest("#wp-progress")) continue;
    const style = getComputedStyle(el);
    if (style.position === "sticky") putStickyInFlow(el, style);
    const original = root.pageToAiCaptureStyles?.get(el);
    const sticky = Boolean(original?.sticky);
    if (style.position === "fixed" || sticky) {
      const rect = el.getBoundingClientRect();
      const width = Math.min(vw, rect.right) - Math.max(0, rect.left);
      const height = Math.min(vh, rect.bottom) - Math.max(0, rect.top);
      if (width >= 8 && height >= 8 && style.visibility === "visible" && Number(style.opacity) > 0) {
        pinned.set(el, { rect, width, height, sticky, z: Number.parseInt(style.zIndex, 10) || 0, hint: hint(el) });
      }
    } else if (el.tagName === "IFRAME" || el.id || el.hasAttribute("class") || el.hasAttribute("data-testid")) {
      const strength = hint(el);
      if (strength && style.display !== "none" && style.visibility === "visible") widgetHints.push([el, strength]);
    }
  }

  for (const [el, strength] of widgetHints) {
    // A provider frame or launcher can sit inside an anonymous fixed wrapper.
    // Do not promote a small child to a whole navigation or fixed application shell.
    for (let parent = el.parentElement || el.getRootNode().host; parent;
      parent = parent.parentElement || parent.getRootNode().host) {
      if (parent.matches(navigation) || parent.matches("main, article, [role='main']")) break;
      const entry = pinned.get(parent);
      if (!entry) continue;
      const rect = el.getBoundingClientRect();
      const area = entry.rect.width * entry.rect.height;
      if (rect.width * rect.height >= area * 0.25 || (strength === 2 && area < vw * vh * 0.2)) {
        entry.hint = Math.max(entry.hint, strength);
      }
      break;
    }
  }

  const hidden = [];
  for (const [el, { rect, width, height, sticky, z, hint: strength }] of pinned) {
    const left = Math.abs(rect.left) <= viewportEdge;
    const right = Math.abs(vw - rect.right) <= viewportEdge;
    const top = Math.abs(rect.top) <= viewportEdge;
    const bottom = Math.abs(vh - rect.bottom) <= viewportEdge;
    const corner = (left || right) && (top || bottom);
    const edge = left || right || top || bottom || (sticky && root.pageToAiCaptureStyles.get(el).edge);
    const broad = width >= vw * 0.45;
    const bar = broad && height <= Math.max(132, vh * 0.28);
    const shell = el.matches("main, article, [role='main'], [data-wp-scroller]");
    const nav = el.matches(navigation);
    const action = el.matches("button, a[href], [role='button']");
    const compact = rect.width <= 96 && rect.height <= 96;
    const bounded = width * height <= vw * vh * 0.65;
    const matchedWidget = (strength === 2 && (edge || z >= 5)) ||
      (strength === 1 && (edge || z >= 5) && (bounded || el.matches("[role='dialog'], dialog")));
    const floatingAction = !sticky && action && compact && corner && z >= 3;
    // Keep the established fixed-bottom-bar correction, including fixed footers.
    const bottomBar = !sticky && bottom && rect.top >= vh / 2 &&
      (bar || el.matches("footer, [role='contentinfo']"));

    const previous = previousFixed.get(el);
    const sidePanel = (left || right) && width <= vw * 0.4 && height >= vh * 0.4;
    const fixedChrome = nav || (!el.matches("iframe, embed, object") && ((bar && top) || sidePanel));
    const repeatedFixed = !sticky && fixedChrome && bounded && previous &&
      Math.abs(previous.left - rect.left) <= 2 && Math.abs(previous.top - rect.top) <= 2;
    if (!sticky && fixedChrome && !previous) previousFixed.set(el, { left: rect.left, top: rect.top });
    const knownWidget = strength === 2 && matchedWidget && !el.matches("nav, [role='navigation']");
    const floatingOverlay = knownWidget || (!nav && (matchedWidget || floatingAction || bottomBar));
    if (shell || (!floatingOverlay && !repeatedFixed)) continue;
    const original = rememberCaptureStyle(el);
    original.hidden = true;
    setCaptureStyle(el, original, "transition-property", "none");
    setCaptureStyle(el, original, "opacity", "0");
    hidden.push(el.id ? "#" + el.id : el.tagName.toLowerCase());
  }
  return { count: hidden.length, names: hidden.slice(0, 16) };
}

export function framesNeedWait() {
  const frames = [];
  function walk(root) {
    if (!root?.querySelectorAll || frames.length > 40) return;
    for (const el of root.querySelectorAll("iframe")) frames.push(el);
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  }
  walk(document);
  let waiting = 0;
  for (const frame of frames) {
    const rect = frame.getBoundingClientRect();
    if (rect.width < 180 || rect.bottom < 8 || rect.top > window.innerHeight - 8) continue;
    if (rect.height >= 120) continue;
    const src = frame.getAttribute("src") || "";
    if (!src && rect.height < 48) continue;
    try {
      const doc = frame.contentDocument;
      if (doc && doc.readyState === "complete" && rect.height >= 80) continue;
    } catch {
      /* cross-origin preview still short */
    }
    waiting += 1;
  }
  return waiting;
}
export function restorePage() {
  function applyInlineStyle(el, previous) {
    if (previous === null) {
      // Flush Chromium's lazy CSSOM style attribute before removing it.
      if (el.hasAttribute("style")) el.removeAttribute("style");
    } else {
      el.setAttribute("style", previous);
    }
  }
  function forEachDeep(root, selector, visit) {
    if (!root?.querySelectorAll) return;
    for (const el of root.querySelectorAll(selector)) visit(el);
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) forEachDeep(el.shadowRoot, selector, visit);
    }
  }
  const html = document.documentElement;
  removeCaptureProgress();
  document.getElementById("wp-hide-style")?.remove();
  // Restore capture-owned declarations, preserving edits made by the page during capture.
  const captureStyles = html.pageToAiCaptureStyles || new Map();
  const scratch = document.createElement("div");
  for (const [el, { original, applied }] of captureStyles) {
    applyInlineStyle(scratch, original);
    for (const [property, value] of applied) scratch.style.setProperty(property, value, "important");
    if (el.style.cssText === scratch.style.cssText) {
      applyInlineStyle(el, original);
      continue;
    }
    applyInlineStyle(scratch, original);
    for (const [property, value] of applied) {
      if (el.style.getPropertyValue(property) !== value || el.style.getPropertyPriority(property) !== "important") continue;
      el.style.setProperty(property, scratch.style.getPropertyValue(property), scratch.style.getPropertyPriority(property));
    }
  }
  for (const [el, { hidden }] of captureStyles) {
    if (!hidden || !el.isConnected) continue;
    // Restoring opacity should not start a visible fade from its capture value.
    for (const animation of el.getAnimations()) {
      if (animation instanceof CSSTransition && animation.transitionProperty === "opacity") animation.cancel();
    }
  }
  delete html.pageToAiCaptureStyles;
  delete html.pageToAiFixedPositions;
  for (const [img, attributes] of html.pageToAiCaptureImages || []) {
    for (const [name, { original, applied }] of attributes) {
      if (img.getAttribute(name) !== applied) continue;
      if (original === null) img.removeAttribute(name);
      else img.setAttribute(name, original);
    }
  }
  delete html.pageToAiCaptureImages;
  forEachDeep(document, "[data-wp-saved-scroll]", (el) => {
    el.scrollTo({ top: Number(el.getAttribute("data-wp-saved-scroll")), behavior: "instant" });
    el.removeAttribute("data-wp-saved-scroll");
  });
  findMarkedScroller()?.removeAttribute("data-wp-scroller");
  if (html.dataset.wpScroll !== undefined) {
    const [left, top] = JSON.parse(html.dataset.wpScroll);
    window.scrollTo({ left, top, behavior: "instant" });
    delete html.dataset.wpScroll;
  }
  delete html.dataset.wpCapture;
  return true;
}
