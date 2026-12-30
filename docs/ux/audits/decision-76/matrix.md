# Matrix of Stage C4.3

What works at `5645b8f`, for each journey and each page. A server address alone never counts as a working journey. `F` numbers are the [faults](readiness.md#3-confirmed-faults) (C43-F01 and on), `D` numbers the [decisions](owner-decisions.md) (C43-D01 and on). Acceptance criteria are **proposed**. Back to the [record](README.md).

## Journeys

| | Journeys | Work in the app | Partly | Not |
|---|---|---|---|---|
| A · Seeing the methods | 8 | 7 | 0 | 1 |
| B · Adding a method | 12 | 0 | 0 | 12 |
| C · Removing a method | 10 | 0 | 0 | 10 |
| D · Recovering from doubt | 7 | 0 | 5 | 2 |
| **Together** | **37** | **7** | **5** | **25** |

### A · Seeing the methods

**Astra:** 070. Astra draws no rows.

| # | Journey | App | Server: ability and protection | Evidence | Missing function | Missing drawing | Decision | Accepted when |
|---|---|---|---|---|---|---|---|---|
| A1 | Google linked | Yes | Yes | Reader and component tests | — | Row, mark of the provider | — | Row with date |
| A2 | Apple linked | Yes | Yes | As above | — | As above | — | As above |
| A3 | Facebook linked | Yes | Yes | As above | — | As above | — | As above |
| A4 | WhatsApp linked | Yes | Yes | Reader, component, integration | — | As above | — | Row, and the masked number that signs in |
| A5 | Several methods | Yes | Yes | As above; pictures of 73 | — | Order and rows | D04 | Each once, server order; two of one kind both shown |
| A6 | A number for contact only | Yes | Yes | Integration test | — | Not drawn | — | Never shown or counted as a method |
| A7 | Which method is in use | **No** | **No** | None | Field `current`; mark | Not drawn | D03 | *In use now* on exactly one row |
| A8 | Loading, unavailable, out of date | Yes | Yes | Reader tests; pictures of 73 | — | Not drawn | — | As today |

### B · Adding a method

**Astra:** 070 *Link a method*, 011, 012.

| # | Journey | App | Server: ability and protection | Evidence | Missing function | Missing drawing | Decision | Accepted when |
|---|---|---|---|---|---|---|---|---|
| B1 | Google | **No** | Partly: only within ten minutes | `identity.int.test.ts` | Page, flow, confirmation (F01) | Choice of provider | D01 | Added once; same session; row appears |
| B2 | Apple | **No** | As Google | As Google | As Google | As Google | D01 | As Google |
| B3 | Facebook | **No** | As Google | As Google | As Google | As Google | D01 | As Google |
| B4 | Already linked to this account | **No** | Yes: `alreadyLinked` | Integration test | Words | Not drawn | — | Said as such; nothing added twice |
| B5 | Linked to another account | **No** | Yes: 409, audited, also in a race | Integration tests | Words (F12) | Astra implies joining | — | Refused; neither account changes |
| B6 | Cancelled | **No** | Nothing is sent | None | Flow | Not drawn | — | Nothing changed, and said so |
| B7 | Provider unavailable | **No** | Yes: 503 | The provider check is tested, this address is not | Page; words exist | Not drawn | — | *Try again*; methods unchanged |
| B8 | Invalid or expired confirmation | **No** | Partly: 401; age judged before waiting (F05) | Partly | Correct moment; words | Not drawn | — | Confirm again; never an old one accepted |
| B9 | Session older than ten minutes | **No** | **Refused, no way on** (F01) | Refusal tested | The confirmation | 012 draws the idea | D01 | Confirm in the session, for adding only |
| B10 | Lost or unusable answer | **No** | Partly: a repeat is safe, except F04 | Repeat tested | Check of the answer; read again | Not drawn | — | Read first; never a blind repeat |
| B11 | Repeated press or request | **No** | Partly (F04, F06) | Two accounts at once tested | Single use; limits | — | — | One change, one audit record |
| B12 | App restarted meanwhile | **No** | Nothing unfinished is kept | None | Read again at start | Not drawn | — | The page shows the server's state; no credential kept |

### C · Removing a method

**Astra:** Nothing drawn.

| # | Journey | App | Server: ability and protection | Evidence | Missing function | Missing drawing | Decision | Accepted when |
|---|---|---|---|---|---|---|---|---|
| C1 | Another method than the one in use | **No** | Partly: only within ten minutes | Integration test | Page, identifier (F11), confirmation | Question | D01 | Question first; then gone; this phone stays signed in |
| C2 | The method in use | **No** | Partly: ends its sessions | Integration test | Warning, orderly end (F13) | Question, end page | D03 | Exact warning; signed out without a false message |
| C3 | The last method | **No** | Yes: 409 | Integration test | Words (F12) | Not drawn | — | No button; refused by the server too |
| C4 | Cancelled | **No** | Nothing is sent | None | Page | Not drawn | — | Nothing changed |
| C5 | Already removed elsewhere | **No** | Yes: 404 | None | Treated as done | Not drawn | — | List read again, no alarm |
| C6 | Two devices at once | **No** | Yes, by row locks | Two removals tested; last two in a real race not | That test | — | — | One method always stays |
| C7 | Session ends meanwhile | **No** | Yes: checked in the transaction | Tested for adding and for two removals | The app must notice (F02) | Not drawn | — | Sign-in page with a reason |
| C8 | Lost or unusable answer | **No** | Partly: state can be read | None | Reconciliation; 401 after the method in use | Not drawn | — | Read first; the truth is said |
| C9 | Sessions of the removed method | **No** | Partly: ended, except in a race (F03) | Integration test | Lock at sign-in | — | — | None survives, app or website |
| C10 | Credentials kept on the phone | **No** | — | Sign-out tests cover the mechanism | Use it here | — | — | Erased when the method in use is removed |

### D · Recovering from doubt

**Astra:** Nothing drawn.

| # | Journey | App | Server: ability and protection | Evidence | Missing function | Missing drawing | Decision | Accepted when |
|---|---|---|---|---|---|---|---|---|
| D1 | Unknown result after adding | **No** | Partly: readable | None | Flow | Not drawn | — | Linked, not linked or still unknown |
| D2 | Unknown result after removing | **No** | Partly: readable, or 401 | None | Flow | Not drawn | — | Removed, still there, signed out or unknown |
| D3 | *Account access* opened again | Partly: reads anew | Yes | Reader tests | Nothing pending is known | — | — | The server's state wins |
| D4 | Restart | Partly: reads anew | Yes | `sign-in-flow` tests | As above | — | — | As above |
| D5 | Signing out meanwhile | Partly: reading only | Yes: the session is locked | With adding tested | The new flow | — | — | No late page, no late change shown |
| D6 | Another customer signs in | Partly: reading only | Yes | Reader tests | The new flow | — | — | Nothing of the earlier customer |
| D7 | Late answers of an earlier customer | Partly: reading only | — | Reader tests | The new flow | — | — | Dropped |

## Pages and states

Function and drawing are judged apart. *Not drawn* means that the state would use approved parts of the app and cannot be called compliant with a drawing. The six pages: *Account access*, *Link a sign-in method*, *Control check*, the WhatsApp code, the list of local people, and the question before removing.

### Account access · 070

| # | State | Astra | Works in the app |
|---|---|---|---|
| 1 | Methods and number | Partly followed | **Works** |
| 2 | Loading | Not drawn | **Works** |
| 3 | Could not be read | Not drawn | **Works** |
| 4 | Out of date | Not drawn | **Works** |
| 5 | Nothing linked | Not drawn | **Works** |
| 6 | Method in use marked | Not drawn | No |
| 7 | Only one method: no removal, and why | Not drawn | No |
| 8 | After adding | Not drawn | No |
| 9 | After removing | Not drawn | No |
| 10 | Changed elsewhere meanwhile | Not drawn | No |

### Link a sign-in method · 011

| # | State | Astra | Works in the app |
|---|---|---|---|
| 11 | Choice of provider | Page drawn, choice not; missing | No |
| 12 | Nothing left to add | Not drawn | No |
| 13 | In progress | Not drawn | No |
| 14 | Cancelled | Not drawn | No |
| 15 | Provider unavailable | Not drawn | No |
| 16 | Confirmation invalid or too old | Not drawn | No |
| 17 | Already linked here | Not drawn | No |
| 18 | Belongs to another account | Not drawn | No |
| 19 | Unknown result | Not drawn | No |
| 20 | Too many attempts | Not drawn | No |

### Confirming

| # | State | Astra | Works in the app |
|---|---|---|---|
| 21 | Control check · 012 | Drawn; missing | No |
| 22 | WhatsApp code | Not drawn here; revision 02 | No; page of C4.2 can serve |
| 23 | Local people (development only) | Not drawn | No; list of C4.2 can serve |
| 24 | Refused or ended | Not drawn | No; message of C4.2 can serve |

### Removing

| # | State | Astra | Works in the app |
|---|---|---|---|
| 25 | Question: another method | Not drawn | No |
| 26 | Question: the method in use | Not drawn | No |
| 27 | In progress | Not drawn | No |
| 28 | Last method refused | Not drawn | No |
| 29 | Unknown result | Not drawn | No |
| 30 | Signed out after removing the method in use | Not drawn | No |
| 31 | Signed out by another device | Not drawn | Partly: only after a restart (F02) |

**Together 31:** 5 work (16%), 1 partly, 25 not. Astra draws 3 of them; none is fully followed, one partly, two are missing.
