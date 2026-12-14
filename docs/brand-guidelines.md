# Page to AI brand guidelines

**Page to AI — Full Page Screenshot & PDF** is the full product name. Use **Page to AI** in compact spaces and **From webpage to AI in seconds.** as the tagline. Present the workflow as **Capture → Prepare → Share**.

## Language standard

Use English throughout Page to AI, including interfaces, messages, tooltips, documentation, screenshots, and marketing assets. Adding another language requires explicit approval from the Product Owner.

## Concept A — Page + AI

The approved mark is a rounded corporate-blue tile with a white browser page, three header dots, three content lines, and a four-point sparkle at the lower right. The page outline opens next to the sparkle. Preserve the mark’s silhouette, proportions, and negative space. Use the supplied artwork with transparent corners and allow space around it in wordmark layouts.

The 16 px drawing fits the same forms to the pixel grid, with slightly stronger borders and separated header dots. Use that export when the icon renders at 16 px. The Store listing icon centers the 96 px blue tile on a 128 px transparent canvas with 16 px of clear space.

## Color and type

| Role | Value |
| --- | --- |
| Accent and mark | `#2449D8` |
| Copy PNG success | `#166534` |
| Canvas and mark foreground | `#FFFFFF` |
| Text | `#111827` |
| Secondary text | `#526071` |
| Borders | `#DCE1EA` |
| Preview and promo background | `#F4F6FA` |

Use Roboto with Arial and sans-serif fallbacks. Use 400 for body copy, 500 for emphasis, and 700 for product names and primary actions. Keep the blue accent for the mark, primary actions, links, and focus. The interface uses restrained 3 px corners.

The **Open in AI** group uses locally bundled, monochrome service marks at 16 px in 30 px controls. Provide English service names for tooltips and accessible labels. Keep the filled primary action for Copy PNG.

## Asset locations

| Asset | Location |
| --- | --- |
| Master SVG | [`public/brand/page-to-ai.svg`](../public/brand/page-to-ai.svg) |
| Pixel-fitted toolbar SVG | [`public/brand/icon16.svg`](../public/brand/icon16.svg) |
| Chrome PNGs, 16, 32, 48 and 128 px | [`extension/icons/`](../extension/icons/) and [`public/brand/`](../public/brand/) |
| Open in AI service marks | [`extension/icons/ai/`](../extension/icons/ai/). SVGs from [LobeHub Icons](https://github.com/lobehub/lobe-icons/tree/c71762f85b4eb965f369de91a1063cd5cebbd623/packages/static-svg/icons), with the bundled MIT notice. |
| Website favicons | [`public/favicon.svg`](../public/favicon.svg) and [`public/favicon.ico`](../public/favicon.ico) |
| Protected Preview | `public/brand/icon48.png` serves as the wordmark icon and favicon |
| English product screenshots and social card | [`src/assets/page-to-ai/`](../src/assets/page-to-ai/) |
| English social fallback, 1200 × 630 px | [`public/og.png`](../public/og.png) |
| Chrome Web Store icon, small promo, and product screenshot | [`store-assets/`](../store-assets/) |

## Artwork updates

Run `bash scripts/render-brand-icons.sh` with Inkscape and ImageMagick to render the PNG and favicon variants. Run `CHROME_PATH=/path/to/chrome node scripts/capture-landing-assets.mjs` to capture the synthetic dashboard and the actual extension UI in English. It also renders the social cards, the 440 × 280 Store promo, and the 1280 × 800 Store screenshot. The Crop frame shows the full selection instruction and all eight resize handles.

Use the protected Preview to review the matching ZIP and downloaded extension. The assets under `store-assets/` are prepared for review under the existing release QA gate. See [development staging](development-staging.md) and [release handoff](landing-preview.md).
