# Decision 66A · Corrections to the wallet (Stage C, checkpoint C1)

The independent review of [decision 66](../decision-66/README.md) found that the wallet, the program page and *Past programs* could say different things, that answers which make no sense were accepted, and that some pictures were missing. This folder records the corrections.

**State: accepted with C1 by [decision 67](../decision-67/README.md#2-acceptance-of-stage-c1).** The corrections were checked on the Android emulator by the implementer. The independent review found two more cases, corrected by [decision 66B](../decision-66b/README.md). C2 to C8, stage D and phase 06 checkpoint 4 stay on hold.

| Read | For |
|---|---|
| This page | Decisions, causes, corrections, limits |
| [Visual comparison](visual-comparison.md) | Every picture and board, English and Arabic |
| [Remaining differences](../decision-66/remaining-differences.md) | What differs from Astra, approved, temporary or not approved. One list for decisions 66 and 66A |
| [Testing](testing.md) | What was run, what it showed, what was not checked |

## The decisions

| | Decision | State |
|---|---|---|
| D1 | Correct C1-01: a reward earned since is missing from the wallet | [Corrected](#c1-01-and-c1-02-one-truth-about-each-card) |
| D2 | Correct C1-02: a collected program stays among the current ones | [Corrected](#c1-01-and-c1-02-one-truth-about-each-card) |
| D3 | Correct C1-03: answers that make no sense are accepted | [Corrected](#c1-03-an-answer-is-usable-whole-or-not-at-all) |
| D4 | Complete the missing visual evidence (C1-R01) | [Delivered](visual-comparison.md) |
| D5 | Visual differences 6 to 17 approved: 6, 10 and 15 for now only, 14 on the condition of a visible warning | [Recorded](../decision-66/remaining-differences.md) |
| D6 | The shop icon stands for bag, heart, leaf and scissors, for now | [Recorded](../decision-66/remaining-differences.md#temporary-approved-by-decision-66a-d5-d6) |
| D7 | Four matching icons from Astra, later, at no cost | [Requirement](../decision-66/remaining-differences.md#four-icons-for-astra) |
| D8 | Plural forms in the published terms: a later, separate change. Not changed here | [Recorded](../decision-66/remaining-differences.md#wording-of-the-published-terms-later) |
| D9 | Permanent rules for processes and cleanup | [Rules](../../../operations/local-development.md#processes-and-cleanup), named in [CLAUDE.md](../../../../CLAUDE.md) |
| D10 | Targeted regression tests and independent review | Tests [done](testing.md); the review is outstanding |
| D11 | C1 stays open until verified and formally accepted | In force |
| D12 | C2 to C8, stage D and checkpoint 4 on hold | In force |

## What was wrong

All were reproduced on `a79cc01` before anything was changed ([results](testing.md#before-the-correction)).

| Finding | What the customer saw | Cause |
|---|---|---|
| C1-01 | The program said *Ready to collect*; after Back the wallet listed no reward | A program read alone could only *replace* a reward the wallet already had, never add one |
| C1-02 | A collected card stood in the wallet and in *Past programs* | The two lists were separate copies. Nothing moved a card between them |
| C1-03 | An impossible date or time zone closed the page with an error; a reward of another program, or 999 stamps wanted beside a rule of 10, was shown | Each field was checked for its type only, and never against the others |

## C1-01 and C1-02: one truth about each card

One small module without screens, [`card-lists.ts`](../../../../apps/mobile/src/wallet/card-lists.ts), keeps the newest answer about each program and reward. Both lists are drawn from it. [How it behaves](../../../architecture/mobile-navigation.md#customer).

| Choice | Why | Price |
|---|---|---|
| The app settles its lists from what it just read | No extra request; Back stays immediate; pages and position stay | The rule for *past* exists in the app too. It uses the server's states, never the phone's clock, and is tested against the server's query |
| A card that leaves a list goes at once. It is **not** put into the other one | Its place among pages not loaded yet is unknown | The other list is read again when it is next opened |
| Order is decided by when a request was **sent** | A late, older answer must not undo a newer one | None seen |
| No change to the API | It already sends every fact needed | — |

**Limit:** when a past program becomes current again (a new pickup window), the wallet is read again from its first page, so pages loaded before must be loaded again. This is rare, and better than a card in the wrong place.

**Limit:** a card changes only when something is read. A wallet left open does not learn by itself that a reward was collected; a refresh, opening the program, or returning to the app does.

## C1-03: an answer is usable whole or not at all

The checks are in the shared domain layer, [`program-detail.ts`](../../../../packages/domain/src/rewards/program-detail.ts); [what each answer must hold](../../../architecture/data-api.md#answers-about-cards). An answer that fails is a failed read: nothing of it is kept, what was shown before stays under the warning, and **Try again** reads it again. The message no longer blames the connection when the connection worked.

- **Older answers stay valid.** A card without a rule is shown as before; unknown extra fields are ignored.
- **The server's state is never judged against dates.** Two clocks would disagree at the edge.
- **Found on the emulator:** 30 February was accepted, because `Date.parse` reads it as 2 March. The shared check of an instant now asks whether the day exists. Checkout and message answers use the same check; the API writes real dates only, so nothing legitimate is refused.
- **Limit:** a believable but wrong number cannot be recognised.

## The warning over old information

The owner approved keeping old cards after a failed refresh, provided the warning is clear. Before, the warning stood at the top while *Refresh* is at the bottom: after a failure at the end of a long wallet nothing seemed to happen.

| Now | |
|---|---|
| Where | Wallet, *Past programs* and program page |
| At each failure | The warning comes into view, with **Try again** directly under it |
| While trying again | The warning stays and the button shows that it is working |
| After success | The warning goes |
| A refresh that works, and Back | The position is kept |

*Try again* under the warning differs from Astra, who draws it at the bottom. It is [difference 22](../decision-66/remaining-differences.md#approved-by-decision-66b-d5), approved later by [decision 66B](../decision-66b/README.md).

## Not changed

No route, contract, table, migration, package, workflow, permission or financial rule. No screen outside the wallet, *Past programs* and program details. Published wording unchanged. Astra's files and the pictures of decision 66 unchanged.

The [production and pilot blockers](../../../delivery/release-readiness.md#production-release-blockers) all stay open.
