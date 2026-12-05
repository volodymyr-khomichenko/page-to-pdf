# PDF export development notes

Both PDF buttons export the current working image from the result tab. One page keeps the complete image on a single PDF page. A4 keeps a consistent scale across standard portrait sheets. Crop changes the source dimensions. Redact replaces selected pixels before export. Zoom and Fit affect only the display.

## Previous quality loss

Both modes encoded image data as JPEG at quality 0.92. Even without a resize, JPEG could change fine edges and colored pixels. One page also fit all source pixels into one canvas limited to 8,192 pixels on either side and eight million pixels total. It embedded the scaled-down image, which reduced character detail in long or dense captures. A4 used a separate limit of 16,384 pixels on either side and 32 million pixels per slice, so it usually retained dimensions while still changing colors through JPEG.

The 14,400-point single-page height limit is separate from canvas limits. Shrinking the physical PDF page to fit that limit does not require resizing the image inside it. The available source resolution still depends on capture. Chrome can require capture itself to resize when either side exceeds 32,767 pixels.

## Encoding and limits

- The PDF encoder draws native source coordinates into one opaque canvas at a time. Each tile contains at most two million pixels and has no side longer than 8,192 pixels. The canvas is released once read, and row filtering feeds a built-in deflate stream in blocks. Transparent source pixels are composited on white, as in the prior exports.
- The PDF writer creates catalog, page, drawing, and raster image objects from the working image. Applied redactions remain exact black because their exports use only lossless RGB tiles. Export locks and the confirmation required to restore the stored original continue to apply.
- When ordinary lossless rasters exceed 64 MiB of compressed data, the exporter makes a second pass with quality 0.95 JPEG at the same resolution and explains the fallback in the result tab. If the JPEG pass also exceeds the budget, or a redacted image exceeds the lossless budget, the exporter offers Crop or PNG as a fallback. An encoding failure preserves the working image. The cap applies to raster data before PDF headers.
- One page fits the image within 14,400 points in height and 595.28 points in width. It pads a page edge to at least three points in extreme aspect ratios for reader compatibility. The placed raster keeps its aspect ratio.
- A4 uses 595.28 × 841.89 point sheets. Every page draws consecutive whole source rows at the same scale. The last slice starts at the top. An extreme narrow image is centered at a smaller physical width if required to keep the document within 1,024 pages.
- A4 keeps deterministic breaks. Searching for white rows near a break can miss continuous table rows, grid lines, and shaded backgrounds. PDF pages can split a table row or another visual feature. Reading at the limit still depends on how far a viewer lets the user zoom into a large sheet.

## Development verification

`scripts/pdf-comparison.mjs` exports the same deterministic Chrome screenshots through the baseline and development builds. It records each PDF’s byte count, page count, embedded raster dimensions, total raster pixels, and median time of three clicks to an available PDF blob. The screenshots cover small text, dense tables, a financial dashboard with fine chart lines, HiDPI, a 24,000-pixel ledger, and a narrow capture. The long fixture is captured in viewport bands and checked for ledger text at the end.

`scripts/verify-pdf-samples.py` uses Poppler and Pillow to read the page boxes and independently decode the updated images, reconstruct them in order, and compare every pixel with the working PNG. It also saves before-and-after rendered dashboard details at the same DPI. The browser regressions compare cropped and redacted PNGs with both PDF variants, compare files across preview zoom and across originals whose concealed pixels differ, and inject an allocation failure. Chrome instrumentation recorded a largest temporary canvas of 1,998,848 pixels and verified that each canvas was released. The decoded preview and compressed tile blobs also use browser memory. The canvas figure covers one working buffer.

The measurements cover local raster fidelity and export performance.

### Measured comparison

Chrome 158.0.8127.107 on the development host. MB uses decimal units. Timing is the median of three exports to a ready PDF blob. Browser download and reader rendering are outside the timing.

| Fixture and export | Embedded megapixels before → after | MB before → after | ms before → after |
| --- | ---: | ---: | ---: |
| HiDPI dashboard, One page | 8.00 → 9.59 | 1.110 → 1.067 | 152 → 370 |
| HiDPI dashboard, A4 | 9.59 → 9.59 | 1.293 → 1.068 | 118 → 348 |
| 24,000-pixel ledger, One page | 3.52 → 30.29 | 1.046 → 5.566 | 76 → 1,120 |
| 24,000-pixel ledger, A4 | 30.29 → 30.29 | 6.836 → 5.574 | 421 → 1,066 |
| Short narrow capture, One page | 0.058 → 0.058 | 0.017 → 0.015 | 15 → 19 |
| Short narrow capture, A4 | 0.058 → 0.058 | 0.017 → 0.015 | 17 → 18 |

Poppler independently extracted all 30.29 million pixels in order and decoded them exactly in both ledger PDFs. The A4 output has the same 14 pages as the baseline. A near-white row scan across the central 88% of the capture width found zero candidates within 2% of the planned breaks in the ledger and dashboard. Chrome's built-in PDF viewer rendered both updated PDF formats for dashboard, ledger, and redacted fixtures.
