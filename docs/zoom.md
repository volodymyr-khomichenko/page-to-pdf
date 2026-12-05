# Zoom & Fit in the result tab

**Fit** is the default. It uses the available width between the preview margins, including when the result window is resized. **100%** displays each source pixel as one CSS pixel. Chrome's own page zoom and device pixel ratio still determine how many physical screen pixels that takes. The metadata row shows the source image dimensions and the current preview percentage separately.

- **−** and **+** step through 10%–400%. Fit can leave that range for unusually small or wide images. The percentage reflects the rendered width, rounded to two decimal places.
- The preview can scroll horizontally and vertically. Changing scale keeps the source point near the center of the visible area when the scroll bounds permit it. At the top of the screenshot the top stays anchored.
- Crop and Redact use the same zoom controls in their temporary editing bar. Selection edges stay in source pixels and render as percentages of the same frame as the displayed image. Horizontal and vertical scrolling during a drag use its current screen bounds. After Apply, the view keeps the chosen mode and maps the viewed point to the new image where possible.
- Zoom changes the preview's CSS width. It does not generate a new image, redraw a canvas, read the stored original, or change the working blob. Existing export locks, redaction flattening, restore confirmation, and the reload guard still apply.
- View settings are local to the result tab and reset to Fit on reload. Near image edges the browser clamps scrolling so the same point may no longer be centered.

The Chrome development suite checks Fit, fixed zoom, resizing, pan, selection stability, the reload guard, and identical clipboard and file output before and after zooming.
