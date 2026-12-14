# Revision 01 · validation report

Evidence for the [finding register](finding-resolution.md). The checks ran on December 14, 2026, on Windows 10, against the package assembled by [assemble.ps1](assemble.ps1) at `E:\Tornaki-Design\Revisions\01`. Screenshots, renders, comparison images and scratch tooling stay outside Git (the session scratch folder). The previous review's checks of the unchanged original files were not repeated; the originals are verified here by checksum.

**What this evidence covers.** Static analysis, rendering in a desktop Chromium, and simulated interaction in the local prototype. It does not cover native iOS or Android rendering, device fonts, camera behaviour, VoiceOver, TalkBack, Dynamic Type, Android font scaling, store review or production readiness.

## Tooling

| Tool | Use | Where |
|---|---|---|
| Chromium 159 through the repository's existing Playwright 1.65.2 | Rendering SVG to PNG, browser regression | Existing install; no dependency added |
| Liberation Sans and Mono 2.1.5, Noto Sans Arabic, Noto Naskh Arabic Bold, Libre Baskerville (all SIL OFL 1.1) | The exact families the frames name, for faithful rendering and text measurement | Downloaded to the scratch folder only; not committed, not installed on the system, not added to the app |
| Python 3.11 with Pillow 10.3, standard XML parser | Building, wrapping, image comparison, data regeneration | Existing |
| Windows PowerShell 5.1 | Assembly script | Built in |

## A · Original package integrity

| Check | Result |
|---|---|
| 3,143 original files under `final-design/` | **Unchanged.** `assemble.ps1` verified every SHA-256 against `import-manifest.csv`; `git diff` is empty for `final-design/`, `stages-a-b/`, `docs/brand/`, `import-manifest.csv`, `asset-manifest.csv`, `final-review.md` and `review-notes.md` |
| Application code and shared packages | `git diff` empty for `apps/`, `packages/`, `.gitattributes`, `.github/` |

## B · Revised assets

| Check | Result |
|---|---|
| Revision contents | 1,236 package entries: 1,145 replacements (612 SVG, 511 PNG, 10 CSV, 5 JSON, 5 Markdown, 2 HTML) and 91 additions (47 SVG, 44 PNG). Every entry has a finding ID and description in `change-manifest.csv`. |
| Revision files in Git | All staged blobs equal `git hash-object --no-filters`; no file contains CR. The revised CSVs use LF (the originals used CRLF) and keep the UTF-8 BOM. |
| SVG (659 changed or new) | All parse as XML and all have a `viewBox`. No script, event handler, `foreignObject`, `javascript:`, DOCTYPE, entity, `@import` or external reference. Every relative image reference resolves. |
| PNG (555 changed or new) | All verify and fully decode. Screen PNGs are exactly twice their SVG canvas; store proofs are re-rendered at their 1× size. |
| SVG/PNG agreement | Every changed PNG was rendered from its corrected SVG in this run. A PNG whose SVG did not change was left as Astra delivered it. |
| Leftovers in the assembled package | No Arabic-Indic digit in any frame, catalog or specification. The only matches are the input-normalisation regular expression in `Open.html` and the example in `Patterns.md`. No "سيدر كب" anywhere except that example. |

## C · Rendering fidelity and visual regression

| Check | Result |
|---|---|
| Renderer fidelity, before any change | 10 original SVGs (iOS, Android, web, English and Arabic, studies, ticket artwork) re-rendered and compared with Astra's PNGs. Sizes identical. Strong-difference pixels 0.02–0.05% in English and 0.4–0.85% in Arabic. Side-by-side inspection: identical glyphs, Arabic joining and positions; the differences are sub-pixel anti-aliasing. |
| Before/after on every changed frame (555) | The original and corrected SVGs were rendered by the same renderer and compared. Every frame shows a visible change. For the 448 frames of unchanged size, the changed area is 0.03–7.3% (median 0.26%), confined to the edited text, cards or inserted options. 63 frames grew on purpose: tiles +262, the cashier preview, the regenerated studies, and the Arabic multi and lost studies with the published long name. 44 frames are new. |
| Direct inspection | Sheets and full frames were inspected for iOS English and Arabic, Android English and Arabic, web English and Arabic, the store proofs, all four `multiqr` and `choose` cases at 320 × 200% in both languages, and the LBP and parking frames. Checked: text bounds, wrapping, clipping, alignment, font use, hierarchy, colours, artwork. |
| Reflow studies (48) | No clipping. Text is not reduced. Each choice study shows the programs, quantities with units, the sharing credit and each exclusive consequence. Each multi-QR study shows the reference, total and currency, every program input (including zeros), the visit qualification, countdown, QR with quiet zone, and both actions. |

## D · Browser prototype (assembled package)

Headless Chromium 159 in an isolated context with no profile. Every non-`file:` request would have been aborted.

| Check | Result |
|---|---|
| Inventory | 375 design and state records (364 + 11), 42 journeys (39 + 3), 1,402 views (iOS and Android 326 per language, web 49 per language) |
| Every view | 1,402 of 1,402 rendered at 780 px wide and twice the frame height; hotspot counts match; direction correct per language |
| Hotspots | 3,474, all inside their frames and at least 48 × 48. **All 3,474 clicked with real mouse events**: none covered, every one reached its destination. |
| Journeys | All 42 walked with Next and Back in iOS English and Android Arabic: 84 walks, no errors. Journey A: … Review purchase > Confirming claim > Purchase settled. Journey G: … Confirm POS payment > Confirming payment > Waiting for the shop > Sale settled > Offer settled. AL, AM and AN as designed. |
| Targeted interactions (real clicks) | Lunch result opens history (iOS English, Android Arabic) and the web receipt (web Arabic). *Native behavior superseded by closure R01-02: Done returns to the phase 04 quick entry; see the closure amendment.* Scenario R sets Arabic at 150%; moving to scenario A restores English at 0; a text scale the user chose while in R is kept. Mobile-web Arabic back controls are named "رجوع". The corrected choice screen has back, Sharing group, Exclusive · Breakfast and Exclusive · Lunch, with no shortcut buttons. |
| Reading mode | 375 records at 150% and 200%, English and Arabic: paragraph and action counts match, no overflow, "Off" clears it |
| Earning exercise | 4.99 → 0 visits; 5, 5.00, 5.01 → 1; Arabic-Indic input gives the same results; invalid input refused |
| Local operation | 6,119 requests, all `file:` in the package; no storage, cookies, console or page errors; no overflow at 390 px |
| Component viewer | 74 specimens and 370 references load; no overflow at 390 px |

The prototype regression checks data, navigation and hotspot geometry. It cannot see whether artwork is missing; that is covered by the XML and rendering checks in B and C.

## E · Product compliance (corrected designs)

Checked against the [business flow](../../../../product/business-flow.md), [checkout rules](../../../../product/checkout-rules.md), [data and API](../../../../architecture/data-api.md) and [notifications](../../../../product/notifications.md). No new product interpretation was introduced.

| Rule | Result |
|---|---|
| Independent quantities and eligible spend; transaction-wide facts separate | Kept in every input frame; the LBP scenario adds a zero-quantity program and a not-applicable USD program |
| Inclusive Visit minimum (R13) | US$5.00 and LBP 450,000 "meet the minimum exactly"; 4.99 refused; Breakfast and Lunch at US$4 inclusive |
| Sharing versus exclusive | One option for the sharing set and one per exclusive program (D); only exclusive options when no sharing program qualifies (AJ) |
| Five-minute first scan; edit invalidates the old code | Unchanged and consistent; LBP QR uses the same rule |
| Private claim to the earlier of 24 hours or program end; ordinary cashier release | Unchanged; registered-scan copy says credit is added when the customer claims |
| Atomic ordinary claim (F-01) and atomic Confirm paid (F-02) | Corrected; Settlement pending only after a lost result; no second charge or award anywhere |
| Promotional identity, eligibility, slot hold, provisional credit, void restrictions | Unchanged |
| Parking conditional on POS; same-shop resumption by an active assignment; no cross-shop access | Represented (AM, AN); no new role, permission or endpoint |
| Outage receipts, historical entitlement | Unchanged frames |
| Phase availability | New records are phase 04; Scan placement clarified (F-06); no future destination exposed earlier |

## F · English and Arabic

| Check | Result |
|---|---|
| Reused repository keys | `Existing-keys.csv` unchanged; `packages/i18n` unchanged |
| Numerals (F-04) | Latin digits with `ar-LB-u-nu-latn` separators in every Arabic frame and string; amounts exactly as `formatSpend` prints them (`9 US$`, `4,50 US$`, `450.000 ل.ل.`) |
| Bidirectional isolation | Every amount, reference and merchant name inside Arabic text is wrapped in U+2066 … U+2069; rendered order checked visually |
| Merchant names (F-05) | Published Latin names in every Arabic frame, study and catalog |
| New copy | English and Arabic written for every corrected and new frame; Arabic reviewed for meaning and register by the author. **Native-speaker review is still required** before any copy enters `packages/i18n`. |

## G · Repository checks

| Check | Result |
|---|---|
| Assembly script | Run end to end: 3,143 originals and 1,236 revision entries verified; 3,233 assembled files match the combined `Asset-Manifest.csv` exactly (no missing or extra file); 417 relative references resolve; about 70 s |
| Negative tests | A tampered revision file is refused ("Revision file checksum mismatch") and nothing is written; a destination inside the repository is refused |
| Generator checks against the originals | Role-flow diagrams (39 of 39 byte-identical), journey map (identical), exit strings (100%), inventory selection (100%), hotspot-label rule (98%). Every CSV and JSON serialiser round-trips the originals byte for byte, so regenerated files differ only where content changed. |
| Documentation links | 327 links and anchors in the changed repository documents and the revision documents resolve; none broken |

## Defects found and fixed during this work

Recorded so the reviewer can see what the checks caught:

1. Latin digits joined neighbouring Latin runs in Arabic text ("$US 9", a scrambled reference run). Fixed with isolation (F-04).
2. A longer body overflowed its banner. Fixed by growing the containing rectangle.
3. The cashier preview grew without its frame. Fixed in bottom-action detection.
4. The tile pitch was measured across two tiles. Fixed.
5. The reflow caption's second line overlapped the first, and wrapped program inputs ran together. Fixed with item spacing and name-value pairs.
6. Hotspots were dropped on frames changed only by text, the Lunch result still pointed to sign-in, and status pills became hotspots. Found by the browser regression and fixed.
7. Stale `<title>` names on edited frames. Fixed from the corrected record titles.
8. A misplaced `</svg>` hid the Lunch option and helper text on the two web choice frames. Found by XML validation, then fixed and re-rendered.

## Not verified

- Native rendering on iOS and Android, device fonts (decision 20 fonts are not integrated), camera scanning.
- VoiceOver, TalkBack, Dynamic Type, Android font scaling, switch and keyboard control on devices.
- Real POS capability, real providers.

These stay pending until observed.

## Implementation risks observed (not changed here)

- `parseSpend` (`packages/domain/src/programs/spend.ts`) removes "," as grouping, while the Arabic formatter prints a decimal comma ("4,50 US$"). An Arabic user who types what they see would enter 450.
- For LBP the Arabic formatter groups with "." ("450.000"), which `parseSpend` refuses.

Both belong to phase 04 input handling, which needs its own authorization.

## Closure amendment · December 14, 2026

Targeted checks for R01-01 to R01-05 only; the earlier evidence above was not repeated. Same tooling. Assembled at `E:\Tornaki-Design\Revisions\01` with the hardened script.

### Assembly safety (R01-01)

22 cases ran in isolated fixtures under `E:\Tornaki-Design\Tests\asm`: a copy of the minimal repository tree, a junction, and an unrelated folder. Dangerous destinations were only ever refused; the script validates the destination before writing anything, so no recursive deletion was run against a real root, the repository, its parents or a user folder.

| Case | Result |
|---|---|
| New destination: builds, validates (3,233 files plus manifest, all checksums), writes the marker | Pass |
| Replacement of a verified assembly with `-Force`: new marker, no staging or previous folder left behind | Pass |
| Existing assembly without `-Force` | Refused |
| Inside the repository; the repository itself | Refused; nothing written |
| An ancestor of the repository (fixture) | Refused; folder unchanged |
| Drive roots `E:\` and `C:\` | Refused |
| User profile folder; a folder inside Windows; a network path | Refused |
| Unrelated existing folder with a file | Refused; file intact |
| Verified assembly with a foreign file added | Refused; file intact |
| Destination below a junction; a junction as the destination | Refused; junction target intact |
| Duplicate (case-insensitive), escaping (`../`) and backslash manifest paths | Refused |
| Tampered revision file | Refused (checksum mismatch); nothing written |
| Escaping reference in a revision SVG with consistent checksums, replacing a valid assembly | Refused at validation; the previous assembly stayed byte-identical and no staging folder remained |
| Pre-marker assembly at the default location | Refused and left untouched (3,234 files before and after); after the documented rename to `01.legacy-20261214`, the default assembly built in 55 s |

### Design integrity

| Check | Result |
|---|---|
| Original package, brand assets, Stage A and B, applications, packages, lockfiles, `.gitattributes`, CI | `git diff` empty; all 3,143 originals verified by checksum on assembly |
| Revision entries | 1,252 (1,161 replacements including the combined manifest, and 91 additions), every one with a finding ID and description. Since `3f3790e` only the intended frames changed: 13 records × 8 files, and the AN role-flow diagram. Re-rendering is deterministic for every other frame. |
| Changed SVG (53) and PNG (52) | All parse; one closing tag each; no active content; all PNGs decode at 2× their canvas |
| Visual regression (563 frames against the original renders) | Every change visible and localized; no problems. Inspected directly: LBP input, preview, QR and confirmation (English and Arabic), the refusal and revoked states (English and Arabic), and the Breakfast and Lunch confirmations. |

### Prototype (assembled package, Chromium 159)

| Check | Result |
|---|---|
| Inventory and geometry | 375 records, 42 journeys, 1,402 views rendered; 3,474 hotspots in bounds, at least 48 × 48, **all clicked** to their destinations |
| Journeys | 42 walked twice (iOS English, Android Arabic): no errors. AN reads Parked sales > Sale unavailable > Shop access removed > Sale unavailable > Sale already changed. |
| Phase 04 confirmations (real clicks) | `choose-lunch` (iOS English, Android Arabic), `exdone`, `multidone`, `onevisit`, `promodone` and `lbpdone` reach `quick` (phase 04). The web lunch result reaches `webreceipt`. History (phase 05) is still reached from Home (phase 05). |
| Non-disclosure | `resume-othershop` and `resume-denied` have identical copy in both languages; no reference, shop name or status anywhere in them; `resume-revoked` shows no reference |
| LBP eligible spend | English and Arabic frames carry the LBP 450,000 total, the separate Stationery eligible spend (LBP 200,000; Arabic `200.000 ل.ل.`, input `200000`) and 4 stationery points through input, preview, QR and confirmation |
| Reading mode, earning exercise, language and platform switching, scenario R | Unchanged results: all pass |
| Local operation | 5,336 requests, all local `file:`; no storage, cookies, console or page errors; component viewer: 74 specimens, all references resolve |

### Documentation

Decisions 21 to 23 are recorded in status, baseline (R14), the business flow, notifications, screens, the brand README, the mobile README, this revision's README and the handover. No current document still presents them as pending. Approval and implementation are kept apart: R14 and decision 22 are approved and not implemented. Links checked in the commit.

### Not verified

Unchanged from above: native devices, device fonts, accessibility technology, camera. The Arabic runtime alignment and monetary parsing defects are recorded, not fixed.

## Follow-up · assembly replacement safety (final closure review)

Only `assemble.ps1` and the revision documentation changed; no design asset was regenerated. The test suite reran in full under `E:\Tornaki-Design\Tests\asm` (36 cases): the 22 cases above, all passing again, plus 14 new cases. Every edited assembly below started as an unmodified copy of a verified one, so each refusal is caused only by the stated change.

| Case | Result |
|---|---|
| Control: an unmodified copy of a verified assembly, with `-Force` | Replaced; no staging or previous folder left |
| A listed file edited with the size unchanged | Refused (checksum differs); the edit kept |
| A listed file edited with the size changed | Refused (size differs); the edit kept |
| A listed file deleted | Refused (missing); the rest kept |
| An empty folder added | Refused; the folder kept |
| A file added in a new folder | Refused; the file kept |
| A junction inside the assembly | Refused before traversal; the junction and its target untouched |
| Asset-Manifest.csv with a duplicated path, a case-colliding path, `../` or a path that is also a folder, with the marker re-signed to match | Refused each time |
| A marker belonging to another tool | Refused |
| A destination that appears while the script runs (no `-Force`, absent at start; a verified assembly renamed into place) | Refused at the swap; the new folder byte-identical; no staging folder left |
| A verified destination edited while the script runs (`-Force`) | Refused at the swap; the edit kept; no staging or previous folder left |

The default assembly at `E:\Tornaki-Design\Revisions\01` was verified file by file and rebuilt with `-Force` (177 s: 3,233 files match, 417 references resolve).
