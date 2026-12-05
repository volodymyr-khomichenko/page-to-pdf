# Page to PDF — Full Page Screenshot

**Product promise:** From webpage to AI in seconds.

**Stage:** Active Development, before Feature Freeze.

Page to PDF helps people who regularly use AI bring a readable visual record of an open webpage into the assistant they choose. The shortest path is to capture the page, copy its PNG, and paste it into a chat. The public name, repository, extension identity, and deployment URLs stay in place until the Product Owner approves a final brand name.

## Who it is for

Analysts, researchers, marketers, support and operations teams, and other frequent AI users who need to discuss information visible in a browser. Typical examples include dashboards, reports, account portals, and internal tools the user can already access. The capture preserves visual context such as labels, layout, and charts.

## Core journey

1. Open a page you can already access in Chrome and start a full-page capture.
2. Review the screenshot in the result tab. Use **Fit**, **100%**, or the zoom buttons to check readability. Use **Crop** to remove irrelevant areas and **Redact** to conceal sensitive content before sharing.
3. Choose **Copy** in the PNG group to place the image on the clipboard at the available capture resolution. Paste it into the AI chat you choose. If clipboard access fails, download the PNG and attach it yourself.
4. Use a single-page PDF or A4 PDF when the recipient prefers a document. Use **Delete** to remove the screenshot stored by the extension.

## Product principles

- **Speed and low friction.** Keep the common workflow to a few obvious actions. Give Copy PNG the clearest emphasis.
- **Simplicity.** Add a feature only if it improves the speed, quality, or safety of bringing webpage content to AI.
- **Readability.** Preserve the available resolution and page context. Make capture limits visible.
- **Privacy and local processing.** Capture, preview, clipboard handoff, and export happen in the browser. The user decides where to paste or attach the result.
- **Provider independence.** Use standard clipboard and file formats. Every destination follows the same handoff.

## Approved first-release scope

- Full-page visual capture of the active tab, including supported nested scrollers. Keep fixed bottom overlays from obscuring content and keep in-flow sticky footers at their natural position.
- A compact result view with a screenshot preview, title and dimensions, two export groups, and local privacy and deletion controls. Support English and Ukrainian, keyboard navigation, and narrow windows.
- Copy PNG as the primary handoff. PNG download, single-page PDF, and multi-page A4 PDF all use the current preview.
- An optional, local rectangular crop keeps the selected source pixels. The original stays intact and the crop lasts for the current result tab session.
- Multiple opaque black redactions permanently replace selected pixels in the working PNG. Every export uses that working image. Restoring the unedited capture, including after a reload, requires confirmation.
- Zoom & Fit changes only the preview. The controls stay available during Crop and Redact, and all exports retain the working image's pixels and dimensions.
- Keep up to five successful screenshots in local browser storage. A new successful capture beyond that limit replaces the oldest. A failed capture stores a separate error code. Deleting a stored screenshot leaves any clipboard copy or downloaded file intact.

## Upcoming development tasks

This is follow-up work outside Development Task 04.

| Task | Outcome |
| --- | --- |
| AI-friendly PDF | Improve readability and page splitting where practical. |

## Outside product scope

- A general-purpose screenshot editor, annotation suite, or design workspace.
- Extracting page data or bypassing browser, website, or account access controls.
- Provider-specific buttons, AI APIs, automatic uploads, or chat automation.
- Accounts, user registration, a capture backend, cloud storage, or sync.
