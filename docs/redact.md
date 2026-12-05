# Redact in the result tab

Choose **Redact** beside **Crop** and drag over each area to conceal. Each completed drag adds a black rectangle. **Undo last** removes the newest unapplied area. **Cancel** or Escape discards the current selection and keeps the last applied preview. For keyboard input, press Enter on the selection surface, resize with the arrow keys on a focused corner handle (Shift moves 100 pixels), then press Enter on the handle to add the rectangle. On long images, scroll during a drag.

## Export behavior

- **Apply** creates a new PNG from the current preview. The renderer draws at 1:1 in bounded bands and replaces the selected pixels with opaque black before sending RGBA rows to the PNG encoder. The result contains only PNG image data, and the display overlays are removed.
- Copy and PNG download use the flattened PNG. The existing PDF writer embeds one JPEG of the flattened preview for single-page PDF and one raster slice per A4 page. It does not receive the original capture or the selection rectangles. Existing PDF scaling and JPEG compression still apply.
- All export actions are disabled throughout editing and encoding. A processing failure keeps the last applied image and draft rectangles. Exports remain disabled until the user successfully applies the draft or explicitly cancels. Redacted downloads are named with a `-redacted` suffix.
- Cropping after redacting reads the flattened pixels, so it cannot bring the hidden pixels back. Redacting after cropping works on the cropped image.

## Restoring and storage

The original remains in local IndexedDB. The working image lasts for the tab session. After applying redactions, **Restore original** replaces **Reset crop**. It requires confirmation and warns when previously concealed information becomes visible again. A tab-local marker survives reload and keeps the original preview and exports hidden until the user confirms. The marker contains no image or rectangle data. A separate tab opened directly to the stored capture may start a new session with the original. Delete removes the stored capture; previously downloaded copies and clipboard content are separate.

## Development verification

The browser regression in `scripts/result-toolbar.test.mjs` changes the original bytes inside the masked rectangles and compares both variants' complete PNG and PDF files and clipboard pixels. It also compares every PNG pixel with an independently flattened reference, examines the PDF image streams, and verifies error recovery and the reload guard. A long fixture crosses the encoder's eight-million-pixel working-canvas boundary. Chrome still needs memory for the decoded preview and compressed output.
