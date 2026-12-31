# Coverage of Stage C4

The four parts of Stage C4 together (C4.1, C4.2, C4.3.1, C4.3.2), after decision 78A, December 30, 2026. The rows are those of the [matrix of decision 73](../decision-73/traceability-matrix.csv), which stays as it was. Back to the [record](README.md).

**Accepted by decision 78B (D6):** this way of counting, with direct compliance, approved differences, temporary differences and states without a drawing kept apart. 78B changed no figure.

**Accepted by [decision 79](../decision-79/README.md) (D4), which closes Stage C4 for development** at `b1c6d03`: 25 of 28 states work with local stand-ins; terms of use, privacy policy and help are deferred, account recovery is deferred outside the 28. None of these is implemented.

**Works** means with the local stand-ins for providers and messages, on the Android emulator or in tests. No state was seen with a real provider, on an iPhone or on a physical phone.

## The figures

| Function | States | |
|---|---|---|
| **Works fully** | **25 of 28, 89%** | Decision 73 counted 17 |
| Works partly | 0 | |
| Missing | 3 of 28, 11% | Terms of use, privacy policy, help. All three deferred by the owner's decisions |
| Deferred, outside the 28 | 1 | Recover access |

The 25 of decision 78 is confirmed. **What it assumes:** a page counts as working when everything approved for it works, as in decision 73. *Account access* is counted so although Astra's *Recover access* is left out. Counted strictly by the drawing, that page would be partial: 24 full, 1 partial, 3 missing.

| Look | States | |
|---|---|---|
| Follows Astra directly | 1 of 14 drawn | *Sign out?* |
| Follows Astra with differences approved for good | 6 of 14 | |
| Follows Astra with at least one difference approved **temporarily** | 4 of 14 | *Account access*, *Link a sign-in method*, *Control check*, *Request received* |
| Drawn, missing in the app | 3 of 14 | The three above |
| **Not drawn by Astra** | 14 of 28 | All work with approved parts of the app. They are **not** counted as following Astra |

Earlier records counted some states without a drawing under *follows the design*. This table does not.

## Three denominators

| Number | Counts | Record |
|---|---|---|
| **28** | The pages and states of the whole Stage C4 as listed before it was built: 14 drawn, 14 not. A 29th, *Recover access*, does not belong to C4 | This page |
| **31** | The finer states of C4.3.2 alone: 3 drawn, 28 not; 31 work | [Matrix](matrix.md#pages-and-states) |
| **24** | The finer states of C4.2 alone: 4 drawn, 20 not | [Decision 75](../decision-75/README.md) |

They overlap: seven of the 28 (rows 2, 14, 15, 17 to 20 below) are looked at more closely in the 31. They must not be added, and a share of one says nothing about another. **C4.3.1** has no page: it is the server's part of rows 14, 15, 19 and 20, and of *In use now* in row 2, accepted at `dcc888e`.

## State by state

| # | Astra | Page | State | Part | Function | Look | Notes |
|---|---|---|---|---|---|---|---|
| 1 | CUS-01-069 | Your profile | default | C4.1 | Full | Approved | Only the rows that work (C4-D03); icons (73A) |
| 2 | CUS-01-070 | Account access | default | C4.1, C4.3.2 | Full | Temporary | 78, no. 1 approved; no. 2 (*Recover access* left out) and 9 (shared icon) temporary |
| 3 | CUS-01-071 | Privacy & permissions | default | C4.1 | Full | Approved | Only the rows that work (C4-D03) |
| 4 | CUS-01-072 | Terms of use | default | — | **Missing** | — | Waits for an approved text; required before release |
| 5 | CUS-01-073 | Privacy policy | default | — | **Missing** | — | Waits for an approved text; required before release |
| 6 | CUS-01-074 | How can we help? | default | — | **Missing** | — | Deferred to Stage C7; no support channel decided |
| 7 | CUS-01-075 | Sign out? | default | C4.1 | Full | **Direct** | Only the platform's type and bars differ |
| 8 | CUS-05-076 | Delete account | default | C4.2 | Full | Approved | 76, no. 1 to 3 |
| 9 | CUS-05-077 | Verify it's you | default | C4.2 | Full | Approved | 76, no. 4 |
| 10 | CUS-05-078 | Submit deletion? | default | C4.2 | Full | Approved | 76, no. 5 |
| 11 | CUS-05-079 | Request received | default | C4.2 | Full | Temporary | 76, no. 6 and 8 approved; no. 7 (*Back to Profile*) temporary |
| 12 | CUS-01-003 | Language, opened from Profile | default | C4.1 | Full | Approved | The language in use is marked and stands first |
| 13 | CUS-01-010 | Recover access | default | — | *Deferred, not counted* | — | Not in C4; required before production (64A, D9) |
| 14 | CUS-01-011 | Link a sign-in method | default | C4.3.2 | Full | Temporary | 78, no. 3 and 4 approved; no. 9 temporary |
| 15 | CUS-01-012 | Control check | default | C4.3.2 | Full | Temporary | 78, no. 5 to 8 approved; no. 9 temporary |
| 16 | CUS-01-069 | Your profile | customer without a name | C4.1 | Full | Not drawn |  |
| 17 | CUS-01-070 | Account access | loading | C4.1 | Full | Not drawn |  |
| 18 | CUS-01-070 | Account access | could not be read | C4.1 | Full | Not drawn |  |
| 19 | CUS-01-070 | Account access | remove a method | C4.3.2 | Full | Not drawn | With the corrections of 78A and 78B |
| 20 | CUS-01-011 | Link a sign-in method | belongs to another account | C4.3.2 | Full | Not drawn |  |
| 21 | CUS-01-075 | Sign out? | server did not confirm | C3, kept | Full | Not drawn |  |
| 22 | CUS-01-075 | Sign out? | not complete on this phone | C3, kept | Full | Not drawn |  |
| 23 | CUS-05-076 | Delete account | loading | C4.2 | Full | Not drawn |  |
| 24 | CUS-05-076 | Delete account | could not be read | C4.2 | Full | Not drawn |  |
| 25 | CUS-05-077 | Verify it's you | proof of another account | C4.2 | Full | Not drawn |  |
| 26 | CUS-05-078 | Submit deletion? | sending | C4.2 | Full | Not drawn |  |
| 27 | CUS-05-078 | Submit deletion? | answer lost | C4.2 | Full | Not drawn |  |
| 28 | CUS-05-078 | Submit deletion? | refused | C4.2 | Full | Not drawn |  |
| 29 | CUS-05-079 | Request received | seen again later | C4.2 | Full | Not drawn |  |

## What is still open

| | State |
|---|---|
| Terms of use | Missing. No approved text; no row in Profile until there is one. Before release |
| Privacy policy | As above. Then *Request received* can link to it (76, no. 7) |
| Help | Missing. Stage C7; the support channel is undecided |
| Account recovery | Not built and not decided. Before production (64A, D9). Until then *Recover access* is left out and WhatsApp cannot be removed |
| Official provider artwork | None on these pages; one shared icon, approved temporarily. Release blocker |
| Real providers and WhatsApp | Local stand-ins only. Each must be shown to bind an answer to session and purpose. Before a pilot |
| **Not verified, all 28 states** | iPhone, physical phones, an installed build, screen readers, a real provider. The judgment of the look is the implementer's; the Arabic awaits a reader, before the real pilot |
