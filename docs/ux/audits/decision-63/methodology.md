# Method and counting

## References

The effective design of a screen is Astra's original file, unless [revision 01](../../mobile/revisions/01/README.md) replaces or adds it. Later owner decisions prevail over both (decision 63, D8).

| Check | Result |
|---|---|
| Original files on disk against their manifest | 3,143 of 3,143, every SHA-256 equal |
| Revision 01 files | 1,252 (1,161 replacements, 91 additions), every SHA-256 equal |
| Effective package | 3,234 files, of which 1,526 PNG and 1,669 SVG |
| Pictures named by the screen matrix | 1,402 of 1,402 exist: 923 original, 435 replaced, 44 added |
| Duplicate keys, or screen pictures outside the matrix | None |

No reference is missing. Two conflicts were settled by later decisions: the reward code has six characters, not four digits (ADR 0021), and the shopper claims on the mobile website (decision 41, D2). Proposed measurements in the package are not approved values (decision 27), so a difference from them alone is never graded High.

## What is counted

| Total | Number |
|---|---|
| Logical screens (unique screen IDs) | 196 (169 app, 27 mobile web) |
| Screen states (each ID with each of its states) | 375 (326 app, 49 mobile web) |
| Pictures (state × platform × language) | 1402 |
| · English, Arabic | 701, 701 |
| · Android, iOS, mobile web | 652, 652, 98 |
| Screens in the app today | 44 app screens in the [implementation inventory](implementation-inventory.csv), and 10 web pages |
| · of these without an Astra reference | 6 |

Astra's own report counted 192 screens, 364 states and 1,358 pictures. Revision 01 added 4, 11 and 44.

**Avoiding double counting.** A screen is counted once by its ID. Its result is the result of its default state. States are counted apart. English and Arabic, Android and iOS never add to the number of screens. One screen in the app may serve several Astra screens (the purchase form serves nine), so the two inventories have different lengths.

## Results

**Corrected on December 25, 2026 (owner decision 64, D2, MDA-R01).** The first edition gave visual results to states that no picture showed. Those results are now UNVERIFIED and the totals below are recalculated. What changed, state by state, and why: [audit corrections](../decision-64/audit-corrections.md). The first edition is in Git at `aee7a24`.

### Logical screens

| Result | App | Mobile web |
|---|---|---|
| Compliant | 0 | 0 |
| Partially compliant | 54 | 11 |
| Non-compliant | 8 | 0 |
| Missing | 20 | 0 |
| Justified deviation | 1 | 0 |
| Owner decision required | 5 | 1 |
| Unverified | 37 | 15 |
| **Due so far** | **125** | **27** |
| Authorized deferred | 44 | 0 |
| **All** | **169** | **27** |

- Compliance of the completed scope, app: **0 of 125**.
- Seen in a picture and different from the design, app: **62 of 125** (partially compliant and non-compliant together; neither is a pass).
- Present in the app's source in some form: 94 of 125. 32 of them have no picture that shows them, so their appearance is unverified.
- Coverage of the whole future app: 125 of 169 screens are due so far; 44 wait for later decisions.

### States

| Result | App states | Mobile web states |
|---|---|---|
| Compliant | 0 | 0 |
| Partially compliant | 60 | 12 |
| Non-compliant | 8 | 0 |
| Missing | 27 | 0 |
| Justified deviation | 4 | 0 |
| Owner decision required | 10 | 1 |
| Unverified | 100 | 36 |
| Authorized deferred | 117 | 0 |
| **All** | **326** | **49** |

### Pictures by platform

| Result | Android | iOS |
|---|---|---|
| Compliant | 0 | 0 |
| Partially compliant | 95 | 0 |
| Non-compliant | 15 | 0 |
| Missing | 54 | 54 |
| Justified deviation | 8 | 0 |
| Owner decision required | 20 | 20 |
| Unverified | 226 | 344 |
| Authorized deferred | 234 | 234 |
| **All** | **652** | **652** |

Every partial or non-compliant Android result now rests on a picture of that state in that language, named in the [matrix](traceability-matrix.csv) with its **Evidence class**. A state counts as seen when at least one language has a picture. iOS rows are UNVERIFIED wherever a screen exists, because iOS was read in source only.

### By screen group (app)

| Group | Partial | Non-compliant | Missing | Justified | Decision | Unverified | Deferred | All |
|---|---|---|---|---|---|---|---|---|
| Entry and sign-in | 4 | 0 | 5 | 0 | 1 | 1 | 1 | 12 |
| Home | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 |
| Discover and shops | 0 | 0 | 0 | 0 | 0 | 0 | 7 | 7 |
| Wallet and programs | 0 | 1 | 3 | 0 | 0 | 1 | 0 | 5 |
| Scan and claims | 0 | 0 | 0 | 0 | 0 | 0 | 28 | 28 |
| Rewards and collection | 1 | 2 | 0 | 0 | 0 | 4 | 5 | 12 |
| History | 1 | 1 | 2 | 0 | 0 | 1 | 0 | 5 |
| Reports | 3 | 0 | 0 | 0 | 0 | 3 | 0 | 6 |
| Profile, support, deletion | 4 | 1 | 7 | 0 | 0 | 1 | 0 | 13 |
| Preferences and messages | 2 | 2 | 0 | 0 | 0 | 0 | 2 | 6 |
| Staff entry and account | 2 | 0 | 1 | 0 | 3 | 0 | 0 | 6 |
| Checkout and manager | 27 | 1 | 1 | 1 | 1 | 23 | 0 | 54 |
| Reward collection at the till | 7 | 0 | 0 | 0 | 0 | 1 | 0 | 8 |
| System states | 3 | 0 | 1 | 0 | 0 | 2 | 0 | 6 |
| **All** | **54** | **8** | **20** | **1** | **5** | **37** | **44** | **169** |

## Classification

One result for each screen and each state, with the definitions of decision 63:

- **Partially compliant:** the intended structure is there, with important differences.
- **Non-compliant:** the screen differs substantially.
- **Missing:** due under completed scope, and absent.
- **Authorized deferred:** belongs to a later checkpoint or an owner deferral. Never counted as a defect.
- **Unverified:** not observed well enough. A state that was not reproduced is unverified even when its text exists in source.

A passing functional test never counted as visual evidence. Since the correction, neither does source code or a shared component seen on another screen.

## Evidence

| Item | Value |
|---|---|
| App | `c0b93cb210715688a973248483aa87860a7fb345`, unchanged |
| Device | Android emulator `Tornaki_Pixel_7`, Android 16 (API 36), 1080 × 2400 at 420 dpi (411 × 914 dp), Expo Go 58.0.7 |
| Other sizes | 360 × 640 dp, 480 × 1067 dp, and text size 1.5 |
| Mobile web | Chromium through Playwright 1.65, phone width |
| Data | The repository's synthetic phase 05 and phase 06 fixtures, in a temporary database on its own port. The owner's database, containers and volumes were not used |
| Captures | 75 new, listed in [evidence/index.csv](evidence/index.csv) |
| Earlier accepted screenshots | Reused where the screen has not changed, with their commit |

**QR codes are covered** by a grey, labelled block, because a code carries a claim token. This is the rule already used for earlier evidence. Nothing else in any picture was altered.

**Comparison boards** scale both pictures to one height and keep their proportions. They compare layout and content, not pixels: the reference is 390 × 844 points, the emulator 411 × 914.

**Artefacts of the test data, not app defects:** "Harbor pause card" appears twice, because the fixture ran twice; "12 of 10" comes from extra purchases made for this audit.

**Two tests of behaviour** were made on the emulator:

| Question | Result |
|---|---|
| Does Android Back return from a reward to the wallet? | No. The app closed to the launcher (MDA-004) |
| Does the first tap on a button work while the keyboard is open? | No. It only closed the keyboard (MDA-019) |

## Runs that failed

Every failure came from the audit's own capture scripts. Two of them led to real findings: the lost first tap (MDA-019) and the duplicate name of the code field (MDA-048).

| Run | What stopped it | Then |
|---|---|---|
| Sign-in, twice | The script tapped the code field instead of the button, because both have the same name | Repeated by position, wrong-code state captured |
| Customer | A scroll missed the Back link at the top | The remaining screens were captured by a second script, which passed |
| Cashier, twice | A button was looked for below the fold; a number went into the wrong field | **Never passed from start to end.** Tiles, parked sales, form and QR were captured in three partial runs |
| Purchase QR | The QR was captured in both languages; the script then did not find Void sale | Not repeated. The void question is judged from its earlier accepted screenshot; its source has not changed since |
| Manager | Sign out was tapped while the tiles were still loading | Repeated, passed |

**Totals:** 15 emulator runs, 8 passed and 7 stopped. The wrong-code picture was taken by hand on the emulator after the last run.

## Not verified

- iOS, on simulator or phone; physical Android phones; camera scanning; TalkBack and VoiceOver.
- Motion and vibration: the source has none, so there was nothing to record.
- The 100 app states and 36 web states marked UNVERIFIED.
- LBP programs, ended programs in the wallet, and expired rewards: the fixtures contain none.
