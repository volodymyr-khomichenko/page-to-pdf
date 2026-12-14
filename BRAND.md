# Page to AI — brand

The approved product name is **Page to AI — Full Page Screenshot & PDF**. Use **Page to AI** as the short name in the interface and **From webpage to AI in seconds.** as the tagline.

Design concept **A — Page + AI** uses a white browser page and a four-point AI sparkle on a rounded blue tile. The interface shares Breaklock’s restrained palette and typography. [Final brand guidelines](docs/brand-guidelines.md)

Positioning: **From webpage to AI in seconds.** Present the tool as a fast, local way to capture a readable page and hand it off to the AI assistant the user chooses. See [PRODUCT.md](PRODUCT.md) for the approved scope. The extension identity, repository, and production URL stay in place. Publish the approved name after the release gate.

## Do not change the approved graphics

The files below were approved as-is. Do not redraw, regenerate, recolor, or restyle them without explicit approval. If a new size is required, ask first.

## Color

| Role | Token | Hex |
|---|---|---|
| Accent | `--color-stamp` / `--stamp` | `#2449D8` |
| Background and cards | `--color-paper`, `--color-card` | `#FFFFFF` |
| Primary text | `--color-ink` / `--ink` | `#111827` |
| Secondary text | `--color-muted` / `--muted` | `#526071` |
| Borders | `--color-line` / `--line` | `#DCE1EA` |
| Text on accent | `--color-stamp-fg` | `#FFFFFF` |

The earlier green `#1F4D3A` and the interim blue `#5B79FF` are retired. Use the accent only for buttons, links, the kicker, and the approved icon. Reserve `#166534` for successful Copy PNG feedback. Use flat fills from this palette and the approved product artwork.

`theme-color` is `#2449D8`.

## Typography

Match khomichenko.com: **Roboto** at 400, 500, and 700, then Arial, then sans-serif.

- The landing and popup use the local Latin Roboto WOFF2 subset.
- The extension result page does not call the network for fonts. It uses `Roboto, Arial, sans-serif` so it still works offline.
- Headings and buttons are 700. Body line-height is about 1.7.
- Buttons are uppercase with slight letter-spacing.

## Shape and UI

- Buttons: 3px corner radius, min-height 44px, uppercase, bold. Primary is a solid accent. Secondary is a white fill with an accent border.
- The result toolbar uses 30px buttons and 16px action icons so the preview can use more of the window. Copy in the PNG group is the only filled accent action. Other exports use outlined buttons, and Privacy and Delete use quiet text controls.
- Open in AI uses a separate group of outlined icon buttons with accessible English service names and monochrome service marks.
- Crop uses an outlined toolbar action. During selection, a thin accent outline and a muted scrim show which pixels will be kept. Four corner handles and four edge handles resize the rectangle. Its interior serves as the move target after a selection is drawn. Apply and Cancel appear only while editing the selection.
- Redact sits beside Crop as an outlined editing action. Redaction areas are opaque black so they match the exported pixels. The result view keeps the note about the local original visible while a redacted image is active.
- Zoom & Fit uses compact outlined controls in the metadata row. The same controls move into the temporary editing bar during Crop and Redact.
- Panels and the result image use a 1px `#DCE1EA` border. No large shadows, no pills (`border-radius: 999px`).
- The landing uses a split hero with the actual result tab, three visual workflow steps, ample page padding, and sections separated by thin borders.
- During capture, a white full-screen notice stays still in the browser top layer (a modal dialog), so page scroll and the moving cursor cannot carry it away. English only, centered: “Screenshot in progress”, then “Do not move the mouse. Do not scroll, click, or switch tabs.”, then the part number and a progress bar. Accent card, white type, 3px radius. It is hidden only for the instant of each shot. Do not change how slices are taken.
- Do not add a “Available in Chrome Web Store” badge, or any store badge, before the listing is actually published.

## Assets

The approved master is `public/brand/page-to-ai.svg`. The 16 px optical drawing preserves the same mark on a pixel-aligned grid. The website, Chrome extension and protected Preview use the corresponding assets from this set.

| Use | Path |
|---|---|
| Toolbar, 16 | `extension/icons/icon16.png` |
| Small icon, 32 | `extension/icons/icon32.png` |
| Extensions page, 48 | `extension/icons/icon48.png` |
| Store and extension, 128 | `extension/icons/icon128.png` |
| Store listing icon | `store-assets/icon-128.png` |
| Store promo, 440×280, no reliance on a redesign | `store-assets/promo-small-440x280.png` |
| Approved dashboard illustration | `public/brand/dashboard-preview.png` |
| Scalable icon, promo, and dashboard | `public/brand/*.svg` |

`extension/manifest.json` points `action.default_icon` and `icons` at `extension/icons/`. The result page uses `icons/icon16.png` for its favicon and metadata. The release landing uses the master SVG. The site serves `/favicon.svg`, `/favicon.ico`, and `/brand/icon32.png`.

The release landing uses a 1,200 × 630 English share card built from the approved icon and actual extension screenshots. Preview images live in `src/assets/page-to-ai/`. `public/og.png` is the English fallback.

## Product rules that stay with the brand

- The extension manifest and English message catalog use `Page to AI — Full Page Screenshot & PDF`.
- This is a visual capture of a page the person already has open. It is not a data export, not a login bypass, and not a built-in chat with an AI.
- Permissions stay `debugger` and `activeTab`. `debugger` is required to scroll and stitch the page; there is no fallback without it. `activeTab` applies only to the tab where the icon was clicked, and only for that gesture. There is no `alarms` permission and no host permission.
- Do not publish to the Chrome Web Store from a design change.
