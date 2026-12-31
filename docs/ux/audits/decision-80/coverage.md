# Coverage of Stage C5

The 30 states and 12 journeys of the [assessment](../decision-79/matrix.md), counted the same way after decision 80. Back to the [record](README.md).

**After [decision 80A](decision-80a.md):** no count of functions or journeys changes. States 10, 12, 16, 20, 23 and 29 were counted as working although C5-01 to C5-04 touched them; those faults are corrected and held by tests. In the look, 081 enabled moves to *approved differences only*, because the owner approved its three differences.

**Final for Stage C5,** accepted with these figures by [decision 81](../decision-81/README.md#1-stage-c5-accepted).

**Function and look are separate,** and nothing here says that something was seen on an iPhone, a physical phone or an installed build.

| Function | Decision 79 | Decision 80 |
|---|---|---|
| **Works fully** | 19 of 30, 63% | **27 of 30, 90%** |
| Works partly | 8 | 0 |
| Unverified | 2 | 2: states 6 and 30 |
| Deferred by the owner | 1 | 1: state 27 |
| Missing | 0 | 0 |

| Look, the 6 drawings | Decision 79 | Decision 80 |
|---|---|---|
| Exactly as drawn | 0 | 0: every page differs in something the owner decided |
| **Follows, with approved differences only** | 0 | **5: 080, 081 off, 081 enabled (since 80A), 082, 086** |
| Follows, with differences to approve | 0 | 0 (081 enabled until 80A) |
| Partly, or does not follow | 5 | 0 |
| Unverified | 1 | 1: 086 denied |

The differences are in the [register](astra.md). The 24 states without a drawing are not counted for or against Astra.

## State by state

**Basis:** *Seen*: on the Android emulator, with pictures in the [index](evidence/index.csv). *Journey*: passed through there. *Tests*: an automated test holds it.

| No. | Astra | State | Function | Basis | What changed |
|---|---|---|---|---|---|
| 1 | 080 | Messages from shops: default | Full | Seen | A list of brands |
| 2 | 081 | Brand messages: default (off) | Full | Seen | A page of its own, with the text to agree to |
| 3 | 081 | Brand messages: enabled | Full | Seen | The same page, the switch on |
| 4 | 082 | Marketing is off | Full (was partly) | Seen | *You can still scan, earn and collect your rewards.* |
| 5 | 086 | Notification access: default | Full (was partly) | Seen; failure in tests | A page of its own; a failure is said |
| 6 | 086 | Notification access: denied | **Unverified** | Tests, permission simulated | Built. To be seen in an installed build |
| 7 | — | First loading | Full | Tests | — |
| 8 | — | No brands | Full | Tests | — |
| 9 | — | First read failed | Full | Seen | — |
| 10 | — | Opened again from Profile | Full (was partly) | Tests | Reads again (C5-F02) |
| 11 | — | Back from the background | Full (was partly) | Tests | Brands stay (C5-F05) |
| 12 | — | A later read failed | Full (was partly) | Seen | Turning on is locked (C5-F01); no old *Saved* (C5-F08) |
| 13 | — | More than 20 brands | Full (was partly) | Tests | A failure is said (C5-F04) |
| 14 | — | No usable wording | Full | Tests | Said on the brand's page |
| 15 | — | Saving | Full | Seen | On the switch itself |
| 16 | — | Saved | Full (was partly) | Seen | Under the switch (C5-F03) |
| 17 | — | Already as asked | Full | Tests | — |
| 18 | — | Refused | Full (was partly) | Tests | The new text can be loaded (C5-F06) |
| 19 | — | In doubt | Full | Seen | Under the switch, and in the list |
| 20 | — | Checked: saved | Full | Seen | — |
| 21 | — | Checked: different | Full | Tests | — |
| 22 | — | Checked: not found | Full | Tests | — |
| 23 | — | Replaced by a newer change | Full | Journey | — |
| 24 | — | Brand muted, marketing on | Full | Seen | A switch; a word in the list |
| 25 | — | Program muted | Full | Seen | A switch; a number in the list |
| 26 | — | Left and opened again while in doubt | Full | Seen | Also said on Profile and before signing out |
| 27 | — | App restarted while in doubt | **Deferred** | — | Durable recovery (62, D10; C5-D10) |
| 28 | — | Session ended, sign-out, other account | Full | Tests, journey | — |
| 29 | — | Language changed in between | Full | Tests | The text of the new language is sent |
| 30 | — | Notifications allowed, or never asked | **Unverified** | Tests, permission simulated | To be seen in an installed build |

## Journeys

| No. | Journey | State | Basis |
|---|---|---|---|
| 1 | From Profile to the messages and back | Works | Journey |
| 2 | Turn on a brand's marketing | Works | Journey |
| 3 | Turn it off again | Works | Journey |
| 4 | Mute and unmute a brand | Works | Journey |
| 5 | Mute and unmute one program | Works | Journey |
| 6 | See more than 20 brands | Works (was partly) | Tests |
| 7 | An answer is lost: send the same change again | Works | Journey |
| 8 | An answer is lost: check, then dismiss | Works | Check seen, dismissing in tests |
| 9 | Change something on another phone, then look here | Works (was partly) | Tests; the other change came through the API in a journey |
| 10 | Look after the phone's notifications | **Partly**: works as far as this version can; allowed and blocked cannot occur in it | Journey, tests |
| 11 | Close the app during a change | **Deferred** (62, D10; C5-D10) | — |
| 12 | Session ends, sign-out, another customer | Works | Tests, journey |

**10 of 12 work (83%; before, 8), 1 partly, 1 is deferred.**
