# Page to AI — Full Page Screenshot & PDF

**From webpage to AI in seconds.** Capture an open webpage in Chrome, prepare the image, and paste it into your chosen AI chat or save it as PNG or PDF. Processing takes place in Chrome.

Page to AI uses English across the extension, website, and product materials. The [product requirements](PRODUCT.md) describe the workflow and language standard. The landing page is at `/`, and its displayed version and ZIP come from `extension/manifest.json`. See the [release candidate and staging guide](docs/landing-preview.md).

## Capture and prepare

- Click the Page to AI icon and choose **Full Page** or **Visible Area**. Visible Area captures the current viewport at its scroll position. Alt+Shift+Y captures the full page directly.
- Full Page capture shows a static progress screen. The percentage follows the amount captured, and the editor opens once the screenshot is saved and the webpage is restored.
- Full Page rechecks for floating chat and support widgets, cookie banners, promotions, sticky calls to action, and floating buttons before each frame. It keeps sticky navigation and footers in their natural positions, then restores the page's styles and scroll position. Visible Area captures the page as shown.
- In **Crop**, drag to select a rectangle, resize it from any corner or edge midpoint, or move it by dragging inside. **Apply** uses the selected source pixels in all exports. **Reset crop** restores the original when the image has no applied redactions. [Crop details](docs/crop.md)
- **Redact** replaces selected areas with opaque black pixels in the working image. Restoring the original requires confirmation, including after a reload. [Redaction details](docs/redact.md)
- **Zoom & Fit** changes the preview scale from 10% to 400% and stays available while editing. All exports use the current image at its available resolution. [Zoom details](docs/zoom.md)
- Use **Copy** to paste the current image into an app that accepts images, or download a PNG, a single-page PDF, or a multi-page A4 PDF. [PDF details](docs/pdf.md)
- Under **Open in AI**, choose ChatGPT, Claude, Gemini, Grok, or Perplexity. The extension copies the current PNG with all applied edits, then opens the service in a new tab. You paste the image yourself. If copying fails, the service stays closed and you can download the PNG instead.

## Install or update

1. Download and extract the ZIP.
2. Open `chrome://extensions` in desktop Chrome and enable Developer mode.
3. Choose **Load unpacked** and select the extracted `page-to-pdf` folder.

For an unpacked update, replace the entire contents of the existing installation folder with the extracted files, then select **Reload** in Chrome. Keep the folder path so Chrome retains the extension ID and saved screenshots. After a move from 1.0.34, Chrome may require reassigning Alt+Shift+Y to **Capture the full page** in `chrome://extensions/shortcuts`.

## Privacy

The extension processes screenshots locally and keeps up to five successful captures in Chrome. **Delete** removes the saved capture. Clipboard copies and downloaded files stay under your control. [Privacy policy draft](docs/privacy-policy-draft.md)

## Development workflow

Run typecheck and Chrome development tests before committing changes. Advance `staging` to the verified revision. GitHub Actions repeats the checks and verifies the website and ZIP from the same commit. A successful Vercel build updates the protected Preview. Report the URL, version, commit SHA, and results. Prior successful deployments are available for rollback. [Staging setup and rollback](docs/development-staging.md)
