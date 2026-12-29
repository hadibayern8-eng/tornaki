# Decision 71A · Every country, and a session that Android really keeps

The sign-in accepts a number from any country, chosen from a searchable list. A sign-in, a refresh and a sign-out now count only once Android has written them.

**Since then:** [decision 71B](../decision-71b/README.md) accepts the names, the list, the number field and, for development, the confirmed storage; it corrects the words of the recovery page and says more precisely what a shared code shows.

**State: implemented, tested, and accepted with the closure of Stage C3 by [decision 72](../decision-72/README.md) (December 29, 2026).** When it was delivered it waited for independent verification, and Stage C3 was open. C4 to C8, stages D and E and phase 06 checkpoint 4 stay on hold.

Baseline: `bceefba`, the functions and look of [decision 71](../decision-71/README.md). Pictures: [visual comparison](visual-comparison.md). Checks: [testing](testing.md). Code: `f0a2f61` (countries, field) and `8751d18` (storage).

| Part | Content |
|---|---|
| 1 | [Owner decisions](#1-owner-decisions-december-28-2026) |
| 2 | [The countries](#2-the-countries) |
| 3 | [What Android's storage did, and does now](#3-what-androids-storage-did-and-does-now) |
| 4 | [Can an ended session come back?](#4-can-an-ended-session-come-back) |
| 5 | [The number field](#5-the-number-field) |
| 6 | [What did not change](#6-what-did-not-change) |
| 7 | [Limits](#7-limits) |
| 8 | [For the owner](#8-for-the-owner) |

## 1. Owner decisions (December 28, 2026)

| | Decision | State |
|---|---|---|
| D1 | Every country, searchable, in the manner of WhatsApp | [Done](#2-the-countries). **It replaces the three choices of decision 70, D8** |
| D2 | Reuse the existing reading of phone numbers | Done: `libphonenumber-js`, no list of codes kept by hand |
| D3 | English, Arabic, right to left, pasted international numbers | Done |
| D4 | A thin visible outline on the number field | [Done](#5-the-number-field). It answers question 3 of decision 71 |
| D5 | Investigate Android's secure storage | [Done](#3-what-androids-storage-did-and-does-now) |
| D6 | Correct what is proven, weaken nothing | Done. It answers question 7 of decision 71 |
| D7 | Keep revision 02 and every approved function | [Kept](#6-what-did-not-change) |
| D8 | Targeted tests, emulator, pictures | [Testing](testing.md), [pictures](visual-comparison.md) |
| D9 | Legal, provider, messaging and production requirements stay | [Kept open](#8-for-the-owner) |
| D10 | Later stages on hold | Kept |

## 2. The countries

**245 countries and territories with 206 calling codes:** all that the installed phone library knows. A test fails if an update of the library brings one without a name.

| Subject | What happens |
|---|---|
| Field | Flag, prefix, an arrow that shows it opens, then the number. Lebanon first, whatever the phone's language |
| List | A full page in the alphabetical order of its language, the chosen country marked and named on top. The search stays in place while the list moves |
| Search | By name in the page's language (without regard to accents, vowel marks or forms of the alef), by a few usual other names, by code with or without `+` or `00`, in any of the three kinds of digits, by the two ISO letters |
| Choice | One tap chooses and returns. Back changes nothing. Neither sends anything |
| A number with its own code, `+` or `00`, typed or pasted | Keeps it. The prefix beside it disappears and its country's flag appears |
| Codes that countries share | Each can be chosen by itself. The flag of a typed number appears only if **one** country can own it (*more precisely: or if the country already in the field is one of those that can, [decision 71B](../decision-71b/README.md#4-codes-that-countries-share)*). `+1 204…` is Canada, `+1 202…` the United States, `+61 412…` could be three countries: a compass, no flag |
| Another country chosen while a full number stands in the field | The prefix gives way to the chosen one |
| Before sending | *The code goes to +…* names the whole number, made by the function the server uses. Shown and sent are compared in a test for every country |
| A code already asked for | Not touched by the country |

**Where things come from**

| Part | Source |
|---|---|
| Countries, codes, examples | `libphonenumber-js` 1.13.18, already installed. No new package, no service |
| Names | Unicode CLDR 48, 13 KB of text in [`country-names.ts`](../../../../packages/i18n/src/country-names.ts), Unicode License V3. The app's engine has no names of its own |
| Flags | The characters of the phone's own font. Lebanon and the United Arab Emirates keep the round drawings of revision 02. No new file, no licence |

The country is not stored and says nothing about nationality, market, time zone or language. The rule stands in [0005, section 6](../../../decisions/0005-identity-sessions-and-phone-verification.md).

## 3. What Android's storage did, and does now

**The cause, read in the installed code and seen on the emulator.** `expo-secure-store` 58.0.4 ignores Android's answer when a value is written. If the disk refuses, the app is told *saved* and can read the value back until its process ends. After a restart the earlier content is there again. A delete does report the refusal. The correction follows every write with a delete of a key that never exists: Android answers it with success only if everything written so far is on the disk ([rule and proof](../../../decisions/0005-identity-sessions-and-phone-verification.md), *What Android's storage confirms*).

Every one of these was run on the unchanged baseline and on the corrected app, with the app's real storage code over a model of the native module: **11 of 22 tests failed before, none now**. *Emulator* marks what was also seen with a disk that really refused.

| Situation | Before | Kind | Now |
|---|---|---|---|
| Sign-in, write refused | Shown as signed in. After a restart signed out, while the session stayed open on the server. *Emulator* | **Reproduced defect** | Nobody is signed in, and the unused session is ended on the server. The page says *You are not signed in: this device could not save the sign-in*; if the disk refuses the delete as well, it is the recovery page with *Try again*. *Emulator* (recovery page) |
| The refused sign-in, later another write succeeds | The refused tokens landed on the disk after all | **Reproduced defect** | Deleted |
| Refresh, write refused | Went on. After a restart the retired token was sent, the server took it for misuse and ended the session. *Emulator* | **Reproduced defect** | The session ends at once, with its notice or the recovery page. *Emulator* (recovery page) |
| Refresh, write refused once | The old token stayed on the disk | **Reproduced defect** | The confirmation writes it again; the session goes on |
| Sign-out marker refused | Counted as recorded, and not tried again | **Reproduced defect** | Tried again, never counted until written |
| Marker there, tokens gone only in memory | Taken for a finished sign-out | **Reproduced defect** | Deleted again until the disk confirms |
| Second account's sign-in refused | Shown; after a restart nobody, or the first account's remains | **Reproduced defect** | Neither account |
| Access token replaced | It lies in the same entry as the refresh token | As the refresh | As the refresh |
| Sign-out during a refresh whose tokens are refused | The marker counted as recorded | **Reproduced defect** | Neither tokens nor a false confirmation |
| App closed during a sign-out | Ended at the next start | Already safe | Same. *Emulator* |
| App closed after the server renewed the session, before the write | The earlier session does not work again | Already safe | Same |
| Late answer for an earlier account | Never replaces the later one | Already safe | Same |
| Delete refused | Reported, *Sign-out is not complete* | Already safe | Same |
| Power lost before the file system wrote its cache; Keystore key lost | — | **Theoretical**, not produced | Not covered ([limits](#7-limits)) |

Kept as they were: storage protected by the system only, one owner of the tokens, one operation at a time, the check of generations, one refresh at a time, rotation, detection of replayed tokens, revocation, recovery after a refused delete, separate accounts.

## 4. Can an ended session come back?

| The sign-out | After a restart |
|---|---|
| Normal, or the app closed in the middle | **No** |
| The disk refused, but the server was reached | **No.** The stored session is refused by the server |
| The disk refused, and works again before the app closes | **No**, the sign-out is finished by *Try again* or by the next look at the storage |
| The disk refused everything to the end **and** the server was never reached | **Yes.** Nothing on the phone and nothing on the server knows of the sign-out. The app says *Sign-out is not complete … Keep the app open and try again* and never claims otherwise |

The last case is the limit that decision 36 already names. It needs a phone that cannot write and a connection that fails at the same time. Closing it would need a different design, not a correction.

Each line was also seen on the emulator, the second and the last with a disk that really refused.

## 5. The number field

A 1 px outline in the colour of every other field's edge, and a small arrow beside the prefix. In use the edge is plum, refused it is red, both 2 px: the padding gives way, so nothing moves. No new colour.

## 6. What did not change

- One page for new and returning customers, WhatsApp code, six boxes over one field, end of a code, attempts, *Resend code* and its waits, providers, welcome, language with C3-R01, start, recovery pages, separate accounts, device registration, navigation.
- The API, its contracts, the database, packages, native settings, CI, token lifetimes.
- Nothing sends or repeats a code by itself.

Texts changed: the sign-out that is not complete now adds *Keep the app open*; a sign-in that could not be kept has its own message.

## 7. Limits

- **The trade-off.** On a phone that refuses every write, the session now ends at the next refresh instead of seeming to go on until the app closes. It was lost before as well, only later and without a word.
- **The recovery page speaks of a sign-out** also when it was a sign-in or a refresh that could not be kept. What it asks for is right in every case: keep the app open, try again. A text of its own would need the page to know the reason; left as it is. *Corrected by [decision 71B](../decision-71b/README.md#2-the-recovery-page-c3-04).*
- **Not covered:** loss of power in the moment of writing, a damaged file, a lost Keystore key. The first can bring back the state before the last write. The other two leave no session.
- **It rests on this version of the package.** At every update of `expo-secure-store` its code must be read again; the tests use a model and cannot notice a change.
- Flags look as the phone draws them. A phone without flag characters shows two letters.
- A country not in the phone library cannot be chosen; its full number may still be typed, and the server decides.
- Android emulator in Expo Go only. iPhone, physical phones, an installed build, real providers and real WhatsApp are not observed. Whether WhatsApp delivers to every country, and at which price, is a matter of the later provider contract.

## 8. For the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | **Names of places.** The list uses the names of Unicode CLDR, with its short form for Hong Kong, Macao and Palestine. Some names are politically sensitive | Confirm the source as a whole, or name the entries to change |
| 2 | **Trade-off of a refusing disk** ([limits](#7-limits)) | Keep: an honest end is better than a silent loss |
| 3 | The notice of the Unicode licence, with those of the other packages | Before a release ([release readiness](../../../delivery/release-readiness.md)) |
| 4 | Formal acceptance of Stage C3 with this work | After independent verification |

**Still open from before, unchanged:** the agreement sentence and the texts of Terms and Privacy Policy; the official artwork of Google, Apple and Meta; real sign-in providers and real WhatsApp; account recovery; whether the server should know that a language was chosen; the language of messages [with several phones](../../../delivery/phase-06-readiness.md#25-decision-70-addendum), before checkpoint 5; [codes in Android's saved picture](../decision-68b/README.md#6-before-the-pilot-the-mobile-privacy-assessment), before the pilot; every other row of [release readiness](../../../delivery/release-readiness.md).
