// Trigger the actual toolbar action, including Chrome's activeTab grant.
export async function openCapturePopup(browser, extensionId, source) {
  await source.bringToFront();
  const client = await browser.target().createCDPSession();
  try {
    const { targetInfos } = await client.send("Target.getTargets", { filter: [{ type: "tab" }] });
    const tab = targetInfos.find((info) => info.url === source.url() && info.embedderData?.tabActive);
    if (!tab) throw new Error("Capture test tab is not active");
    await client.send("Extensions.triggerAction", { id: extensionId, targetId: tab.targetId });
    const target = await browser.waitForTarget(
      (item) => item.url() === `chrome-extension://${extensionId}/popup.html`,
      { timeout: 5000 },
    );
    const popup = await target.asPage();
    await popup.waitForSelector('[data-mode="visible"]');
    return popup;
  } finally {
    await client.detach();
  }
}
