# Page to AI — Full Page Screenshot & PDF

**Product promise:** From webpage to AI in seconds.

**Stage:** Active Development, before Feature Freeze.

Page to AI helps people bring a readable record of an open webpage into the assistant they choose. The shortest path is to capture the page, copy its PNG, and paste it into a chat. The approved product name is **Page to AI — Full Page Screenshot & PDF**. The repository, extension identity, and production URL remain the same.

## Language standard

Page to AI is an English-only product. Use English for the entire interface, including messages and tooltips, and for documentation, screenshots, and marketing assets. Adding another language requires explicit approval from the Product Owner.

## Landing and distribution

The English landing page shows Capture → Prepare → Share with actual Chrome screenshots from a synthetic dashboard. The desktop Chrome ZIP and landing version come from the same Chrome manifest. Existing unpacked users can update in their original folder. Production rollout follows Product Studio’s release QA gate. See [release candidate and staging](docs/landing-preview.md).

## Permanent development workflow

Run typecheck and Chrome development tests, then commit and push each verified iteration. Advance the dedicated `staging` branch to that revision. CI repeats the tests and verifies that the Preview’s single English download button serves the installation ZIP from the same commit. Vercel waits for those checks and updates the protected Preview URL after a successful build. Report the URL, version, commit SHA, and verification results. Keep successful immutable deployments for rollback. [Staging setup and rollback](docs/development-staging.md)

## Who it is for

Analysts, researchers, marketers, support and operations teams, and other frequent AI users who need to discuss information visible in a browser. Typical examples include dashboards, reports, account portals, and internal tools the user can already access. The capture preserves visual context such as labels, layout, and charts.

## Core journey

1. Open a page you can already access in Chrome. Click the Page to AI icon and choose **Full Page** or **Visible Area**. Use **Alt+Shift+Y** to capture the full page directly.
2. Review the screenshot in the result tab. Use **Fit**, **100%**, or the zoom buttons to check readability. Use **Crop** to remove irrelevant areas and **Redact** to conceal sensitive content before sharing.
3. Choose **Copy** in the PNG group to place the image on the clipboard at the available capture resolution, or choose a service under **Open in AI** to copy the image and open a new tab. Paste it into the chat yourself. If clipboard access fails, the extension offers PNG download and keeps the service closed.
4. Use a single-page PDF to keep the entire image on one sheet or A4 to read it across standard-size sheets. Use **Delete** to remove the screenshot stored by the extension.

## Product principles

- **Speed and low friction.** Keep the common workflow to a few obvious actions. Give Copy PNG the clearest emphasis.
- **Simplicity.** Add a feature only if it improves the speed, quality, or safety of bringing webpage content to AI.
- **Readability.** Preserve the available resolution and page context. Make capture limits visible.
- **Privacy and local processing.** Capture, preview, clipboard handoff, and export happen in the browser. The user decides where to paste or attach the result.
- **Provider independence.** Use standard clipboard and file formats. Every destination follows the same handoff.

## Approved first-release scope

- Full-page visual capture of the active tab, including supported nested scrollers. Recheck for floating widgets and banners on each frame. Keep sticky page content in its natural position and restore the active tab after capture.
- Visible-area capture takes a single PNG of the active tab at its current scroll position. Both capture modes open the same result tab with editing and export controls.
- A compact result view with a screenshot preview, title and dimensions, two export groups, Open in AI, and local privacy and deletion controls. Support keyboard navigation and narrow windows.
- Copy PNG as the primary handoff. PNG download, single-page PDF, and multi-page A4 PDF all use the current preview.
- Optional shortcuts to ChatGPT, Claude, Gemini, Grok, and Perplexity. Each copies the current PNG, confirms the write, and then opens the service's homepage. The user controls pasting and sending.
- An optional local crop keeps the selected source pixels. Drag to draw or move the rectangle, and resize it independently from four corners and four edge midpoints. The original stays intact and the crop lasts for the current result tab session.
- Multiple opaque black redactions permanently replace selected pixels in the working PNG. Every export uses that working image. Restoring the unedited capture, including after a reload, requires confirmation.
- Zoom & Fit changes only the preview. The controls stay available during Crop and Redact.
- Both PDF formats embed the current working image at its available resolution. PDF exports use lossless color by default to preserve fine text, tables, and charts. English notices explain page and compression limits.
- Keep up to five successful screenshots in local browser storage. A new successful capture beyond that limit replaces the oldest. A failed capture stores a separate error code. Deleting a stored screenshot leaves any clipboard copy or downloaded file intact.

## Outside product scope

- A general-purpose screenshot editor, annotation suite, or design workspace.
- Extracting page data or bypassing browser, website, or account access controls.
- AI APIs, automatic uploads, or chat automation.
- Accounts, user registration, a capture backend, cloud storage, or sync.
