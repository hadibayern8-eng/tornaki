# Tornaki brand assets

**Status:** Approved by the project owner on December 13, 2026 ([owner decision 17](../delivery/status.md#owner-decisions--december-13-2026)). The artwork is imported here. **Integrated on December 16, 2026 under [owner decision 34](../delivery/status.md#owner-decisions--december-16-2026)** on the existing website, dashboard, platform console and mobile header, with the website icons and the native launcher icon configuration ([where the logo is used](#where-the-logo-is-used)). Emails, social accounts and store listings do not use it: those assets stay archived for their own authorizations. Integration establishes no trademark or licensing right ([outstanding qualification](#outstanding-qualification)).

How to use the logo is in [guidelines.md](guidelines.md). Colors stay in [colors.md](../ux/colors.md). This README covers where the files are and which one to pick.

## Origin

| Item | Value |
|---|---|
| Identity | **Logo A, "The Return"** |
| Designer | Astra |
| Original archive | `Tornaki-Logo-A.zip` (5,497,334 bytes), top-level folder `Tornaki-A`. It is kept outside Git (`*.zip` is ignored) and is not committed. |
| Contents | 296 files: 62 SVG, 231 PNG, 1 ICO, 1 PDF, 1 CSV (6,120,682 bytes uncompressed) |
| Astra's documentation | [00-Start-here.pdf](00-Start-here.pdf), the two-page brand guide, and [Asset-index.csv](Asset-index.csv), which lists every export with its pixel size or SVG canvas and its background. Both are unchanged. The CSV keeps Astra's original folder names. |
| Repository manifest | [asset-manifest.csv](asset-manifest.csv): one row per original file, with its archive path, repository location, format, dimensions, size, SHA-256, usage, designation, any extra production copy and identical files elsewhere in the archive |

Every file was copied byte for byte. Nothing was re-encoded, recolored, resized or rebuilt. `Asset-index.csv` has CRLF line endings, so `.gitattributes` marks that one file `-text`. Without it, the repository's `eol=lf` rule would rewrite the file. The owner approved keeping this exception, and the matching one for the final mobile design package, as owner decision 21 (December 14, 2026). For every committed file, the Git blob equals its raw bytes.

## Where the files are

| Location | What it holds | Designation |
|---|---|---|
| [masters/](masters/) `compact/`, `horizontal/`, `stacked/`, `symbol/`, `wordmark/` | Archive folder `01-Masters`. Every lockup in five treatments (primary, reverse, plum, black, white). Each comes as an SVG and three PNG sizes. | **The SVGs are the canonical artwork.** The PNGs are archive exports. |
| [exports/mobile/](exports/mobile/) | Archive folder `02-Mobile`: `Android/Adaptive/`, Android legacy icons, the Google Play icon, `iOS/`, `In-app/` and the rounded previews | Archive |
| [exports/dashboard/](exports/dashboard/) | Archive folder `03-Dashboard`: compact, symbol and wordmark in primary and reverse, as SVGs and small PNGs | Archive |
| [exports/landing/](exports/landing/) | Archive folder `04-Landing`: horizontal, stacked and wordmark lockups, plus `Web-icons/` (favicons, Apple touch icon, PWA and maskable icons) | Archive |
| [store-assets/apple/](store-assets/apple/) | `icon-1024.png`, from `02-Mobile/iOS/app-icon-1024x1024.png` | Store |
| [store-assets/google-play/](store-assets/google-play/) | `icon-512.png`, from `02-Mobile/Android/play-store-512x512.png` | Store |
| [email/](email/) | Archive folder `05-Email`: `Backgrounds/` (cream and plum, opaque) and `Transparent/` | Archive, reserved for approved email templates |
| [social/](social/) | Archive folder `06-Social`: `Avatars/` (plum and cream) and `Branded-layouts/` (square, story, company, profile, page and wide covers, link previews) | Archive, marketing resources only |
| `apps/mobile/assets/brand/` | Ten selected mobile files (below) | Runtime: the header and launcher icons are in use; the others are prepared, not used |
| `apps/web/public/images/brand/` and `icons/` | Ten logo SVGs and five favicon files (below) | Runtime: in use as listed below; the stacked lockups and the standalone symbol are prepared, not used |

The other launcher sizes, PWA icons, email PNGs and social layouts stay only in this archive.

### Mobile runtime files

The JavaScript bundle holds four of these files: `wordmark-primary.png` at the top of every page before sign-in (decision 71), `header-primary.png` in the headers after it (decision 34), `launch-primary.png` on the first page while the app starts, and `splash-icon.png` as the picture of the welcome page, because no photograph is licensed (decision 70). `apps/mobile/app.json` names `icon.png` and the three adaptive layers for native builds. `header-reverse.png` and `launch-reverse.png` are not used.

| File | Source in `Tornaki-A/` | Size | Notes |
|---|---|---|---|
| `icon.png` | `02-Mobile/iOS/app-icon-1024x1024.png` | 1024 × 1024, opaque RGB | Cream symbol on plum. Square, with no baked-in corner mask. |
| `adaptive-icon-foreground.png` | `02-Mobile/Android/Adaptive/foreground-1024x1024.png` | 1024 × 1024, transparent | Cream symbol and apricot dot. The artwork sits inside about the central 45% (pixels 282 to 741 across). |
| `adaptive-icon-background.png` | `02-Mobile/Android/Adaptive/background-1024x1024.png` | 1024 × 1024, opaque | Solid plum |
| `adaptive-icon-monochrome.png` | `02-Mobile/Android/Adaptive/monochrome-1024x1024.png` | 1024 × 1024, transparent | White single-color mask with the same footprint as the foreground |
| `header-primary.png`, `header-reverse.png` | `02-Mobile/In-app/header-{primary,reverse}-564x122.png` | 564 × 122, transparent | The compact lockup. Primary goes on light surfaces and reverse on plum. |
| `wordmark-primary.png` | `01-Masters/wordmark/tornaki-wordmark-primary-800x189.png` | 800 × 189, transparent | The wordmark alone, as revision 02 draws it. Plum dot |
| `launch-primary.png`, `launch-reverse.png` | `02-Mobile/In-app/launch-{primary,reverse}-1280x936.png` | 1280 × 936, transparent | The stacked lockup, for in-app launch art |
| `splash-icon.png` | `01-Masters/symbol/tornaki-symbol-primary-1024x1024.png` | 1024 × 1024, transparent | The native splash candidate (see below) |

**Native splash candidate.** The primary symbol master was chosen: the standalone symbol only, plum with the apricot dot, to sit on cream as [guidelines.md](guidelines.md#surface-recommendations) recommends. 1024 px is four times a 256 dp splash image at the highest common density. The 2048 px export (74 KB) adds no visible benefit at splash sizes and would double the bundled bytes. It stays in the archive. **One limitation to check at integration:** the symbol nearly fills its canvas (opaque area 94 to 929 across and 46 to 977 down, so about 4.5% padding at the top and bottom). That is fine where the splash image is drawn at a set width on a background color. The Android 12 and later system splash, however, crops the icon to a circle. There the symbol needs an inset, set in the splash configuration or supplied by Astra, or it will be clipped. No new padded file was made, because that would change the artwork without approval.

**Not configured under decision 34.** Expo SDK 58's configuration has no native `splash` key: its `splash` is for web PWAs only, and a native splash needs the `expo-splash-screen` config plugin, which is not installed. Adding it would be a new dependency, and its Android 12 and later image would still need the inset above. So `app.json` sets no splash. A standalone build would show the native template's default splash, not Tornaki's, until a separate assignment adds the plugin and an approved inset. Expo Go always shows its own splash.

### Web runtime files

These sit in `apps/web/public/images/brand/`. The static export copies them to `out/images/brand/`, and pages reference them by same-origin paths ([where the logo is used](#where-the-logo-is-used)).

| File | Source in `Tornaki-A/` |
|---|---|
| `compact-primary.svg`, `compact-reverse.svg`, `symbol-primary.svg`, `symbol-reverse.svg`, `wordmark-primary.svg`, `wordmark-reverse.svg` | `03-Dashboard/` (same names) |
| `horizontal-primary.svg`, `horizontal-reverse.svg`, `stacked-primary.svg`, `stacked-reverse.svg` | `04-Landing/` (same names) |
| `icons/favicon.ico` (16, 32, 48 and 64 px), `icons/favicon.svg`, `icons/favicon-16x16.png`, `icons/favicon-32x32.png`, `icons/apple-touch-icon-180x180.png` | `04-Landing/Web-icons/` |

`04-Landing/wordmark-*.svg` and `03-Dashboard/wordmark-*.svg` are byte-identical, as are the `04-Landing` horizontal and stacked SVGs and their masters. Nothing was overwritten or chosen between differing versions. The landing wordmark PNGs differ from the dashboard ones only in their export sizes. Both sets stay in the archive.

**Favicon activation (done under decision 34).** `BRAND_ICONS` in `apps/web/components/ui/brand.tsx` is the Next.js `icons` metadata of both the locale layout and the root entry layout. Every page links, in this order, `icons/favicon.ico` (16, 32, 48 and 64 px), `icons/favicon.svg`, `icons/favicon-32x32.png`, `icons/favicon-16x16.png` and `icons/apple-touch-icon-180x180.png` as the Apple touch icon. Every link is same-origin. `apps/web/e2e/brand.spec.ts` checks the links on public, sign-in, dashboard and root pages, and that the export serves each file byte for byte. No icon is placed at the site root.

`favicon.svg` has rounded plum corners drawn into its artwork. The PWA and maskable icons need a web manifest. **PWA support is not approved**, so they stay in the archive, and no manifest is linked.

## Where the logo is used

Integrated under owner decision 34 (December 16, 2026). Each placement shows an approved file unchanged, at the artwork's own ratio, never mirrored, at the inline start (left in English, right in Arabic). The surrounding layout mirrors; the artwork does not. Web placements render through `BrandLogo` in `apps/web/components/ui/brand.tsx`, which sets the canvas width and height so no layout shifts. Accessible names come from the catalog: `brand.home` ("Tornaki home", «الصفحة الرئيسية لـ Tornaki») on a logo that is a link's only content, and `brand.name` ("Tornaki", Latin in both languages) otherwise.

| Surface | Background | File | Rendered height | Accessible name |
|---|---|---|---|---|
| Public website header (landing and legal pages) | White | `horizontal-primary.svg` | 40–52 px, with the viewport | `brand.home`, link to `/{locale}/` |
| Public website footer | BrandPressed `#35182F` | `horizontal-reverse.svg` | 40 px | `brand.home`, link to `/{locale}/` |
| Retailer dashboard and platform console header (also registration and invitation, which use the same frame) | White | `compact-primary.svg` | 36 px | `brand.home`, link to `/{locale}/` |
| Web sign-in | Cream | `compact-primary.svg` | 32 px | `brand.name` |
| Root language entry page (`/`) | Cream | `horizontal-primary.svg` | 48 px | "Tornaki" (the page's heading; no language yet) |
| Landing illustrations: the mini app and the stamp card | White, paper | `wordmark-primary.svg` | 20 px | None: inside `aria-hidden` artwork |
| Mobile pages before sign-in (decision 71) | Cream | `wordmark-primary.png` | 27 dp (114 dp wide) | `brand.name` (`accessibilityLabel`) |
| Mobile signed-in screens | Cream | `header-primary.png` | 32 dp (148 dp wide) | `brand.name` (`accessibilityLabel`) |
| Android and iOS launcher (native builds only) | — | `icon.png`; `adaptive-icon-{foreground,background,monochrome}.png` | Platform | — |

Clear space was checked from the visible artwork: `brand.spec.ts` measures the logo's drawn pixels and requires at least one rendered apricot dot to every neighbour and edge, on desktop and narrow screens in both languages.

**Not used, by decision.**
- No collapsed sidebar exists: on narrow screens the dashboard navigation becomes a scrolling strip. So the standalone symbol is not used.
- `compact-reverse.svg` and `header-reverse.png` are not used, because no existing header is plum.
- The plum card behind the landing stamp card no longer carries a mark. Most of it is covered, and the logo is never shown partly hidden.

**Still showing the earlier identity, outside this integration.**
- The AI-generated hero photograph has the old typeset "tornaki." and "t." drawn into the image ([landing design](../landing/design.md#remaining-asset-needs)).
- The round "TORNAKI · LOYALTY" postmark around a typeset "t." (`RoundStamp` in `apps/web/components/landing/motifs.tsx`). It is single-ink, rotated and sets the name in a font. Replacing its "t." with the symbol would compose a lockup Astra did not supply and rotate the artwork. It needs Astra's stamp artwork or an owner decision.
- Plain-text emails (contact-email code, billing notices) name Tornaki in text only. Email logo templates are reserved for approved template work.

## Choosing an asset

1. Read [guidelines.md](guidelines.md) for the treatment, clear space and background.
2. On the web, use the SVGs in `apps/web/public/images/brand/`. On mobile, use the PNGs in `apps/mobile/assets/brand/`, because the app has no SVG renderer and none should be added for the logo.
3. If you need a size or variant that is not in a runtime folder, take it from this archive and copy it unchanged. Find it in [asset-manifest.csv](asset-manifest.csv) and add the new destination there. Never re-export, recolor or redraw it.
4. Never rebuild the wordmark from a font. The lettering is outlined artwork.
5. Give the image an accessible name from the language catalog. Today both catalogs in `packages/i18n` write the name in Latin script, "Tornaki", in Arabic text too. Astra's guide also asks for "Tornaki" as the alt text. Any Arabic-script form of the name needs owner approval. Every SVG has an English `<title>Tornaki</title>` and `aria-label="Tornaki"`. Set the name on the element that embeds the image, for example `alt` on an `<img>`.

## Never bundle into an application

- the whole archive, or any folder of it, into `apps/mobile/assets` or `apps/web/public`
- `exports/mobile/rounded-preview*`, which are previews with a baked-in mask
- Android legacy icons and per-size iOS icons, which are generated by the native build from the 1024 px sources
- PWA and maskable icons, while PWA support is not approved
- email and social files, which are marketing resources, never runtime assets or uploads
- [00-Start-here.pdf](00-Start-here.pdf), [Asset-index.csv](Asset-index.csv) and [asset-manifest.csv](asset-manifest.csv)

## Identical files in the archive

Astra exported some artwork to several folders. Each copy keeps its place in the archive, and the manifest's last column lists its twins. For example, `masters/compact/tornaki-compact-primary.svg`, `exports/mobile/In-app/header-primary.svg` and `exports/dashboard/compact-primary.svg` are the same file. The standalone wordmark's primary and plum treatments are identical, because the wordmark has no apricot element: its period is plum. The runtime folders hold one copy each.

## Outstanding qualification

These items stay pending until observed or confirmed. None is claimed here.

- **Trademark.** No clearance search or registration of the name or the mark, in Lebanon or elsewhere.
- **Licensing and ownership.** No written assignment of copyright in the artwork from Astra is on file. The same holds for Astra's 22 icons, which the app draws since decision 64 and whose package names no licence: the assignment must name them too (owner decision 64A, D11). This is outstanding, not a completed legal check. Astra's package does not name the typeface the wordmark was drawn from. Confirm that outlined lettering derived from that face can be used commercially as a logo.
- **Native rendering.** The icons are configured in `app.json` and Expo's own generators turn them into valid Android and iOS resources ([status](../delivery/status.md#logo-a-integration--december-16-2026)). No standalone build was made, though, because the app runs only in Expo Go. Launcher rendering, the adaptive icon under each launcher mask, the themed (monochrome) icon and any native splash have not been observed on a simulator, emulator or device. The native splash is not configured.
- **Store qualification.** The image sizes match the App Store (1024 × 1024, opaque) and Google Play (512 × 512) icon sizes. That alone is not store compliance. No store listing exists, and Tornaki is not on either store.
- **Browser rendering.** The logo SVGs and favicons render in Chromium, on desktop and in narrow Pixel 7 emulation, in both languages. Safari, Firefox, the browser tab icon on real devices and the Apple touch icon on an iOS home screen are unobserved.
- **Mobile in-app rendering.** The header PNG is observed in Expo Go on the Android emulator (start, persona list and signed-in cashier, English and Arabic). On the iOS Simulator it is observed on the backend-free start screen in English and Arabic ([run 49754412244](https://github.com/hadibayern8-eng/tornaki/actions/runs/49754412244)); signed-in iOS states are unobserved. It is not observed on physical devices or with TalkBack or VoiceOver.
