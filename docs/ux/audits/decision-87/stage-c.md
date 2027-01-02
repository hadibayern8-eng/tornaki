# Stage C together: C1 to C8

The customer's app, redrawn after Astra and corrected on the way. This page collects the results; each stage's own record stays the source. Back to the [record](README.md).

**Stage C is not closed.** C8 waits for the final verification, after the corrections of [decision 87A](README.md#7-decision-87a-three-corrections-and-the-approvals), and for the owner.

The figures are **not added up**: a state can belong to two stages, stages counted different things, and C1 and C2 kept a list of differences instead of a matrix.

## The stages

| Stage | State | What works | Accepted by |
|---|---|---|---|
| C1 · Wallet and cards | Accepted for development | Wallet, past programs, program, shops ([differences](../decision-66/remaining-differences.md)) | [67](../decision-67/README.md) |
| C2 · Rewards and codes | Accepted for development | Reward, pickup code, its shops, every end of a reward ([pictures](../decision-68/visual-comparison.md)) | [69](../decision-69/README.md) |
| C3 · Sign-in and language | Accepted for development | 17 of 24 drawn states; 4 deferred, 2 superseded, 1 unverified ([count](../decision-70/README.md#5-astras-24-states-before-and-after)) | [72](../decision-72/README.md) |
| C4 · Profile, access, deletion | Accepted for development | 25 of 28 states, with local stand-ins ([count](../decision-78/coverage.md)) | [79](../decision-79/README.md) |
| C5 · Messages from shops | Accepted for development | 27 of 30 states; 2 unverified, 1 deferred ([count](../decision-80/coverage.md)) | [81](../decision-81/README.md) |
| C6 · History | Accepted for development | 33 of 34 states ([count](../decision-82/coverage.md)); the last came with C7.1 | [83](../decision-83/README.md) |
| C7 · Notices and reports | Accepted for development | 58 of 62 states, 19 of 19 journeys ([count](../decision-85/matrix.md)); new and seen notices came with C8 | [86](../decision-86/README.md), confirmed by 87 |
| **C8 · Home** | **Implemented, not accepted** | 17 of 24 states, 16 of 18 journeys; 5 states left out by the owner, 2 deferred ([count](matrix.md)) | — |

*Works* means: with synthetic data on this computer and the Android emulator, or by tests, as each record says.

## Differences from Astra

| | Where |
|---|---|
| **Approved** | C1 to C8, each in its record. Three of them only for now: *Recover access* left out, one shared icon for the providers, and no photograph on a card until there are licensed ones |
| **Waiting for the owner** | None |

## Deferred on purpose

- **Discover and everything that needs it**, also in Home: phase 06 checkpoint 4.
- **The camera in the customer's app** (decisions 41 and 51).
- **Recover access**, until its process is decided.
- **Terms of use, privacy policy, help and contact.**
- **Switching between customer and workspace:** OD-06 is undecided.
- **The five drawn states of Home** that the owner left out ([list](matrix.md#left-out-and-deferred)).

## Never observed

iPhone · physical Android phones · installed builds · TalkBack and VoiceOver · real sign-in providers · two real phones of one customer · the Arabic read by a native reader.

## Before a real retailer's pilot

Nothing was closed by accepting a stage for development. [Release readiness](../../../delivery/release-readiness.md) keeps the full list. From Stage C, in short:

| Requirement | From |
|---|---|
| The Arabic read by a native reader | C4 to C8 |
| Physical Android phones and iPhone; screen readers | All |
| Codes kept out of the phone's saved pictures | C2 |
| Real providers, their artwork, account recovery | C3, C4 |
| Terms and privacy policy | C3, C4 |
| Ten real purchases compared with their paper receipts | C6 |
| An unanswered report remembered after a restart (C7-R01); general help; the notice of an extended program | C7 |
| The website's sentences about corrections (C7-R05) | C7 |
| The mark of new notices on two real phones | C8 |
| Whether the website should also report notices as seen | C8 |
| Whether customers must see waiting claims, a waiting payment and purchases that earned nothing | C8 |
| The API deployed before the app | C7, C8 |
