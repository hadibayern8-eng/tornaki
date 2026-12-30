# Visual acceptance standard

**In force by decision 63 (D19):** visual design compliance is a mandatory acceptance criterion for every future interface change. Functional tests do not replace it. How many states and sizes a change needs is set by [visual evidence in proportion](../../../testing/test-strategy.md#visual-evidence-in-proportion) (decision 75B).

## The check

For each screen that a change touches:

1. **Name the reference.** The Astra screen ID and state, with revision 01 applied and later owner decisions noted.
2. **Take the screenshots.** The real app on the Android emulator, at the commit under review, in **English and Arabic**, in the same state as the reference.
3. **Put them side by side**, as in the [comparisons](evidence/comparisons/README.md).
4. **Check tokens and type.** Colours, spacing, corners, fonts and line heights come from the shared source. No local copies.
5. **Check behaviour.** Back on the screen and on the phone, selected states, pressed state, one tap with the keyboard open.
6. **Check the other states:** loading, empty, failed, unconfirmed, and recovered.
7. **Check sizes:** 360 × 640 dp, 411 × 914 dp, and text size 1.5.
8. **List the differences.** Each is corrected, or recorded as a justified deviation with its decision.
9. **Independent review** by someone who did not write the change.
10. **Owner acceptance** for a new screen, a changed structure, or any deviation that is not yet approved.

A screen passes only when it is **compliant** or every difference is an approved deviation. "Partly" is not a pass.

## Evidence to deliver

Screen ID and state, reference path, commit, device, screen size, language, role, fixture, screenshot, comparison and result. Use the columns of [evidence/index.csv](evidence/index.csv).

## Can a computer do it?

Partly, at no cost. Nothing is introduced by this audit.

| Reliable by machine | Needs a person |
|---|---|
| An accepted screen changed | The first acceptance of a screen |
| A colour, size or font outside the shared source | Balance, hierarchy, clarity |
| Contrast of token pairs | Whether Arabic reads naturally |
| Missing translation | Whether a difference is justified |
| Touch areas that are too small | Motion and feel |

**Tools already here:** Maestro takes the same screenshots on every run. Playwright, already used for the website, can compare two pictures; its comparison also works on pictures from the app. **Proposed pilot, in stage E:** five accepted screens, both languages, run by hand on the emulator. Not a CI gate at first, because emulator pictures vary slightly between computers.

### Stable pictures

| Problem | Rule |
|---|---|
| Dates and times | Fixtures with fixed dates; cover countdowns with a mask in the comparison |
| QR codes and collection codes | Always mask. A QR carries a token: cover it in any picture that is stored |
| Names, amounts | Synthetic fixtures only, loaded into an empty database |
| Clock, battery, signal | Android demo mode, or leave the system bar out of the comparison |
| Screen size | One fixed emulator: size, density, text size, system version |
| Animations | Off during capture |

### A wrong screen must not become the standard

- The first stored picture of a screen is accepted **against Astra's reference**, with a comparison and an independent review. Never against the app's own earlier picture.
- The stored picture names its reference, its commit and who accepted it.
- Changing it needs a new comparison in the same change. "Update all" is not allowed.
- A machine result only says *nothing changed*. It never says *this follows the design*.

## iOS

Deferred (decision 63, D17). Until then iOS stays **unverified** in every report. Later, in this order:

1. The existing manual simulator workflow on the public repository, free of charge, once the app can run there with data.
2. A physical iPhone before the paid pilot: edges, swipe back, fonts, text size, VoiceOver, scanning.

An Android result never counts for iOS.
