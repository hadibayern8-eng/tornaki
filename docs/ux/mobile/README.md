# Mobile design references · Astra Stages A and B

**Status: design exploration, not approved.** This folder archives the mobile concept package that Astra delivered on December 12, 2026. It contains three creative directions for six screens. **The owner has not chosen a direction.** Navigation, mobile typography and the mobile design system are not approved either. Nothing here is a product requirement or an implementation brief, and nothing authorizes phase 04 or any other implementation.

What still holds:

- Business behavior comes from the [business flow](../../product/business-flow.md).
- Screen and state requirements come from [screens](../screens.md).
- Colors come from [colors](../colors.md).
- Interaction patterns come from [UI patterns](../ui-patterns.md).
- The brand identity is [Logo A](../../brand/README.md) (owner decision 17).

Where the concepts differ from the current repository, see [review-notes.md](review-notes.md).

## Origin

| Item | Value |
|---|---|
| Designer | Astra |
| Delivered | `Tornaki-Designs.zip`, 60,015,594 bytes. Its files sit at the archive root, with no top-level folder. The ZIP is kept outside Git (`*.zip` is ignored) and is not committed. |
| Contents | 159 files, 75,285,141 bytes uncompressed: 72 SVG, 72 PNG, 6 WOFF2, 6 TXT (5 font licences and `README.txt`), 1 PDF, 1 HTML, 1 JSON |
| Package date | December 12, 2026 (`README.txt` and the PDF) |
| Repository revision Astra reviewed | `819509308648912cb8018d0312f39af935d7892b` (`main`, December 12, 2026), as pinned in [sources.json](stages-a-b/sources.json) and on page 23 of the PDF |
| Repository revision at import | `14d8a0ebcd09462e4cf99aba84761d2b63ae008a` (the Logo A import). Eight commits separate it from Astra's revision; see [review-notes.md](review-notes.md#source-baseline). |
| Stages completed | **A** (research) and **B** (three directions). No later stage has been delivered. |

Every original file was copied byte for byte. Nothing was re-encoded, resized, cropped, renamed or edited. That includes the earlier "tornaki." wordmark that appears in the concepts and the commit pinned in `sources.json`.

## What is here

```text
docs/ux/mobile/
├── README.md             this file
├── review-notes.md       how the concepts differ from the current repository
├── asset-manifest.csv    one row per original archive file, plus the derived viewer
└── stages-a-b/
    ├── Tornaki-Review.pdf   Astra's 24-page design review (original)
    ├── README.txt           Astra's package notes (original)
    ├── sources.json         the pinned revision, paths and links Astra reviewed (original)
    ├── index.html           Astra's comparison viewer (original, unchanged)
    ├── viewer.html          the repository viewer (derived, see below)
    ├── flat/                72 PNG previews (original)
    └── svg/                 72 editable SVG designs (original)
```

Later stages will go in their own folders beside `stages-a-b/`, so this research stays as Astra delivered it.

| Document | Use |
|---|---|
| [Tornaki-Review.pdf](stages-a-b/Tornaki-Review.pdf) | Astra's review: recommendation (page 2), design rationale (3), the screen plates (4 to 15), research on navigation, server confirmations, earned rights, typography, accessibility and open issues (16 to 21), public guidance (22), repository evidence (23) and visual references (24). Every page is marked "concepts only". |
| [README.txt](stages-a-b/README.txt) | How the package is organized; its font, artwork and rights notes |
| [sources.json](stages-a-b/sources.json) | The documents and images Astra read at the pinned revision, plus the public guidance links |
| [asset-manifest.csv](asset-manifest.csv) | Every original file, with its format, direction, screen, platform, language, dimensions, size, SHA-256, repository location, classification and import status |

## The three directions

As Astra described them. These are descriptions, not choices.

| Direction | Character |
|---|---|
| **A · Retail Editorial** | Editorial typography, warm customer surfaces, prominent loyalty cards, merchant photography and visible stamp progress. Five-position navigation with a central Scan. |
| **B · Native Premium** | Flat list layouts, numeric progress rings, four persistent destinations and a separate Scan action. Prominent active and parked cashier queues. Simpler, native-oriented presentation. |
| **C · Tactile Loyalty** | Perforated ticket details, stamp and seal motifs, tactile reward treatments and more decorative loyalty presentation. A separate Scan action. |

Astra recommends a combination: A's customer visual direction, B's separate Scan action, B's active and parked cashier hierarchy, and C's ticket motif for earned rewards (PDF pages 2 and 21). It also recommends editorial headings with native functional text. **These are recommendations, not decisions.** See [review-notes.md](review-notes.md#navigation-and-creative-direction).

## Screens and variants

Each direction covers the same six screens:

| ID | Screen | Role |
|---|---|---|
| 1 | Home | Customer |
| 2 | Wallet | Customer |
| 3 | Program detail | Customer |
| 4 | Scanner | Customer |
| 5 | Program selection | Cashier |
| 6 | Purchase QR | Cashier |

Each screen comes in four variants: iOS English, iOS Arabic, Android English and Android Arabic. Arabic variants are laid out right to left. That gives 3 directions × 6 screens × 2 platforms × 2 languages = **72 designs**, each as a PNG and an SVG with the same name.

The file names follow `{direction}-{screen}-{platform}-{language}`, for example `A-1-iOS-en`, `B-5-Android-ar` or `C-6-iOS-en`. The viewers depend on these names and on the flat `flat/` and `svg/` folders, so the files must not be renamed or moved into subfolders.

| Platform | SVG canvas (`viewBox`) | PNG (2× export) |
|---|---|---|
| iOS | 390 × 844 | 780 × 1688 |
| Android | 390 × 866 | 780 × 1732 |

The PDF plates show iOS English and Android Arabic only. The archive and the viewers show all four variants.

**SVGs.** They are editable design documents, not production components. Unlike the Logo A artwork, they keep **live text** (8 to 25 `<text>` elements each), so text shaping depends on the fonts installed where they are opened. Astra notes that native roles are approximated with Liberation Sans, Liberation Mono and Noto Sans Arabic. Icons and decorations are vector paths. **16 SVGs embed an illustrative photograph** and are about 2.9 MB each: every Home screen of direction A (`A-1-*`) and every Scanner screen (`*-4-*`). The other 56 are 6 to 12 KB. Each embeds one PNG. According to Astra (PDF page 18), the coffee photograph and the camera backdrop are crops of the existing project illustration `docs/landing/assets/preview-cashier-qr.png`, so they are not merchant photography. The scanner backdrop is not a camera feed.

## Viewing the concepts

### Repository viewer (`viewer.html`)

[stages-a-b/viewer.html](stages-a-b/viewer.html) is a **repository convenience tool**, derived from Astra's `index.html`. Its only functional change is where it reads its single reference font (Libre Baskerville Bold): the existing `apps/web/public/fonts/` instead of the archive's `fonts/` folder, which was not imported. It also has a notice line that links here. It is a static page with no network requests, external scripts or dependencies. It is not published by the web app.

To open it on Windows:

1. In File Explorer, open `E:\Tornaki\docs\ux\mobile\stages-a-b\`. Use your own clone location if it differs.
2. Double-click `viewer.html`. It opens in your default browser. You can also run `start "" "E:\Tornaki\docs\ux\mobile\stages-a-b\viewer.html"` in Command Prompt, or `Start-Process E:\Tornaki\docs\ux\mobile\stages-a-b\viewer.html` in PowerShell.
3. Choose a screen, a platform and a language. The page shows the A, B and C versions side by side. **Full PNG** opens the preview, and **Editable SVG** downloads the vector file. The footer link opens the PDF review.

It runs from the local files, so no server is needed. Keep the repository folder structure intact: the viewer finds its font four folders up.

### Astra's original viewer (`index.html`)

[stages-a-b/index.html](stages-a-b/index.html) is kept unchanged as delivered. It expects the complete extracted archive, including the `fonts/` folder next to it. Inside the repository it still shows every image and link, but its header font falls back to the system font. To use it as Astra intended, extract the whole `Tornaki-Designs.zip` to a folder outside the repository and open `index.html` there.

Neither viewer is a working Tornaki app or an interactive checkout prototype. Both only switch between static images.

## Fonts

The archive's `fonts/` folder held six WOFF2 web fonts and five OFL licence files. All eleven are byte-identical (SHA-256) to the files already committed in `apps/web/public/fonts/`, so they were **not copied again**. The manifest maps each archive entry to the existing file. Those files and their licence notices are unchanged.

They are the public website's reference fonts ([0012, section 3](../../decisions/0012-web-typography-and-spacing-tokens.md)). They are **not approved mobile font assets**. The mobile app still uses system fonts (0012, section 2). Astra's editorial-heading proposal would need an owner decision, an amendment to 0012 and licensed native TTF or OTF builds. None of that was done.

## Brand

The concepts use the earlier typeset "tornaki." wordmark. The approved identity is **Logo A, "The Return"** (owner decision 17). The originals here stay as delivered, but any future design or implementation must use:

- the canonical artwork in [docs/brand/masters/](../../brand/masters/)
- the prepared files in `apps/mobile/assets/brand/`
- the rules in the [brand guidelines](../../brand/guidelines.md)

The concepts are not a source of logo artwork.

## Illustrative content

All names, shops, amounts and codes are synthetic. The QR shapes in the Scanner and Purchase QR screens are drawn review artwork. They carry no transaction payload. Every Scanner variant is marked "Sample only" ("مثال فقط"), and every Purchase QR variant "Sample · not valid" ("مثال غير صالح للمسح"). Never:

- extract them as assets
- render them as a static checkout code
- use them as scanner test payloads
- grant credit with them

Production codes come from the transaction-specific server contract in [checkout rules](../../product/checkout-rules.md), and the production scanner uses a real camera. The photographs are for Tornaki review only. Any production imagery needs confirmed rights and separate approval. Never use a whole-screen image as an app interface, or treat the fictional customer and merchant data as business records.

## Approval status and what is outstanding

| Item | State |
|---|---|
| Stage A research and Stage B directions | **Received and archived** (this folder). Not approved. |
| Final combined creative direction | Pending owner approval |
| Navigation (four destinations plus Scan, or five positions) | Pending owner approval |
| Mobile typography (system only, editorial headings, or site families) | Pending owner decision. [0012](../../decisions/0012-web-typography-and-spacing-tokens.md) stays in force. |
| Logo A | Approved (decision 17). Integration on each surface still needs its own authorization. |

These deliverables have **not** been produced. Astra lists them as awaiting direction approval (PDF page 21):

- the approved mobile design system and production design tokens
- the complete component library
- the full English and Arabic screen inventory
- complete loading, error, empty, offline and permission states ([screens](../screens.md) requires a state matrix per phase)
- full checkout flow designs: issue, edit, expiry, claim, parking, payment confirmation, void and settlement
- large-text and small-screen adaptations (Astra proposes widths of 320 to 480 points but has not validated them)
- an interactive prototype, if separately authorized
- developer handoff specifications
- native rendering checks on iOS and Android
- App Store and Google Play presentation artwork

The six concept screens are not the whole app.

## Not authorized

Importing this package changes no code, token, translation, schema, rule or configuration. It does not authorize:

- implementing any concept screen or the proposed navigation
- replacing the sign-in screen or the cashier tiles
- adding camera, SVG, navigation or font libraries
- changing `apps/mobile/app.json`, icons or the splash screen
- starting phase 04 or any later phase

A feature that appears in a concept does not move into earlier scope. The phase mapping is in [review-notes.md](review-notes.md#phase-mapping). Each of these steps needs its own owner assignment.
