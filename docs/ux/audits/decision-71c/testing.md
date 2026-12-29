# Testing

Run on December 29, 2026 on a Windows computer with temporary PostgreSQL 16 databases (the project uses 17, which CI runs). The CI result of the pushed commit is reported to the owner. Only what this work touches was run here; the whole repository runs in CI.

## The fault first, on `56b6a92`

The new tests were written before the correction and run on the unchanged app.

| Tests | On `56b6a92` | Now |
|---|---|---|
| `country-search.test.ts` | **14 failed**, 304 passed. 12 show the outdated flag, or its effect after clearing, deleting or going back; 2 only miss the new `countryFrom` | 318 passed |
| `component/first-screens.test.tsx`, the page itself | **2 failed**, once in each language: Canada beside `+1 800 555 1212` | 71 passed |
| The app on the emulator, both languages and sizes | Canada beside `+18005551212`, Christmas Island beside `+61412345678` | Neutral symbol |

## Automated

| Check | Result |
|---|---|
| Unit tests of the app and of phone numbers | 2,576 passed, 33 files |
| All mobile component tests | 392 passed, 16 suites |
| Codes and numbers against the real API and PostgreSQL (`sign-in-resend.int`) | 19 passed, 4 of them new |
| Type check of the app, lint and format of the changed files | Clean |

### New tests

| What | Where |
|---|---|
| Steps through default, chosen and inferred countries: replaced, cleared, digits deleted, unrelated countries, `00`, Arabic and Persian digits, invalid and incomplete numbers, a chosen country that was already shown. **Each step** checks the flag, the prefix, the text and the destination; then exactly one request | `country-search.test.ts` |
| Every country that shares a code: chosen, then a number of its own typed digit by digit | `country-search.test.ts` |
| Back from the code page with a chosen and with an inferred country; a code already asked for | `country-search.test.ts` |
| The page: list opened and left, language changed, one request, in both languages | `component/first-screens.test.tsx` |
| An ambiguous number reaches the server whole and once, whoever put the country there | `sign-in-resend.int.test.ts` |

### Existing tests that changed

| Test | Change | Why |
|---|---|---|
| Case 4 of decision 71B | Expects no flag instead of Canada. Its destination and its request are checked as before | It recorded the fault on purpose |
| Two calls of `shownBefore` in `country-search.test.ts` | They pass the origin as well | The function needs it. The expected results are the same |

No check was removed, no time limit raised, no wait added.

## Android emulator

Expo Go on Android 16, the real local API with a temporary database and the fake providers. **Observed:** every flag, field and destination of the [pictures](README.md#5-pictures). **Simulated:** WhatsApp; nothing was sent.

One ambiguous number was sent from the app: Canada taken from a number before, `+18005551212` beside the neutral symbol, **Continue**. A proxy between the app and the API saw **one** request, for `+18005551212`; the fake WhatsApp serves reserved numbers only, so the page answered *This number cannot receive WhatsApp messages*.

### Maestro

| Journey | Language | Result |
|---|---|---|
| **`phase06/entry-p71c`**, new: inferred, ambiguous, list left, two choices, `+61`, a certain number, cleared, code page and back | English | Passed, one request, for the number shown |
| **`phase06/entry-p71c-ar`**, new: the same | Arabic | Passed, one request, for the number shown |
| `phase06/entry-p71`: number, wrong code, Back | English | Passed |
| `phase06/entry-p71a`, `phase06/entry-p71a-ar`: countries, a session kept over a restart and gone after sign-out | English, Arabic | Passed |
| `smoke` | Both | Passed |

No existing journey was changed.

## Failed on the way

None of these was a fault of the app, and no check was weakened.

| What | Cause |
|---|---|
| First version of two new tests | One expected another way of writing `416 555 0123`; one took five territories for owners of numbers that the phone library gives to a neighbour ([limits](README.md#6-limits)) |
| Picture script, twice | It pressed Back for a keyboard already closed, which rightly leaves the app; and Android lost the first start after a change of screen size. The script now starts the app again |
| First pictures of the version before, at 411 dp | They carried the notice of an old session on the emulator, which moves the page down. Taken again without it |

**Not observed:** iPhone, a physical phone, an installed build, real providers, real WhatsApp, a screen reader.
