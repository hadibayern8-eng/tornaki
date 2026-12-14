# Mobile design · revision 01 (technical corrections)

**Status: corrected design candidate, awaiting independent review.** Revision 01 is Claude's technical correction of Astra's final mobile design package, done on the owner's instruction instead of returning the package to Astra. It resolves the findings of the [independent technical review](../../final-review.md) (F-01 to F-11) and adds the parked-sale resumption flow that review identified as undrawn. ChatGPT reviews it next; the owner decides design acceptance. It approves nothing, and phase 04 stays on hold.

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
   powershell -ExecutionPolicy Bypass -File "E:\Tornaki\docs\ux\mobile\revisions\01\assemble.ps1" -Force
   ```

   It writes `E:\Tornaki-Design\Revisions\01\`. Add `-Destination <folder>` to choose another place outside the repository. It stops with an error if any original file or revision file does not match its recorded checksum, if a path is unsafe, if the assembled package does not match its combined `Asset-Manifest.csv` exactly, or if any relative reference in an SVG or HTML file is broken. `-Force` replaces an earlier assembly.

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
| F-04 | Arabic numbers follow the implemented formatter: Latin digits, decimal comma, grouping dot, and amounts as `4,50 US$` or `450.000 ل.ل.`. Latin runs are isolated. **Provisional:** the broader convention needs owner confirmation. |
| F-05 | "Cedar Cup" kept as published in every Arabic frame, study, specimen and catalog. |
| F-06 | Phase 04 scans from the quick-entry screen; the separate Scan control arrives with the customer shell in phase 05. |
| F-07 | Breakfast and Lunch are exclusive Visit cards on the Gemmayzeh tiles (inclusive US$4 minimum). Purchase D offers the sharing group and both exclusive cards. |
| F-08 | The lunch result opens history (native) or the web receipt; scenario R no longer leaves Arabic at 150% after you move to another scenario; Arabic web back controls are named "رجوع". |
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
| Final design acceptance | Pending the owner, after ChatGPT's review |
| `.gitattributes` exception for the original package's CRLF CSV files | Pending; unchanged by this revision (revision CSVs use LF) |
| Arabic numeral display convention (F-04) | Pending; the corrected frames follow the implemented `ar-LB-u-nu-latn` formatter as the working reference |
| Reminder consent policy (proposal: marketing consent for promotional, inactivity, progress-based, nearby and unsolicited pickup reminders; factual receipts, reward-earned and requested pickup confirmations, authentication and complaint responses treated separately) | Pending; phase 06; notification behaviour unchanged |
| Deletion and retention wording; identity providers by market; POS capability; replay and recovery retention; exceptional pickup cutoff wording; wordmark licence and trademark; photography rights; native device qualification; proximity pilot markets | Open, as classified in [final-review.md](../../final-review.md#outstanding-decisions) |
