# Decision 64B · Final sign-in corrections

What ChatGPT's independent review of decision 64A found, what was corrected, and the evidence. The decision itself (D1 to D5) is in [status](../../../delivery/status.md#mobile-sign-in-final-corrective-pass--december-25-2026).

**State: independently verified on GitHub and formally accepted by the owner** at `f365c0a` in decision 65 (D1). The sign-in pilot is closed; [what the acceptance covers](../../../delivery/status.md#sign-in-pilot-accepted--december-25-2026). It does not certify production readiness.

| Read | For |
|---|---|
| This page | The two corrections, their causes and what happens to an entered number |
| [Visual comparison](visual-comparison.md) | Pictures and measurements, before and after |
| [Remaining differences](remaining-differences.md) | What the owner approved, what is temporary, what is deferred |
| [Testing](testing.md) | What was run, what failed on the way, what was not checked |

## MDA-055 · Messages hidden above the keyboard

**Confirmed on the unchanged app (`9f708f5`)**, at 360 × 640 in both languages. After a wrong code only 27 of 46 dp of the English message were visible, and 27 of 92 dp of the delivery notice. The refused number was also cut slightly (43 of 46 dp), which the review had not named. At 411 × 914, with normal and with enlarged text, every message was whole, also in the picture `signin-code-invalid-keyboard-411-en.png` that the review lists.

**Cause.** With the keyboard open, the shared `Screen` scrolled to the end of the page, where the buttons are, and stopped only at the field in use. It did not know that a message stood above the field, so on a small phone the message went under the header. The checks of decision 64A measured the field and the button, not the message.

**Correction.** In [Screen.tsx](../../../../apps/mobile/src/ui/Screen.tsx):

- A screen can wrap a message in `ScreenMessage`. While one is shown, the page never scrolls past it. The order of priority is the message, the field, the main action, then the other actions.
- When a message appears while the keyboard is closed, the page moves only if the message is not whole, and only as far as needed.
- A page scrolled by hand stays where the customer left it, until the keyboard opens again or a new message appears. Typing does not trigger a scroll.
- Up to 8 dp of the message's own empty border may pass under the header. At 360 × 640 this is what lets the delivery notice, the field and the whole button fit together. The words are never cut.

Positions come from the real layout. No device size, language or waiting time is written in the code, no text became smaller, and there is no new dependency.

**In the sign-in steps** ([SignInFrame.tsx](../../../../apps/mobile/src/sign-in/SignInFrame.tsx)) the delivery notice, a refusal and the sign-out notice are marked this way. When the delivery notice and a wrong code appear together, the wrong code now comes second, directly above the field, because it is the newer one. The notice stays above it, reached by scrolling.

**Who is affected.** Only the sign-in steps and the development page use `Screen`. A screen without a marked message behaves as in decision 64A; a test holds this.

## D2 · Abandoned phone number

Number and code live in memory only. Nothing new is stored.

| Situation | Number | Code | Error | Request |
|---|---|---|---|---|
| Code screen → change number, or Back | Stays, for correction | Cleared | Cleared | None |
| Number screen → first screen | **Cleared** | Cleared | Cleared | None |
| Number screen opened again | **Empty** | Empty | None | None |
| Provider choice → first screen | **Cleared** | Cleared | Cleared | None |
| Back while a number is sent or a code is checked | Held | Held | — | The pending one continues |
| Number refused, or connection lost | Stays | Empty | Shown | One per press |
| New challenge | Stays | Starts empty | Cleared | One |
| Signed in, signed out, or session ended | Cleared | Cleared | Cleared | As before |

**Bold** marks what decision 64B changed; the other rows are decision 64A's and still have their tests. The change is one function, `back()` in [sign-in-flow.ts](../../../../apps/mobile/src/sign-in-flow.ts). Secure storage, tokens, late answers and the server did not change.

**Not covered.** At this commit the phone's own Back button left the app instead of going one step back (finding MDA-004, then deferred to the later app structure stage; corrected since in [decision 65](../decision-65/README.md)). If the app stays in memory, the number is still there on return.

## Evidence

| Folder | Content |
|---|---|
| [evidence/android/](evidence/android/) | Unaltered screenshots of the corrected app on the emulator |
| [evidence/before/](evidence/before/) | The kept number, reproduced at `9f708f5` |
| [evidence/comparisons/](evidence/comparisons/) | Astra, before and after, side by side |
| [evidence/index.csv](evidence/index.csv) | Each screenshot with screen, language, size, text size, commit, reference and board |

The *before* pictures of MDA-055 are decision 64A's own; they are linked, not copied. All accounts, numbers and codes are synthetic.
