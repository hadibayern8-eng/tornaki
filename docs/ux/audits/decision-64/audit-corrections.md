# Corrections to the decision 63 audit

Owner decision 64 accepted the [decision 63 audit](../decision-63/README.md) as the baseline (D1), subject to three corrections. No finding was withdrawn: each of the 48 findings rests on a picture or on source that can be read. What changed is how many screens may be called *seen*.

The first edition stays in Git at `aee7a24`. The corrected tables are in [method and counting](../decision-63/methodology.md#results).

## MDA-R01 · Results without a picture

**The error.** 47 of the 107 English Android states judged partially or non-compliant had no picture in the matrix. The same was true of 58 of the 107 Arabic ones. Some had a usable earlier picture that was only mentioned in a note. Others were judged from source, or from the same component seen elsewhere.

**The rule now.** A visual result needs a picture of that state in that language. Every row has one evidence class:

| Evidence class | Meaning | May carry a visual result |
|---|---|---|
| Direct current visual evidence | Captured in the decision 63 audit | Yes |
| Valid earlier visual evidence | An earlier accepted screenshot; the code that draws the state has not changed since | Yes |
| Shared-component evidence | The same component, seen in another state or the other language | No: UNVERIFIED |
| Source-only evidence | Read in the code | No: UNVERIFIED |
| Unverified runtime state | Never produced | No: UNVERIFIED |
| Not applicable | Missing, deferred, or a deviation approved because the state cannot occur | Only that result |

**The rows that had no picture**

| Now | English (47) | Arabic (58) |
|---|---|---|
| Direct current evidence found | 3 | 3 |
| Valid earlier evidence found | 9 | 8 |
| Shared component only, now UNVERIFIED | 22 | 33 |
| Source only, now UNVERIFIED | 13 | 14 |

**The rows that had a picture were checked too.** Some pictures showed another state. For example, one purchase QR stood for eleven screens, among them a shared purchase and an offer. 13 English and 9 Arabic Android rows, and 6 mobile web rows in each language, are now UNVERIFIED for this reason. The other mobile web rows (12 in each language) have direct evidence.

**Recalculated totals**

| | Before | After |
|---|---|---|
| App screens, partially compliant | 85 | 54 |
| App screens, non-compliant | 9 | 8 |
| App screens, unverified | 5 | 37 |
| App states: partial / non-compliant / unverified | 97 / 10 / 61 | 60 / 8 / 100 |
| Mobile web screens: partial / unverified | 17 / 9 | 11 / 15 |
| Mobile web states: partial / unverified | 18 / 30 | 12 / 36 |
| Android pictures: partial / non-compliant / unverified | 194 / 20 / 122 | 95 / 15 / 226 |

Missing (20), justified (1), waiting for a decision (5) and deferred (44) app screens are unchanged. Compliant stays 0. Two screens (CSH-04-066 and 067) were already unverified in the matrix but counted as partial in the inventory; that is corrected as well.

**What this does not change:** no screen became better or worse. The corrected number says that 62 of 125 screens were seen to differ, not that the other 37 follow the design.

Row by row, with the old result, the new result, the picture and the reason: [evidence/audit-corrections.csv](evidence/audit-corrections.csv) (258 rows).

**Older pictures with a limit.** The Arabic pictures from December 15 (shop choice, connection error, sign-in unavailable, wrong code) show the old text header. Logo A replaced it on December 16. They count as evidence for the panel, not for the header.

## MDA-R02 · The 20 missing screens

Nothing here was built. The classes:

- **A:** functionality already authorized; only app work is missing.
- **B:** authorized, and needs more data or an address from the server.
- **C:** future roadmap.
- **D:** needs a new owner decision.

| Screen | Class | Governing record | What is missing |
|---|---|---|---|
| CUS-01-002 One wallet, many shops | A | Decision 64, D4 (design); business flow, sign-in | A first screen without data |
| CUS-01-008 Country code | A | [0005](../../../decisions/0005-identity-sessions-and-phone-verification.md), international numbers | A list inside the app. Excluded from this pilot |
| CUS-01-011 Link a sign-in method | A | 0005; `POST` and `DELETE /v1/me/identities` exist | The screens. Real providers stay inactive |
| CUS-01-012 Control check | A | 0005, a fresh proof for each method | The screens, together with 011 |
| CUS-01-070 Account access | A | 0005; `GET /v1/me` | Profile rows; Profile is scheduled by D5 |
| CUS-01-071 Privacy & permissions | A | Decisions 61 (preferences) and 51 (deletion request) | Profile rows over existing screens. Its "Shops near you" row belongs to checkpoint 4 (class C) |
| CUS-05-058 Purchase receipt | A | Decision 51; `GET /v1/me/purchases/{id}` exists | The screen. If the answer lacks the program version or the change of balance, those lines become class B |
| CSH-03-006 Cashier account | A | Roles and permissions; `GET /v1/me/assignments` | The screen. A switch to the customer's own wallet waits for OD-06 |
| CSH-04-050 Give the receipt | A | Business flow, till outage (48 hours) | A guidance screen without data |
| CUS-05-023 Coffee card | B | Business flow, programs; OD-05 | Kind of program, unit, rules and shops |
| CUS-05-024 Bakery visits | B | The same | The same |
| CUS-05-025 Book points | B | The same | The same |
| CUS-05-091 Original terms | B | Business flow, program versions; OD-05 | The terms that applied at purchase |
| CUS-01-074 How can we help? | B | Business flow, shopper support | Leads to 084; the help text also has to be written |
| CUS-04-084 Contact support | B | Business flow, "in-app cases and support email" | The server accepts reward complaints only, not general cases |
| CUS-04-085 Support request saved | B | The same | The same |
| SYS-07-002 Service maintenance | B | Business flow, operations | A signal from the server that maintenance is on |
| CUS-01-010 Recover access | D | No approved customer recovery flow | What Tornaki may do for a customer who lost every method |
| CUS-01-072 Terms | D | Business flow, privacy and eligibility: legal review | Approved legal text; the website has placeholders |
| CUS-01-073 Privacy policy | D | The same | The same |

**Totals: A 9, B 8, C 0, D 3.** Class B needs server work, which needs its own authorization (OD-05 is undecided for the wallet screens).

## MDA-R03 · The cashier journey

The limitation stands: **no run of the decision 63 audit passed the cashier journey from start to end.** Tiles, parked sales, form and QR came from three partial runs, and Void was judged from an earlier picture.

It is now a condition for any future cashier redesign ([test strategy](../../../testing/test-strategy.md#visual-acceptance-owner-decision-63-d19)): one uninterrupted run on the emulator, in English and in Arabic, from sign-in through shop, tiles, purchase details, QR, customer scan, result, void, parked sales and shift close to sign-out. Pictures from partial runs do not replace it. No cashier screen was redesigned under decision 64.
