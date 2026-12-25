# Mobile design compliance audit (owner decision 63)

**Answer: no, the app does not look like the approved design yet.** It works, and it is safe to build on. None of the 125 app screens due so far fully follows Astra's design: 62 were seen and differ, 8 of them substantially, 20 are missing, and 37 could not be judged from a picture.

**Accepted as the baseline by owner decision 64 (D1), with corrections.** The totals were corrected on December 25, 2026 because the first edition judged some states without a picture ([audit corrections](../decision-64/audit-corrections.md)). The cashier journey never passed from start to end; it must before any cashier redesign is accepted.

Audited: the app at commit `c0b93cb`, December 25, 2026, on the Android emulator with synthetic data. Nothing in the app was changed.

## Where to start

| If you want | Read |
|---|---|
| The conclusion in plain words | [Executive summary](executive-summary.md) |
| To see it with your own eyes | [Side-by-side comparisons](evidence/comparisons/README.md) (78 pictures) |
| The questions only the owner can answer | [Owner decisions](owner-decisions.md) (OD-01 to OD-08; the first three are answered by decision 64) |
| What to correct, in which order | [Implementation plan](implementation-plan.md) (a proposal) |
| Every difference | [Findings](findings.md) (MDA-001 to MDA-048) |
| The rule for all future interface work | [Visual acceptance standard](visual-acceptance-standard.md) (decision 63, D19) |

## Technical reviews

[Method and counting](methodology.md) · [Components and architecture](component-architecture.md) · [Design tokens](design-token-review.md) · [Navigation](navigation-review.md) · [Arabic and platforms](rtl-and-platform-review.md)

## Data

| File | One row for each |
|---|---|
| [reference-inventory.csv](reference-inventory.csv) | Astra screen (196) |
| [implementation-inventory.csv](implementation-inventory.csv) | screen that exists (54) |
| [traceability-matrix.csv](traceability-matrix.csv) | Astra picture: screen, state, platform and language (1402) |
| [evidence/index.csv](evidence/index.csv) | screenshot taken in this audit (75) |

## Limits

- **iOS was not run.** Its visual result is unverified everywhere.
- **No physical phone** was used: camera scanning, touch, vibration and brightness are unverified.
- Some states were not reproduced. They are marked UNVERIFIED, never compliant.
- The audit authorizes no correction. Design work needs independent verification and the owner's approval (D18).
- Line numbers in the source links refer to the audited commit `c0b93cb`. Decision 64 has since moved the sign-in code.
