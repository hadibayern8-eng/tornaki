# Matrix of Stage C5

Every page and state of Preferences: what Astra drew, what the app does, how it looks. Back to the [record](README.md). The full table with places in the code, data, differences and proposed scope is [traceability-matrix.csv](traceability-matrix.csv); this page is its short form. As it was at `b1c6d03`; after the redesign see the [coverage of decision 80](../decision-80/coverage.md).

**Function and look are separate.** A page can work and not look as drawn.

## The figures

| Function | All 30 | Drawn by Astra, 6 | Not drawn, 24 |
|---|---|---|---|
| **Works fully** | **19, 63%** | 3, 50% | 16, 67% |
| Works partly | 8, 27% | 2, 33% | 6, 25% |
| Unverified | 2, 7% | 1, 17% | 1, 4% |
| Deferred by an owner's decision | 1, 3% | 0 | 1, 4% |
| Missing | 0 | 0 | 0 |

| Look, the 6 drawn | |
|---|---|
| **Follows Astra** | **0 of 6, 0%** |
| Partly: the content is there, not as a page of its own | 2 of 6, 33% (082, 086) |
| Does not follow | 3 of 6, 50% (080, 081, 081 enabled) |
| Unverified | 1 of 6, 17% (086 denied) |

- **Works fully** means: all the approved behavior is there and no fault was found, with local stand-ins. **Partly** means a fault from the [findings](findings.md) or a missing part.
- **Of the 19 that work,** 5 were seen for this assessment, 9 rest on existing automated tests, and 5 were only read in the code (*Basis* below). None was seen on an iPhone, a physical phone or an installed build.
- **Missing 0 of 30** speaks of functions. As pages, three of the four Astra drew do not exist: one brand (081), *Marketing is off* (082) and *Notification access* (086). Their content stands on the one page there is.
- The 24 states without a drawing are not counted for or against Astra. Percentages are rounded.
- **Outside the 30:** two more screens in Astra's folder, the pages behind a received message (093 and 094). They belong to checkpoints 6 and 7 of phase 06. *Privacy & permissions* (071) was counted in C4, and following a shop (017) belongs to checkpoint 4.
- These 30 must not be added to the 28 of [C4](../decision-78/coverage.md).

## State by state

**Basis:** *Seen* on the Android emulator on December 31, 2026, at `b1c6d03`. *Tests*: an existing automated test holds it; it ran in the accepted regression. *Flow*: the state logic was run for this assessment, without the page. *Source*: only read.

| No. | Astra | State | Function | Basis | Look | Missing |
|---|---|---|---|---|---|---|
| 1 | 080 | Messages from shops: default | Full | Seen | Does not follow | Nothing in the function. Look: switches, short lead |
| 2 | 081 | Brand messages: default (off) | Full | Seen | Does not follow | Nothing in the function. Look: a page of its own |
| 3 | 081 | Brand messages: enabled | Full | Seen | Does not follow | Nothing in the function. Look: banner, page of its own |
| 4 | 082 | Marketing is off | Partly | Seen | Partly | No sentence that earning and collecting go on; no way to the wallet |
| 5 | 086 | Notification access: default | Partly | Seen | Partly | Failure to open the settings is not said (C5-F07); a page of its own |
| 6 | 086 | Notification access: denied | Unverified | Source | Unverified | To be seen in an installed build |
| 7 | — | First loading | Full | Source | Not drawn | — |
| 8 | — | No brands | Full | Source | Not drawn | — |
| 9 | — | First read failed | Full | Source | Not drawn | — |
| 10 | — | Opened again from Profile | Partly | Seen | Not drawn | May be out of date (C5-F02) |
| 11 | — | Back from the background | Partly | Flow | Not drawn | Brands loaded with Show more disappear (C5-F05) |
| 12 | — | A later read failed | Partly | Seen | Not drawn | Marketing can be turned on without its wording (C5-F01); an old Saved stays (C5-F08) |
| 13 | — | More than 20 brands | Partly | Flow | Not drawn | A failure is not said (C5-F04) |
| 14 | — | No usable wording | Full | Tests | Not drawn | — |
| 15 | — | Saving | Full | Tests | Not drawn | — |
| 16 | — | Saved | Partly | Seen | Not drawn | Out of view for a lower brand (C5-F03) |
| 17 | — | Already as asked | Full | Source | Not drawn | — |
| 18 | — | Refused | Partly | Flow | Not drawn | For an old wording it says to reload; nothing reloads (C5-F06) |
| 19 | — | In doubt | Full | Seen | Not drawn | — |
| 20 | — | Checked: saved | Full | Tests | Not drawn | — |
| 21 | — | Checked: different | Full | Tests | Not drawn | — |
| 22 | — | Checked: not found | Full | Tests | Not drawn | — |
| 23 | — | Replaced by a newer change | Full | Tests | Not drawn | — |
| 24 | — | Brand muted, marketing on | Full | Tests | Not drawn | — |
| 25 | — | Program muted | Full | Tests | Not drawn | — |
| 26 | — | Left and opened again while in doubt | Full | Seen | Not drawn | — |
| 27 | — | App restarted while in doubt | Deferred | Seen | Not drawn | Durable recovery (62, D10) |
| 28 | — | Session ended, sign-out, other account | Full | Tests | Not drawn | — |
| 29 | — | Language changed in between | Full | Source | Not drawn | — |
| 30 | — | Notifications allowed, or never asked | Unverified | Source | Not drawn | To be seen in an installed build |
| X1 | 093 | Program reminder: a message was opened | Outside C5 | - | Not applicable | All of it |
| X2 | 094 | Brand offer: a message was opened | Outside C5 | - | Not applicable | All of it |

## Journeys

| No. | Journey | State | Basis |
|---|---|---|---|
| 1 | From Profile to Preferences and back | Works | Seen |
| 2 | Turn on a brand's marketing | Works | Seen |
| 3 | Turn it off again | Works | Seen |
| 4 | Mute and unmute a brand | Works | Muting seen, unmuting in tests |
| 5 | Mute and unmute one program | Works | Tests |
| 6 | See more than 20 brands | Partly: C5-F04, C5-F05 | Flow |
| 7 | An answer is lost: send the same change again | Works | Seen |
| 8 | An answer is lost: check, then dismiss | Works | Tests |
| 9 | Change something on another phone, then look here | Partly: C5-F02 | Seen |
| 10 | Look after the phone's notifications | Partly: C5-F07; allowed and blocked cannot occur | Seen, source |
| 11 | Close the app during a change | Deferred (62, D10). The change itself is saved or not by the server; the app forgets that it asked | Seen |
| 12 | Session ends, sign-out, another customer | Works | Tests |

**8 of 12 work (67%), 3 partly (25%), 1 is deferred (8%).**

**Not applicable:** unsaved changes. Every press is saved at once, so there is nothing to lose on leaving. That would change with a *Save* button ([C5-D01](owner-decisions.md#c5-d01)).

## What Astra drew that an approved rule replaced

| Drawn | Replaced by |
|---|---|
| *Save preferences* | Every change is one operation of its own (61, 62). [C5-D01](owner-decisions.md#c5-d01) |
| Switches on the first page that name no brand | Consent is per brand (R29) |
| A switch for push alerts alone | One consent covers both channels (R30) |
| *Follow this brand* as something of its own | Following is consenting (R29) |

These are elements, not screens, so they change no figure above. They need approval only as visual differences.
