# Design system of the app

Everything a screen needs to look like Astra's design now has one source. Sign-in uses it. The other screens keep their earlier styles until their own assignment.

```
packages/tokens            colours, spacing, corners, type roles, sizes, motion (plain numbers)
  └─ apps/mobile/src/ui/theme.ts      the same values as React Native reads them
       └─ apps/mobile/src/ui/*        the shared components
            └─ apps/mobile/src/sign-in/*   the sign-in steps
                 └─ SignInScreen.tsx        chooses the step; asks sign-in-flow.ts for everything else
```

Three rules keep it that way. Tests check the first two (`apps/mobile/test/design-files.test.ts`).

1. A component takes every colour from the tokens. None is typed in a component.
2. A component is never placed by *left* or *right*, only by *start* and *end*, so Arabic mirrors it.
3. A component knows nothing about accounts, purchases or the network. It draws what it is given.

## Tokens

`packages/tokens/src/mobile.ts`. The palette moved to its own file so that both can read it. The website's CSS variables are identical to before.

| Group | Values | Origin |
|---|---|---|
| Spacing | 4, 8, 12, 16, 24, 32, 48, 64, 96 | The approved scale; a test keeps both copies equal |
| Corners | 6, 12, 20; Android button pill 26 | Approved scale; pill as drawn |
| Colour roles added | Danger button, field value, icon, tint (selected row, empty-state circle, placeholder) | All point at the approved palette. No new colour |
| Type roles | 17 roles, each with a size and a line height for English and for Arabic | Astra's `typography.json` (D14) |
| Sizes | Button 56, field 82, row 60, header 48, icons 23, 22, 21 and 17, touch area 48 (Android) and 44 (iOS) | Astra's measurements and frames |
| Focus ring | 2 white inside 2 plum | [Colours](../../colors.md), section 2 |
| Motion | 90, 180, 220, 260, 420 ms | Astra's proposal. Recorded, not used yet: the pilot has no animation |
| Elevation | None | The design is flat |

**Three values differ from Astra's proposal file**, because Astra's own frames differ from it:

| Value | Proposal file | Frames | Used |
|---|---|---|---|
| Field height | 80 | 82 | 82 |
| Text in a field | 18 | 19 bold | 19 bold |
| Arabic title and body | 25 and 16 | 24 and 15 | 25 and 16: the larger, for legibility |

All of these are starting values (D14). Real phones may change them.

## Findings of stage A

Status of the decision 63 findings the foundations were meant to answer. *Provided* means a component exists; only sign-in uses it, so none is closed for the whole app.

| Finding | Now |
|---|---|
| MDA-001 No editorial fonts | Provided: both faces are in the app. No product screen shows one yet, because sign-in has no editorial heading in the design |
| MDA-006 Buttons do not follow the shape or position | Provided; corrected on sign-in |
| MDA-007 Disabled text cannot be read | Corrected on sign-in: 5.56:1, was 1.24:1 |
| MDA-008 No icon set | Provided: Astra's 22 icons, path for path; five are used on sign-in |
| MDA-009 Copied styles | Corrected for sign-in; the signed-in screens still copy theirs |
| MDA-010 Values off the scale | Corrected for sign-in |
| MDA-012 No pressed sign | Provided; corrected on sign-in |
| MDA-014 Plain loading, empty and error states | Provided; loading and error are used on sign-in |
| MDA-015 Type sizes | Provided; corrected on sign-in |
| MDA-019 First tap lost with the keyboard open | Corrected on sign-in; everywhere else since [decision 65](../decision-65/README.md) |
| MDA-048 Field and button share a name | Corrected on sign-in; everywhere else since decision 65 |

## Packages

| Package | Version | Why | Licence |
|---|---|---|---|
| `expo-font` | 58.0.12 | Loads the two font files from the app (D10). Expo already brought it in; now it is named | MIT |
| `react-native-svg` | 15.16.0 | Draws the icons sharply at every size (D11) | MIT |
| `react-native-safe-area-context` | 5.11.1 | Keeps content clear of the status bar, cutout and gesture area (D12) | MIT |

All three are the versions Expo SDK 58 names. They add two indirect packages (`css-tree`, `mdn-data`). A third branch, `css-select`, is deliberately not installed: it is unused and carried two high security advisories ([dependency overrides](../../../security/security-privacy.md)). `expo-haptics` stays deferred (D13). No navigation, component or Storybook framework was added.
