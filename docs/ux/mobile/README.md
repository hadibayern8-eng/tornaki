# Mobile design references

This folder holds Astra's mobile design work for Tornaki: the historical **Stage A and B** exploration and the **final design candidate**. Both are design references. Neither is an implementation brief, and nothing here authorizes phase 04 or any other implementation.

What still governs:

- Business behavior comes from the [business flow](../../product/business-flow.md) and its contracts, such as [checkout rules](../../product/checkout-rules.md) and [data and API](../../architecture/data-api.md).
- Screen and state requirements come from [screens](../screens.md).
- Colors and shared tokens come from [colors](../colors.md) and `packages/tokens`.
- Interaction patterns come from [UI patterns](../ui-patterns.md).
- The brand identity is [Logo A](../../brand/README.md).

Where a design differs from these, the repository governs.

## Contents

| Item | Where | State |
|---|---|---|
| Owner decisions 17 to 20 | [Below](#approved-owner-decisions) | Approved and recorded |
| **Corrected candidate: revision 01** (December 14, 2026) | [revisions/01/](revisions/01/README.md) | **Current review entry point.** Claude's technical correction of F-01 to F-11 and the parked-sale gap, as replacement and added files over the unchanged originals. **Accepted** by the owner as the approved implementation design reference (owner decision 27, December 15, 2026) |
| **Revision 02: sign-in and code** (December 28, 2026) | [revisions/02/](revisions/02/source-README.md) | The visual direction of the pages before sign-in, implemented under owner decision 71 ([mapping](../audits/decision-71/design-mapping.md)). The outline of the number field and the list of countries are the owner's decision 71A, not Astra's drawing ([record](../audits/decision-71a/README.md)). It replaces revision 01 for these pages only; their rules did not change. **Implementation not yet accepted** |
| Final design candidate, Astra's original (December 14, 2026) | [final-design/](final-design/) | Received and archived unchanged; corrected by revision 01 |
| Independent technical review of the original candidate | [final-review.md](final-review.md) | Historical; its findings are resolved in the [revision 01 register](revisions/01/finding-resolution.md) |
| Import manifest for the final candidate | [import-manifest.csv](import-manifest.csv) | One row per original file, with checksums |
| Stage A and B exploration (December 12, 2026) | [stages-a-b/](stages-a-b/), [asset-manifest.csv](asset-manifest.csv), [review-notes.md](review-notes.md) | Historical; archived unchanged |

```text
docs/ux/mobile/
├── README.md             this index
├── final-review.md       independent technical review of the final candidate
├── import-manifest.csv   every final-design file: source, destination, size, SHA-256, category
├── final-design/         Astra's final package, unchanged (3,143 files)
├── revisions/01/         revision 01: README, change manifest, finding register, validation report,
│                         assemble.ps1 and files/ (only replaced and added files)
├── revisions/02/         revision 02: sign-in and code pages, artwork and its sources, unchanged
├── review-notes.md       Stage A and B against the repository (historical)
├── asset-manifest.csv    Stage A and B files (historical)
└── stages-a-b/           Stage A and B package, unchanged (historical)
```

## Approved owner decisions

Recorded in [status](../../delivery/status.md#owner-decisions--december-14-2026). They approve directions, not every screen, measurement, legal statement or implementation detail of the final package, which is still under review.

| Decision | What was approved |
|---|---|
| 17 · Logo A, "The Return" | The authoritative Tornaki brand identity ([brand README](../../brand/README.md)) |
| 18 · Hybrid creative direction | **A · Retail Editorial** leads the customer experience. **B · Native Premium** covers the cashier, scanner, forms, transaction states and operational controls. **C · Tactile Loyalty** covers earned rewards, completion badges and selected reward treatments. Roughly 70% A, 20% B and 10% C, as visual emphasis, not a screen or engineering quota. |
| 19 · Customer navigation | Eventually four persistent destinations: Home, Discover, Wallet, Profile. Scan is a separate action. Cashiers have their own role-specific workspace. A destination appears only when its features are implemented and authorized. |
| 20 · Mobile typography | Libre Baskerville Bold for selected English editorial headings and Noto Naskh Arabic Bold for selected Arabic editorial headings; native system typography for functional text; platform monospace for codes and receipt references where appropriate. Mobile only: the website, dashboard and console typography is unchanged. Recorded in [0012, section 4](../../decisions/0012-web-typography-and-spacing-tokens.md); native fonts are **not** integrated yet. |

## Final design candidate

Astra delivered `Tornaki-Mobile-Design-Final.zip` (130,719,708 bytes) on December 14, 2026, prepared against `dbe60a358726b3eb964ae8eef9c8fb09e28ded3d`. It was archived unchanged in [final-design/](final-design/): 3,143 files, 155,909,973 bytes. The ZIP stays outside Git. Every file is in [import-manifest.csv](import-manifest.csv) and in Astra's own [Asset-Manifest.csv](final-design/Asset-Manifest.csv). Integrity and validation results are in the [review](final-review.md#validation-results).

**Status:** with [revision 01](revisions/01/README.md) applied, the approved implementation design reference (owner decisions 27 and 63, D8). Decision 64 approved the proposed measurements as starting values (D14) and the two editorial fonts from their upstream projects (D7 to D9); the package's own font files are not used. Astra's other open decisions stay unapproved. How far the app follows it: [decision 63 audit](../audits/decision-63/README.md). As delivered, every screen reads "Pending owner review". The corrections the [review](final-review.md#conclusion) recommended were made in [revision 01](revisions/01/README.md) instead of by Astra; review the corrected, assembled package rather than these originals.

| Folder | Contents |
|---|---|
| [00-Start-Here](final-design/00-Start-Here/) | [Executive summary PDF](final-design/00-Start-Here/Executive-Summary.pdf) (6 pages), Astra's [README](final-design/00-Start-Here/README.md), [decision record](final-design/00-Start-Here/Approved-Decisions.md), [review checklist](final-design/00-Start-Here/Review-Checklist.md), pinned [sources](final-design/00-Start-Here/sources.json) |
| [01-Design-System](final-design/01-Design-System/) | [Design system PDF](final-design/01-Design-System/Design-System.pdf), [platform rules](final-design/01-Design-System/Platform.md), [component viewer](final-design/01-Design-System/components/Index.html) and 74 component specimens, tokens (`shared.json` equals `packages/tokens`; `proposed.json`, `typography.json` and `platform.json` are proposals), [contrast table](final-design/01-Design-System/colors/Contrast.csv), 22 icons, Logo A references, the Android splash inset proposal |
| [02-Information-Architecture](final-design/02-Information-Architecture/) | [Navigation structure](final-design/02-Information-Architecture/navigation/Structure.md) with phase-by-phase availability, [journey map](final-design/02-Information-Architecture/Journey-map.csv), 39 role-flow diagrams, component phase use |
| [03-Customer](final-design/03-Customer/) | Customer screen library: 94 base designs and their states, iOS and Android, English and Arabic |
| [04-Cashier](final-design/04-Cashier/) | Cashier screen library: 65 base designs and their states |
| [05-Mobile-Web](final-design/05-Mobile-Web/) | 27 browser claim, offer, selection and deletion designs, English and Arabic |
| [06-System-States](final-design/06-System-States/) | 6 shared system states, and 96 accessibility reflow studies (`accessibility/`: 4 screens × 2 languages × 320, 390, 460 and 768 wide × 100%, 150% and 200% text) |
| [07-Prototypes](final-design/07-Prototypes/) | [Open.html](final-design/07-Prototypes/Open.html), the guided prototype: 39 journeys over 1,358 views |
| [08-Developer-Handoff](final-design/08-Developer-Handoff/) | [Implementation guide](final-design/08-Developer-Handoff/Implementation-Guide.md), screen inventory and state matrix, screen specifications, reusable state rules, phase mapping, components, [critical actions](final-design/08-Developer-Handoff/Interaction-Specifications/Critical-actions.csv), [recovery contract](final-design/08-Developer-Handoff/Interaction-Specifications/Recovery.md), routes, English and Arabic copy |
| [09-Store-Assets](final-design/09-Store-Assets/) | 26 App Store and Google Play layout proposals and a [store review](final-design/09-Store-Assets/Store-review.md). Proposals only, not store-ready |
| [10-Review](final-design/10-Review/) | Astra's [product compliance](final-design/10-Review/Product-Compliance.md), [accessibility review](final-design/10-Review/Accessibility-Review.md), [design QA](final-design/10-Review/Design-QA.md) and [open decisions](final-design/10-Review/Open-Decisions.md) |

The screen file names follow `{ID}-{key}-{platform}-{language}` (for example `CSH-04-020-qr-ios-ar.svg`), and the viewers, inventories and store layouts depend on the folder structure. Do not rename or move files. The IDs' middle number is a stable label, not always the delivery phase: use the `phase` column of [Phase-Mapping.csv](final-design/08-Developer-Handoff/Phase-Mapping.csv).

### Counts

192 base designs (94 customer, 65 cashier, 27 mobile web, 6 shared), 172 further state variations, 364 design and state records, 1,358 screen exports (each SVG and PNG), 74 components, 39 journeys, 96 reflow studies, 26 store proposals. These are design records, not engineering units: the [review](final-review.md#recommended-component-organization) recommends about 40 to 50 status-driven routes built from shared components.

### Phases inside the designs

The final designs show the complete eventual app, so many screens combine features from phases 04, 05 and 06. Showing a feature does not bring it into an earlier phase. [Structure.md](final-design/02-Information-Architecture/navigation/Structure.md) and the phase mapping gate each component separately. Phase 04 exposes no functional Discover, full Wallet, reward collection, campaign or advanced notification destination. The [review](final-review.md#cross-phase-navigation) lists which journeys cross phases.

### Reference only

Everything in `final-design/` is a design reference:

- It is not copied into `apps/mobile/assets/`, `apps/web/public/`, `packages/tokens` or any source folder.
- Never render a screen PNG or SVG as an app interface.
- The QR shapes, codes and receipts are drawn samples marked "Sample only · invalid". Never use them as test payloads or credit evidence.
- Names, shops, amounts and people are synthetic. The café scene (`01-Design-System/illustration/cafe.png`) is the existing illustrative landing image, and its rights are unresolved.
- Runtime brand files stay in `apps/mobile/assets/brand/`; canonical artwork in [docs/brand/masters/](../../brand/masters/); the web fonts in `apps/web/public/fonts/`.
- The six brand SVGs in `01-Design-System/brand/` are byte-identical to the masters, and the splash inset is a proposal. Neither is a runtime asset.

## Viewing the corrected package (revision 01)

The revision holds only changed and added files. Assemble the complete corrected package outside the repository, then open it:

```powershell
powershell -ExecutionPolicy Bypass -File "E:\Tornaki\docs\ux\mobile\revisions\01\assemble.ps1"
Start-Process "E:\Tornaki-Design\Revisions\01\07-Prototypes\Open.html"
Start-Process "E:\Tornaki-Design\Revisions\01\01-Design-System\components\Index.html"
```

The script verifies every original and revision file by SHA-256, builds and validates in a staging folder, and replaces only an earlier assembly it made itself and that is unchanged, file by file (add `-Force` to rebuild). See the [revision README](revisions/01/README.md) for the safety rules and the one-time move of an assembly made before ownership markers existed.

## Viewing Astra's original package on Windows

No Docker, Expo, backend or network is needed. Everything opens from the local files in a current desktop browser with JavaScript enabled.

- **Interactive prototype:**

  ```powershell
  Start-Process "E:\Tornaki\docs\ux\mobile\final-design\07-Prototypes\Open.html"
  ```

  Choose a scenario on the left and use **Next** and **Back**; the header switches iOS or Android and English or Arabic. Tick **Reveal clickable areas** to see the hotspots. **Text-only reflow preview** shows the reading order at 150% or 200%. **Test the earning rules** is an independent exercise (try a total of 4.99, 5.00 and 5.01). Everything is a simulation: no scan, payment, account or network operation happens. Scenario R switches to Arabic and 150% reading; set them back in the controls.

- **Component viewer:**

  ```powershell
  Start-Process "E:\Tornaki\docs\ux\mobile\final-design\01-Design-System\components\Index.html"
  ```

- **Executive summary and design system PDFs:**

  ```powershell
  Start-Process "E:\Tornaki\docs\ux\mobile\final-design\00-Start-Here\Executive-Summary.pdf"
  Start-Process "E:\Tornaki\docs\ux\mobile\final-design\01-Design-System\Design-System.pdf"
  ```

Use your own clone path if it differs. If scripts are blocked, use [Journey-map.csv](final-design/02-Information-Architecture/Journey-map.csv) with [Screen-State-Matrix.csv](final-design/08-Developer-Handoff/Screen-State-Matrix.csv) to find each PNG. The SVGs open in a vector editor; they use stand-in fonts, and the PNGs are the visual reference.

## What is outstanding

| Item | State |
|---|---|
| Final design acceptance | **Accepted: owner decision 27** (December 15, 2026). [Revision 01](revisions/01/README.md) is the approved implementation design reference. It authorizes no future-phase functionality and approves no proposed measurement, open decision, font or logo integration below; native-device and accessibility qualification stays pending ([status](../../delivery/status.md#owner-decisions--december-15-2026)) |
| Arabic numeral display convention; reminder consent policy; `.gitattributes` exception | **Decided** on December 14, 2026: owner decisions 22, 23 (business-flow revision R14) and 21 ([status](../../delivery/status.md#owner-decisions--december-14-2026)). Runtime parsing and notification behavior are not implemented |
| Astra's open decisions (deletion wording, identity providers by market, POS parking and settlement capability, replay retention, exceptional pickup cutoff, wordmark licence and trademark, photography rights, device classes and native appearance, proximity pilot markets) | Open; classified in the [review](final-review.md#outstanding-decisions). Not decided here. |
| Proposed mobile measurements (`proposed.json`), typography sizes | Engineering review; `packages/tokens` unchanged |
| Mobile fonts (decision 20) | Approved direction; native TTF or OTF files, licensing, checksums and device rendering are future tasks ([0012, section 4](../../decisions/0012-web-typography-and-spacing-tokens.md)) |
| Logo A integration, launcher icons, native splash | **Authorized and integrated: owner decision 34** (December 16, 2026). The header shows `header-primary.png`, and `app.json` configures the launcher and adaptive icons. The native splash is not configured, and standalone launcher rendering is unobserved ([brand README](../../brand/README.md#where-the-logo-is-used)) |
| Native rendering, devices, accessibility technology, store review | Not done; stays pending until observed |
| Android and iOS development environment | Delivered December 14 ([0016](../../decisions/0016-mobile-end-to-end-testing.md)); **accepted: owner decision 28**, repository privacy deferred |
| Arabic RTL runtime alignment of the existing sign-in and cashier screens | **Corrected** December 15, 2026; verified on the Android emulator and the iOS Simulator within the limits recorded in [status](../../delivery/status.md#arabic-rtl-runtime-correction--december-15-2026) |
| Phase 04 | Not started; on hold |

## Stage A and B (historical exploration)

**Historical.** This section describes the concept package Astra delivered on December 12, 2026, before owner decisions 18 to 20. At its archive on December 14, no direction had been chosen. Those choices are now recorded [above](#approved-owner-decisions), and the final candidate supersedes the concepts. The originals stay as delivered, and so do the [review notes](review-notes.md), which describe the repository as it was at their import.

### Origin

| Item | Value |
|---|---|
| Designer | Astra |
| Delivered | `Tornaki-Designs.zip`, 60,015,594 bytes. Its files sit at the archive root, with no top-level folder. The ZIP is kept outside Git (`*.zip` is ignored) and is not committed. |
| Contents | 159 files, 75,285,141 bytes uncompressed: 72 SVG, 72 PNG, 6 WOFF2, 6 TXT (5 font licences and `README.txt`), 1 PDF, 1 HTML, 1 JSON |
| Package date | December 12, 2026 (`README.txt` and the PDF) |
| Repository revision Astra reviewed | `819509308648912cb8018d0312f39af935d7892b` (`main`, December 12, 2026), as pinned in [sources.json](stages-a-b/sources.json) and on page 23 of the PDF |
| Repository revision at import | `14d8a0ebcd09462e4cf99aba84761d2b63ae008a` (the Logo A import). Eight commits separate it from Astra's revision; see [review-notes.md](review-notes.md#source-baseline). |
| Stages completed | **A** (research) and **B** (three directions) |

Every original file was copied byte for byte. Nothing was re-encoded, resized, cropped, renamed or edited. That includes the earlier "tornaki." wordmark that appears in the concepts and the commit pinned in `sources.json`.

```text
stages-a-b/
├── Tornaki-Review.pdf   Astra's 24-page design review (original)
├── README.txt           Astra's package notes (original)
├── sources.json         the pinned revision, paths and links Astra reviewed (original)
├── index.html           Astra's comparison viewer (original, unchanged)
├── viewer.html          the repository viewer (derived, see below)
├── flat/                72 PNG previews (original)
└── svg/                 72 editable SVG designs (original)
```

| Document | Use |
|---|---|
| [Tornaki-Review.pdf](stages-a-b/Tornaki-Review.pdf) | Astra's review: recommendation (page 2), design rationale (3), the screen plates (4 to 15), research on navigation, server confirmations, earned rights, typography, accessibility and open issues (16 to 21), public guidance (22), repository evidence (23) and visual references (24). Every page is marked "concepts only". |
| [README.txt](stages-a-b/README.txt) | How the package is organized; its font, artwork and rights notes |
| [sources.json](stages-a-b/sources.json) | The documents and images Astra read at the pinned revision, plus the public guidance links |
| [asset-manifest.csv](asset-manifest.csv) | Every original file, with its format, direction, screen, platform, language, dimensions, size, SHA-256, repository location, classification and import status |

### The three directions

As Astra described them.

| Direction | Character |
|---|---|
| **A · Retail Editorial** | Editorial typography, warm customer surfaces, prominent loyalty cards, merchant photography and visible stamp progress. Five-position navigation with a central Scan. |
| **B · Native Premium** | Flat list layouts, numeric progress rings, four persistent destinations and a separate Scan action. Prominent active and parked cashier queues. Simpler, native-oriented presentation. |
| **C · Tactile Loyalty** | Perforated ticket details, stamp and seal motifs, tactile reward treatments and more decorative loyalty presentation. A separate Scan action. |

Astra recommended a combination: A's customer visual direction, B's separate Scan action, B's active and parked cashier hierarchy, and C's ticket motif for earned rewards (PDF pages 2 and 21), with editorial headings and native functional text. The owner later approved the hybrid as decisions 18 to 20.

### Screens and variants

Each direction covers the same six screens: 1 Home, 2 Wallet, 3 Program detail and 4 Scanner (customer); 5 Program selection and 6 Purchase QR (cashier). Each comes in iOS English, iOS Arabic, Android English and Android Arabic, laid out right to left in Arabic: 3 × 6 × 2 × 2 = **72 designs**, each as a PNG and an SVG with the same name, `{direction}-{screen}-{platform}-{language}` (for example `A-1-iOS-en`). The viewers depend on these names and on the flat `flat/` and `svg/` folders, so the files must not be renamed or moved.

| Platform | SVG canvas (`viewBox`) | PNG (2× export) |
|---|---|---|
| iOS | 390 × 844 | 780 × 1688 |
| Android | 390 × 866 | 780 × 1732 |

The PDF plates show iOS English and Android Arabic only. The SVGs keep live text (8 to 25 `<text>` elements each), with Liberation Sans, Liberation Mono and Noto Sans Arabic standing in for native roles. **16 SVGs embed an illustrative photograph** and are about 2.9 MB each: every Home screen of direction A (`A-1-*`) and every Scanner screen (`*-4-*`). According to Astra (PDF page 18), the coffee photograph and the camera backdrop are crops of `docs/landing/assets/preview-cashier-qr.png`. The scanner backdrop is not a camera feed.

### Viewing Stage A and B

[stages-a-b/viewer.html](stages-a-b/viewer.html) is a **repository convenience tool** derived from Astra's `index.html`. Its only functional change is where it reads its single reference font (Libre Baskerville Bold): the existing `apps/web/public/fonts/` instead of the archive's `fonts/` folder, which was not imported. It also has a notice line that links here. It is a static page with no network requests, external scripts or dependencies, and it is not published by the web app.

```powershell
Start-Process "E:\Tornaki\docs\ux\mobile\stages-a-b\viewer.html"
```

Choose a screen, a platform and a language to see A, B and C side by side. **Full PNG** opens the preview and **Editable SVG** downloads the vector file. Keep the repository folder structure intact: the viewer finds its font four folders up.

[stages-a-b/index.html](stages-a-b/index.html) is kept unchanged as delivered. Inside the repository its header font falls back to the system font; to use it as Astra intended, extract the whole `Tornaki-Designs.zip` outside the repository and open `index.html` there. Neither viewer is a working app or an interactive prototype.

### Fonts in the Stage A and B archive

The archive's `fonts/` folder held six WOFF2 web fonts and five OFL licence files. All eleven are byte-identical (SHA-256) to `apps/web/public/fonts/`, so they were **not copied again**; the manifest maps them there. They are the public website's fonts ([0012, section 3](../../decisions/0012-web-typography-and-spacing-tokens.md)) and **not mobile font binaries**, even after decision 20 (see [0012, section 4](../../decisions/0012-web-typography-and-spacing-tokens.md)).

### Brand and illustrative content

<a id="illustrative-content"></a>The concepts use the earlier typeset "tornaki." wordmark and are not a source of logo artwork; concept C's round "t." seal is not approved artwork. All names, shops, amounts and codes are synthetic. The QR shapes are drawn review artwork with no payload, marked "Sample only" ("مثال فقط") or "Sample · not valid" ("مثال غير صالح للمسح"). Never extract them as assets, render them as a checkout code, use them as scanner test payloads or grant credit with them. Production codes come from the server contract in [checkout rules](../../product/checkout-rules.md). The photographs are for review only.

## Not authorized

Importing these packages changes no code, token, translation, schema, rule or configuration. It does not authorize:

- implementing any screen, component or the navigation
- replacing the sign-in screen or the cashier tiles
- adding camera, SVG, navigation or font libraries, or installing fonts
- changing `apps/mobile/app.json`, launcher icons or the splash screen
- integrating Logo A into any surface
- setting up Android or iOS development environments
- starting phase 04 or any later phase

Each of these needs its own owner assignment.
