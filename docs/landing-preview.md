# Page to AI development landing preview

**Page to AI — Full Page Screenshot** is the proposed name for Product Owner review. The Chrome manifest and public landing continue to identify the extension as **Page to PDF — Full Page Screenshot**. The repository and production URLs remain the same.

## Local review

Run `npm run preview:landing` and visit `http://localhost:3000/` for English and `http://localhost:3000/uk` for Ukrainian. The proposal and ZIP endpoint are available from the development server. The production build uses the existing landing routes, share image, and downloads. Both preview pages request exclusion from search indexing. Their canonical links and language alternatives use the existing public URLs. Local social cards default to the preview origin on port 3000. Set `VITE_PAGE_TO_AI_PREVIEW_ORIGIN` to the actual origin when reviewing on another private host.

The result screenshots are from an unpacked build in desktop Chrome, using the synthetic Northstar dashboard fixture. The workflow shows a real capture, Crop selection, and Copy confirmation after redaction. The approved icon is reused as-is. Run `CHROME_PATH=/path/to/chrome node scripts/capture-landing-assets.mjs` to recapture the images and social cards.

## Development ZIP

The preview reads `version_name` from `extension/manifest.json`. Its download endpoint packages the extension from the same directory and derives the filename from the same version. It is available in Vite’s development server only. To create an identical standalone archive and SHA-256 file, run `npm run pack:extension:dev -- <output-directory>`. Packaging uses Python 3 and includes runtime files, icons, localized strings, and the manifest. Extract the ZIP and select the `page-to-pdf` folder with **Load unpacked** in `chrome://extensions`.

The development archive is for manual Chrome installation. A Chrome Web Store submission build is a separate release artifact and requires its own approval.

## Verification

With the preview running, execute `CHROME_PATH=/path/to/chrome node scripts/verify-page-to-ai-preview.mjs <output-directory>`. This checks both languages across six viewport widths, the headings, crawl metadata, keyboard navigation, FAQ, matching download and manifest versions, the unpacked installation, and browser errors. It captures desktop and mobile review images. Run the existing extension suite against the extracted folder to verify capture and export behavior.
