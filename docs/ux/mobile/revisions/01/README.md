# Mobile design · revision 01 (technical corrections)

**Status: corrected design candidate with its [closure amendment](#closure-amendment--december-14-2026), accepted by the owner on December 15, 2026 (owner decision 27) as the approved implementation design reference.** Revision 01 is Claude's technical correction of Astra's final mobile design package, done on the owner's instruction instead of returning the package to Astra. It resolves the findings of the [independent technical review](../../final-review.md) (F-01 to F-11) and adds the parked-sale resumption flow that review identified as undrawn. After ChatGPT's review, the owner accepted it under decision 27. That acceptance makes it a design reference only: it does not approve proposed measurements, Astra's open decisions, mobile fonts, Logo A integration or any future-phase functionality ([pending owner decisions](#pending-owner-decisions)), and phase 04 stays on hold.

| What | Where | State |
|---|---|---|
| Astra's original package | [../../final-design/](../../final-design/) | Unchanged: all 3,143 files, verified against [import-manifest.csv](../../import-manifest.csv) |
| The original review (historical) | [../../final-review.md](../../final-review.md) | Unchanged |
| This revision: replacements and additions only | [files/](files/) | Paths mirror the package |
| Every changed or added file, with checksums | [change-manifest.csv](change-manifest.csv) | One row per file |
| How each finding was resolved | [finding-resolution.md](finding-resolution.md) | F-01 to F-11 and the parked-sale gap |
| Evidence | [validation-report.md](validation-report.md) | Integrity, rendering, browser, product and localization checks |
| Assembly | [assemble.ps1](assemble.ps1) | Builds the complete corrected package outside the repository |

## Reviewing the corrected design

The revision holds only the files that changed, so it is assembled with the originals into one complete package before review. Nothing needs installing, and no Docker, Expo, backend or network is used.

1. Assemble (Windows PowerShell 5.1 or later):

   ```powershell
   powershell -ExecutionPolicy Bypass -File "E:\Tornaki\docs\ux\mobile\revisions\01\assemble.ps1"
   ```

   It writes `E:\Tornaki-Design\Revisions\01\`, or the folder given with `-Destination <folder>` (outside the repository). To rebuild later, add `-Force`: it replaces **only** an unmodified folder this script made: its `.tornaki-assembly.json` marker must match its own `Asset-Manifest.csv`, every listed file must be present with its recorded size and SHA-256, and there must be no other file or folder (empty ones included) and no junction or link. A folder you edited by hand is refused and left as it is; move it aside or choose another `-Destination`. A destination that appears while the script runs is never replaced. The new package is built and fully validated in a staging folder first, so a failed run leaves the previous assembly as it was.

   The script refuses, before writing anything: drive roots, network paths, the repository and anything inside it or above it, Windows, program, profile and temporary system folders, paths through junctions or symbolic links, any existing folder it did not make, unsafe or duplicate manifest paths, files whose checksums do not match, and references that leave the package.

   **One-time migration.** An assembly made before the marker existed is never adopted or deleted automatically. If the script reports one at the default location, move it aside and assemble again:

   ```powershell
   Rename-Item -LiteralPath "E:\Tornaki-Design\Revisions\01" -NewName "01.legacy-20261214"
   powershell -ExecutionPolicy Bypass -File "E:\Tornaki\docs\ux\mobile\revisions\01\assemble.ps1"
   ```

   Delete the `.legacy` folder yourself once you no longer need it. The marker is an assembly record only: it is not listed in `Asset-Manifest.csv` and does not change the package inventory.

2. Open the corrected prototype, the component viewer and the summary:

   ```powershell
   Start-Process "E:\Tornaki-Design\Revisions\01\07-Prototypes\Open.html"
   Start-Process "E:\Tornaki-Design\Revisions\01\01-Design-System\components\Index.html"
   Start-Process "E:\Tornaki-Design\Revisions\01\00-Start-Here\Executive-Summary.pdf"
   ```

   The header of the prototype reads "Design prototype · Revision 01". Scenarios to start with: **A** (ordinary claim), **D** (sharing or one of two exclusive cards), **G** (capped offer and Confirm paid), **I** (lost acknowledgement), **R** (Arabic, 150% reading), and the new **AL** (Lebanese pound sale), **AM** (a colleague resumes a parked sale) and **AN** (resume refused or overtaken).

## What changed, in short

| Finding | Correction |
|---|---|
| F-01 | Ordinary claims show one request in flight ("Confirming claim"), then the confirmed result. The cashier is released at scan registration. No ordinary-purchase settlement step remains. |
| F-02 | Confirm paid is one atomic request ("Confirming payment"), then the settled sale. "Settlement pending" only follows a lost or unknown result. The customer sees the offer still awaiting the shop's confirmation, never a paid-but-unsettled state. |
| F-03 | All 48 `choose` and `multiqr` reflow studies regenerated with every program, quantity, unit, total, reference, countdown, QR and action. |
| F-04 | Arabic numbers follow the implemented formatter: Latin digits, decimal comma, grouping dot, and amounts as `4,50 US$` or `450.000 ل.ل.`. Latin runs are isolated. Approved as owner decision 22 (display convention; runtime parsing not approved). |
| F-05 | "Cedar Cup" kept as published in every Arabic frame, study, specimen and catalog. |
| F-06 | Phase 04 scans from the quick-entry screen; the separate Scan control arrives with the customer shell in phase 05. |
| F-07 | Breakfast and Lunch are exclusive Visit cards on the Gemmayzeh tiles (inclusive US$4 minimum). Purchase D offers the sharing group and both exclusive cards. |
| F-08 | The native Lunch confirmation ends with **Done**, returning to the phase 04 quick entry `CUS-04-088`; the mobile-web result still opens its web receipt (closure R01-02; at `3f3790e` the native result opened history, now superseded). Scenario R no longer leaves Arabic at 150% after you move to another scenario; Arabic web back controls are named "رجوع". |
| F-09 | All 74 component specifications rewritten per component, with each measurement marked as approved token, measured from the design, proposed, or pending decision. The viewer shows them. |
| F-10 | `viewBox` added to the 113 component specimens and role-flow diagrams. |
| F-11 | New Lebanese pound checkout at Harbor Pages, in English and Arabic: inputs, currency mismatch, preview, QR and confirmed result, with the exact inclusive minimum. |
| Gap | A second cashier with an active assignment at the same shop resumes a parked sale, with refusals for no assignment, revocation, another shop and an already settled sale. |

Details, paths and evidence: [finding-resolution.md](finding-resolution.md).

## The executive summary and design-system PDFs

The two PDFs are Astra's originals and are **not regenerated**. Where they show material that revision 01 corrects, this section supersedes them:

- Arabic screens in both PDFs show Arabic-Indic digits and "سيدر كب". The corrected convention is F-04 and F-05.
- Any ordinary purchase shown waiting for settlement, and any "Payment confirmed · settlement pending" state, are superseded by F-01 and F-02.
- Component descriptions in the design-system PDF are superseded by the specifications in `01-Design-System/components/Library.json`, `08-Developer-Handoff/Component-Specifications/Components.csv` and the component viewer.
- The choice screen showing two shortcut buttons is superseded by the option rows of F-07.

## What this revision does not do

- It changes no application code, `packages/tokens`, `packages/i18n`, brand asset, font, configuration or CI file. Phase 03 stays closed; phase 04 is not started.
- It decides no pending owner matter (below), approves no proposed measurement, and adds no product rule, role, permission or endpoint.
- It does not claim native-device, camera, font-rendering or accessibility-technology results. Everything here was checked in a desktop Chromium and by static analysis.

## Pending owner decisions

| Matter | State |
|---|---|
| Final design acceptance | **Decided: owner decision 27** (December 15, 2026): revision 01 is the approved implementation design reference. Proposed measurements, the open matters below, native qualification and future-phase functionality are not approved by it ([status](../../../../delivery/status.md#owner-decisions--december-15-2026)) |
| `.gitattributes` exceptions for imported CSV assets | **Decided: owner decision 21** (keep both scoped rules unchanged; revision CSVs keep using LF) |
| Arabic numeral display convention (F-04) | **Decided: owner decision 22** (Western digits 0-9 for every displayed number in both languages). The current monetary parser is not approved by it; see the backlog below |
| Reminder consent policy | **Decided: owner decision 23**, business-flow revision R14 (marketing consent for every nontransactional reminder; factual receipts, reward-earned and requested pickup confirmations, authentication and complaint responses are separate). Not implemented; phase 06 |
| Deletion and retention wording; identity providers by market; POS capability; replay and recovery retention; exceptional pickup cutoff wording; wordmark licence and trademark; photography rights; native device qualification; proximity pilot markets | Open, as classified in [final-review.md](../../final-review.md#outstanding-decisions) |

## Closure amendment · December 14, 2026

The final amendment to revision 01, after ChatGPT's independent review of `3f3790e`. It changes only what the review found; the earlier revision 01 evidence stays as recorded. Details: [finding register, closure](finding-resolution.md#closure-amendment--r01-01-to-r01-05) and [validation report, closure](validation-report.md#closure-amendment--december-14-2026).

| ID | Finding | Resolution |
|---|---|---|
| R01-01 | The assembly script could recursively delete an arbitrary existing folder with `-Force`, and checked containment by string prefix | Rewritten: canonical destination checks before any write; refuses roots, the repository and its ancestors, protected folders, network paths and junctions; replaces only a marked, verified assembly; builds and validates in staging, then swaps, keeping the previous assembly on failure; manifest paths and references checked at directory boundaries |
| R01-02 | The lunch confirmation opened phase 05 history from a phase 04 flow | Every phase 04 claim confirmation that opened history (`choose-lunch`, `exdone`, `multidone`, `onevisit`, `promodone`, `lbpdone`) now ends with **Done**, returning to the phase 04 quick entry `CUS-04-088`; history stays a phase 05 screen |
| R01-03 | `resume-othershop` disclosed another shop and a sale reference | `resume-othershop` and `resume-denied` are one generic "Sale unavailable" result that reveals no shop, retailer, reference or status, and cannot be told apart from a missing sale; `resume-revoked` no longer names the sale; resume is authorized by the server against the active assignment **and** the existing checkout capabilities |
| R01-04 | The LBP scenario had no LBP spend program | Stationery points (LBP spend target, 1 point per full LBP 50,000, reward at 20) receives its own LBP 200,000 eligible spend and earns 4 points, separate from the LBP 450,000 total that qualifies the visit |
| R01-05 | `Patterns.md` still allowed local digits in Arabic prose | Contradiction removed; the display convention, accepted input, locale formatting, exact monetary parsing and bidirectional isolation are recorded separately |

### Implementation backlog (not changed by this design work)

| Item | Where | Next step |
|---|---|---|
| Arabic text renders left-aligned on the Android emulator (titles, labels, banners, tile text) although the header reverses | `apps/mobile` (`SignInScreen.tsx`, `CashierTiles.tsx`, shared text styles) | Targeted runtime investigation on its own assignment, before phase 04. **Corrected December 15, 2026** ([status](../../../../delivery/status.md#arabic-rtl-runtime-correction--december-15-2026)) |
| `parseSpend` reads the Arabic display "4,50" as 450 and rejects the Arabic LBP display "450.000" | `packages/domain/src/programs/spend.ts` and its callers | Pre-phase 04 review: keep integer minor units, accept only explicitly supported locale input, reject ambiguous input (decision 22) |

Both are recorded in the [handover](../../../../delivery/handover.md#known-issues-and-deferred-checks). Neither reopens the original design package or phase 03.
