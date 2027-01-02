# Decisions for the owner

**Answered by owner decision 64 (December 25, 2026):** OD-01 (option A: Home and Profile before checkpoint 4, from existing data; their implementation is not authorized yet, D5 and D6), OD-02 (fonts and packages, D7 to D13) and OD-03 (starting values, D14). **Answered by owner decision 65A (December 26, 2026):** [OD-08](#od-08). **Answered by owner decision 66 (December 26, 2026):** [OD-04](#od-04), [OD-05](#od-05) and [OD-07](#od-07), each within the limits written there. **OD-06 is undecided.** The text below is unchanged unless it says so.

| ID | Question | Recommendation | Needed before |
|---|---|---|---|
| [OD-01](#od-01) | Do Home and Profile come before checkpoint 4? | Yes, with existing data only | Stage B |
| [OD-02](#od-02) | May the two approved fonts be added to the app? | Yes, after a licence check | Stage A |
| [OD-03](#od-03) | Are Astra's proposed measurements approved? | Yes, as starting values | Stage A |
| [OD-04](#od-04) | Is a separate "create account" screen needed? | No | Stage C |
| [OD-05](#od-05) | May the server send a few more read-only facts to the app? | Yes | Stage C |
| [OD-06](#od-06) | Can a staff member also use their own customer wallet? | Yes, with a clear switch | Stage D |
| [OD-07](#od-07) | Which pictures may the app use? | Icons first; retailer photos later | Stage C |
| [OD-08](#od-08) | Where do Notices live? | A row in Profile, with a mark on Home | Stage C |

## OD-01

**Two records disagree.** Decision 51 (D14, option b) put Home, Wallet and Profile in the app in phase 05. ADR 0022 later planned the bottom bar for checkpoint 4, which is on hold.

- **A (recommended):** build Home and Profile in the design stages from data the app already has. The bar shows Home, Wallet and Profile. Discover joins at checkpoint 4.
- **B:** keep both for checkpoint 4. The app keeps Wallet first, and the most visible gap stays longer.

This audit counts Home as deferred, not as missing, until you answer.

## OD-02

Decision 20 approved Libre Baskerville Bold and Noto Naskh Arabic Bold. Adding the files still needs their source, licence and checksums recorded ([0012, section 4](../../../decisions/0012-web-typography-and-spacing-tokens.md)). Both are published under the SIL Open Font License, which allows this; the exact files must be checked. Cost: none.

The same answer can cover three free packages: `react-native-svg` for icons, `react-native-safe-area-context` for screen edges, and later `expo-haptics` for vibration.

## OD-03

Button height 56, field height 80, text sizes, line heights and motion times are marked *proposed* by Astra. Approve them as starting values, to be adjusted on real phones. Without an answer, developers must guess.

## OD-04

**Answered (decision 66, D3): no separate screen.** The account is created by the first sign-in. Approved difference from Astra.

Astra shows a separate account-creation screen. Today a first sign-in creates the account, which is simpler. Recommendation: record this as an approved difference, for the app and the website.

## OD-05

**Answered (decision 66, D4): yes, for the customer only.** Read-only, backward-compatible additions, no more than each checkpoint needs. No business rule, authorization, tenant boundary, ledger or schema changes. The cashier's additions (the third row below) wait for stage D; [decision 88](../decision-88/readiness.md#od-05) found that the server can already say it, and asks the owner. Built for C1: [program details](../../../architecture/data-api.md#program-details-for-the-customer).

Three parts of the design need facts the app does not receive:

| Part | Missing fact |
|---|---|
| Stamp, visit and point cards | The kind of program and its unit |
| Program details | Rules and participating shops |
| Review before the purchase QR | The expected credit, before the code exists |

Receipt details may need nothing new: a purchase address already exists on the server. All are read-only. No rule and no stored data changes. This is server work, so it needs its own authorization.

## OD-06

**Undecided.** Assessed, with options, by [decision 88](../decision-88/readiness.md#od-06a).

Two related questions:

1. A person with a shop assignment sees only the till. Their own cards are out of reach in the app. Astra's Profile has a **Cashier workspace** row that switches between both. Should it be built?
2. Astra designed staff invitations inside the app. They work on the website today. Is the website enough? Recommendation: yes, for launch.

Also to confirm: Astra's separate "Select a program" screen is not needed, because the tiles do the same.

## OD-07

**Answered (decision 66, D5): approved icons, brand colours and authorized assets only.** No photograph whose rights are not confirmed. Layouts leave room for pictures later. Four program emblems have no approved icon: [decision 66A](../decision-66/remaining-differences.md#four-icons-for-astra) keeps the shop icon for them until Astra draws them.

The café photograph in the design has no confirmed licence. Recommendation: launch with icons and colours; decide on retailer photographs with the shop pages in checkpoint 4.

## OD-08

**Answered (decision 65A, D6): as recommended.** Notices are reached from **Profile**, and **Home** carries a mark for new ones. The temporary Notices place in the bottom bar stays until that replacement is implemented and verified. Neither Profile nor Home is authorized by this answer. Required of stage C: [implementation plan](implementation-plan.md#c--customer).


Astra's structure says "no independent inbox". Decisions 51 and 52 later added Notices, which customers need for pickup messages. Recommendation: keep the function, move it into Profile, and show a mark on Home.
