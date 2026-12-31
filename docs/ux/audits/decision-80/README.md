# Decision 80 · Decision 79A accepted, Stage C5 built

The app's pages for messages from shops, redrawn after Astra, with the eight faults of the [assessment](../decision-79/README.md) corrected.

**Accepted by [decision 81](../decision-81/README.md#1-stage-c5-accepted):** decision 80, its corrective pass 80A and Stage C5 are accepted and closed for development at `8af57f0` ([run 53022434010](https://github.com/hadibayern8-eng/tornaki/actions/runs/53022434010)). What follows describes the state before that.

**State before acceptance (December 31, 2026):** 79A is **formally accepted** at `c4adcc6`. Stage C5 is **implemented and awaits independent verification; it is not accepted.** C6 to C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 are on hold. OD-06 is undecided. Nothing here releases a pilot or production.

**Corrected by [decision 80A](decision-80a.md):** the independent review of `314945b` found four more faults, C5-01 to C5-04. The owner approved 28 texts and the five visual differences, and replaced text 24. The stage was still not accepted then.

| Document | Answers |
|---|---|
| This page | What was decided and built, tests, limits, what the owner is asked |
| [Corrections](findings.md) | C5-F01 to F08: before, now, and what holds them. What did not change |
| [Decision 80A](decision-80a.md) | C5-01 to C5-04: confirmed, corrected, tested. The approvals, text 24, and how many brands are read again |
| [Coverage](coverage.md) | 30 states, 12 journeys, 6 drawings, counted as in decision 79 |
| [Words](words.md) | 29 texts in both languages; approved by 80A, text 24 in new words |
| [Astra](astra.md) | Every difference; the last five approved by 80A |
| [Index of pictures](evidence/index.csv) | Every picture with its state, size, language and what of it is simulated |

**Boards:** Astra, before, now: [English](evidence/comparisons/astra-411-en.png), [Arabic](evidence/comparisons/astra-411-ar.png) · [small phone, large text](evidence/comparisons/small-360x15.png) · all four sizes: [English](evidence/comparisons/sizes-en.png), [Arabic](evidence/comparisons/sizes-ar.png) · failure and doubt: [English](evidence/comparisons/states-en.png), [Arabic](evidence/comparisons/states-ar.png)

## 1. Decision 79A accepted

On [run 52987028898](https://github.com/hadibayern8-eng/tornaki/actions/runs/52987028898) at `c4adcc6`: all nine jobs successful; 5,471 unit, 558 component, 1,020 integration and 174 browser tests passed, 106 browser tests skipped, 7,223 passed together. Both advisories of `ws` are corrected.

**Still open, each on its own:** two moderate advisories of `minimatch` in the production audit; one high advisory of `parse5` in development tools; other advisories in development tools. The owner puts `parse5` into a separate, compatible maintenance assignment **before the pilot**. No dependency changed in decision 80. Stage C4 stays closed for development.

## 2. The decisions for C5

| | Decision |
|---|---|
| D01 | Every choice is saved at once. No *Save* button. Nothing is shown as saved before the server confirmed it |
| D02 | A list of brands, a page for each brand, a page for this device |
| D03 | One switch for offers and reminders. Muting a brand and muting a program stand apart. A mute never withdraws, its end never consents, and neither does the phone's permission |
| D04 | The consent text stands directly above that switch, in the language of the page. Without the current text on the page nobody can turn marketing on; turning off and muting always work |
| D05 | *Messages from shops* · رسائل المتاجر, everywhere in the app. The website stays as it is |
| D06 | After turning off, a sentence and no page of its own: earning and collecting go on. Never while it is in doubt |
| D07 | The device page now, saying honestly that this version cannot receive notifications |
| D08 | An unconfirmed change is named on Profile and before signing out. Nobody is kept from signing out |
| D09 | Kept for later: approval of the consent text, and the Arabic read by a native reader |
| D10 | Kept for later: remembering an unconfirmed change across a restart |

## 3. How it is built

The app only. No change to the server, its contracts, the database, packages, native settings, workflows or the website.

| File | Responsibility |
|---|---|
| [`preferences-flow.ts`](../../../../apps/mobile/src/preferences-flow.ts) | What is known, sent and in doubt; now also which page is open, when to read, and whether consent may be given |
| [`preferences/`](../../../../apps/mobile/src/preferences/PreferencesPages.tsx) | The list, a brand, this device, and one place for every message about a change. They show and ask; they decide nothing |
| [`ui/Switch.tsx`](../../../../apps/mobile/src/ui/Switch.tsx) | Astra's switch, shared. It moves when the server confirmed, not when it is pressed. Knows nothing of consent |
| `ProfileScreen.tsx`, `SignOutQuestion.tsx` | The hints of D08 |
| `customer-flow.ts` | Unchanged |

`PreferencesScreen.tsx` is replaced and removed. Links from earlier records lead to it at their commit.

- **Consent is checked twice:** the page locks the switch, and the flow asks again before sending whether the text is the one last read, and not refused.
- **A visit reads once.** While a change is in doubt the read waits, because its result would cover the doubt.
- **The list stays in place under a brand's page,** so Back shows it where it was. Screen readers do not see it meanwhile.

## 4. Tests

Targeted, by the [policy](../../../testing/test-strategy.md#local-testing-policy). No complete suite and no PostgreSQL suite ran on this computer; the full regression of the pushed commit runs on GitHub and is reported to the owner.

| Check | Result |
|---|---|
| New tests on the **unchanged** code | 7 of 8 in the flow and 3 of 3 on the page failed: all eight faults reproduced |
| Unit: the flow (8 new, and the existing ones **unchanged**), navigation, tokens, texts, answers of the server, design files | 209 passed |
| Component: these pages, the switch, Profile, navigation | 157 passed |
| Types, lint, format, documentation links, index of pictures | Successful |
| Maestro on the Android emulator | 10 journeys passed: two new ones, in [English](../../../../apps/mobile/e2e/phase06/preferences-p80.yaml) and [Arabic](../../../../apps/mobile/e2e/phase06/preferences-p80-ar.yaml), and the eight of decisions 61 and 62, adapted. The two new ones were repeated after two last small changes of the page |
| Database before and after both new journeys | Only consent, mutes and the records of requests changed ([what did not](findings.md#what-did-not-change)) |

**Existing tests that expect something else now**

| Test | Before | Now | Why |
|---|---|---|---|
| `profile.test.tsx`, `navigation.test.tsx` | The page is called *Marketing preferences* | *Messages from shops* | C5-D05 |
| `PreferencesScreen.test.tsx`, now `preferences.test.tsx` | Buttons on one page | Switches on a brand's page; every case kept | C5-D01 to D04 |
| Maestro journeys of decisions 61, 62, 65 and 73 | Title and buttons of the old page | The new ones | As above. The two outside these pages, of 65 and 73, were adapted in one line each and not run (since run, by [80A](decision-80a.md#6-tests)). One journey of 61 now also accepts the brand that the larger test data gives the second customer |

**What is real in the pictures and journeys:** the app, the local server and its database. **Simulated:** the sign-in provider, all customers and shops, and the losses, made by a local proxy. The phone's permission allowed or blocked exists only in the automated tests.

**Seen on the way.** After a lost connection Android itself sometimes sends the same request again. It carries the same key, so it counts once: the history held one entry.

## 5. Limits

- At 360 × 640 with text size 1.5 the state of every brand in the list is visible without scrolling. On a brand's page in English the consent text fills the rest of the screen, and the switch below it needs one scroll; that order is decided (D04).
- No iPhone, physical phone, installed build or screen reader. In this version the phone's permission cannot be asked or read.
- The Arabic was not read by a native reader; the consent text is a draft without legal approval, which the server refuses outside development.
- An unconfirmed change is forgotten when the app is closed (C5-D10).
- After a visit or a return from the background at most 200 brands are read again, more only to find a brand whose page is open; *Show more brands* goes on from there ([exactly](decision-80a.md#5-c5-r01-how-many-brands-are-read-again)).

## 6. Questions for the owner

1. **Is Stage C5 accepted for development,** after independent verification? **Answered by decision 81:** yes.
2. Are the [29 texts](words.md) approved for development? **Answered by 80A:** 28 are; text 24 is replaced. **By decision 81:** all 29, the new text 24 included.
3. Are the [five visual differences](astra.md#approved-by-decision-80a) approved? **Answered by 80A:** yes.

Before a pilot that sends marketing, as already decided: C5-D09 and C5-D10. Before any pilot: `parse5`.
