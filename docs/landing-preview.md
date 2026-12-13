# Page to AI release candidate and staging

The approved identity is **Page to AI — Full Page Screenshot & PDF**. The English landing lives at `/` and the Ukrainian page at `/uk`. Both canonical URLs use `https://page-to-pdf-screenshot.vercel.app/`. Localized social cards use the approved icon and screenshots captured from the candidate in Chrome.

## Review the production build locally

Run `npm run build` and then `npm run preview -- --host 127.0.0.1 --port 3002`. Open `http://127.0.0.1:3002/` or `http://127.0.0.1:3002/uk`. This serves the Vercel production output under `.vercel/output/`. Use the website’s display and download together when reviewing the candidate.

Run `CHROME_PATH=/path/to/chrome node scripts/verify-page-to-ai-build.mjs <output-directory>` against that server. It verifies the production HTML and localized social images, keyboard controls, desktop and mobile layout, download integrity, and unpacked Chrome installation. Set `PAGE_TO_AI_UPGRADE_ZIP` to the previous manual ZIP to verify an update in the same unpacked folder. Use `CHROME_PATH=/path/to/chrome node scripts/capture-landing-assets.mjs` to reproduce the website imagery.

## Installation ZIP

The landing and ZIP builder read the release version from `extension/manifest.json`. The build generates a static `downloads/page-to-ai-<version>.zip` and a byte-identical `page-to-pdf.zip` compatibility URL. ZIP generation runs at build time on Node. The website serves the result as a static asset. The historical files under `public/` retain their bytes in Git.

Run `npm run pack:extension -- <output-directory>` to produce the same manual archive with its SHA-256 file. The extract folder remains `page-to-pdf` so existing unpacked users can replace the files at their original path and reload the same extension in Chrome. This preserves the existing extension ID and its local storage. A separate unpack path can create a different Chrome ID.

The 1.0.35 toolbar action opens the capture selector. Alt+Shift+Y defaults to the separate **Capture the full page** command. If Chrome leaves that command unassigned after updating from 1.0.34, assign Alt+Shift+Y under `chrome://extensions/shortcuts`.

## Release handoff

The Product Studio QA gate governs production promotion, download replacement, and any Chrome Web Store submission. Prepare a separate Store-format archive for formal QA with `npm run pack:extension -- --store artifacts`. After a production build, the repository gate `CHROME_PATH=/path/to/chrome npm run test:release` compares both website archive URLs and the Store archive with the current source, then runs the required browser cases. The formal gate and external policy publication remain release-owner actions.

The landing and result tab reference the existing policy URL. Review the [policy update draft](privacy-policy-draft.md) and retain the existing section anchor for users of previous extension versions.
