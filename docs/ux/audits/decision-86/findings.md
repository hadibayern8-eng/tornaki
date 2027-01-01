# Findings of decision 86

Back to the [record](README.md). C7.2-04 and C7-R11 stand in the [record](README.md#1-c72-04).

## 1. Confirmed for C8

Read in the source and in Astra's files. These are gaps and conditions of Home, **not faults of what was accepted**.

| | Severity | Finding | Effect | Correction | Blocks C8? |
|---|---|---|---|---|---|
| **C8-F01** | High | There is no Home ([MDA-020](../decision-63/findings.md#mda-020--there-is-no-home)). The app opens on the wallet | The central page of the design is absent | C8 | It is C8 |
| **C8-F02** | High | Nothing stores which notices were seen | No mark; *Notices* cannot leave the bar | [The counter](readiness.md#1-the-mark-for-new-notices) | The mark, not Home |
| **C8-F03** | Medium | Notices share times, and one with an earlier time can appear later (`apps/worker/src/checkout.ts`, `rewards.ts`) | A mark by time or by last row can miss one | Count arrivals | No; decides the design |
| **C8-F04** | Medium | The wallet answers 20 cards, the newest program first | The next reward, or one that ends today, can be on a later page | Read all current cards before saying *next* | No |
| **C8-F05** | Medium | Open claims, and purchases that did not qualify, are known only to the browser that scanned | Three drawn states cannot be true in the app | Leave out (C8-D05) | No |
| **C8-F06** | Low | The wallet's answer does not say that earning is paused | Home could invite to a card that earns nothing now | One question for the card shown | No |
| **C8-F07** | Medium | Astra's Home leads to Discover and to a camera in the app; neither exists | Buttons without a goal; a new customer finds no first step | C8-D04; Discover at checkpoint 4 | No |
| **C8-F08** | Low | The wallet is written in as first page in several places (`customer-flow.ts`: start, `PARENT_TAB`, `customerCanGoBack`, origin of the history; `CardScreens.tsx`) | If one is forgotten, Back leads to the wrong page | Change them together, with tests for each way | No |

## 2. Risks, not confirmed

| | Risk | What settles it |
|---|---|---|
| C8-R01 | Older Maestro journeys fail because the app starts elsewhere | Look at all 41 files that name the wallet |
| C8-R02 | Logo, clock and bell do not fit at 360 wide with text size 1.5, or in Arabic | Pictures in C8 |
| C8-R03 | Reading 50 cards takes noticeably longer than 20 | One measurement with test data |
| C8-R04 | The counter slows the delivery of notices, or locks in the wrong order | PostgreSQL tests with two workers |
| C8-R05 | Customers look for *Notices* where it stood | Last step of C8; pilot |
| C8-R06 | Screen readers do not announce the mark well | TalkBack and VoiceOver on real phones |
| C8-R07 | `customer-flow.ts` grows further | Home keeps its content out of it; review in stage E |
