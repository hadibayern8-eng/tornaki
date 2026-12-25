# Visual comparison

Each board shows Astra's effective reference, the app of decision 64, and the corrected app (`b19b1dd`). The app pictures are unaltered emulator screenshots, whole, scaled to one height. Astra's frame is 390 × 866, so proportions differ a little. Each board names its screen, language, size, text size, commit and reference.

**Result.** The corrected states follow the approved design, except for the differences in [remaining differences](remaining-differences.md). **Two of those are older, were not named in decision 64's list and need the owner's answer.** The judgement is the independent reviewer's and the owner's.

## The keyboard (MDA-052)

| State | 360 × 640 | 411 × 914 | 411 × 914, text 1.5 |
|---|---|---|---|
| Number | [EN](evidence/comparisons/signin-phone-keyboard-360-en.png) · [AR](evidence/comparisons/signin-phone-keyboard-360-ar.png) | [EN](evidence/comparisons/signin-phone-keyboard-411-en.png) · [AR](evidence/comparisons/signin-phone-keyboard-411-ar.png) | [EN](evidence/comparisons/signin-phone-keyboard-font15-en.png) · [AR](evidence/comparisons/signin-phone-keyboard-font15-ar.png) |
| Code | [EN](evidence/comparisons/signin-code-keyboard-360-en.png) · [AR](evidence/comparisons/signin-code-keyboard-360-ar.png) | [EN](evidence/comparisons/signin-code-keyboard-411-en.png) · [AR](evidence/comparisons/signin-code-keyboard-411-ar.png) | [EN](evidence/comparisons/signin-code-keyboard-font15-en.png) · [AR](evidence/comparisons/signin-code-keyboard-font15-ar.png) |
| Code, after a wrong one | [EN](evidence/comparisons/signin-code-invalid-keyboard-360-en.png) · [AR](evidence/comparisons/signin-code-invalid-keyboard-360-ar.png) | [EN](evidence/comparisons/signin-code-invalid-keyboard-411-en.png) · [AR](evidence/comparisons/signin-code-invalid-keyboard-411-ar.png) | [EN](evidence/comparisons/signin-code-invalid-keyboard-font15-en.png) · [AR](evidence/comparisons/signin-code-invalid-keyboard-font15-ar.png) |

Measured in dp from the top of the screen, English. The button is whole, 56 high, in every row; Arabic gives the same button positions.

| State | 360 × 640: button ends, keyboard starts | 411 × 914 | Text 1.5 |
|---|---|---|---|
| Number | 369, 385 | 606, 622 | 606, 622 |
| Code, and after a wrong one | 305, 385 | 542, 622 | 542, 622 |

In decision 64 the button of the number screen was cut by the keyboard at 360 × 640.

## Warning and delivery guidance (MDA-053)

| State | 360 × 640 | 411 × 914 | 411 × 914, text 1.5 |
|---|---|---|---|
| Code, with the warning | [EN](evidence/comparisons/signin-code-empty-360-en.png) · [AR](evidence/comparisons/signin-code-empty-360-ar.png) | [EN](evidence/comparisons/signin-code-empty-411-en.png) · [AR](evidence/comparisons/signin-code-empty-411-ar.png) | [EN](evidence/comparisons/signin-code-empty-font15-en.png) · [AR](evidence/comparisons/signin-code-empty-font15-ar.png) |
| Delivery not confirmed | [EN](evidence/comparisons/signin-code-uncertain-360-en.png) · [AR](evidence/comparisons/signin-code-uncertain-360-ar.png) | [EN](evidence/comparisons/signin-code-uncertain-411-en.png) · [AR](evidence/comparisons/signin-code-uncertain-411-ar.png) | [EN](evidence/comparisons/signin-code-uncertain-font15-en.png) · [AR](evidence/comparisons/signin-code-uncertain-font15-ar.png) |

## Codes, numbers and pending requests (MDA-049 to MDA-051)

| State | English | Arabic |
|---|---|---|
| A second challenge starts empty | [board](evidence/comparisons/signin-code-replaced-411-en.png) | [board](evidence/comparisons/signin-code-replaced-411-ar.png) |
| Mobile number after a sign-out | [board](evidence/comparisons/signin-number-after-signout-411-en.png) | [board](evidence/comparisons/signin-number-after-signout-411-ar.png) |
| The number is held while it is sent | [board](evidence/comparisons/signin-phone-sending-411-en.png) | [board](evidence/comparisons/signin-phone-sending-411-ar.png) |

The defects were reproduced in English only, so the Arabic boards of the first two rows have no *before* picture. Every other picture and state: [index.csv](evidence/index.csv).
