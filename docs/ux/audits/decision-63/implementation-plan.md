# Implementation plan (proposal)

**State.** Stage A: delivered and accepted (decisions 64 to 65, [record](../decision-64/README.md)). Stage B: [delivered under decision 65](../decision-65/README.md), corrected by decisions [65A](../decision-65a/README.md), [65B](../decision-65b/README.md) [65C](../decision-65c/README.md) and [65D](../decision-65d/README.md), **accepted** by decision 66. **Stage C: in eight checkpoints, each accepted by the owner before the next begins** ([decision 66](../decision-66/README.md)). C1, wallet, cards and program details, is delivered, reviewed, corrected by decisions [66A](../decision-66a/README.md), [66B](../decision-66b/README.md) and [66C](../decision-66c/README.md), and **accepted** by [decision 67](../decision-67/README.md), which also assesses the readiness of C2. C2, rewards and codes, is delivered under [decision 68](../decision-68/README.md), corrected by decisions [68A](../decision-68a/README.md) and [68B](../decision-68b/README.md), and **accepted and closed** by [decision 69](../decision-69/README.md), which also assesses the readiness of C3. C3, sign-in, welcome and language, is implemented under [decision 70](../decision-70/README.md), redrawn and corrected by decisions [71](../decision-71/README.md), [71A](../decision-71a/README.md), [71B](../decision-71b/README.md) and [71C](../decision-71c/README.md), and **accepted and closed** by [decision 72](../decision-72/README.md), which also assesses the readiness of C4. C4 has three parts: C4.1, profile and account access, is delivered under [decision 73](../decision-73/README.md), corrected by [73A](../decision-73a/README.md), and **accepted and closed** by [decision 74](../decision-74/README.md). C4.2, proof of identity and deletion pages, is delivered under [decision 75](../decision-75/README.md), corrected by [75C](../decision-75/README.md#8-corrections-decision-75c), and **accepted and closed** by [decision 76](../decision-76/README.md). C4.3, changing sign-in methods, has two parts: C4.3.1, the server's part, is delivered under [decision 77](../decision-77/README.md) with 77A and 77B, and **accepted and closed** by [decision 78](../decision-78/README.md); C4.3.2, the pages, is delivered under decision 78 with 78A and 78B, and **accepted and closed** by [decision 79](../decision-79/README.md), and **with it C4 as a whole**. C5, preferences, is assessed by decision 79 and **implemented under [decision 80](../decision-80/README.md), corrected by [80A](../decision-80/decision-80a.md), and accepted and closed by [decision 81](../decision-81/README.md). C6, history, is assessed by decision 81, implemented under [decision 82](../decision-82/README.md) with 82A to 82C, and accepted and closed by [decision 83](../decision-83/README.md). C7, reports and notices, is assessed by decision 83. C7.1, notices, is accepted for development ([decision 84](../decision-84/README.md)); C7.2, reports, is implemented under [decision 85](../decision-85/README.md) with 85A, and **accepted and closed for development, and with it C7 as a whole,** by [decision 86](../decision-86/README.md), conditional on the full regression of the delivered commit and the independent verification. C8, Home, is [assessed by decision 86](../decision-86/README.md#4-stage-c8-in-short), authorized and **implemented under [decision 87](../decision-87/README.md)**, which also confirms the closure of C7, and corrected by [87A](../decision-87/README.md#7-decision-87a-three-corrections-and-the-approvals). **C8 and with it Stage C are accepted and closed for development** by [decision 88](../decision-88/README.md), which also assesses stage D. Stages D and E are on hold; F is not authorized. The text below is the original proposal.

Effort is relative: S small, M medium, L large.

## Order

```text
A Foundations ──► B App structure ──► C Customer ──┐
                                 └──► D Cashier ───┼──► E Final check ──► F With checkpoint 4
```

**Critical path:** A, B, then C. C and D do not depend on each other. **One change to the suggested order:** each stage ends with its own visual check, so stage E is a final check and not the first one.

**Largest gain:** stages A and B correct what repeats on every screen. They cover 16 findings.

**Rule for every stage:** the flow stores, the server and the texts keep their behaviour. Every existing test passes unchanged, unless it checks a label or layout that the design changes; such a change is listed in the report.

| Stage | Findings | Effort |
|---|---|---|
| A · Foundations | 9 | M |
| B · App structure | 7 | M |
| C · Customer | 17 | L |
| D · Cashier and manager | 9 | L |
| E · Final check | 4 | M |
| F · With checkpoint 4 and later | 2 | Part of that work |

## A · Design foundations

| | |
|---|---|
| Objective | One set of shared parts, following the approved design |
| Findings | MDA-001, MDA-006, MDA-007, MDA-008, MDA-009, MDA-010, MDA-012, MDA-014, MDA-015 |
| File areas | `packages/tokens`, new `apps/mobile/src/ui/`, `apps/mobile/assets/` |
| Reused | Colour roles, texts, `text-direction.ts`, Logo A |
| New parts | Text, Button, Field, Card, Row, Banner, Icon, Loading, Empty, Error |
| Dependencies | Fonts, icons (OD-02) |
| Keeping the rules | No screen changes yet, except one trial screen: sign-in |
| Risks | Fonts load late and text jumps; icons unclear at small sizes |
| Tests | Component tests for each part: states, contrast, both languages |
| Accepted when | A page of all parts, English and Arabic, matches the specimens; sign-in is captured beside its reference |
| Owner decisions | OD-02, OD-03 |
| Effort | M |
| Stays deferred | Vibration, splash |

## B · App structure

| | |
|---|---|
| Objective | Screens own the screen: frame, header, Back, edges |
| Findings | MDA-002, MDA-003, MDA-004, MDA-005, MDA-019, MDA-045, MDA-048 |
| Screens | All, through the frame |
| File areas | `SignInScreen.tsx`, `SignedInHome.tsx`, the top level of `CustomerHome.tsx`, `CashierTiles.tsx`, `CheckoutScreen.tsx`, `CollectionScreen.tsx` |
| Reused | Every flow store |
| New parts | Screen, Header, BottomBar, BottomActions |
| Dependencies | Safe areas (OD-02) |
| Keeping the rules | Back calls the same actions as today's links. Back never cancels or repeats an operation in progress |
| Risks | **The highest of the plan:** losing an unconfirmed payment or answer when a screen changes. The existing recovery tests guard this |
| Tests | Recovery and session tests unchanged; new Maestro checks for Back on every sub-screen, and for one tap with the keyboard open |
| Accepted when | No screen shows "You are signed in"; nothing passes under the system bars on three sizes |
| Owner decisions | OD-01 |
| Effort | M |
| Stays deferred | Discover, native scanner |

## C · Customer

| | |
|---|---|
| Objective | The customer screens follow Astra |
| Findings | MDA-016, MDA-017, MDA-018, MDA-021, MDA-022, MDA-023, MDA-024, MDA-025, MDA-026, MDA-027, MDA-028, MDA-029, MDA-030, MDA-039, MDA-040, MDA-041, MDA-042 |
| Order | 1 Wallet and loyalty cards · 2 Reward and code · 3 Sign-in, code and language · 4 Profile, account and deletion · 5 Preferences · 6 History and details · 7 Reports and notices · 8 Home, if OD-01 is A |
| File areas | `CustomerHome.tsx`, split into one file for each screen; `preferences/` (until decision 80 `PreferencesScreen.tsx`); `SignInScreen.tsx`; claim pages of the website for MDA-040 to 042 |
| New parts | LoyaltyCard, RewardTicket, CodeInput, SettingRow, Timeline |
| Dependencies | OD-05 for stamp cards, program details |
| Keeping the rules | Consent wording, uncertain answers and "only the customer confirms" stay word for word |
| Risks | Hiding a required consent or recovery message to save space |
| Tests | Customer, handover, complaint and preference tests; screenshots of ready, paused, expired and unconfirmed states |
| Accepted when | Each screen passes the [standard](visual-acceptance-standard.md) in both languages |
| Required by OD-08 (decision 65A) | Notices open from Profile. Home carries a mark for new notices, which screen readers announce. The Notices place in the bar goes only after both work and are verified; pickup and recovery notices stay reachable at every step |
| Required by decision 65A | History moves from the wallet row, Preferences from the Account row, and the language link from the header, when their places in the design are built. Every new form asks before typed input is lost ([rules](../../../architecture/mobile-navigation.md#unsaved-input)) |
| Owner decisions | OD-01, OD-04, OD-05, OD-07 and OD-08, all answered |
| Effort | L |
| Stays deferred | Consent on the claim result, photographs |

## D · Cashier and manager

**Assessed by [decision 88](../decision-88/README.md).** Its [order of work](../decision-88/plan.md) has two assignments and a small third one instead of the six steps below. **D1, from the shop to the purchase QR, is implemented under [decision 89](../decision-89/README.md), not accepted.** D2 and D3 are not authorized.

| | |
|---|---|
| Objective | A fast and unmistakable till |
| Findings | MDA-011, MDA-031, MDA-032, MDA-033, MDA-034, MDA-035, MDA-036, MDA-037, MDA-047 |
| Order | 1 Workspace and tiles · 2 Purchase entry and review · 3 QR screens · 4 Payment and result states · 5 Parked sales and shift close · 6 Reward collection |
| File areas | `CashierTiles.tsx`, `CheckoutScreen.tsx`, `CollectionScreen.tsx`, `QrCode.tsx` |
| New parts | ShopBar, ProgramTile, Stepper, QrScreen, SaleResult, SaleRow |
| Dependencies | OD-05 for the review step |
| Keeping the rules | One QR for one sale, keys for retries, Confirm paid and void rules do not change |
| Risks | A changed button order leads to a wrong void or payment; a QR harder to scan |
| Tests | Checkout component and flow tests; the phase 04 Maestro flows |
| Accepted when | At least four tiles fit at 411 × 914 dp; every payment state is captured in both languages |
| Owner decisions | OD-05, OD-06 |
| Effort | L |
| Stays deferred | POS integration, scanning test on real phones |

## E · Final check

| | |
|---|---|
| Objective | Proof that the whole app follows the design |
| Findings | MDA-013, MDA-038, MDA-043, MDA-046 |
| Work | All boards again; three sizes and large text; error and recovery states; accessibility announcements; motion; pilot of screenshot comparison |
| Required by decision 69 (D4) | The [replacement button of a pickup code](../decision-69/README.md#deferred-to-stage-e-the-replacement-button) follows the state of the code |
| Added by decision 76 ([C42-R05](../decision-76/README.md#c42-r05)) | Buttons on 360 dp with text 1.5: which lie below the visible part, and what helps |
| Added by [decision 79](../decision-79/README.md#1-the-owners-decisions) (D7) | Refusals while an earlier change of sign-in methods is in doubt: whether the message has to say more clearly that it speaks of this attempt only |
| Added by [decision 85A](../decision-85/decision-85a.md#1-approved-for-development) | Technical debt: `apps/mobile/src/customer-flow.ts` (1,600 lines) grows with every stage. A review of its architecture; no change before it |
| Added by [decision 87A](../decision-87/README.md#7-decision-87a-three-corrections-and-the-approvals) | The older Maestro journeys that decision 87 changed for Home as the first page and did not run: 43 files changed, three journeys ran with the sign-in and sign-out they share. The others have to run |
| Dependencies | `expo-haptics`, only if approved |
| Risks | Small differences accepted because time is short |
| Accepted when | Every due screen is compliant or has a recorded, approved deviation |
| Owner decisions | Approval of the pilot |
| Effort | M |
| Stays deferred | iPhone and physical phones: planned here, run later |

## F · With checkpoint 4 and later

| | |
|---|---|
| Objective | New features arrive in the finished design |
| Findings | MDA-020, MDA-044 |
| Work | Discover, the fourth destination, consent on the brand page and the claim result (once per brand), later marketing and reports |
| Condition | Its own explicit authorization (D20) and the visual standard (D19) |
| Owner decisions | OD-01, option B, moves Home here |
| Effort | Part of that checkpoint |

## The first assignment

After independent verification, and with answers to OD-01 to OD-03:

1. **Stage A complete**, with sign-in as the trial screen.
2. **Stage B frame, header, Back and edges** for customer and cashier, with no other redesign.
3. The one-line corrections that wait for nothing: Arabic progress bars (MDA-039), first tap with the keyboard (MDA-019), the name of the code field (MDA-048), readable disabled buttons (MDA-007).
4. Boards for sign-in, wallet, tiles and QR, in both languages.

It should not include new screens, server changes or checkpoint 4.
