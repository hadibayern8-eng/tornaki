# Decision 71 · Revision 02 and the app

[Revision 02](../../mobile/revisions/02/source-README.md) draws two pages in three states: *Sign in* empty and ready, and *Verify your number*. It governs how the pages look. The [business flow](../../../product/business-flow.md) and [sign-in and sessions](../../../decisions/0005-identity-sessions-and-phone-verification.md) govern what they do.

## Screen by screen

| Revision 02 | Page of decision 70 | What works already | Visual change | Missing before | Conflict |
|---|---|---|---|---|---|
| *Sign in*, empty | First page with the providers; page for the number | Google, Apple, Facebook through the local fakes; number with country; both languages | Two pages become one. Wordmark in the middle; title in the middle; one white pill with flag, prefix and number; round button; *or*; three tiles | — | **The sentence of agreement**, [below](#conflicts) |
| *Sign in*, ready | Page for the number, filled | The same. The page names the number the code goes to | Button in full color | — | None |
| *Verify your number* | *Check WhatsApp* | Code, attempts, countdown, *Resend code*, another number | Six boxes; one sentence with the masked number; the wait in the middle; *Verify* at the bottom | — | The wording leaves out WhatsApp and the warning. Both stay |
| Not drawn: code expired, locked, not confirmed, not sent; limits; wrong code; delivery uncertain | The same states | All of it | Same frame, round buttons, text in the middle | — | None |
| Not drawn: welcome | Welcome, once on each phone | Unchanged | Same frame | — | None |
| Not drawn: language | Language page | Unchanged | Same frame | — | None |
| Not drawn: country | Country page | Unchanged | Same frame; flags in the rows | — | None. Decision 70, V9, had no flags |
| Not drawn: loading, no connection, sign-in switched off, storage unreadable, signing out | The same states | Unchanged | Same frame | — | None |
| Not drawn: logo at the start | Logo page | Unchanged | None | — | None |
| `original.webp` | — | — | The owner's layout. Its typed wordmark with an orange dot is **not** used: the package keeps the approved wordmark | — | Settled in the package |

Creating an account has no page of its own, in the design or in the app: the first sign-in creates it (OD-04).

## Conflicts

| # | The drawing | The rule | Done |
|---|---|---|---|
| R1 | “By continuing, you agree to our Terms of Service and Privacy Policy” | Neither text exists. The website says both are being prepared with legal advisers. An agreement to a missing text would be false, and it would be a new rule for customers | **Not built. Owner decision needed.** The place holds “We’ll send a six-digit code via WhatsApp”, then the full number the code goes to |
| R2 | No word of WhatsApp or of keeping the code secret | Both are required. The package says so too | Kept: WhatsApp in the sentence, the warning under the wait |
| R3 | Number shown as `+961 •• ••• 456` | The server masks the number its own way: `+961•••••56` | The server's form. The app does not know more |
| R4 | “Resend in 60s” | The server decides. After several codes the wait can be hours | Seconds up to one minute, a clock such as `13:59` above |
| R5 | Placeholder light grey, fields without an outline | Text needs a contrast of 4.5, the outline of a control 3 ([colors](../../colors.md)) | Placeholder in the darker *Control* grey. The missing outline follows the drawing; a field in use or refused gets a clear one. **For the owner to confirm** |
| R6 | Google, Apple, Facebook always active | A provider that is not connected must not look usable | Shown as not available, with the reason |

## Choices made while building

| Choice | Reason |
|---|---|
| The flag and prefix open the countries | The drawing shows no other way, and the choice must stay |
| Android's Back first clears what was typed, then leaves the app | The number used to have its own page, and Back forgot it (decision 64B). The next person must not see it |
| On *Verify your number* the arrow leads to the number, which stays | It replaces the button *Use a different number*, which the drawing leaves out. That button remains on the pages of ended codes |
| The keyboard opens with the code page, not with *Sign in* | The code page has one purpose. On *Sign in* the keyboard would push the providers aside on small phones |
| The language link opens the language page while nothing is typed; later it switches at once | Decision 70, D6 |
| The project's own colors, not the slightly different ones of the pictures | One palette for app and web |
