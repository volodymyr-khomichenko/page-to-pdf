# Page to PDF — brand

Visual identity for **Page to PDF — Full Page Screenshot**. **Page to AI — Full Page Screenshot** is the proposed name shown only in the development landing preview. The Product Owner must approve the final name before the public extension branding changes.

Design concept: **Full Page**. Corporate, minimal, professional. Same system as Breaklock and the type on [khomichenko.com](https://khomichenko.com/): white canvas, one blue accent, Roboto, 3px corners, no decoration that is not the product.

Positioning: **From webpage to AI in seconds.** Present the tool as a fast, local way to capture a readable page and hand it off to the AI assistant the user chooses. See [PRODUCT.md](PRODUCT.md) for the approved scope. Public naming, identity, repository, and URLs stay in place pending Product Owner approval.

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

The earlier green `#1F4D3A` and the interim blue `#5B79FF` are retired. Use the accent only for buttons, links, the kicker, and the approved icon. No gradients, no extra brand colors, no third-party logos.

`theme-color` is `#2449D8`.

## Typography

Match khomichenko.com: **Roboto** at 400, 500, and 700, then Arial, then sans-serif.

- The public landing loads Roboto from Google Fonts. The development preview uses local Latin and Cyrillic Roboto WOFF2 subsets so the preview can render offline.
- The extension result page does not call the network for fonts. It uses `Roboto, Arial, sans-serif` so it still works offline.
- Headings and buttons are 700. Body line-height is about 1.7.
- Buttons are uppercase with slight letter-spacing.

## Shape and UI

- Buttons: 3px corner radius, min-height 44px, uppercase, bold. Primary is a solid accent. Secondary is a white fill with an accent border.
- The result toolbar uses 30px buttons and 16px action icons so the preview can use more of the window. Copy in the PNG group is the only filled accent action. Other exports use outlined buttons, and Privacy and Delete use quiet text controls.
- Crop uses an outlined toolbar action. During selection, a thin accent outline and a muted scrim show which pixels will be kept. Apply and Cancel appear only while editing the selection.
- Redact sits beside Crop as an outlined editing action. Redaction areas are opaque black so they match the exported pixels. The result view keeps the note about the local original visible while a redacted image is active.
- Zoom & Fit uses compact outlined controls in the metadata row. The same controls move into the temporary editing bar during Crop and Redact.
- Panels and the result image use a 1px `#DCE1EA` border. No large shadows, no pills (`border-radius: 999px`).
- The development landing uses a split hero with the actual result tab, three visual workflow steps, ample page padding, and sections separated by thin borders.
- During capture, a white full-screen notice stays still in the browser top layer (a modal dialog), so page scroll and the moving cursor cannot carry it away. English only, centered: “Screenshot in progress”, then “Do not move the mouse. Do not scroll, click, or switch tabs.”, then the part number and a progress bar. Accent card, white type, 3px radius. It is hidden only for the instant of each shot. Do not change how slices are taken.
- Do not add a “Available in Chrome Web Store” badge, or any store badge, before the listing is actually published.

## Assets

Approved originals also live together at `public/brand/` so the site and later promo work can use them.

| Use | Path |
|---|---|
| Toolbar, 16 | `extension/icons/icon16.png` |
| Small icon, 32 | `extension/icons/icon32.png` |
| Extensions page, 48 | `extension/icons/icon48.png` |
| Store and extension, 128 | `extension/icons/icon128.png` |
| Store listing icon | `store-assets/icon-128.png` |
| Store promo, 440×280, no reliance on a redesign | `store-assets/promo-small-440x280.png` |
| Existing public landing illustration | `public/brand/dashboard-preview.png` |
| Scalable icon, promo, and dashboard | `public/brand/*.svg` |

`extension/manifest.json` points `action.default_icon` and `icons` at `extension/icons/`. The result page shows `icons/icon32.png`. The landing illustration is `/brand/dashboard-preview.png`. The site icon is `/brand/icon32.png` and `/brand/icon32.svg`.

`public/og.png` stays with the existing public site. The development landing uses separate 1,200 × 630 English and Ukrainian share cards built from the approved icon and actual extension screenshots. Preview images live in `src/assets/page-to-ai/`.

## Product rules that stay with the brand

- The extension manifest name stays exactly `Page to PDF — Full Page Screenshot` pending Product Owner approval.
- This is a visual capture of a page the person already has open. It is not a data export, not a login bypass, and not a built-in chat with an AI.
- Permissions stay `debugger` and `activeTab`. `debugger` is required to scroll and stitch the page; there is no fallback without it. `activeTab` applies only to the tab where the icon was clicked, and only for that gesture. There is no `alarms` permission and no host permission.
- Do not publish to the Chrome Web Store from a design change.
