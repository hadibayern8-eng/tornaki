# Correction matrix

Baseline: `6d6cfd8`. Every defect was reproduced there before anything was changed.

| Finding | Accurate? | Reproduced on the baseline | Now |
|---|---|---|---|
| MDA-049 An old code on a new challenge | Yes | Tests, and on the emulator ([picture](evidence/before/stale-code-411-en.png)) | Corrected |
| MDA-050 Data kept after the session | For the number, yes. The code was already cleared at sign-in and sign-out | Tests, and on the emulator ([picture](evidence/before/number-after-signout-411-en.png)) | Corrected |
| MDA-051 Input changed under a pending request | Yes | Tests, and on the emulator ([picture](evidence/before/edited-while-sending-411-en.png)) | Corrected |
| MDA-052 Main action behind the keyboard | Yes | [Decision 64's own picture](../decision-64/evidence/android/signin-phone-keyboard-360-en.png) | Corrected |
| MDA-053 Delivery guidance and safety warning | Yes | The text named a resend that the app does not have | Corrected |
| MDA-054 Evidence paths | Yes, all 99 | A new check failed on the index | Corrected |

## MDA-049 · An old code on a new challenge

- **Cause.** Leaving the code step kept the typed code, and a new challenge was shown without clearing it. The button was therefore active with the code of another number.
- **Correction.** Leaving the step clears the code, and every new challenge starts empty. The number stays, for correction. A code can only be entered while a challenge is open.
- **Files.** `apps/mobile/src/sign-in-flow.ts`.

## MDA-050 · Data kept after the session

- **Cause.** Nothing cleared the typed number. The next person on the phone saw it.
- **Correction.** One rule clears number and code: at a successful sign-in by any method, at sign-out, and when the server ends the session. At sign-out it happens first, so it also holds when secure storage refuses to delete the tokens; the screen then still offers only *Try again*.
- **Not changed.** Token storage, refresh, revocation and replay protection (`refresh.ts` and `session.ts` are the same files). Nothing typed is ever stored.
- **Files.** `apps/mobile/src/sign-in-flow.ts`.

## MDA-051 · Input changed under a pending request

- **Cause.** Only the buttons were held during a request; the fields were not. On the emulator the code went to the number ending in 43 while the field showed 44.
- **Correction.** The flow refuses changes while a request is pending, whatever the screen does, and the two fields are shown as disabled. After a refusal or a lost connection they open again with their value.
- **Visible effect.** The keyboard closes when the request starts, because Android closes it for a disabled field.
- **Files.** `sign-in-flow.ts`, `sign-in/PhoneStep.tsx`, `sign-in/CodeStep.tsx`. The shared field component did not change.

## MDA-052 · Main action behind the keyboard

- **Cause.** Two things. The page already ended at the keyboard, but it still kept the room for the gesture area, which the keyboard covers. And nothing scrolled the page to the button.
- **Correction.** In the shared `Screen`: that room is left out while the keyboard is open, and the page scrolls to its end, but never past the field in use. If both do not fit, the rest is reached by scrolling. No keyboard height or device size is written in the code, and no text or button became smaller.
- **Who uses `Screen`.** The six sign-in steps and the development page. No signed-in screen uses it.
- **Side effect.** On a small phone the title moves partly under the header while the keyboard is open.
- **Files.** `ui/Screen.tsx`, `ui/use-keyboard-open.ts`.

## MDA-053 · Delivery guidance and safety warning

| | English | Arabic |
|---|---|---|
| Delivery not confirmed | WhatsApp has not confirmed delivery yet. If the code arrives, enter it here. For another code, go back and send it again. | لم يؤكّد واتساب وصول الرمز بعد. إذا وصلك الرمز فأدخله هنا. لطلب رمز آخر، ارجع إلى الخطوة السابقة وأرسله مجددًا. |
| Warning | Never share your verification code with anyone. | لا تشارك رمز التحقق مع أي شخص. |

- **Timing.** The text promises none. Someone who asks again too soon is told the exact wait by the server ([picture](evidence/android/signin-phone-wait-411-en.png)).
- **Website.** It shares the old text and does have a resend button, so its text is unchanged. The app has its own.
- **Files.** `packages/i18n/src/index.ts`, `sign-in/CodeStep.tsx`.

## MDA-054 · Evidence paths

- **Cause.** The list was written on Windows, which put a backslash before each file name.
- **Correction.** The 99 paths use forward slashes. Nothing else in the file changed: same pictures, same commits.
- **From now on.** `apps/mobile/test/evidence-index.test.ts` compares every index, from decision 64 on, with the files in Git: path, letter case, duplicates, missing pictures and boards. CI runs it on Linux.
- **Seen beside it.** Two rows of the closed decision 63 index carry a note, *(QR covered)*, in the file column. They were left as they are.

## The `react-native-svg` override (D10)

Checked in a clean installation of this repository:

| Question | Answer |
|---|---|
| What is left out? | Only `css-select`, only below `react-native-svg` |
| Does the app need it? | No. One file imports the package, by its main entry |
| Do both bundles build without it? | Yes, Android and iOS |
| What if someone imports the CSS part? | The bundle fails: *Unable to resolve "css-select"* |
| Is it still needed? | Yes. The newest `react-native-svg`, 15.16.2, asks for the same version |
| Does the audit gate still run? | Yes, with no exception. 2 moderate advisories remain |

**Correction to decision 64's record.** The bundle fails only in a clean installation. On a computer that installed the package before the override, a leftover copy remains and the import would go unnoticed. The new unit test covers that. Conditions for removal: [dependency overrides](../../../security/security-privacy.md).
