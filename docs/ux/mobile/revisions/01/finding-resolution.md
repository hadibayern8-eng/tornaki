# Revision 01 · finding resolution register

The [original review](../../final-review.md) stays as the historical record. This register records how each of its findings, plus the parked-sale handoff gap, was resolved in revision 01. Paths are package paths: the files are in [files/](files/), and every one is listed with checksums in [change-manifest.csv](change-manifest.csv). Evidence is summarised here and detailed in [validation-report.md](validation-report.md).

Status values: **Resolved** means the visual correction and the behavioural check are both complete. **Resolved, provisional** meant resolved, but the convention it used still needed an owner decision (only F-04, now settled by decision 22). **Pending** means not resolved.

## Summary

| ID | Finding | Status | Owner approval needed |
|---|---|---|---|
| F-01 | Ordinary purchase shown with a separate settlement wait | Resolved | No |
| F-02 | Paid-but-unsettled state after Confirm paid | Resolved | No |
| F-03 | Reflow studies drop critical content | Resolved | No |
| F-04 | Mixed numeral systems in Arabic | Resolved (provisional at `3f3790e`; settled by owner decision 22) | Received: decision 22 |
| F-05 | Merchant name transliterated | Resolved | No (a retailer-published localized name would be a separate field) |
| F-06 | Scan phase stated inconsistently | Resolved | No |
| F-07 | Exclusive programs missing from tiles | Resolved | No |
| F-08 | Prototype dead end and sticky reading mode | Resolved | No |
| F-09 | Generic component specifications | Resolved | Proposed measurements stay proposals until approved |
| F-10 | Reference SVGs without viewBox | Resolved | No |
| F-11 | No LBP example | Resolved | No |
| Gap | Same-shop parked-sale resumption not drawn | Resolved (refusal states corrected in closure R01-03) | No |

## F-01 · Ordinary purchase settlement

- **Original finding.** Ordinary claims showed "Claim recorded · Waiting for settlement" and a "Check status" step before the purchase settled. Cashier copy said "Settlement is separate".
- **Root cause.** The ordinary path reused the promotional settlement vocabulary. In the contract ([data and API: checkout transactions](../../../../architecture/data-api.md#checkout-transactions)), an authenticated ordinary claim commits the purchase, claim, enrollment, progress and ledger entries in one transaction, with no settlement actor.
- **Correction.** The sequence is now: scan registered (cashier released), then sign-in if needed (private claim held until the earlier of 24 hours or program end), then **Confirming claim** (one request in flight), then the confirmed result. An interrupted request recovers status by the original transaction (`claim-interrupted` → "Check status"). Changes:
  - Titles: "Claim recorded" became "Confirming claim", "Group pending" became "Confirming group", and so on.
  - Bodies: "Recording the purchase and its stamps together", with no usable credit before confirmation.
  - Cashier copy: "Credit is added when they claim".
  - Saved claims on Home now read "Finish claim CC-1042" and open the restored private claim.
  - The history row became "Purchase settled", pointing to the confirmed result. History no longer lists an in-flight claim as a purchase.
- **Affected paths.** `CUS-04-033 pending`, `CUS-04-035 multipending`, `CUS-04-037 expending`, `CUS-04-030 choose-lunchpending`, `CUS-04-029 claim-interrupted`, `CUS-05-013 home-saved`, `CUS-05-057 history` (each iOS and Android, English and Arabic); `WEB-04-008`, `WEB-04-009`, `WEB-04-018`, `WEB-04-020`, `WEB-04-015 webchoose-lunchpending` (web, English and Arabic); `CSH-04-024`, `CSH-04-062`, `CSH-04-063`. Data: `Screen-content.json`, `Screen-Specifications.json`, `Screen-State-Matrix.csv`, `Screen-Inventory.csv`, `Reusable-State-Rules.csv`, `English-Arabic.csv`, `Rendered-copy.json`, `Critical-actions.csv` (Finish signup row), `Recovery.md`, `Product-Compliance.md` (row A), role-flow diagrams for affected journeys, `Open.html`.
- **Evidence.** Before/after renders for all 50 frames show visible changes confined to the edited copy. In the browser, journey A reads Review purchase > Confirming claim > Purchase settled. Journeys A, B, C, D, F, AD, AJ and AK were walked with Next and Back in two platform and language combinations without error.
- **Remaining limitations.** None for the design. The pending-claim chip "Pending confirmation" on the review screen is unchanged (the claim has not been sent yet).

## F-02 · Promotional sale settlement

- **Original finding.** After a successful Confirm paid, `CSH-04-040` showed "Payment confirmed · Waiting for the final settlement record" with a "Check settlement" step. Customer and web frames showed "Settlement is still pending".
- **Root cause.** A transient client moment was drawn as a resting server state. The contract settles in the Confirm paid transaction; "Settlement pending" exists only after a lost acknowledgement.
- **Correction.**
  - `CSH-04-040 paid` is repurposed (identifier kept) as **Confirming payment**: "One request records payment and settlement together. Keep the receipt. Do not charge again." It leads to the settled sale.
  - `CSH-04-039 pay-integrated` now says the verified POS event settled the sale once, and goes straight to the settled sale.
  - `CUS-04-043 paidcustomer` and `WEB-04-026 webpaidcustomer` are repurposed (identifiers kept) as **Waiting for the shop**: the offer is still approved and awaiting the shop's payment confirmation; do not pay again. This is a re-read of the approved state, not a new server state.
  - `CSH-04-042 lost` (Settlement pending) is unchanged, as is its recovery by the original reference. Identity verification, eligibility, slot hold, provisional credit, version checks, idempotency, void restrictions and duplicate protection are untouched.
- **Affected paths.** The four frames above (each platform and language), `Critical-actions.csv` (Confirm paid row), `Recovery.md`, `Product-Compliance.md` (row G), the data files listed under F-01, and journeys G and AC.
- **Evidence.** Journey G reads Confirm POS payment > Confirming payment > Waiting for the shop > Sale settled > Offer settled. The integrated-POS hotspot leads to the settled sale (hotspot click test).
- **Remaining limitations.** The `paid` and `paidcustomer` keys keep their original names for traceability; their meaning is documented here and in the specifications.

## F-03 · Accessibility reflow studies

- **Original finding.** In all 24 `choose` studies, the options were reduced to "3 + 1 + 4" and "1". The 24 `multiqr` studies omitted the program inputs.
- **Root cause.** The studies were simplified compositions rather than reflowed screens.
- **Correction.** All 48 studies were regenerated in the original visual language: same logo, QR artwork, colours, card and button geometry, and text-scale rules measured from Astra's studies (English line height 1.44, Arabic 1.75).
  - **Choice studies** show the purchase reference and total, the sharing group with "3 coffee stamps / 1 bakery visit / 4 café points" and the zero-sandwich note, and the Breakfast and Lunch exclusive options with "Replaces all shared credit". The choice is made on the option rows, and the studies end with the instruction to tap an option.
  - **Multi-QR studies** show the reference, the transaction total and currency, each program's input (including 0 sandwiches and US$4.50 eligible), the visit qualification, the countdown, the QR with its quiet zone, and both actions.
  - Text never shrinks; frames grow vertically.
- **Affected paths.** `06-System-States/accessibility/CUS-04-030-choose-{en,ar}-{320,390,460,768}-{100,150,200}` and `CSH-04-021-multiqr-…` (48 SVG and 48 PNG).
- **Evidence.** All 48 were rendered and inspected, including every 320-wide 200% case in both languages. No clipping, no truncated or shrunk text, and every unit is present.
- **Remaining limitations.** Static design studies; native Dynamic Type and Android font scaling are untested.

## F-04 · Arabic numerals

- **Original finding.** Arabic frames mixed Arabic-Indic digits in prose with Latin digits in fields.
- **Root cause.** No numeral rule tied to the implemented formatter.
- **Correction.** Every displayed number in Arabic uses Latin digits with the implemented `ar-LB-u-nu-latn` separators:
  - amounts as `formatSpend` prints them: `9 US$`, `4,50 US$`, `450.000 ل.ل.`;
  - dates `14 كانون الأول 2026`, times `10:20`, counts and countdowns in Latin digits;
  - codes, phone numbers and references were already Latin.
  
  Bidirectional isolation is preserved. Converting Arabic-Indic digits (bidi class AN) to Latin digits (EN) would otherwise reorder runs such as `G-043 · 9 US$ · 3`, so every Latin run inside Arabic text (amount, reference, merchant name) is wrapped in U+2066 … U+2069, as `packages/i18n` `isolateLtr` does. Arabic-Indic input remains accepted (prototype exercise and `parseSpend`). Input fields keep their machine-entry values. The rule is recorded in `Patterns.md`.
- **Affected paths.** 287 Arabic frames, 12 Arabic store proofs (re-rendered because they embed corrected screens), 9 component specimens, the Arabic strings of every catalog and specification, and `Patterns.md`.
- **Evidence.** Rendered Arabic frames were inspected: amounts and references read in the correct order. The first pass showed "$US 9" and a scrambled reference run, and that is what led to the isolation rule. No paragraph needed more lines after conversion. The cashier header widens by 11 px within its 358 px bar.
- **Remaining limitations.** Provisional at `3f3790e`; **the owner approved the display convention as decision 22** (closure R01-05). Two implementation risks are recorded for phase 04 and are not changed here, because runtime code is out of scope:
  - `parseSpend` strips "," as grouping, so an Arabic user typing the displayed decimal comma (`4,50`) would enter 450.
  - The Arabic formatter groups LBP with "." (`450.000`), which `parseSpend` rejects for LBP.

## F-05 · Merchant naming

- **Original finding.** Arabic frames transliterated "Cedar Cup" as "سيدر كب"; Arabic studies used a translated descriptor.
- **Correction.** The published name "Cedar Cup" is used everywhere, isolated in Arabic text. The studies use the published long name "Cedar Cup Coffee and Artisan Bakery". Brand artwork is never mirrored.
- **Affected paths.** 299 Arabic frames, the 24 Arabic multi-input and lost-acknowledgement studies (shop line only; the content below moves up or down accordingly), the regenerated studies, catalogs and specifications.
- **Evidence.** No "سيدر كب" remains in the assembled package (search in validation report).
- **Remaining limitations.** A retailer-published localized name would need its own data field; none exists today.

## F-06 · Scan phase mapping

- **Correction.** `Structure.md`: phase 04 scans from the quick-entry screen `CUS-04-088` (a primary button, no shell); phase 05 adds the customer shell with the separate Scan action (C02) above the bar. `Component-use.csv` (C02) says the same. The phase lists, roadmap and feature availability are unchanged.
- **Evidence.** Text review against decision 19 and the phase mapping.

## F-07 · Program candidate consistency

- **Root cause.** The sample data never placed the Breakfast and Lunch programs at the shop; Lunch would also have qualified for purchase D.
- **Correction.** Scenario model:
  - Breakfast card and Lunch card are exclusive Visit cards at Cedar Cup · Gemmayzeh, each with an inclusive US$4 minimum.
  - Purchase D (US$9.00) qualifies for the sharing group, Breakfast and Lunch, so the customer and web choice screens show three option rows and the cashier preview lists both exclusive cards.
  - Purchase AJ (US$4.50, nothing else qualifying, below the Bakery visits US$5 minimum) offers only the two exclusive cards, as before.
  - The cashier tiles (`CSH-04-007 tiles`, `CSH-04-064 checkout`) gain the two tiles, marked "Exclusive", and the scroll frames grow by 262.
  - On the customer choice screens the two shortcut buttons were removed: "Use exclusive card" became ambiguous with two exclusive cards. The option rows are the controls, and a line explains that nothing is credited before confirmation.
- **Affected paths.** `CUS-04-030 choose`, `WEB-04-015 webchoose`, `CSH-04-016 preview`, `CSH-04-007 tiles`, `CSH-04-064 checkout` (all variants), plus catalogs and specifications. The phase 03 read-only `tiles-baseline` is unchanged; it shows an earlier time.
- **Evidence.** Rendered and inspected. In the browser, the Lunch row opens the lunch review.

## F-08 · Prototype navigation

- **Correction.**
  - The Lunch result opens history (native, "View history"; its sibling Breakfast result does the same) or the web receipt (web, "View receipt"), instead of sign-in.
    *Superseded for the native result by closure R01-02 (below): the native Lunch and Breakfast confirmations now end with **Done**, returning to the phase 04 quick entry `CUS-04-088`. The web result still opens its web receipt. This entry records the behavior at `3f3790e`.*
  - Scenario R still switches to Arabic at 150%, but moving to another scenario restores the previous language and text scale, unless you changed them yourself while in R.
  - Mobile-web Arabic back hotspots are named "رجوع".
- **Evidence.** Real clicks in Chromium (validation report).

## F-09 · Component specifications

- **Correction.** All 74 components in `Library.json`, `Components.csv` and the component viewer now have their own specification fields:
  - purpose, anatomy, layout and measurements, interaction area;
  - sizing, large text and overflow;
  - shape and token roles, typography;
  - variants, states (interaction and server-driven);
  - accessibility, focus, keyboard;
  - RTL and bidirectional content, platform differences;
  - phase availability, usage and authorization restrictions, and representative screens.

  Every measurement is tagged: approved token [T], measured from the frames [D], proposed in `proposed.json` [P], or engineering decision pending [E]. The phase 04 components (tiles, steppers, total, eligible-spend and receipt fields, option rows, scanner, QR and countdown, reference cards, active and parked sale cards, banners, pending and recovery panels, permission and outage states) are specified from measured geometry. The specification also notes where the frames and `typography.json` disagree, and the Android pill button radius. Specimens that no frame uses are labelled "Specimen only". `packages/tokens` is unchanged.
- **Evidence.** The viewer loads all 74 specimens and 370 references in Chromium.
- **Remaining limitations.** [P] and [E] items are proposals and open engineering decisions, not approved tokens.

## F-10 · SVG scalability

- **Correction.** A `viewBox="0 0 W H"` taken from the existing width and height was added to the 74 component specimens and 39 role-flow diagrams. Diagrams regenerated for changed journeys carry it too.
- **Evidence.** All parse, and geometry is untouched (only the root element changed).

## F-11 · Lebanese pound checkout

- **Correction.** A new scenario at Harbor Pages · Gemmayzeh, using the implemented currency rules (LBP has 0 minor digits) and formatter (`LBP 450,000`; Arabic `450.000 ل.ل.`):
  - `CSH-04-066 lbpinput`: transaction total LBP 450,000, 2 notebooks, 0 bookmarks, Book points marked "USD program · Not for LBP sales", and "One reader visit qualifies · Minimum LBP 450,000 · Inclusive";
  - `lbpinput-wrongcurrency`: recovery for a USD program, with no conversion;
  - `CSH-04-067 lbppreview`: "Exact LBP 450,000 minimum met";
  - `CSH-04-068 lbpqr`: summary with every input;
  - `CUS-04-093 lbpdone`: the confirmed receipt.

  All in iOS and Android, English and Arabic, added to the inventory, matrix, specifications, catalogs, phase mapping (04) and a new journey **AL**.
- **Remaining limitations.** Synthetic programs (Notebook stamps, Bookmark card, Reader visits) exist only for this example.

## Handoff gap · parked-sale resumption by a colleague

- **Correction.** No new role, permission, endpoint or rule. "With permission at the same shop" is read as an active cashier or manager assignment at that shop. States:
  - `CSH-04-037 queue-colleague`: the shop's parked sales from any cashier, with who parked each;
  - `CSH-04-038 resume-colleague`: resume by reference, with the approval check before any discount;
  - `resume-denied`: no active assignment there;
  - `resume-revoked`: the assignment ended while the queue was open;
  - `resume-othershop`: a sale from another shop;
  - `resume-changed`: already settled; nothing to resume.

  Parking stays conditional on POS capability. New journeys: **AM** (colleague resumes and settles) and **AN** (refused or overtaken). `Critical-actions.csv` (Park or resume) gains the assignment and shop conditions.
- **Evidence.** Rendered, inspected and walked in the browser.

## Closure amendment · R01-01 to R01-05

Findings from ChatGPT's independent review of `3f3790e`, resolved in the final amendment to revision 01. Evidence: [validation report, closure](validation-report.md#closure-amendment--december-14-2026).

| ID | Status | Owner approval needed |
|---|---|---|
| R01-01 Assembly script could delete an arbitrary folder | Resolved | No |
| R01-02 Phase 04 confirmation opened phase 05 history | Resolved | No |
| R01-03 Parked-sale refusal disclosed another shop's sale | Resolved | No |
| R01-04 LBP scenario lacked an LBP spend program | Resolved | No |
| R01-05 Numeral documentation contradiction | Resolved | Received: decision 22 |

### R01-01 · Assembly script safety

- **Finding.** With `-Force`, the script recursively deleted any existing destination that was not inside the repository: a parent of the repository, a drive root, an unrelated folder or a junction target would have qualified. Containment used a plain string prefix.
- **Root cause.** The replacement step trusted `-Force` instead of the destination's identity, and deleted before building.
- **Correction.** `assemble.ps1`, rewritten. Every check below happens before anything is written:
  - The destination is canonicalized.
  - Refused destinations: drive roots, network paths, the repository and anything inside it, any ancestor of the repository, protected system, profile and temporary folders, and anything inside Windows, Program Files or ProgramData.
  - Every existing component of the path is checked for junctions and symbolic links.
  - Containment compares whole directory names.
  - Manifest paths must be relative and forward-slashed, with no empty, `.`, `..`, reserved-name or trailing-dot segments, no invalid characters, no colon or backslash, and no case-insensitive duplicates.
  - The package is built in a fresh sibling staging folder and validated completely: checksums, sizes, no extra files, every relative reference inside the package. Only then is it renamed into place.
  - An existing destination is replaced only with `-Force`, only if it carries the `.tornaki-assembly.json` marker matching its own `Asset-Manifest.csv`, contains only files that manifest lists, and has no reparse points. Ownership is checked again just before the swap. If the swap fails, the previous assembly is renamed back.
  - A failed build removes only the staging folder it created.
  - A pre-marker assembly is never adopted or deleted. The script prints a non-destructive migration (rename it aside), which was applied to the existing `E:\Tornaki-Design\Revisions\01`, kept as `01.legacy-20261214`.
- **Affected paths.** `revisions/01/assemble.ps1`, `README.md`, `docs/ux/mobile/README.md`.
- **Evidence.** 22 positive and negative cases in isolated fixtures (validation report).
- **Follow-up correction (final closure review).** The ownership check above compared the manifest checksum and file names but not the content of the files, and it ignored folders. `-Force` could therefore discard hand-edited files inside a previous assembly. Now:
  - Every listed file is checked against its recorded size and SHA-256 before replacement.
  - A missing listed file, an unlisted file or an unlisted folder (empty ones included) causes refusal.
  - An unsafe, duplicated, case-colliding or file-versus-folder manifest path causes refusal.
  - Every entry is checked for a reparse point before it is entered.
  - Destination safety and ownership are checked again immediately before the swap.
  - A destination that did not exist when the run began is never replaced.
  - After the swap, the previous assembly is deleted only if it still verifies.
  
  A refused or failed run removes only its own staging folder. Evidence: the follow-up section of the [validation report](validation-report.md).

### R01-02 · Phase 04 confirmation navigation

- **Finding.** `CUS-04-030 choose-lunch` opened `CUS-05-057 history`, a phase 05 screen, from a phase 04 flow.
- **Root cause.** Revision 01 copied the Breakfast result's "View history" pattern. The same Astra pattern sat on every phase 04 claim confirmation.
- **Correction.** The phase 04 claim confirmations `choose-lunch`, `exdone` (Breakfast), `multidone`, `onevisit`, `promodone` and `lbpdone` now end with **Done** ("تم"), which returns to the phase 04 quick-entry screen `CUS-04-088`. The confirmation itself keeps the transaction reference and the confirmed credit. History stays phase 05 and remains reachable from phase 05 screens. Web confirmations keep the phase 04 web receipt. No authenticated customer is sent to sign-in.
- **Not changed (recorded, not redesigned).** Astra's original phase 04 states that link to later destinations are composite elements gated per component by `Structure.md`:
  - `confirmed` links to Reward (05) and Receipt (05);
  - `claim-expired`, `eligible-used`, `held-failed`, `held-voided` and `check-used` link to History (05);
  - `camera`, `scan-denied`, `scan-unavailable`, `claim-self`, `ticket` and the `eligible-*` refusals link to Home (05-06);
  - `check-wrong` links to the pickup code (05), `posted` to the special pickup (05), and `claim-duplicate` to Receipt (05).
  
  Phase 04 implementation must hide or replace these destinations until their phases are authorized.
- **Affected paths.** The six records above (iOS and Android, English and Arabic), specifications, matrix, catalogs, rendered copy, reusable state rules, `Open.html`.

### R01-03 · Non-disclosing parked-sale refusal

- **Finding.** `resume-othershop` named another shop and a sale reference.
- **Correction.**
  - `resume-othershop` and `resume-denied` are now the same generic result. English: "Sale unavailable · This sale is unavailable in your current shop context. Return to parked sales." Arabic: "العملية غير متاحة · هذه العملية غير متاحة في سياق متجرك الحالي. عد إلى العمليات المعلّقة." Neither shows a shop, retailer, reference, status, customer, receipt or payment detail. Specified as identical to the response for a reference that does not exist.
  - `resume-revoked` no longer names or describes the sale.
  - `resume-colleague` no longer suggests that an assignment alone authorizes. The specification now states that the server rechecks the active assignment **and** the actor's existing checkout capabilities ([roles and permissions](../../../../product/roles-permissions.md)) on every step. No new role, permission or endpoint. Whether the business flow's "with permission at the same shop" means more is an open phase 04 question.
  - The authorized same-shop colleague still resumes (AM) and still sees an already settled sale (`resume-changed`).
- **Affected paths.** The four `CSH-04-038` refusal and resume states, `Critical-actions.csv`, `Product-Compliance.md`, component C50, journey AN, catalogs and specifications.

### R01-04 · LBP eligible spend

- **Correction.** Scenario AL adds **Stationery points**, an LBP spend target that uses the existing contract (points = floor(eligible spend ÷ `unitMinor`) × `pointsPerUnit`): `unitMinor` LBP 50,000, 1 point per unit, reward at 20 points.
  - Purchase: total LBP 450,000; 2 notebooks; 0 bookmarks; Stationery eligible spend LBP 200,000, giving 4 points; Book points (USD) not applicable.
  - The visit qualifies on the LBP 450,000 total (inclusive minimum); the spend program reads only its own LBP 200,000.
  - Carried through `lbpinput` (new field), `lbppreview`, `lbpqr` and `lbpdone`, plus the catalogs and specifications. `lbpinput-wrongcurrency` is unchanged: its USD mismatch still applies.
- **Units.** LBP has 0 minor digits; Arabic amounts are `200.000 ل.ل.` as the formatter prints them. No exchange rate.

### R01-05 · Numeral documentation

- **Correction.** `Patterns.md` records decision 22 and removes "Arabic prose may use local digits". It distinguishes five things:
  1. the display convention (approved);
  2. accepted input (Arabic-Indic digits normalized, leading zeros kept, ambiguous input refused);
  3. locale formatting (ar-LB separators);
  4. exact monetary parsing (not approved as implemented);
  5. bidirectional isolation.
  
  Arabic-Indic digits remain only as input-normalization examples (the prototype exercise and its regular expression). The README, this register, the screens contract and the status, handover and mobile README documents now record the convention as decided. No compliant Arabic screen was regenerated.
