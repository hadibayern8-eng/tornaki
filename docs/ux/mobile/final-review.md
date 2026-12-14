# Independent technical review · Astra's final mobile design package

**Status: review record, not an approval.** This is the repository's own evidence-based technical review of Astra's final mobile design candidate, written at import on December 14, 2026. It records what was checked, how and with what result. It approves nothing on the owner's behalf. The owner makes the design acceptance decision after ChatGPT's independent review. Product behavior still comes from the [business flow](../../product/business-flow.md) and the contracts it governs. Where the package and the repository differ, the repository governs.

The package itself is archived unchanged in [final-design/](final-design/). Its index is the [mobile README](README.md). Every file is listed in the [import manifest](import-manifest.csv).

## Review baseline

| Item | Value |
|---|---|
| Repository commit at the start of this review | `dbe60a358726b3eb964ae8eef9c8fb09e28ded3d` (`main`; the Stage A and B archive) |
| Revision Astra reviewed | The same commit, `dbe60a3…`, pinned in [00-Start-Here/sources.json](final-design/00-Start-Here/sources.json) and [Approved-Decisions.md](final-design/00-Start-Here/Approved-Decisions.md) |
| Source archive | `Tornaki-Mobile-Design-Final.zip`, 130,719,708 bytes; kept outside Git (`*.zip` is ignored) |
| Package | 3,143 files, 155,909,973 bytes uncompressed, all under one top folder `Tornaki-Mobile-Design-Final/`. 1,622 SVG, 1,482 PNG, 13 Markdown, 12 CSV, 10 JSON, 2 PDF, 2 HTML |
| Design inventory | 192 base designs (94 customer, 65 cashier, 27 mobile web, 6 shared system); 172 further state variations; 364 design and state records; 1,358 screen exports, each as SVG and PNG; 74 components; 39 guided journeys; 96 reflow studies; 26 store artwork proposals |
| Owner decisions in force | 17 (Logo A), and 18 (hybrid direction), 19 (customer navigation) and 20 (mobile typography), recorded with this import in [status](../../delivery/status.md#owner-decisions--december-14-2026) |
| Phase state | Phase 03 closed. Phase 04 not started and on hold. Nothing in this review changes that. |

Counts are not engineering units. The 192 base designs do not mean 192 React Native screens (see [recommended architecture](#recommended-component-organization)).

## Validation results

Tools: Python 3.11 with Pillow 10.3 and the standard XML parser; pypdf 7.3.1, installed temporarily in a scratch folder outside the repository; Node 24.16 with the repository's existing Playwright 1.65.2 and its headless Chromium 159. Scripts, logs and 304 screenshots stayed in a scratch folder and are not committed.

### Archive and file integrity

| Check | Result |
|---|---|
| Archive safety, before extraction | 3,143 entries, no directory entries, one top folder. No absolute paths, `..` segments, backslashes, unsafe Windows names, duplicate names, case-insensitive collisions, symbolic links, executable bits or extensions, or encrypted entries. **Verified.** |
| CRC | Every entry's CRC passed (`zipfile.testzip`). **Verified.** |
| Extraction | To `E:\Tornaki-Design\Staging\Tornaki-Mobile-Design-Final\`, outside the repository, with no extra nesting level |
| Astra's `Asset-Manifest.csv` | 3,142 rows: every file except the manifest itself. No missing, extra or repeated paths. All 3,142 SHA-256 values and byte sizes match. **Verified.** |
| Import | All 3,143 files copied to [final-design/](final-design/) with names and folders unchanged. Each one compares equal to its archive entry (`diff -r` and a byte comparison in the manifest script). **Verified.** |
| Git blobs | For all 3,143 staged files, the blob ID equals `git hash-object --no-filters`. **Verified.** |
| Line endings | The 12 CSV files have CRLF line endings and a UTF-8 BOM. The repository's `* text=auto eol=lf` would rewrite them in Git (negative control: `Asset-Manifest.csv` hashes to `410cd30…` raw and with the exception, `50a05d5…` without it). One scoped line was added to `.gitattributes`: `docs/ux/mobile/final-design/**/*.csv -text`. Every other text file (Markdown, JSON, HTML, SVG) is LF-only, so no other exception is needed. **For owner review.** |
| Duplicates | No two files in the package have the same content. 7 files equal content already in Git: the six brand SVGs in `01-Design-System/brand/` are byte-identical to the Logo A masters (and their exports), and `01-Design-System/illustration/cafe.png` equals `docs/landing/assets/preview-cashier-qr.png`. Git stores each blob once, so they add no storage. They stay in place because the viewer and screens reference them by relative path. |

### SVG and PNG

| Check | Result |
|---|---|
| SVG (1,622) | All parse as XML with an `svg` root. No DOCTYPE or entities, `script`, `foreignObject`, `iframe`, `object`, animation elements, `on*` handlers, `javascript:`, external `href`, external `url()`, `@import` or embedded data images. **Verified.** |
| SVG dimensions | 1,509 have a valid `viewBox` whose size equals their `width` and `height`. The other 113 (the 74 component specimens `C01`–`C74` and the 39 role-flow diagrams) have `width` and `height` but no `viewBox`. That is valid, but they do not scale when embedded ([F-10](#f-10)). |
| SVG references | 44 relative image references (20 to `cafe.png`, 24 from store layouts to screen PNGs). All resolve inside the package. **Verified.** |
| Live text | Every screen SVG keeps live `<text>` (up to 54 elements). The 29 without text are icons, brand marks and the splash inset. Functional text uses Liberation Sans, Liberation Mono and Noto Sans Arabic as stand-ins for the native faces; Libre Baskerville and Noto Naskh Arabic appear on 96 heading runs only. |
| PNG (1,482) | All verify (chunk CRCs) and fully decode with Pillow. 1,481 RGBA, 1 RGB. **Verified.** |
| Pairing | 1,481 SVG and PNG stems pair up. The unpaired files are expected: 141 SVG-only (components, icons, brand, role flows) and 1 PNG-only (`cafe.png`). Every paired screen PNG is exactly twice its SVG canvas; the 26 store proofs are exported at their store size (1320 × 2868, 1080 × 1920, 1024 × 500). |
| Screen exports | Widths are 780 px (390-point frames at 2×). Heights vary legitimately: 1688 and 1732 for standard iOS and Android frames, 1624 for mobile web, and up to 2148 for extended scroll frames. Reflow studies are 640, 780, 920 and 1536 px wide (320, 390, 460 and 768 at 2×). |
| PDFs | Executive summary 6 pages, design system 5 pages. Unencrypted, no JavaScript, launch actions, embedded files or links. |

### Screen and state inventory

| Check | Result |
|---|---|
| `Screen-Inventory.csv` | 192 rows, 192 unique IDs: CUS 94, CSH 65, WEB 27, SYS 6. **Verified.** |
| `Screen-State-Matrix.csv` | 1,358 rows: 364 distinct design and state keys (192 defaults and 172 variations) and 1,358 distinct screen, state, platform and language combinations. iOS English 315, iOS Arabic 315, Android English 315, Android Arabic 315, web English 49, web Arabic 49. Every native key has all four variants and every web key both languages. **Verified.** |
| Files | All 2,716 referenced SVG and PNG paths exist, none repeats. The only screen SVGs in folders 03 to 06 not in the matrix are the 96 reflow studies, which are deliberately separate. **Verified.** |
| Components | All component references in the matrix resolve to the 74 in `Components.csv`. **Verified.** |
| Phase mapping | `Phase-Mapping.csv` has all 364 keys, no extras, and agrees with the matrix phase for every key. |
| Specifications | `Screen-Specifications.json` and `Screen-content.json` have 364 records; `Rendered-copy.json` 1,358; `Routes.json` 39. Every record has authorization, data, waiting, offline and retry text. `Reusable-State-Rules.csv` gives each of the 192 base designs seven generic fallbacks (loading, denied, offline, retry, empty, interrupted, success); the implementation guide says a named material variant overrides them. |
| Approval field | Every matrix row reads "Pending owner review". |

### Browser prototype

[07-Prototypes/Open.html](final-design/07-Prototypes/Open.html) was read before it ran. It is one static page with one inline script: an embedded data object (364 designs, 39 routes) and about 30 lines of code that swap images, build hotspot buttons and compute the earning exercise. Its Content-Security-Policy is `default-src 'none'; img-src 'self' file: data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'`, so it cannot make a network request. It has no `fetch`, XHR, WebSocket, storage, cookie, `navigator`, camera, location, form, frame or external URL.

It ran in an isolated headless Chromium 159 context with no profile. Every request was logged, and any non-`file:` request would have been aborted.

| Check | Result |
|---|---|
| Network | 5,243 requests, all `file:` inside the package. None blocked, none outside the package. **Verified.** |
| Storage | localStorage, sessionStorage, cookies and IndexedDB all empty afterwards. No console errors or page errors. **Verified.** |
| Transactions | Nothing to execute: "Next", hotspots and "Check status" only change which image shows. No QR is issued (the codes are drawn and marked "Sample only · invalid"), no payment, no analytics. **Verified by code reading and observation.** |
| Every view entry | All 1,358 entries rendered through the viewer's own `show()`: each image loaded at 780 px wide and twice the frame height, the hotspot count matched, the info panel direction was RTL for Arabic and LTR for English, and the platform selector was disabled on mobile-web frames. **1,358 of 1,358 passed.** |
| Hotspots | 3,356 rectangles, the same count Astra reports. All inside their frame; smallest 48 × 48 logical units; every one has a label; every destination exists (1,318 are "back"). **All 3,356 were then clicked with real mouse events**: none was covered or unclickable, and each led to its destination. |
| Guided journeys | All 39 walked with the real Next and Back buttons, twice: iOS English and Android Arabic (78 walks, 270 steps each way). The step counter, screen and destination matched at every step. Platform, language and cross-role transitions (cashier to customer to browser) work. **No errors.** |
| Text-only reading mode | 364 designs at 150% and 200% in both languages: paragraph and action counts match the data, direction is correct, no horizontal overflow, and "Off" clears it. Its action buttons navigate. |
| Earning exercise | 4.99 gives 0 visits; 5, 5.00 and 5.01 give 1. Coffee count, sandwich count and eligible spend change only their own result. Arabic-Indic input with the Arabic decimal separator (٤٫٩٩, ٥, ٥٫٠١) gives the same results. 5.001, −5, 1.5 cups, blank and text are refused. **Verified (inclusive minimum, R13).** |
| Layout | The viewer has no horizontal overflow at 390 px wide. |
| Screenshots | 304 frames of journeys A to R in iOS English and Android Arabic, plus full-page views, were inspected selectively. |

This proves only that the static simulation works in a desktop Chromium. It does not show that a future app works, and nothing here was tested on a device, simulator or emulator.

### Component viewer and design system

[01-Design-System/components/Index.html](final-design/01-Design-System/components/Index.html) has no script. In Chromium all 74 specimen images loaded and all 370 links and image references resolve. No overflow at 390 px.

| Check | Result |
|---|---|
| Palette | All 23 colors equal `packages/tokens` exactly. **Verified.** |
| Semantic roles | All 33 roles resolve to the same colors as `packages/tokens`, and none is missing or extra. **Verified.** |
| Spacing and radii | Nine spacing steps (4 to 96) equal the token rem values × 16. Radii 6, 12 and 20 equal `radius.small`, `radius.medium` and `radius.large`. **Verified.** |
| Contrast | All 16 ratios in `colors/Contrast.csv` reproduce to two decimals with the WCAG formula, including the pass and fail flags. **Verified.** |
| Meaningful boundaries | Inputs and form fields use `Control` (#796D77, 4.92:1 on white). `Line` (#DFD8DE, 1.40:1) appears on 852 card outlines. |
| Typography | `typography.json` uses Libre Baskerville and Noto Naskh Arabic only for display and title roles, and native faces for everything functional, as decision 20 says. Sizes and line heights are proposals. |
| Proposed measurements | `proposed.json` (56 minimum button, 80 minimum field, 2 + 2 focus ring, 544 maximum content width, motion 90 to 420 ms) is labeled "engineering review required". **Not approved. `packages/tokens` is unchanged.** |
| Component definitions | Too generic to build from ([F-09](#f-09)). |

### Brand, launcher and splash

| Check | Result |
|---|---|
| Logo A | The six brand SVGs (`compact`, `stacked`, `symbol`, each primary and reverse) are byte-identical to the approved masters. Path data and the apricot dot equal [docs/brand/masters/](../../brand/masters/), and the colors are only plum #492341, apricot #FFAB78 and cream #FFF8F1. Screens embed the same geometry. No old "tornaki." typeset wordmark and no competing seal appear in any frame. **Verified.** |
| RTL | No `scale(-1…)` or `matrix(-1…)` transform in any SVG: the logo and QR codes are never mirrored. **Verified.** |
| Android splash inset | `brand/Android-splash-inset.svg` puts the unmodified symbol at 156 dp on a 288 dp canvas. Measured on the 2× PNG, the opaque artwork reaches 155.1 px from the center, against the 192 px (96 dp) Android 12 safe radius, so it fits at 81%. The current runtime `apps/mobile/assets/brand/splash-icon.png` reaches 150% of its safe radius and would be clipped. **The concern recorded at the brand import is addressed in the design specification.** The runtime splash and `app.json` are unchanged, and no device has shown it. |
| Store proposals | Layout studies only. The proofs keep "concept" footers and the illustrative café scene, whose rights are unresolved. Not release evidence. |

### Accessibility

Covered: static design measurements and browser rendering. Not covered: native runtime accessibility (VoiceOver, TalkBack, Dynamic Type, font scaling) and any formal certification. The future app's WCAG or platform conformance is **not** established by these mockups.

| Check | Result |
|---|---|
| Reflow studies | All 96 exist: `multi`, `choose`, `multiqr` and `lost`, in English and Arabic, at 320, 390, 460 and 768 wide, each at 100%, 150% and 200%. Automated check: no text anchor outside its canvas. Viewed: `multi` English and Arabic at 320 × 200%, `choose` at 320 × 150% and 320 × 200%, `multiqr` Arabic 390 × 200%, `lost` text at 320 × 200%. Text wraps, cards grow, actions stay full-width and unclipped, and the QR keeps its quiet zone. **But the `choose` and `multiqr` studies omit critical content** ([F-03](#f-03)). |
| Targets | All 3,356 hotspots are at least 48 × 48 logical units. Physical size and separation need devices. |
| Status and color | Screens pair status with text. Selected options carry text as well as a fill. |
| Specifications | [Accessibility-Review.md](final-design/10-Review/Accessibility-Review.md) defines focus order, announcements (including Arabic), countdown behavior (no per-tick announcements), keyboard and switch paths, modal focus, reduced motion, bold text and haptics. [Platform.md](final-design/01-Design-System/Platform.md) covers safe areas, keyboard avoidance (IME inset, Done and Next on number pads) and predictive Back. Specified, not tested. |

### Localization

| Check | Result |
|---|---|
| Reused keys | All 108 keys in `Existing-keys.csv` equal the current English and Arabic in `packages/i18n` exactly. **Verified.** |
| Catalog | `English-Arabic.csv` has 1,155 rows (1,083 proposed, 72 reuse), no empty English or Arabic. 7 keys repeat because shared strings appear on several screens. It is **not** approved production copy, and `packages/i18n` is unchanged. |
| Terminology | Stamp (ختم، أختام), visit (زيارة) and point (نقطة، نقاط) are used in every matching row. Eligible spend (الإنفاق المؤهل) and transaction total (إجمالي العملية) are kept apart. Settlement is consistently التسوية, apart from "Lunch visit settled" (تأكدت زيارة الغداء). Offer approval (قبول العرض… بانتظار الدفع), earned versus collected (مكتسبة ولم تُستلم بعد) and program end versus personal pickup deadline are distinct. |
| Inclusive minimum | English "1 visit per purchase of {min} or more" and Arabic "زيارة واحدة لكل عملية شراء بقيمة {min} أو أكثر", plus "Minimum US$5 · Inclusive" on the cashier inputs, match the current catalog and R13. |
| Mixed direction | References (`CC-1042 / G-042`, `TILL-04`, `CASE-027`), codes, timers and input values stay in Latin script and read in order in the Arabic frames inspected. No frame depends on mirrored artwork. |
| Numerals | Arabic frames mix Arabic-Indic and Latin digits ([F-04](#f-04)). |
| Brand names | Arabic frames transliterate the sample shop ([F-05](#f-05)). |
| LBP | No frame or catalog row shows LBP ([F-11](#f-11)). |

### Product rules (Phase 04)

Compared screen copy (`Rendered-copy.json`), the matrix, `Critical-actions.csv`, `Recovery.md` and the journeys against the [business flow](../../product/business-flow.md) (*Cashier checkout*, *Customer signup and checkout*, *Promotional sale settlement*), [checkout rules](../../product/checkout-rules.md), [data and API: checkout transactions](../../architecture/data-api.md#checkout-transactions) and [program selection inputs](../../architecture/data-api.md#program-selection-inputs).

| Area | Result | Evidence |
|---|---|---|
| Shop assignment | Consistent | `CSH-03-004` shows only current assignments; "All codes belong to the selected shop"; `CSH-04-051 revoked` keeps the other assignment; `tiles-uncovered`, `tiles-inactive`, `tiles-frozen`, `tiles-paymentpending` block issuance |
| Program-specific inputs | Consistent | `CSH-04-010 multi`: transaction total USD 9.00, coffee cups 3, sandwich items 0, café eligible USD 4.50, each labeled by program; visit derived from the total. `multi-missing` ("Enter zero if none qualify"), `multi-wrongcurrency` ("Do not convert manually"), `multi-invalid`. Journey B. |
| Reuse | Consistent | Only the transaction total is shared (visit cards); stamp counts and eligible spend are per program, matching `reuseKey` rules |
| Visit card | Consistent | `CSH-04-011` ("US$5 or more earns exactly one visit"), `visitinput-below` ("No visit at US$4.99"), `CSH-04-017` ("US$5.00 meets the US$5.00 minimum exactly"), `CUS-04-083`; exercise 4.99/5.00/5.01 → 0/1/1 |
| Five-minute first scan, edit | Consistent | `CSH-04-020` ("Editing cancels it immediately", 5 min), `CSH-04-025`/`026` (old code cancelled, inputs retained), `CSH-04-027` ("Only this replacement can be scanned", new 05:00), `qr-conflict` (scan won the race), `CUS-04-028 check-edited`, `CSH-04-028 expiredqr` (reissue with saved inputs). No frame shows two valid codes. Journey E. |
| Ordinary first scan releases the cashier | Consistent | `CSH-04-024` ("Start the next sale now"), `CSH-04-061`/`062`/`063` |
| Private claim survives authentication | Consistent | `WEB-04-001` to `007`: "without installing anything", "Finish by 15 Dec 10:20", "The earlier of 24 hours after scanning or program end applies", "Installation does not extend the deadline", "No second scan needed"; `CUS-04-029 claim-restart`, `claim-signin`. The link itself is never displayed. Journeys F, AB, AE. |
| No duplicate purchase or award | Consistent | `claim-duplicate`, `check-used`, `scan-repeat` (camera read twice), `webclaim-duplicate`, `claim-conflict` reveals no other customer |
| Usable progress only after settlement | Consistent in substance; **ordinary-claim wording is not** | No frame shows increased progress before the result screen ("Your seven stamps are unchanged"). But see [F-01](#f-01). |
| Sharing and exclusive choice | Consistent | `CUS-04-030`: one sharing-group option plus one option per exclusive program; `choose-allsharing` (no choice), `choose-allexclusive` (one only), `choose-singlegroup`, `choose-changed`. No combination of exclusive and shared is offered. Journeys D, AJ, AK, AD. |
| Capped offers | Consistent | `CSH-04-029` ("A scan alone holds no stock"), `CUS-04-039`/`040` (sign in and verify WhatsApp; "No slot is held yet"), `CUS-04-041` (one per verified number, staff excluded) with `ineligible`, `staff`, `used`, `soldout`, `expired`, `lostslot`, `pending`; `CUS-04-042` "Offer approved · Awaiting payment. A slot is held… Credit is still pending"; receipt required (`CSH-04-014`, `offerinput-required`, US$25 rule). Journeys G, Z, AC. |
| Approval is not payment | Consistent; **one extra state after payment** | Approval and payment are never conflated. See [F-02](#f-02). |
| Parking | Consistent | Conditional on POS (`CSH-04-030` "This till can suspend the bill", `waiting-nopark` with wait or finish without discount); `CSH-04-035` "within ten minutes or before the offer ends, whichever is sooner"; `CSH-04-036` "No slot held"; `CSH-04-037` "Timers apply only to unapproved offers"; `CSH-04-038` resume by reference; `resume-timeout` ("No slot consumed"). Journeys H, X. Not drawn: another same-shop cashier resuming with permission. |
| Settlement recovery | Consistent | `CSH-04-042 lost` ("Keep the slot held. Do not charge or confirm again", Recover status), `CSH-04-043 recovered` ("settled once"), `pay-sending`, `pay-duplicate`, `pay-conflict`, `CSH-04-048` shift reconciliation, `CSH-04-065` reconcile by original reference. No second payment instruction anywhere. Journeys I, AF, AH. |
| Void and return | Consistent | `CSH-04-044`/`045` (issuer or same-shop manager; bill cancelled or payment failed), `void-denied`, `void-race` ("Already settled… Only a manager can record a return"), `CSH-04-046` (slot released once, provisional awards reversed), `CSH-04-047` manager-only return. Journeys J, J2, Y, AI. |
| Outage | Consistent | `CSH-04-049` ("No new QR or promotional discount"), `CSH-04-050` (48 hours after restoration, ordinary loyalty only), `CUS-04-045` to `049` with `evidence`, `duplicate`, `competing`, `pending` (original sale reconciled first), `unresolved`, `rejected`, `outclaim-expired`; `CUS-04-092` manager match; `CUS-04-049` "Original terms verified… posted once… The program has ended. Pickup only." Journey K. |

### Phases 05 and 06 (reviewed, not advanced)

| Area | Result | Evidence |
|---|---|---|
| Wallet and history | Present | `CUS-05-021`, `022`, `057`, `058` (original terms, version 2), `091` |
| Three Basic mechanics | Present | Coffee stamps `CUS-05-023`, visits `024` ("US$5 or more… Separate purchases on the same day count"), points `025` ("One point per whole eligible dollar… Points stay in this program") |
| Earned versus collected; one reward per program; badges | Present | `CUS-05-050` earned with deadline, `054` collected, `earned-expired` ("badge stays, but pickup is closed"), "One reward per person" in terms, `coffee-incomplete` (8 of 10 kept in history) |
| Returns, honor versus pause | Present | `CUS-05-059` partial (10 → 9), `060` paused, `061` honored, `partial-collected` (manager review), `partial-full`, `062` adjustment with reason |
| Collection | Present, scan direction correct | `CUS-05-051` short code → `CSH-05-053` verify (`invalid`, `program`, `shop`, `expired`, `duplicate`, `paused`) → `CSH-05-055` hand over first → `CSH-05-056` five-minute one-use collection QR → customer scans (`CUS-05-052`) → `CSH-05-059`. `CSH-05-057`/`058` reissue; `collectexpired-deadline` refuses reissue after the pickup deadline. Journeys L, M. |
| Exceptional deadlines | Present | `CUS-05-055`/`056` personal seven-day window from the 14 Dec 10:00 notice to 21 Dec 10:00; earning stays closed. The exact cutoff wording is an open decision. |
| Refusal and complaints | Present | `CUS-05-063` to `068`: 24 elapsed hours including weekends, `case-overdue` (automatic escalation), customer escalation, `transfer` ("subscription ended… transferred immediately"), upheld pickup window starting at the notice |
| Account deletion intake | Present | `CUS-05-076` to `079`, `WEB-05-012` to `014`: reauthentication, request reference, "No completion date is confirmed". Retention wording is an open decision. |
| Foreground discovery | Present | `CUS-06-014` to `020`; `CUS-06-015` asks for location only while browsing, with a manual area |
| Marketing consent | Present | `CUS-06-080`/`081`: every marketing switch Off by default; "Earning and pickup work even when marketing is off"; brand mute, program mute (`CUS-06-093`), `muted`, `brand-enabled` only from prior consent |
| Audiences, limits, quiet hours | Described, not drawn | [Product-Compliance.md](final-design/10-Review/Product-Compliance.md): three per day, one per brand, 21:00–09:00, collection nudges count as marketing, opted-in Platinum followers |
| Background proximity | Kept pilot-only | No background prompt at launch; "Background pilot only" |

No later or conditional feature (wheel, passports, referrals, category rules) is drawn as launch scope.

### Cross-phase navigation

[Structure.md](final-design/02-Information-Architecture/navigation/Structure.md) says availability overrides the composite mockups, stage by stage: 04 shows quick entry, scan, continuation, results, receipt recovery and account access for customers, and checkout, active work and conditional parking for cashiers, and hides Discover, the full Wallet, verification and campaigns; 05 adds Home, Wallet, Profile, collection, cases, deletion and staff verification; 06 reveals all four destinations. That matches decision 19 and the roadmap, and `Phase-Mapping.csv` gives every key and every component (`Component-use.csv`) its phases.

Composites that must be gated inside, component by component:

- `CSH-04-007 tiles` and `CSH-04-064 checkout` (04 + 05): the **Verify reward** action belongs to phase 05.
- `CUS-05-013 home` (05 + 06): the Discover tab and "Explore Gemmayzeh" belong to phase 06.
- `CUS-01-069 profile` (01 + 05 + 06): "Messages from shops" is 06 and deletion 05.
- The four-tab bar appears on Phase 05 and 06 frames only.

The 39 journeys by the phase field of every step (`Screen-content.json`). Journeys that cross phases are **not** single Phase 04 requirements:

| Group | Journeys |
|---|---|
| Phase 04 only | D, E, F, G, X, Y, Z, AB, AC, AD, AF, AH, AI, AJ, AK |
| Phase 04, starting from the 04 + 05 tiles composite (hide Verify reward) | B, C, H, I, J, R |
| Phase 04 continuing into phase 05 | A (ends on the earned reward), J2 (ends at the manager return handoff `CSH-04-047`, a phase 05 screen), K (ends on the post-expiry pickup), L |
| Phase 05 or 06 only | M, N, N2, O, U, AA, AG (05); V (05 and 06) |
| Spanning earlier and later phases | P (03, 04), Q (01, 04, 05, 06), S (01, 05 + 06), T (02, 03, 04 + 05), W (01, 05, 06), AE (01, 04) |

A, B, C, D, G, K, L, M, R, Z and AI also cross between cashier and customer, and F between cashier and browser.

One documentation inconsistency about Scan: [F-06](#f-06).

### Developer handoff

The handoff separates existing APIs from proposals: `Phase-Mapping.csv` marks each key (for example, "GET /v1/shops/{shopId}/program-tiles. P03 read-only"; "POST /v1/shops/{shopId}/program-selection is a preview"; "P04 checkout transaction contract, no live claim service assumed"). [Implementation-Guide.md](final-design/08-Developer-Handoff/Implementation-Guide.md) says no endpoint is asserted by the prototype and points to the current repository authorities. [Recovery.md](final-design/08-Developer-Handoff/Interaction-Specifications/Recovery.md) and the 20 rows of `Critical-actions.csv` define per command: what shows while waiting, the server authority, failures, retention and retry, and what must never be implied early. They match [data and API: idempotent retries](../../architecture/data-api.md#idempotent-retries-and-receipts): operation IDs, read committed state before retrying, 409 on conflict, permanent uniqueness independent of replay storage, same-customer rescan returns the original receipt. Loading and pending states, permissions per command, and client-only visual state (countdowns, the sample values in the earning exercise) are kept apart from server state.

Gaps that would make an engineer invent behavior: [F-01](#f-01), [F-02](#f-02), [F-09](#f-09) and [F-11](#f-11), plus parked-sale resumption by another same-shop cashier (described in the business flow, not drawn) and the manager web surfaces, which `Recovery.md` describes but which are outside this mobile package.

#### Recommended component organization

Documentation only; no module was created.

- **Routes, not mockups.** The 364 records collapse into roughly 40 to 50 engineering routes. A state is usually a variant of one route driven by server status: `CUS-04-029 claim` and its nine states are one claim route; `CSH-04-007 tiles` and its sixteen states are the tile list; the web claim reuses the customer claim components inside a browser shell.
- **Status-driven screens.** Each checkout route renders from the sale's server status and version (`GET /v1/sales/{id}/status`), never from a local step counter. That removes the need for separate "Check status" screens.
- **Shared primitives.** One input row per earning input kind (count, eligible spend, transaction total, receipt reference) driven by tile metadata (`scope`, `reuseKey`); one QR panel (purchase and collection) with countdown and sample-safe rendering; one reference card; one status banner; one option list for the sharing and exclusive choice; one recovery panel for lost, interrupted and offline states.
- **Shells.** A customer shell with the phase-gated tab set and a separate Scan action, a cashier shell that replaces customer tabs and pins shop and role, and the browser claim shell. Feature gating per component follows `Phase-Mapping.csv`.
- **Existing code first.** Extend `apps/mobile/src/CashierTiles.tsx`, `cashier-tiles.ts`, `SignInScreen.tsx` and the session code, `packages/tokens` and `packages/i18n`. Any navigation, camera, SVG or font library needs its own technology review ([0001](../../decisions/0001-technology-baseline.md)) and authorization.

## Findings

Severity: **Moderate** means it would mislead implementation or review if left; **Minor** means a consistency or presentation issue. "Responsible" names who resolves it. No finding blocks owner and ChatGPT acceptance review; F-01 to F-03 are the limited corrections recommended before the affected frames are used for Phase 04 work.

### Verified defects

<a id="f-01"></a>
**F-01 · Moderate · Ordinary purchases show a separate "waiting for settlement" stage that the contract does not have**

| | |
|---|---|
| Screens and states | `CUS-04-033 pending` ("Claim recorded · Waiting for settlement… Check status"), `CUS-04-035 multipending`, `CUS-04-037 expending`, `CUS-04-030 lunchpending`, `WEB-04-008 webclaim` ("Credit requires settlement"), `WEB-04-009 webpending` ("Awaiting settlement"), `WEB-04-018`, `WEB-04-020`, `WEB-04-015 webchoose-lunchpending`, `CSH-04-024 registered` ("Settlement is separate"), `CSH-04-062` ("Credit awaits confirmation"), `CSH-04-063` ("No usable points before settlement"), `CUS-05-013 home-saved` |
| Platform and language | All (iOS, Android, web; English and Arabic) |
| Source files | `03-Customer/claims/CUS-04-033-pending-*.svg` and the files above; `08-Developer-Handoff/Localization/English-Arabic.csv`; journeys A, B, C, D, F, AD, AJ, AK in `Routes.json` |
| Requirement | [Data and API: checkout transactions](../../architecture/data-api.md#checkout-transactions): an **ordinary claim** consumes the token and writes the ledger entries for each credited program in one transaction; only a claim awaiting signup is held, and it "commits as an ordinary claim". [Business flow, Customer signup and checkout](../../product/business-flow.md#customer-signup-and-checkout), step 3. The package's own `Recovery.md`: "An authenticated ordinary claim can settle atomically. Only show a pending interval if confirmation is outstanding. Do not add a new cashier payment step to ordinary claims." |
| Observed | Each ordinary journey shows a durable "claim recorded, waiting for settlement" result with a "Check status" step before "Purchase settled". No actor or event settles it. |
| Impact | An engineer could invent an ordinary-purchase settlement state or actor. Customers would be told to wait for nothing. |
| Resolution | Show the ordinary claim's pending state only while the claim request is outstanding ("Confirming…", as `claim-checking`), then the settled result. Keep `CSH-04-024` free of "Settlement is separate", or reword it to say the customer finishes privately. Keep the promotional path unchanged. If an ordinary-purchase settlement step is in fact intended, that is an owner decision. |
| Responsible | Astra (frames and copy); owner only if the rule should change |
| Blocks design acceptance | No; limited correction before Phase 04 uses these frames |

<a id="f-02"></a>
**F-02 · Moderate · A "payment confirmed, settlement pending" state follows Confirm paid**

| | |
|---|---|
| Screens and states | `CSH-04-040 paid` ("Payment recorded. Waiting for the final settlement record… Check settlement"), `CUS-04-043 paidcustomer` ("Settlement is still pending"), `WEB-04-026 webpaidcustomer`; `CSH-04-039 pay-integrated` leads to `paid` |
| Platform and language | All |
| Source files | `04-Cashier/settlement/CSH-04-040-paid-*.svg`, `03-Customer/claims/CUS-04-043-paidcustomer-*.svg`, `05-Mobile-Web/offer/WEB-04-026-webpaidcustomer-*.svg`; journeys G, AC |
| Requirement | [Data and API: checkout transactions](../../architecture/data-api.md#checkout-transactions): "Confirm paid, or a verified POS payment event: Sale settled after a version check… provisional credit becomes usable". [Business flow, Promotional sale settlement](../../product/business-flow.md#customer-signup-and-checkout): **Settlement pending** is the state shown when connectivity fails after POS payment. The package's own `Critical-actions.csv`: "Confirm paid · While waiting: Settlement pending · Authority: Settled sale". |
| Observed | After a successful Confirm paid, the frames show a resting "paid, not yet settled" state and a further "Check settlement" step. |
| Impact | Suggests a durable paid-but-unsettled server state that the contract does not define. It also blurs the "Settlement pending" lost-acknowledgement state (`CSH-04-042`). |
| Resolution | Go from `pay-sending` (request in flight) straight to `settled`; keep "Settlement pending" only for a lost or unknown result. Same for the customer and web frames. |
| Responsible | Astra |
| Blocks design acceptance | No; limited correction |

<a id="f-03"></a>
**F-03 · Moderate · Two reflow study sets drop critical content**

| | |
|---|---|
| Screens and states | `CUS-04-030 choose` (24 studies) and `CSH-04-021 multiqr` (24 studies) |
| Platform and language | English and Arabic; 320, 390, 460, 768; 100%, 150%, 200% |
| Source files | `06-System-States/accessibility/CUS-04-030-choose-{en,ar}-*.svg/png`, `CSH-04-021-multiqr-{en,ar}-*.svg/png` |
| Requirement | [Screens](../screens.md): status in text, review narrow mobile and Arabic RTL with the same scenarios. The package's [Patterns.md](final-design/08-Developer-Handoff/Localization/Patterns.md): "State the unit on every amount"; `Accessibility-Review.md`: read label, value and unit. |
| Observed | Even at 100%, the choice studies show the sharing option as "3 + 1 + 4" and the exclusive option as "1", with no units or programs. The full frames read "3 coffee stamps · 1 visit · 4 café points" and "One visit only · Replaces all shared credit". The `multiqr` studies omit the per-program purchase summary ("G-043 · US$9 · 3 coffees · 0 sandwiches · US$4.50 eligible · 1 visit"). The `multi` and `lost` studies keep their content. |
| Impact | The studies do not show that the exclusive choice and the issued multi-program code stay understandable at large text, two of the four priorities. |
| Resolution | Regenerate both sets with the full option and summary content. |
| Responsible | Astra |
| Blocks design acceptance | No; limited correction to the accessibility evidence |

<a id="f-04"></a>
**F-04 · Minor · Arabic frames mix numeral systems**

| | |
|---|---|
| Where | 679 Arabic frames: 501 text runs with Arabic-Indic digits, 312 with Latin. For example `CSH-04-010 multi` shows the input "9.00" and the summary "٩ دولارات"; "الحد الأدنى ٥ دولارات" beside "USD 5.00" |
| Requirement | Current implementation formats Arabic money, spend and dates with Latin digits (`ar-LB-u-nu-latn`: `packages/domain/src/billing/money.ts`, `programs/spend.ts`, `apps/mobile/src/cashier-tiles.ts`). The package's own catalog column says `ar-LB-u-nu-latn`, while its Patterns.md allows local digits in prose. |
| Impact | Two numeral systems for the same amount on one screen; copy that does not match the implemented formatter |
| Resolution | Owner or technical lead chooses one convention. Recommended: Latin digits, matching the code, with Arabic-Indic input accepted (already true in the exercise and `toAsciiDigits`). |
| Responsible | Owner or technical lead; then Astra |
| Blocks design acceptance | No |

<a id="f-05"></a>
**F-05 · Minor · The sample brand name is transliterated in Arabic**

Arabic frames write the shop "Cedar Cup" as "سيدر كب" (for example the cashier header on every `CSH` Arabic frame), while the reflow studies keep "Cedar Cup". The repository keeps brand names in Latin script (`packages/i18n/src/index.ts` header), and the package's Platform.md says to use the catalog name. Resolution: keep retailer brand names as the retailer publishes them. Responsible: Astra. Not blocking.

<a id="f-06"></a>
**F-06 · Minor · Phase of the customer Scan action is stated inconsistently**

`02-Information-Architecture/phase-mapping/Component-use.csv` gives `C02 Separate Scan action` phases 05 and 06 only, and Structure.md stage 05 "adds… separate Scan", but stage 04 also lists "separate scan", and phase 04 needs customer scanning (`CUS-04-026` to `028`, `CUS-04-088 quick`). Resolution: state that phase 04 opens the scanner from the quick-entry screen and that `C02` above the tab bar arrives with phase 05. Responsible: Astra. Not blocking.

<a id="f-07"></a>
**F-07 · Minor · Sample programs in the choice are missing from the tiles**

The exclusive "Breakfast" (and, in `choose-allexclusive`, "Lunch") cards appear in `CSH-04-016`, `CUS-04-030` and `WEB-04-015`, but `CSH-04-007 tiles` and `CSH-04-064 checkout` list only Coffee, Bakery visits, Café points, Sandwich and the capped offer. A candidate program must be live at the shop. Resolution: add the tiles or note them as off-screen. Responsible: Astra. Not blocking.

<a id="f-08"></a>
**F-08 · Minor · Prototype dead end and a sticky viewer setting**

`CUS-04-030 lunch` ("Lunch visit settled") offers only "Review account", which opens `CUS-01-004` sign-in; `WEB-04-015 webchoose-lunch` opens the web sign-in. Selecting scenario R switches to Arabic and 150% reading mode, which stays on when another scenario is chosen. Resolution: point the lunch result at the receipt or history; reset the reading mode on scenario change. Responsible: Astra. Not blocking; the original viewer is unchanged.

<a id="f-09"></a>
**F-09 · Moderate (handoff) · Component specifications are too generic to build from**

`08-Developer-Handoff/Component-Specifications/Components.csv` and `01-Design-System/components/Library.json`: 74 components but only 7 distinct anatomy texts, 14 measurement texts, 7 token-role texts, 7 state lists, and one identical platform and one identical RTL line for all 74. `C01 Customer tab bar` is described as "leading control, title, optional trailing action". Engineers would have to read sizes, states and anatomy from the frames. Resolution: per-component anatomy, states and measurements for at least the phase 04 components (inputs, QR panel, reference card, status banner, choice list, recovery panel). Responsible: Astra, before Phase 04 implementation. Does not block design acceptance.

<a id="f-10"></a>
**F-10 · Minor · 113 reference SVGs have no viewBox**

The 74 component specimens and 39 role-flow diagrams have fixed `width` and `height` only, so they do not scale when embedded or zoomed in a vector tool's canvas fit. Valid as references. Responsible: Astra, optional.

<a id="f-11"></a>
**F-11 · Minor · No LBP example**

No frame, exercise or catalog row shows an LBP program, although programs may use USD or LBP where supported ([business flow, Creating a loyalty program](../../product/business-flow.md#creating-a-loyalty-program)). Patterns.md only gives the rule ("Format USD 5.00 separately from LBP… Never derive an exchange rate"). Resolution: one LBP input, preview and receipt example before phase 04 builds currency entry. Responsible: Astra. Not blocking.

### Recommendations and untested assumptions

- **Card outlines.** `Line` (1.40:1) outlines 852 cards. Platform.md reserves it for decoration. Tappable cards are identified by their text and chevrons, so this is acceptable for review; confirm on devices that every tappable card has another visible cue.
- **Reminder consent class.** `CUS-06-080` shows program reminders as opt-in and Off by default. The repository does not say whether inactivity and member nearby reminders need marketing consent (collection nudges count as marketing). This is an owner question for phase 06, not a design defect.
- **Proposed tokens** (`proposed.json`) and the typography sizes need engineering review before any token change.
- **Untested here:** native rendering, fonts on devices, VoiceOver and TalkBack, Dynamic Type and Android font scaling, camera scanning, launcher and splash masks, store review, real providers. All stay pending until observed.

## Outstanding decisions

From [10-Review/Open-Decisions.md](final-design/10-Review/Open-Decisions.md), unchanged and **not decided here**. Classes: 1 design acceptance blocker, 2 phase 04 implementation blocker, 3 later-phase dependency, 4 production release blocker, 5 nonblocking design refinement.

| Matter | Class | Evidence and recommendation |
|---|---|---|
| Account deletion disclosure and retention exceptions (`delete`, `webdelete`, `privacy`) | 3 and 4 | Frames already avoid promising a date ("No completion date is confirmed"). Legal wording is needed before release; intake is phase 05. |
| Qualified identity providers by market (`login`, `provider`, `websignup`) | 4 | Gate each provider by configuration; the frames already show provider errors. Cognito Lite proof of concept is pending ([status](../../delivery/status.md#external-qualification)). |
| POS parking and automated settlement by shop (`waiting`, `park`, `pay`) | 2 (capability flags), 4 (per pilot shop) | Business flow already says to confirm POS capability per retailer. Recommended: default to no parking and manual Confirm paid until a shop qualifies; phase 04 needs the capability flag in its contract. |
| Replay and private recovery data retention (`lost`, `webresume`, `evidence`) | 2 | Already an open technical choice for phase 04 ([0001](../../decisions/0001-technology-baseline.md#unresolved)); must cover at least the 24-hour claim window and shift-close reconciliation ([data and API](../../architecture/data-api.md#idempotent-retries-and-receipts)). |
| Exact exceptional pickup cutoff (`special`, `specialcode`) | 3 | Seven calendar days from the notification; display the server's timestamp with its zone. Phase 05 wording. |
| Wordmark typeface licensing; trademark clearance | 4 | Already pending for Logo A ([brand README](../../brand/README.md#outstanding-qualification)). Not a review blocker. |
| Illustrative photography rights (`cafe.png`, store and home frames) | 4 (distribution only) | `cafe.png` is the existing AI-generated landing illustration; its terms are already unresolved. Replace before any public use. |
| Supported device classes; native appearance qualification (icons, tint, splash) | 4 | Needs devices; phase 07 and the separate native environment assignment. |
| Background proximity pilot markets (`nearby`, `preferences`) | 3 | Launch stays foreground-only; pilots need separate approval (phase 06). |

None is a design acceptance blocker. The corrections in F-01 to F-03 come from this review, not from Astra's list.

## Conclusion

**Ready subject to limited corrections.**

The package is complete and intact, safe to open, consistent with its own manifest and inventories, aligned with the approved tokens, Logo A and decisions 18 to 20, and its prototype works as a local simulation in Chromium. Its Phase 04 to 06 designs follow the business flow and contracts closely, including program-specific inputs, the inclusive visit minimum, single-valid-code editing, the private web claim, capped-offer identity, conditional parking, settlement recovery and outage receipts.

Recommended Astra corrections, by source file, before these frames guide Phase 04:

1. F-01: ordinary-claim pending and settlement wording in the listed `CUS-04`, `WEB-04` and `CSH-04-024`, `062`, `063` frames and their catalog rows.
2. F-02: `CSH-04-040`, `CUS-04-043`, `WEB-04-026` and the `pay-integrated` destination.
3. F-03: the 48 `choose` and `multiqr` reflow studies.
4. F-09: per-component specifications for the Phase 04 components.

The minor findings can follow in the same revision. The original archive was not edited; corrected files would come as a new Astra delivery.

Design acceptance is for the owner, after ChatGPT's independent review. This review does not start Phase 04.
