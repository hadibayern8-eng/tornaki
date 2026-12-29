# Readiness of the deletion pages

What the app does today beside Astra's journey. **Everything about C4.2 is PROPOSED AND NOT AUTHORIZED.** Back to the [record](README.md).

## 1. Result

One row of the [matrix](traceability-matrix.csv) is one screen or state. Function and look are counted separately.

| | Drawn by Astra | Supporting states | Together |
|---|---|---|---|
| Rows | 4 | 20 | **24** |
| Works | 2 | 6 | **8 (33%)** |
| Works partly | 2 | 2 | **4 (17%)** |
| Does not work or does not exist | 0 | 12 | **12 (50%)** |
| Follows Astra | 0 | 0 | **0** |
| Looks like the earlier page | 4 | 10 | 14 |
| Nothing to judge | 0 | 10 | 10 |

Ten of the twelve missing rows belong to one page, *Verify it's you*. The other two are faults: C4-F11 and C4-F13.

Decisions 72 and 73 counted 11 rows for the same pages. The number grew because the states of proving identity are now listed one by one, not because something was lost.

## 2. The four pages

| Astra | Today | Missing | Boards |
|---|---|---|---|
| **076 Delete account** | One page explains, shows what is pending, and holds the button that sends | Astra's layout; a button that leads on instead of sending | [English](evidence/comparisons/journey-411-en.png), [Arabic](evidence/comparisons/journey-411-ar.png), [small, English](evidence/comparisons/journey-360x15-en.png), [small, Arabic](evidence/comparisons/journey-360x15-ar.png) |
| **077 Verify it's you** | A yellow sentence: *sign in again*. No button | The page, and the proof on the server | The same |
| **078 Submit deletion?** | Does not exist. The button on the first page sends | The question, the red button, *Cancel* | The same |
| **079 Request received** | A green sentence with reference, date and status | A page with a card, the artwork and one button | The same |

**When something goes wrong:** [English](evidence/comparisons/recovery-411-en.png), [Arabic](evidence/comparisons/recovery-411-ar.png), [small, English](evidence/comparisons/recovery-360x15-en.png), [small, Arabic](evidence/comparisons/recovery-360x15-ar.png). Astra draws none of these states.

## 3. Differences from Astra that approved rules require

| Astra | Rule | Therefore |
|---|---|---|
| 079 in Arabic says that deletion is being processed; English says *pending* | C4-D04: a request is recorded, processing has not begun | Tornaki's words in both languages |
| 076, 078 and 079 point to a privacy policy | No approved text exists | [C42-D04](owner-decisions.md#c42-d04) |
| 076 always leads to *Verify identity* | C4-D05: only when the last proof is older than ten minutes | *Continue* when no proof is needed |
| 076 shows nothing that is still pending | R23: pending rewards and reports are shown | They stay |
| 077 draws one code field and only WhatsApp | Revision 02: six boxes. Google, Apple and Facebook are also sign-in methods | The code field of Stage C3, and a choice of method |
| 079 names the time *Beirut* | The app writes every date in the customer's own form | As in the rest of the app |

**CUS-01-012, *Control check*,** belongs to linking a second sign-in method and so to C4.3. Only its principle counts here: each method proves itself, and accounts are never joined.

## 4. Languages, sizes and access

| Point | Observed today | To watch in C4.2 |
|---|---|---|
| Arabic | Right to left, arrow on the right, dates and digits as decided (22) | Masked numbers, codes and references stay left to right |
| 360 × 640 dp, text 1.5 | Everything can be reached by scrolling; the button and the receipt start below the edge | *Cancel* and *Submit request* must not cover the text |
| Plural forms | *0 open reports, 1 open reports*; Arabic has the same fault | Proper forms; zeros left out |
| Double press | The sending button waits 300 ms (73A) | *Submit request* keeps this wait |
| Screen reader | Not observed with a real one | The page title and every refusal are announced |

## 5. What can be reused

| Part | From |
|---|---|
| Code field, wait before another code, provider buttons | Stage C3, [`sign-in/`](../../../../apps/mobile/src/sign-in/) |
| Header, arrow, buttons, cards, banners, states | Stage A, [`ui/`](../../../../apps/mobile/src/ui/) |
| The button that waits | 73A, [`DeliberateButton.tsx`](../../../../apps/mobile/src/ui/DeliberateButton.tsx) |
| A reader that checks a whole answer and drops late ones | C4.1, [`account-access.ts`](../../../../apps/mobile/src/profile/account-access.ts) |
| Linked methods and masked number | `GET /v1/me` |
| Sending the request once, with one key | [`customer-flow.ts`](../../../../apps/mobile/src/customer-flow.ts) |
| Codes, their keys, limits, audit records | Server, [`phone.service.ts`](../../../../apps/api/src/identity/phone.service.ts), [`rate-limit.ts`](../../../../apps/api/src/rate-limit.ts) |
| The deletion request itself | Server, [`deletion.service.ts`](../../../../apps/api/src/privacy/deletion.service.ts) |

`SignInScreen` and the sign-in flow are **not** reused: they always open a new session and can create an account.
