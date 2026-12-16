# Tornaki brand guidelines · Logo A, "The Return"

**Status:** Approved by the owner on December 13, 2026 ([owner decision 17](../delivery/status.md#owner-decisions--december-13-2026)). Integrated on the existing web and mobile surfaces on December 16, 2026 (owner decision 34): see [where the logo is used](README.md#where-the-logo-is-used).

**Sources.** Rules marked *(Astra)* come from Astra's guide, [00-Start-here.pdf](00-Start-here.pdf), or from the delivered files themselves. Rules marked *(Owner)* come from the owner's approval of December 13, 2026. Items marked **Engineering recommendation** are not design measurements from Astra. They may change when Astra or the owner sets a rule. Astra's guide gives no numeric clear-space ratio or general minimum size, and none is invented here.

## Logo anatomy

- **Symbol** *(Astra)*. A heavy lowercase "t" whose stem sweeps down and around into an open curve. An apricot dot sits where the curve ends, so the stroke "returns" to it. The symbol is a single canvas of 232 × 232 units.
- **Wordmark** *(Astra)*. Lowercase serif "tornaki." with its final period. All lettering is outlined paths, not live text. The canvas is 608 × 144.
- **Lockups** *(Astra)*. Each lockup and treatment is supplied as artwork. Never compose a lockup yourself.

  | Lockup | Arrangement | SVG canvas | Astra's use |
  |---|---|---|---|
  | Horizontal | Large symbol beside the wordmark | 840 × 232 | "Start with the horizontal SVG", for full headers |
  | Compact | Smaller symbol beside the wordmark, for a lower height | 752 × 162 | Narrow headers; the dashboard header |
  | Stacked | Symbol above the wordmark | 640 × 468 | Tall spaces |
  | Symbol | Symbol alone | 232 × 232 | Collapsed sidebar at 32–40 px, app icons |
  | Wordmark | Wordmark alone | 608 × 144 | Tighter layouts |

## Treatments and color

Each SVG uses only these approved palette values ([colors.md](../ux/colors.md)):

| Treatment | Colors in the artwork | Use *(Astra)* |
|---|---|---|
| Primary | Plum `#492341`; apricot `#FFAB78` dot | Light backgrounds |
| Reverse | Cream `#FFF8F1`; apricot `#FFAB78` dot | Plum backgrounds |
| Plum | Plum only | Single-color plum on light backgrounds |
| Black | Black `#000000` only | Single-color, monochrome reproduction |
| White | White `#FFFFFF` only | Single-color on dark or photographic backgrounds with enough contrast |

The standalone wordmark has no apricot element. Its primary and plum files are identical, and its reverse is cream only.

[colors.md](../ux/colors.md) stays the only color authority, and `packages/tokens` is unchanged. Raster exports contain anti-aliasing shades, such as `#FEAA78`, along edges. Those are rendering pixels, not colors: never sample a color from a PNG.

## Clear space

*(Astra)* Allow **at least one apricot dot** of clear space around the logo. That is the diameter of the apricot dot in the lockup as rendered: at least that distance between the artwork and any other element or edge.

**Engineering recommendation.** The SVG canvases already include a small margin around the artwork. Measure clear space from the visible artwork, not from the canvas edge. The single-color treatments have no apricot dot, so use the dot's size from the matching primary file.

## Minimum size

*(Astra)* Astra's guide sets these sizes:

- the symbol at **32–40 px** for a collapsed dashboard sidebar
- an email signature: the 360 px transparent PNG shown **180 px wide**
- dark-mode email: the cream-backed 480 × 160 PNG shown at **240 × 80**

Astra gives **no general minimum size** for the lockups.

**Engineering recommendation (pending Astra's confirmation).** Below about 24 px tall, prefer the symbol to a lockup with the wordmark. This rests on the smallest exports supplied: the dashboard symbol at 24 × 24 px, and the compact and header lockups at 188 × 40 px. Check legibility at the size you use.

## Backgrounds

- *(Astra)* Primary goes on light backgrounds: Cream `#FFF8F1` or White. Reverse goes on plum.
- *(Astra)* The email `Backgrounds/` PNGs are cream- or plum-backed for email clients that force dark mode. The `Transparent/` PNGs are for light signatures.
- **Engineering recommendation.** Over photography, use the logo only on an opaque cream, white or plum panel, as [colors.md](../ux/colors.md) requires for text over images.

## Prohibited transformations

*(Astra and Owner)*

- Don't recolor the artwork, swap or remove the apricot dot, or add gradients, shadows or outlines.
- Don't stretch, squash, skew, rotate or **mirror** the artwork. Don't change its proportions, path geometry, spacing or letterforms.
- Don't remove the final period. Astra: "Keep the final period and original proportions."
- Don't retype the wordmark in a font, and don't rasterize an SVG where the SVG can be used.
- Don't rearrange the symbol and wordmark into a lockup Astra did not supply.
- Don't apply your own platform masks or corner rounding to the launcher artwork.

## English and Arabic

*(Owner; Astra for the symbol)*

- Both languages use the same artwork. The wordmark stays in its Latin letterforms.
- **Never mirror the logo in right-to-left layouts.** Astra: "Keep the symbol upright in Arabic."
- Mirror the layout around the logo instead. With logical properties, the logo sits at the inline start: the left in English and the right in Arabic. The artwork itself is unchanged.
- Take the accessible name from the language catalog. The Arabic catalog currently writes "Tornaki" in Latin script. An Arabic-script form needs owner approval.
- Typography is unchanged by this approval. The public site keeps its fonts ([0012](../decisions/0012-web-typography-and-spacing-tokens.md)). The dashboard and mobile app keep their system stacks until a separate decision.

## Surface recommendations

*(Owner, December 13, 2026)* These are the approved directions. The State column records their integration under owner decision 34 (December 16, 2026); details are in [where the logo is used](README.md#where-the-logo-is-used).

| Surface | Preferred variant | Prepared file | State |
|---|---|---|---|
| Public website header | Horizontal primary | `apps/web/public/images/brand/horizontal-primary.svg` | Integrated |
| Website footer | Horizontal reverse | `apps/web/public/images/brand/horizontal-reverse.svg` | Integrated |
| Retailer dashboard | Compact primary | `apps/web/public/images/brand/compact-primary.svg` | Integrated |
| Platform administration | Compact primary | `apps/web/public/images/brand/compact-primary.svg` | Integrated |
| Compact navigation | Standalone symbol | `apps/web/public/images/brand/symbol-primary.svg` (Astra: 32–40 px) | Not used: no collapsed sidebar exists |
| Customer mobile app | Compact primary | `apps/mobile/assets/brand/header-primary.png` | Integrated in the shared sign-in screen; customer screens do not exist yet |
| Cashier mobile app | Compact primary | `apps/mobile/assets/brand/header-primary.png` | Integrated (signed-in cashier screen) |
| App launcher | The platform launcher artwork | `apps/mobile/assets/brand/icon.png`; `adaptive-icon-{foreground,background,monochrome}.png` | Configured in `app.json`; not observed in a standalone build |
| Native splash | Standalone primary symbol on cream | `apps/mobile/assets/brand/splash-icon.png` on Canvas `#FFF8F1` | Not configured: needs `expo-splash-screen` and the Android inset |
| Email headers | Horizontal primary | [email/Transparent/](email/Transparent/) `horizontal-primary-*.png` | Reserved for approved template work |
| Social avatar | Plum avatar | [social/Avatars/](social/Avatars/) `avatar-plum-*.png` | Archived; not uploaded |
| Printed materials | Primary or a monochrome treatment | [masters/](masters/) SVGs | Archived |

On the dark dashboard header and on plum surfaces, use the reverse files *(Astra)*.

## Native app icons

*(Astra)* Use the opaque 1024 px iOS icon and the 512 px Google Play artwork. The rounded files are previews only. For adaptive icons, keep the foreground and background layers the same size. The white monochrome layer is the single-color mask for themed icons.

- `icon.png` is square and opaque, with no rounding. iOS applies its own mask.
- On Android, the foreground (cream symbol, apricot dot) and the plum background stay separate layers, both at 1024 × 1024. The foreground artwork stays inside about the central 45% of the canvas.
- **Splash.** The prepared `splash-icon.png` nearly fills its canvas. The Android 12 and later system splash crops its icon to a circle, so it needs an inset there (see the [README](README.md#mobile-runtime-files)).
- `app.json` configures `icon.png` and the three adaptive layers (decision 34), and Expo's generators produce valid resources from them. Nothing here is observed on a device or in a launcher yet, because no standalone build exists.

## Web favicon

*(Astra)* `Web-icons` holds:

- the multi-size favicon: an ICO with 16, 32, 48 and 64 px images, an SVG, and PNGs
- the 180 px Apple touch icon
- separate regular and maskable PWA icons

The ICO, SVG, 16 and 32 px PNGs and the Apple touch icon are in `apps/web/public/images/brand/icons/`, **activated** in the site's metadata under decision 34 ([README](README.md#web-runtime-files)). PWA icons stay in the archive, because a web manifest and PWA behavior are not approved.

## Email and marketing

*(Astra)*

- For a light signature, use the 360 px transparent PNG shown 180 px wide.
- For unpredictable dark mode, use the cream-backed 480 × 160 PNG shown at 240 × 80.
- Use "Tornaki" as the alt text.
- For social media, use a square avatar for circular profile crops, `link-preview` for shared pages, `square` for posts and `story` for portrait layouts. Covers come in wide, company, profile and page sizes.
- Check the platform crop on mobile and desktop before publishing.

Email assets are reserved for approved template work. Today's authentication, billing and notification emails are unchanged. No asset is uploaded to any host or social account.

## Accessibility

- Every logo image needs an accessible name. Use "Tornaki" from the catalog, set on the embedding element (`alt`, `aria-label` or `accessibilityLabel`).
- If visible text next to the logo already says "Tornaki", hide the logo from assistive technology (`alt=""` or `aria-hidden`) so the name is not read twice.
- A logo that links to the home page takes the link's purpose as its name, for example "Tornaki home", localized.
- **Engineering recommendation.** Against their intended backgrounds, the main colors have strong contrast:
  - Plum on Cream: 12.47:1
  - Cream on Plum: the same pair, 12.47:1
  - Plum on White: 13.12:1
  - Apricot on Plum (the dot): 7.09:1

  These are WCAG 2 ratios calculated from the hex values, not measured on screens.
- Never put essential information into logo artwork.

## Canonical source files

The canonical artwork is the 25 SVGs in [masters/](masters/): five lockups in five treatments. Every other file is an export of them. The full inventory, with checksums, is in [asset-manifest.csv](asset-manifest.csv).
