# Visual comparison

Each board shows Astra's effective reference, the app before, and the corrected app (`b77d466`). The app pictures are unaltered emulator screenshots, whole, scaled to one height. The judgement is the independent reviewer's and the owner's.

| State, keyboard open | 360 × 640 | 411 × 914 | 411 × 914, text 1.5 |
|---|---|---|---|
| Wrong code | [EN](evidence/comparisons/signin-code-invalid-keyboard-360-en.png) · [AR](evidence/comparisons/signin-code-invalid-keyboard-360-ar.png) | [EN](evidence/comparisons/signin-code-invalid-keyboard-411-en.png) · [AR](evidence/comparisons/signin-code-invalid-keyboard-411-ar.png) | [EN](evidence/comparisons/signin-code-invalid-keyboard-font15-en.png) · [AR](evidence/comparisons/signin-code-invalid-keyboard-font15-ar.png) |
| Delivery not confirmed | [EN](evidence/comparisons/signin-code-uncertain-keyboard-360-en.png) · [AR](evidence/comparisons/signin-code-uncertain-keyboard-360-ar.png) | [EN](evidence/comparisons/signin-code-uncertain-keyboard-411-en.png) · [AR](evidence/comparisons/signin-code-uncertain-keyboard-411-ar.png) | [EN](evidence/comparisons/signin-code-uncertain-keyboard-font15-en.png) · [AR](evidence/comparisons/signin-code-uncertain-keyboard-font15-ar.png) |
| Refused number | [EN](evidence/comparisons/signin-phone-invalid-keyboard-360-en.png) · [AR](evidence/comparisons/signin-phone-invalid-keyboard-360-ar.png) | [EN](evidence/android/signin-phone-invalid-keyboard-411-en.png) · [AR](evidence/android/signin-phone-invalid-keyboard-411-ar.png) | [EN](evidence/android/signin-phone-invalid-keyboard-font15-en.png) · [AR](evidence/android/signin-phone-invalid-keyboard-font15-ar.png) |
| Delivery not confirmed, then a wrong code (pictures only) | [EN](evidence/android/signin-code-uncertain-invalid-keyboard-360-en.png) · [AR](evidence/android/signin-code-uncertain-invalid-keyboard-360-ar.png) | [EN](evidence/android/signin-code-uncertain-invalid-keyboard-411-en.png) · [AR](evidence/android/signin-code-uncertain-invalid-keyboard-411-ar.png) | [EN](evidence/android/signin-code-uncertain-invalid-keyboard-font15-en.png) · [AR](evidence/android/signin-code-uncertain-invalid-keyboard-font15-ar.png) |

| State | English | Arabic |
|---|---|---|
| Number screen opened again after leaving it | [board](evidence/comparisons/signin-number-abandoned-411-en.png) | [board](evidence/comparisons/signin-number-abandoned-411-ar.png) |

## Measured visibility

In dp. *Visible* is the height of the message's words between the header and the keyboard, against their full height with the keyboard closed. The page ends where the keyboard starts: 385 at 360 × 640, 622 at 411 × 914. It begins under the header, at 84 and 100.

| Setting | Wrong code: before → now | Delivery notice: before → now | Refused number: before → now |
|---|---|---|---|
| 360 × 640, English | **26.7 of 46** → 46 of 46 | **26.7 of 92** → 92 of 92 | **42.7 of 46** → 46 of 46 |
| 360 × 640, Arabic | **22.7 of 27** → 27 of 27 | **22.7 of 81** → 81 of 81 | 27 of 27 → 27 of 27 |
| 411 × 914, English | 23.2 of 23.2, same | 69.7 of 69.7, same | 46.5 of 46.5, same |
| 411 × 914, Arabic | 27 of 27, same | 81.1 of 81.1, same | 27 of 27, same |
| Text 1.5, English | 55.6 of 55.6, same | 139 of 139, same | 55.6 of 55.6, same |
| Text 1.5, Arabic | 58.7 of 58.7, same | 117.3 of 117.3, same | 58.7 of 58.7, same |

The main button is whole, 56 high, in every row before and now. Its lower edge at 360 × 640, English / Arabic: wrong code 332 / 317, delivery notice 378 / 371, refused number 380 / 369.

With both messages at once, the wrong code, the field and the main button are whole in all six settings. The older delivery notice is then partly or fully above the page, except at 411 × 914 with normal text, where everything fits.
