document.documentElement.lang = chrome.i18n.getUILanguage();
for (const text of document.querySelectorAll("[data-i18n]")) {
  text.textContent = chrome.i18n.getMessage(text.dataset.i18n) || text.textContent;
}

const buttons = [...document.querySelectorAll("button[data-mode]")];
const source = chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
let selected = false;

for (const button of buttons) {
  button.addEventListener("click", async () => {
    if (selected) return;
    selected = true;
    for (const option of buttons) option.disabled = true;
    try {
      const [tab] = await source;
      await chrome.runtime.sendMessage({ type: "capture", mode: button.dataset.mode, tabId: tab?.id });
    } catch {
      // The extension may have reloaded while the popup was open.
    } finally {
      window.close();
    }
  });
}
