# Decision 71C · The flag beside a number that several countries share

A country the app only took from an earlier number no longer stays beside a number that several countries could own. A country the customer chose does.

**State: implemented, tested, and accepted with the closure of Stage C3 by [decision 72](../decision-72/README.md) (December 29, 2026).** When it was delivered it waited for independent verification, and Stage C3 was open. C4 to C8, stages D and E and phase 06 checkpoint 4 stay on hold.

Baseline: `56b6a92`, [decision 71B](../decision-71b/README.md). Checks: [testing](testing.md). Every picture: [index](evidence/index.csv).

## 1. Owner decisions (December 29, 2026)

| | Decision | State |
|---|---|---|
| D1 | The corrections of decision 71B, with SEC-04, C3-04 and Q71A-01 | **Accepted.** This does not accept Stage C3 |
| D2 to D4 | Tell the default, a chosen and an inferred country apart; keep a fitting choice; remove an outdated inferred flag | [Done](#3-the-rule) |
| D5, D8 | Destination, validation and every protection of sign-in and session stay | [Kept](#4-the-destination) |
| D6, D7 | Tests, and pictures of the Android emulator in both languages | [Testing](testing.md), [pictures](#5-pictures) |
| D9 | All five CI jobs | Reported to the owner with the pushed commit |
| D10 | Later stages on hold | Kept. OD-06 undecided |

## 2. The fault (C3-05)

Enter `+1 416 555 0123`: Canada, rightly. Replace it with `+1 800 555 1212`, which any country of `+1` could own: Canada stayed. The same with Christmas Island and `+61 412 345 678`.

**Cause.** The sign-in kept one country and not who put it there. A country taken from a number looked the same as one the customer had chosen, and a choice may stay. The number the code goes to was right throughout.

## 3. The rule

Beside the country, the state of the page now holds who put it there (`countryFrom`). Both change together, in one place.

| `countryFrom` | Set when | Beside a number that several countries share |
|---|---|---|
| `default` | A new sign-in: Lebanon | Neutral symbol |
| `chosen` | A tap in the list, **also on the country already shown** | The country, if it is one of those that share the code; otherwise the neutral symbol |
| `inferred` | A number that only one country can own | Neutral symbol |

| Situation | What happens |
|---|---|
| A number only one country can own | It names its country, also against a choice. A choice it **confirms** stays a choice; a choice it **contradicts** is over and does not come back |
| Typing digit by digit, a code not yet complete | No country is named too early, and a fitting choice survives |
| Clearing the field, or typing a number without its own code | The country stays, as before, with the same origin: clearing chooses nothing |
| The list opened and left, the language changed | Nothing changes |
| Back from the code page | Number, country and origin as they were. A code already asked for is not touched |
| Back on the sign-in page, a finished sign-in, a sign-out, a restart | Lebanon, `default`. The origin is never stored |

Code: [`countries.ts`](../../../../apps/mobile/src/sign-in/countries.ts) (`countryWith`, `shownBefore`: the whole rule, free of React Native) and [`sign-in-flow.ts`](../../../../apps/mobile/src/sign-in-flow.ts) (the state). The number field now receives what to show instead of working it out a second time.

## 4. The destination

The rule for the number itself was not touched. Each row was checked for the flag, the prefix, the text in the field, the normalized number and the request; choosing and typing never sent one.

| Entered | Before it | Origin | Shown, before | Shown, now | Goes to |
|---|---|---|---|---|---|
| `+1 416 555 0123` | Lebanon | inferred | Canada | Canada | `+14165550123` |
| `+1 800 555 1212` | Canada, from a number | inferred | **Canada** | **Neutral** | `+18005551212` |
| `+1 800 555 1212` | Canada | chosen | Canada | Canada | `+18005551212` |
| `+1 800 555 1212` | United States | chosen | United States | United States | `+18005551212` |
| `+1 800 555 1212` | Lebanon | default | Neutral | Neutral | `+18005551212` |
| `+1 212 555 0123` | Canada, from a number | inferred | United States | United States | `+12125550123` |
| `+1 416 555 0123` | United States, chosen | inferred | Canada | Canada | `+14165550123` |
| `+61 412 345 678` | Christmas Island | chosen | Christmas Island | Christmas Island | `+61412345678` |
| `+61 412 345 678` | Christmas Island, from a number | inferred | **Christmas Island** | **Neutral** | `+61412345678` |
| `001 800 555 1212`, `+١ ٨٠٠ ٥٥٥ ١٢١٢` | Canada, from a number | inferred | **Canada** | **Neutral** | `+18005551212` |
| `+965 500 12345` | Any | inferred | Kuwait | Kuwait | `+96550012345` |

The request also carries the last country, as it always did. The server uses it only for a number without its own code.

## 5. Pictures

Whole screenshots of the Android emulator with synthetic numbers. The judgment is the implementer's.

| | English | Arabic |
|---|---|---|
| **Before and now**, 411 × 914 dp, text 1.0 | [Board](evidence/comparisons/defect-411-en.png) | [Board](evidence/comparisons/defect-411-ar.png) |
| **Before and now**, 360 × 640 dp, text 1.5 | [Board](evidence/comparisons/defect-360x15-en.png) | [Board](evidence/comparisons/defect-360x15-ar.png) |
| All states now, 411 × 914 dp, text 1.0 | [Board](evidence/comparisons/states-411-en.png) | [Board](evidence/comparisons/states-411-ar.png) |
| All states now, 360 × 640 dp, text 1.5 | [Board](evidence/comparisons/states-360x15-en.png) | [Board](evidence/comparisons/states-360x15-ar.png) |

**Nothing moves.** In all four settings the control and the number field keep exactly the same place, before and now, for every number with its own code: with the flag and with the neutral symbol. No text is cut, no prefix stands twice, and the number reads left to right in Arabic. No new colour, size, symbol or component.

## 6. Limits

- **Choosing another country for a number with its own code** replaces that code, in sight, as approved in decision 71A. `+1 416 555 0123` with the United States chosen becomes `+1` and `416 555 0123`: the same number, beside the flag the customer chose. With Saudi Arabia chosen for a Kuwaiti number the destination changes, and the page names it.
- **After an ambiguous number is cleared**, the country of the last certain number is back with its prefix, as the approved rule for clearing has it. It is still only inferred.
- **Five territories** (Åland, Western Sahara, Isle of Man, Svalbard and Jan Mayen, Vatican City) share mobile numbers with a larger neighbour, and the phone library gives its example numbers to that neighbour alone. Typed with its own code, such a number shows the neighbour's flag, also against the choice. Unchanged; the destination is right.
- Android emulator in Expo Go only. iPhone, physical phones, an installed build, real providers, real WhatsApp and a screen reader are not observed.

## 7. For the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | Formal acceptance of Stage C3 with this work | After independent verification |

**Still open from before, unchanged:** every point under *Still open* in [decision 71A](../decision-71a/README.md#8-for-the-owner) and every row of [release readiness](../../../delivery/release-readiness.md).
