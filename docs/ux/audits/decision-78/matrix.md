# Matrix of Stage C4.3.2

The 37 journeys and 31 screens and states of the [assessment](../decision-76/matrix.md), as they are now. Numbers and order are the same. Back to the [record](README.md).

Corrected by [decision 78A](README.md#8-decision-78a-three-findings-checked-and-corrected): rows A5, B10, C3, C5, C8, D1 to D3 and states 10, 19 and 29. All of C4 together: [coverage](coverage.md).

**Tests:** *flow* is `methods-flow.test.ts`, *recovery* `methods-recovery.test.ts` (78A), *pages* `component/methods.test.tsx` (English and Arabic), *reader* `account-access.test.ts`, *session* `sign-in-flow.test.ts`, *API* `methods-flow.int.test.ts` (the app's own flow against the built API on PostgreSQL), *server* the tests of [decision 77](../decision-77/README.md). *Emulator* means seen on the Android emulator: a Maestro journey or a [picture](evidence/index.csv).

## Journeys

| | Journeys | Work in the app |
|---|---|---|
| A · Seeing the methods | 8 | 8 |
| B · Adding a method | 12 | 12 |
| C · Removing a method | 10 | 10 |
| D · Recovering from doubt | 7 | 7 |
| **Together** | **37** | **37** with the local stand-ins; none with a real provider |

### A · Seeing the methods

| # | Journey | Now | Evidence |
|---|---|---|---|
| A1 | Google linked | Row with name, date and what can be done | reader, pages, emulator |
| A2 | Apple linked | As above | reader, pages, emulator |
| A3 | Facebook linked | As above | reader, pages, emulator |
| A4 | WhatsApp linked | Row without *Remove*, and why; the masked number that signs in | reader, pages, emulator |
| A5 | Several methods | Server order, each once. Two of one provider are told apart by date **and time**, and by *In use now* when the server names one of them. If all of that is the same, neither can be removed here | reader, flow, recovery, pages |
| A6 | A number for contact only | Shown as contact only, never as a method, never offered to confirm | reader, API, emulator |
| A7 | Which method is in use | *In use now* only where the server says `current`. If it names none, that is said and nothing is guessed | reader, pages, API, emulator |
| A8 | Loading, unavailable, out of date | As before. Out of date, nothing can be begun until it is read again | reader, pages, emulator |

### B · Adding a method

| # | Journey | Now | Evidence |
|---|---|---|---|
| B1 | Google | Added to an account that signs in another way | flow |
| B2 | Apple | Added once, same session, the row appears | flow, pages, API, emulator |
| B3 | Facebook | As Apple | flow, emulator |
| B4 | Already linked to this account | Said as such; nothing is added twice | flow |
| B5 | Linked to another account | Refused, with the reason; neither account changes | flow, pages, API, emulator |
| B6 | Cancelled | *Your sign-in methods were not changed* | flow, pages |
| B7 | Provider unavailable | *Not available yet* where none can be asked; a failure can be tried again | flow, pages |
| B8 | Invalid or expired confirmation | Explained; confirm again; nothing is sent by itself | flow, pages, server |
| B9 | Session older than ten minutes | Confirmed inside the session, for this one change | flow, pages, API, emulator |
| B10 | Lost or unusable answer | An answer that contradicts the account counts as none. On the list: linked, without a claim whose request did it. Not on it: in doubt; the next press presents the **same** confirmation | flow, recovery, pages, API, emulator |
| B11 | Repeated press or request | One request | flow, pages, server |
| B12 | App restarted meanwhile | Nothing of the change is kept on the phone; the list is read anew | pages (storage unchanged), session |

### C · Removing a method

| # | Journey | Now | Evidence |
|---|---|---|---|
| C1 | Another method than the one in use | Question, confirmation, question again, removed; this phone stays signed in | flow, pages, API, emulator |
| C2 | The method in use | Extra warning; then the sign-in page says why | flow, pages, session, API, emulator |
| C3 | The last method | No button, and why; the server's refusal is shown too. Also when it became the last one while a removal was in doubt | reader, flow, recovery, pages, emulator |
| C4 | Cancelled | Nothing changed, and said so | pages, emulator |
| C5 | Already removed elsewhere | Said, list read again, no alarm | flow, recovery |
| C6 | Two devices at once | One removal succeeds; the other phone is signed out; one method stays | API, server |
| C7 | Session ends meanwhile | Sign-in page with a reason, or without a cause when nobody knows it | session, API |
| C8 | Lost or unusable answer | Read first. Only a `204` counts as removed. Still on the list: in doubt, and judged anew whether it may be removed | flow, recovery, pages, API, emulator |
| C9 | Sessions of the removed method | The other phone goes to sign-in at its next request | API, server |
| C10 | Credentials kept on the phone | Erased when the method in use is removed | session, pages, API |

### D · Recovering from doubt

| # | Journey | Now | Evidence |
|---|---|---|---|
| D1 | Unknown result after adding | Linked, refused by the server, in doubt, or still unknown; never claimed | flow, recovery, pages, API, emulator |
| D2 | Unknown result after removing | No longer linked, refused by the server, in doubt, signed out without a cause, or still unknown | flow, recovery, pages, API, emulator |
| D3 | *Account access* opened again | The open question is still there. The list settles it, or it is said once more that the change could not be confirmed | flow, recovery |
| D4 | Restart | The server's list, and nothing else | pages (storage unchanged), session |
| D5 | Signing out meanwhile | No late page, no late message | pages |
| D6 | Another customer signs in | Nothing of the earlier customer | pages |
| D7 | Late answers of an earlier customer | Dropped; they end no session and send nothing | flow, pages |

## Pages and states

*Not drawn* means that the state uses approved parts of the app and is **not** called compliant with a drawing.

### Account access · 070

| # | State | Astra | Works |
|---|---|---|---|
| 1 | Methods and number | Title, lead and *Link a method* followed; rows not drawn; *Recover access* left out | Yes |
| 2 | Loading | Not drawn | Yes |
| 3 | Could not be read | Not drawn | Yes |
| 4 | Out of date | Not drawn | Yes |
| 5 | Nothing linked | Not drawn | Yes |
| 6 | Method in use marked | Not drawn | Yes |
| 7 | Only one method: no removal, and why | Not drawn | Yes |
| 8 | After adding | Not drawn | Yes |
| 9 | After removing | Not drawn | Yes |
| 10 | Changed elsewhere meanwhile | Not drawn | Yes |

### Link a sign-in method · 011

| # | State | Astra | Works |
|---|---|---|---|
| 11 | Choice of provider | Title and frame followed; lead and buttons differ | Yes |
| 12 | Nothing left to add | Not drawn | Yes |
| 13 | In progress | Not drawn | Yes, on *Control check* |
| 14 | Cancelled | Not drawn | Yes |
| 15 | Provider unavailable | Not drawn | Yes |
| 16 | Confirmation invalid or too old | Not drawn | Yes |
| 17 | Already linked here | Not drawn | Yes |
| 18 | Belongs to another account | Not drawn | Yes |
| 19 | Unknown result | Not drawn | Yes |
| 20 | Too many attempts | Not drawn | Yes; the wait in minutes or hours |

### Confirming

| # | State | Astra | Works |
|---|---|---|---|
| 21 | Control check · 012 | Title, lead and the two rows followed; words of the second row and the button differ | Yes |
| 22 | WhatsApp code | Not drawn here; revision 02, the page of C4.2 | Yes |
| 23 | Local people (development only) | Not drawn | Yes |
| 24 | Refused or ended | Not drawn | Yes |

### Removing

| # | State | Astra | Works |
|---|---|---|---|
| 25 | Question: another method | Not drawn | Yes |
| 26 | Question: the method in use | Not drawn | Yes |
| 27 | In progress | Not drawn | Yes |
| 28 | Last method refused | Not drawn | Yes |
| 29 | Unknown result | Not drawn | Yes |
| 30 | Signed out after removing the method in use | Not drawn | Yes |
| 31 | Signed out by another device | Not drawn | Yes, at the next request |

**Together 31:** all work with the local stand-ins. Astra draws three of them, each followed with the differences listed in the [record](README.md#4-beside-astra); 28 are not drawn.
