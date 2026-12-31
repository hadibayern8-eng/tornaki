# Findings of the Stage C5 assessment

What was found in Preferences at `b1c6d03`: faults, differences between Astra and the approved rules, the look. **Nothing was corrected in decision 79; all eight faults are corrected by [decision 80](../decision-80/findings.md).** The links to the code lead to that commit, because the page was replaced. Back to the [record](README.md).

## 1. Faults

| | What happens | What it means for a customer | Severity | Evidence |
|---|---|---|---|---|
| **C5-F01** | When a later read fails, the page drops the consent wording but keeps *Turn on marketing* active. Pressing it records a consent | Somebody agrees to a text that is not on the page. The record says that it was shown | **High** | **Confirmed** on the emulator: the server recorded one more grant. [Board](evidence/comparisons/findings-411.png) |
| **C5-F02** | Opening Preferences again reads nothing. A change made on another device is not shown until the app was in the background or restarted | *Marketing is on* although it is off, or the reverse. The server's state is right, and the next change is judged by it | **Medium** | **Confirmed** in both languages: no request was sent |
| **C5-F03** | The result of a change stands above the list. For a lower brand it is out of view, and the page shifts | The customer does not see whether it was saved, nor that it is in doubt | **Medium** | **Confirmed**: muting the second brand |
| **C5-F04** | *Show more brands* fails and nothing is said | The button seems dead | Low | **Confirmed** in the flow; that the page is silent was read in the code |
| **C5-F05** | Coming back from the background drops the brands loaded with *Show more* | A customer with more than 20 brands loses the place | Low | **Confirmed** in the flow |
| **C5-F06** | After *The wording you saw cannot be used. Reload and read the current one*, nothing reloads and there is no button for it. The next press sends the old one again | A dead end until the app was in the background. Safe: the server refuses | Low | **Confirmed** in the flow |
| **C5-F07** | If the phone's settings cannot be opened, nothing is said. *Privacy & permissions* does say it | The button seems dead | Low | **Read in the code only** |
| **C5-F08** | An old green *Saved* stays beside a new error, and after opening the page again | Two messages that contradict each other | Low | **Confirmed** on the emulator |

**Causes, in the code.**

- F01: the wording is drawn only while the list is *ready* ([line 115](https://github.com/hadibayern8-eng/tornaki/blob/b1c6d03eb4a92db052a4d9a2a3b8c519cc618b00/apps/mobile/src/PreferencesScreen.tsx#L115)); whether consent is possible does not ask for that ([line 68](https://github.com/hadibayern8-eng/tornaki/blob/b1c6d03eb4a92db052a4d9a2a3b8c519cc618b00/apps/mobile/src/PreferencesScreen.tsx#L68)). The same gap exists for the moment of every new read.
- F02: the page reads only when it has no brands ([line 47](https://github.com/hadibayern8-eng/tornaki/blob/b1c6d03eb4a92db052a4d9a2a3b8c519cc618b00/apps/mobile/src/PreferencesScreen.tsx#L47)).
- F04: a failed *Show more* leaves the state *ready*, and the page shows an error only when it is *failed* ([line 171](https://github.com/hadibayern8-eng/tornaki/blob/b1c6d03eb4a92db052a4d9a2a3b8c519cc618b00/apps/mobile/src/PreferencesScreen.tsx#L171)).
- F05: every new read replaces the list with its first page. F07: the failure is dropped ([line 111](https://github.com/hadibayern8-eng/tornaki/blob/b1c6d03eb4a92db052a4d9a2a3b8c519cc618b00/apps/mobile/src/PreferencesScreen.tsx#L111)).

**F01 cannot harm a real customer today:** only draft wording exists, and the server refuses it outside development. It must be corrected before approved wording exists.

## 2. Seen, and not a fault of this stage

| | State |
|---|---|
| After a restart a change in doubt is forgotten | Confirmed. Known, and required before production (62, D10) |
| Profile shows no hint while a change is in doubt; *Sign out?* does not mention it | Hint: confirmed. Sign-out: read in the code. [C5-D08](owner-decisions.md#c5-d08) |
| A retry answered with *too many attempts* or *session ended* stays in doubt | Confirmed, and **right**: that answer says nothing about the first request |

**Not verified:** the phone's permission allowed, blocked or not asked; a real push token; iPhone; a physical phone; a screen reader. In the code, the brand names are not marked as headings, and a result does not move the focus.

## 3. Astra and the approved rules

None of these was decided here. *Approval* says whether the owner has to.

| | Astra | The approved rule | For the customer | Options | Recommended | Approval |
|---|---|---|---|---|---|---|
| 1 | *Save preferences* at the end | One change, one operation, never sent twice (61, 62) | With a button, a withdrawal waits until it is pressed and can be forgotten | At once; or a button | At once | **Yes**, [D01](owner-decisions.md#c5-d01) |
| 2 | Switches *Brand offers* and *Coffee card reminders* on the first page, for no brand | Consent per brand (R29). No consent for all shops exists | One switch for all would give consent to shops the customer never thought of | A list of brands; or a new rule | A list of brands, each with its page | **Yes**, [D02](owner-decisions.md#c5-d02) |
| 3 | *Reminders* as a consent of its own | One consent covers offers and reminders (R14). A program can only be muted | A reminder switch that is *on* while marketing is off would promise something that is not sent | A mute per program; or a second consent | A mute per program | **Yes**, [D03](owner-decisions.md#c5-d03) |
| 4 | A switch *Marketing push alerts* | One consent, two channels (R30) | Push is governed by the phone's setting as well. Two places for one thing | Leave it out; or a consent per channel | Leave it out | **Yes**, [D03](owner-decisions.md#c5-d03) |
| 5 | *Mute marketing* leads to *Marketing is off* | A mute never changes consent; turning off withdraws it (61) | Who mutes may believe that the consent is gone | Two controls with two names; or one | Two | **Yes**, [D03](owner-decisions.md#c5-d03) |
| 6 | *Follow this brand* | Following is consenting (R29) | A second word for the same thing | Say *offers*; or say *follow* | Say *offers* | With D05 |
| 7 | No consent wording | The wording is shown before consent and recorded with it (61, 62) | Without it the consent is worth nothing | On the brand page; or a question after the press | On the brand page | **Yes**, [D04](owner-decisions.md#c5-d04) |
| 8 | *Allow device alerts*, *Alerts denied* | This version cannot ask or read (61, D14) | A promise the app cannot keep | Say so honestly; or leave the page out | The page, with today's honest text | [D07](owner-decisions.md#c5-d07) |
| 9 | *Messages from shops* | The page is called *Marketing preferences*, the row in Profile *Messages from shops* | Two names for one page | One of them | *Messages from shops* | **Yes**, [D05](owner-decisions.md#c5-d05) |

Astra draws no state for loading, failure, doubt, checking or a newer change. The approved ones stay.

## 4. Consent and preferences: what holds

| Kind | Where it stands | In C5? |
|---|---|---|
| Consent to a brand's marketing | Exists. Off by default, given only by the customer, with wording, version, language, time and place | Yes |
| Following a brand | The same thing (R29) | Yes, no control of its own |
| Mute a brand, mute a program | Exist. Never change consent | Yes |
| One consent for all shops | Does not exist, on purpose | No |
| The phone's permission | Belongs to the phone. Never gives consent | Shown; asking needs a native build |
| Whether a message may be sent | Decided by the server at the moment of sending: consent, mutes, quiet hours, limits | No: checkpoint 5 |
| Nearby alerts | A pilot feature. They need this consent and the phone's permissions for location and notifications | No |
| Inactivity reminders | Under the same consent and mutes | The control exists; sending is checkpoint 6 |
| Campaigns | As above | Sending is checkpoint 7 |
| Asking on the brand page and after the first purchase | Approved (R31, R32), not built | No: checkpoint 4 |
| Messages about account, purchases, rewards, collection, complaints | Continue whatever is chosen | Not a choice; the page says so |
| Language and time zone | Language is set in Profile. The zone comes from the phone (R27) | No |

**Rules that hold in the server, by tests:** consent is off for a new customer; joining, buying, a permission or a mute never gives it; withdrawing works even when the shop has closed or no wording is usable; a customer changes only their own record; the same change sent twice counts once.

**Rewards, wallet, history, collection, complaints and other messages** are not touched by a withdrawal or a mute: the preference service writes only its own tables. This was read in the code; the tests cover the reverse direction.

**One gap against these rules:** C5-F01.

## 5. The look

Boards: [English](evidence/comparisons/astra-411-en.png), [Arabic](evidence/comparisons/astra-411-ar.png), [small screen with large text](evidence/comparisons/small-360x15.png).

| | Today | Severity |
|---|---|---|
| Order | Four paragraphs, the phone's card and the wording come first. At normal size the first brand starts at the lower edge; at 360 × 640 with text 1.5 it is several screens down | High (MDA-029) |
| Controls | A large button for each change, up to two for a brand and one for each program. Astra has switches; the app has no such part yet | High |
| State | Told by a line and by what the button would do. A switch shows it at a glance | High |
| Type and spacing | The page sets its own sizes and boxes; the other customer pages use the shared parts | Medium |
| Colors, header, Back, mirroring | Follow Astra | — |
| Arabic | Right to left, brand names kept whole, nothing cut off | — |
| Large text | Wraps, nothing lost. In doubt, *Retry* starts below the edge in English | Low |
| Icons | None. Astra has the bell and the arrow of a row | Medium |
| Words | Long and exact. The rules need the content, not the place: most can move to the page of a brand | Medium |

The top of the page comes from [decision 72](../decision-72/README.md): page, flow and words have not changed since. Only the language link in the header, visible there, is gone. This is the implementer's judgment and awaits independent review.
