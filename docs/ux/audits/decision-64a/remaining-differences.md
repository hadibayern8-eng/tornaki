# Remaining differences

Everything known that still differs from Astra's sign-in design.

## Approved by the owner

Decision 64A, D9. **These are temporary or limited approvals. They allow no other difference.**

**Correction (decision 69, December 28, 2026):** number 2 rests on a misreading. In Astra's files the icon opens the **language page**, not Discover. The link itself stays approved; when that ends is a [question for the owner](../decision-69/README.md#c3-d04). The text below is as delivered. **Answered by [decision 70](../decision-70/README.md) (D6, D7, D8):** the language link is a permanent difference and opens the language page before sign-in; *Resend code* and the country choice exist.

| # | Difference | Approved until, or on condition that |
|---|---|---|
| 1 | No *Recover access* | Account recovery is a separate product decision **before production** |
| 2 | A language link instead of the compass | Discover and its rules for guests are authorized and built |
| 3 | No country selector | The pilot. A selector is future work that needs its own authorization |
| 4 | No *Resend code* button | Deferred. The guidance was corrected instead (MDA-053) |
| 5 | A wrong code keeps the title *Check WhatsApp* | The message and the attempts left stay clear |
| 6 | The longer Arabic label رقم الهاتف المحمول | — |
| 7 | Arabic title and text one point larger | — |
| 8 | Labels in rows and buttons centred by height, 3 to 6 dp lower than drawn | — |
| 9 | The phone's own font for working text | Decision 20 |
| 10 | The phone's own Back button leaves the app from an inner step | Until the app structure stage (MDA-004). Ended: corrected in [decision 65](../decision-65/README.md) |

## New with these corrections

Not on the owner's list, so reported here for the acceptance:

| Difference | Reason |
|---|---|
| With the keyboard open on a small screen, the title moves partly or fully under the header | The field and the whole button have priority. Astra draws no keyboard |
| Number and code turn grey while they are being sent or checked | The value must not change then. Astra has no picture of it; it is the disabled look of the design |
| The warning is a full sentence, *Never share your verification code with anyone.* Astra writes *Never share it.* | The wording suggested in the decision |

## Known from decision 64 and still open

**The two rows marked *For the owner* were approved by decision 64B, D3** ([record](../decision-64b/remaining-differences.md)). The table is kept as delivered.

| Item | State |
|---|---|
| **Delivery not confirmed.** Astra: title *Delivery not confirmed*, a red banner and *Try again*. App: title *Check WhatsApp*, a blue information banner, and the code can still be entered ([board](evidence/comparisons/signin-code-uncertain-411-en.png)) | **For the owner.** The app looked like this in decision 64, but its list of differences did not name it. Nothing has failed at this point, so the calmer form is recommended |
| **After a wrong code** the button stays *Verify and sign in*; Astra writes *Try again* ([board](evidence/comparisons/signin-code-invalid-keyboard-411-en.png)) | **For the owner.** Also not named in decision 64's list. Number 5 above covers the title only |
| The link button is plain text; Astra's component sheet shows a box | Open. Used only for the language link |
| At start, the title with still shapes instead of a launch picture | Open. The launch screen CUS-01-001 is not part of the pilot |
| Field 82 high with 19 bold text; the proposal file says 80 and 18 | Starting values (decision 64, D14) |

## Technical limits

- **iOS was not seen.** The keyboard correction is shared code, but its result was observed on Android only.
- **Very large text or a very short screen.** When the field and the buttons do not fit together, the customer scrolls. It works with the keyboard open.
- **The `react-native-svg` override** stays until its removal condition is met ([dependency overrides](../../../security/security-privacy.md)).

## Before production

- Account recovery (number 1).
- Written ownership and usage rights for Astra's 22 icons and the logo. **None is on file and no legal check was made** ([brand](../../../brand/README.md#outstanding-qualification)).
