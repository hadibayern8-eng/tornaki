# Decision 66 · Stage B accepted, and the wallet redesigned (Stage C, checkpoint C1)

The owner accepted Stage B and authorized the redesign of the customer screens in eight checkpoints. This folder records the acceptance and the first checkpoint: the wallet, the loyalty cards and program details.

**State of C1: implemented, reviewed independently, corrected by decisions [66A](../decision-66a/README.md), [66B](../decision-66b/README.md) and [66C](../decision-66c/README.md), and formally accepted by the owner on December 27, 2026 ([decision 67](../decision-67/README.md#2-acceptance-of-stage-c1)).** This page describes C1 as first delivered. C2 to C8 are not authorized. Stage D and phase 06 checkpoint 4 stay on hold.

| Read | For |
|---|---|
| This page | The decisions, the acceptance, what C1 changed and why |
| [Visual comparison](visual-comparison.md) | Astra beside the app, every state, both languages |
| [Remaining differences](remaining-differences.md) | What still differs, and who decided it |
| [Testing](testing.md) | What was run, what it showed, what was not checked |

## The decisions

| | Decision | State |
|---|---|---|
| D1 | Decisions 65 to 65D and Stage B are accepted at `88b9f80` | [Recorded](#acceptance-of-stage-b) |
| D2 | Stage C may begin | In force |
| D3 | OD-04: the first sign-in creates the account. No separate screen | [Recorded](../decision-63/owner-decisions.md#od-04) |
| D4 | OD-05: read-only, backward-compatible additions to the customer API, no more than each checkpoint needs | [Recorded](../decision-63/owner-decisions.md#od-05); built for C1 |
| D5 | OD-07: approved icons, brand colours and authorized assets only | [Recorded](../decision-63/owner-decisions.md#od-07) |
| D6 | OD-08: Notices move to Profile later, with a mark on Home. Today's access stays | Kept |
| D7 | Eight checkpoints: C1 wallet, C2 rewards and codes, C3 sign-in and language, C4 profile and account, C5 preferences, C6 history, C7 reports and notices, C8 Home. Each is reviewed and accepted before the next | In force |
| D8 | Only C1 is authorized | Delivered |
| D9 | Every production and pilot blocker stays | [Unchanged](../../../delivery/release-readiness.md#production-release-blockers) |
| D10 | C2 to C8 not authorized; stage D, checkpoint 4, discovery and campaigns on hold; OD-06 undecided | In force |
| D11 | No expenditure. Android emulator only; iOS simulator and physical devices deferred | In force |

## Acceptance of Stage B

Decisions 65, 65A, 65B, 65C and 65D are formally accepted at `88b9f80e9943189f96d48dcfe794cfcb0333d17e`, after independent verification. CI [run 51935708060](https://github.com/hadibayern8-eng/tornaki/actions/runs/51935708060) passed all five jobs on that commit: format, lint, types and unit tests; PostgreSQL integration; build of all entry points; dependency and secret scanning; one-command local boot.

The deviations approved on the way stay as [recorded](../decision-65/remaining-differences.md#frame-and-navigation).

### What the acceptance does not cover

| Open | Needed before |
|---|---|
| [Recovery of a cashier's operation across a restart](../../../architecture/mobile-navigation.md#recovery-across-a-restart) | A real retailer pilot |
| [Interrupted refund recovery and durable return recovery](../../../delivery/release-readiness.md#production-release-blockers) | Real payments; returns in production |
| The app does not know which website a purchase or reward QR should name | Production ([release readiness](../../../delivery/release-readiness.md)) |
| iPhone, physical devices, screen readers on a device | Pilot |

## What C1 changed

| Before | Now |
|---|---|
| Every program was the same text with a thin bar (MDA-021) | Each card shows its kind: stamps, visits or points, with emblem, brand, earning rule, reward and end date |
| Touching a card did nothing (MDA-022) | It opens the program: published terms, dates, what matters now, participating shops |
| Ended and collected programs stood among the current ones | They have their own page, **Past programs**, from the row *Rewards & past cards* |
| History opened from a row | It opens from the clock in the header, and from Past programs |
| A failed refresh replaced the wallet with an error | The cards stay, with a message that they may be out of date |
| Going back read the wallet again from the start | The loaded pages and the position are still there |

Ready, paused and reviewed rewards open from their card as before. The reward, code, report, history, notices and account screens are not redesigned.

### Rules that decided the design

- **Nothing is invented.** Every fact comes from the server. A card whose rule is unknown to the app shows its numbers without a unit. An emblem without an approved icon shows the shop icon.
- **At most ten stamps are drawn**, as one picture. A larger target uses a bar, so a card for 1,000 stamps costs no more than one for ten.
- **An ended card stays readable** with the terms it was earned under.
- **Another customer's program does not exist** for this customer: the answer is the same 404 as for an unknown one.

### Where it is

| Part | File |
|---|---|
| Screens and cards | [apps/mobile/src/wallet/](../../../../apps/mobile/src/wallet/) |
| Loading, paging, late answers, Back | [customer-flow.ts](../../../../apps/mobile/src/customer-flow.ts) |
| Reads for the customer | [wallet.service.ts](../../../../apps/api/src/wallet/wallet.service.ts), [contract](../../../architecture/data-api.md#program-details-for-the-customer) |
| Check of each answer | [program-detail.ts](../../../../packages/domain/src/rewards/program-detail.ts) |
| Words, English and Arabic | [rewards.ts](../../../../packages/i18n/src/rewards.ts) |

No migration, table, write route, package, workflow or security exception was added or changed.

## Screens, data and tests

| Screen | Purpose and states | Data it needed | Before C1 | Tests |
|---|---|---|---|---|
| CUS-05-021 Wallet | Current programs; empty, loading, failed, refresh failed, more pages | Kind of card, unit, earning rule | Missing from the API | `cards-flow`, `cards` (component), `phase05-queues.int` |
| CUS-05-022 Past programs | Collected, expired, unfinished; empty | A list of past programs only | Mixed into one list | Same |
| CUS-05-023 Stamp card | Progress, near, extended, unfinished, retailer paused, completed | Terms, dates, shops, extension | Partly on the reward only | `program-detail.int`, `cards-flow`, `cards` |
| CUS-05-024 Visit card | Progress, terms | Same | Same | Same |
| CUS-05-025 Points card | Progress, terms | Same | Same | Same |

## Evidence

| Folder | Content |
|---|---|
| [evidence/android/](evidence/android/) | Screenshots of the app on the emulator, unaltered |
| [evidence/comparisons/](evidence/comparisons/) | Astra's reference beside the app |
| [evidence/index.csv](evidence/index.csv) | Each screenshot with screen, state, language, size, text size, commit, reference and board |

All people, brands, shops and numbers are synthetic.
