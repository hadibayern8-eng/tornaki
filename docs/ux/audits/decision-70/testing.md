# Testing

Run on December 28, 2026 on a Windows computer with a temporary PostgreSQL 16.1 database (the project uses 17, which CI runs). The full suites run in CI on the pushed commit; that result is reported to the owner.

## Automated

| Check | Result |
|---|---|
| All unit tests | 3,699 passed, 86 files |
| All mobile component tests, with C1 and C2 | 354 passed, 15 suites |
| Another code, language of messages, sign-out, ownership of devices, against the real API and PostgreSQL | 68 passed, 5 files |
| Type check of the app, its tests and the web; lint and format of the changed parts | Clean |
| Production bundles of the app for Android and iOS | Built |

### Language and start

| Required | Covered by |
|---|---|
| English, Arabic, regional and unsupported phone languages; the engine cannot say | `device-language.test.ts` |
| The choice wins over the phone, also after a restart and when the phone's language changes | The same; `component/first-screens.test.tsx` |
| Storage fails, is damaged, silent or late; the choice cannot be kept; quick changes | The same: nothing stored is deleted, and a guess is never reported |
| Messages stay in Arabic over a restart, a storage fault and a guess; two customers on one phone | `messaging-language.int.test.ts`, **real API and PostgreSQL** |
| Welcome once; not with a session, a notice or failed storage | `device-language.test.ts`, `component/first-screens.test.tsx` |
| The session opens before the settings of sign-in arrive; offline; no answer; storage silent; slow refresh; the first page never answered | `sign-in-start.test.ts` |
| A returning customer never sees sign-in first | `component/first-screens.test.tsx` |

### Another code

| Required | Covered by |
|---|---|
| The wait: sleep, changed clock, slow answer, a time that is none | `resend.test.ts` |
| Pressed often: one request. Nothing is sent by itself | `resend.test.ts` |
| Newest code signs in, the earlier one does not | `sign-in-resend.int.test.ts`, **real API and PostgreSQL** |
| **Answer lost after the server replaced the code** | Both: the page closes, one press recovers, the third code signs in |
| Lost twice; lost, then a limit | `resend.test.ts` |
| Server limits: refused with the wait, the code in use still signs in | Both |
| Five wrong codes; expired; not confirmed by WhatsApp | Both |
| A malformed answer is refused | `resend.test.ts` |
| Another number or customer starts empty | `resend.test.ts` |
| Lebanon, Emirates, `+` and `00`, another country | `resend.test.ts`, `sign-in-resend.int.test.ts`, `component/first-screens.test.tsx` |

### Tests that changed

No test was removed, no time limit raised.

| Test | Change |
|---|---|
| `component/SignInScreen.test.tsx`, delivery not certain | It required that no *Resend* exists. D7 asks for one: it now requires the countdown to it |
| `component/SignInScreen.test.tsx`, language | Goes through the language page; expects the same result |
| `component/navigation.test.tsx`, `component/screen-messages.test.tsx` | Start on a phone that was used before, so the welcome page is passed; the second reads its language from storage |
| Maestro flows | Pass the welcome page; the smoke flow uses the language page |

## On the emulator

The real app in Expo Go, the real local API, a temporary database, a fake WhatsApp, synthetic people. The emulator was started read-only. The computer's clock and language were not changed. Pictures: [visual comparison](visual-comparison.md).

| Done | Kind |
|---|---|
| Language chosen against the phone's, then the app stopped and started: the choice is there | **Observed**, a real restart, both languages |
| Phone language English and Arabic on a new phone | Observed. Set for Expo Go alone, on the emulator |
| Country, number, code, wrong code, delivery not certain, verification not available | Observed; the fake WhatsApp answers by number |
| The minute before *Resend code* | **Really waited** at 411 dp and text 1.0, and at 360 dp and text 1.5. Elsewhere the *emulator's* clock was moved forward |
| Expired code | Simulated: the code's times moved back in the temporary database |
| Locked code | Simulated: its attempts set to the most allowed, then one entered |
| Replacement not sent | The API's own protection, after five sends that failed on purpose |
| **Replacement answer lost** | The server replaced the code; a local proxy dropped the answer |
| The day's limit | Simulated: the counter set to ten. The refusal, its wait and the code still in use are real |
| Start, returning customer | Logo held by a delay of nine seconds in the proxy; then the wallet, without a sign-in page |
| Start without a connection, with and without a session | Observed: airplane mode on the emulator |
| Session ended elsewhere | Simulated: ended in the temporary database |
| Sign-out; staff entry | Observed |
| Arabic chosen on an English phone, signed in, restarted | Observed: the page and the language kept on the server stayed Arabic, with no English in between |
| Text size changed while the app is open; then sign-out | Observed: Arabic stayed |
| French phone, then a sign-in | Observed: the app is English, and the server was told no language |
| Maestro on Android | Passed at the first attempt: the smoke flow with the language page, and the journey of decision 65 (sign-in, wallet, every Back, sign-out, a checkout by staff). The other changed flows were not run |

Not observed: iPhone, a physical phone, an installed build, a real sign-in provider, a real WhatsApp message.
