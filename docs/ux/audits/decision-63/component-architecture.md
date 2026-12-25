# Components and architecture

**Conclusion.** The app is **functional scaffolding with partial production interface**: the rules, recovery and texts are of production quality, the visual layer is not. No screen is visually complete. **React Native and Expo can deliver Astra's design, and the working rules can stay as they are.**

## Strengths to keep

- Rules live in plain TypeScript stores (`checkout-flow.ts`, `customer-flow.ts`, `sign-in-flow.ts`, `preferences-flow.ts` and others). Screens read a state and call an action.
- One theme source, `@tornaki/tokens`; one text source, `@tornaki/i18n`, in English and Arabic.
- No colour is typed by hand in any screen.
- Component tests cover checkout, tiles, customer screens and preferences.

## The fourteen questions

| # | Question | Answer |
|---|---|---|
| 1 | Tokens in use | 19 colour roles. No spacing, radius or type token ([details](design-token-review.md)) |
| 2 | Approved tokens missing | Work surface, earned reward, reward detail and pressed colours; the spacing and radius scales |
| 3 | Duplicated styles | 149 definitions under 57 names. 27 names repeat across files and cover 119 definitions |
| 4 | Typed-in values | Radius 8 (31 times), sizes 13 to 40, paddings, gaps, the 48 dp top space. No colours |
| 5 | Generic parts used wrongly | The sign-in panel frames the whole app; one bordered card serves programs, rewards, history and notices |
| 6 | Customer and cashier told apart | No. Same background, frame and buttons (MDA-011) |
| 7 | Rules tied to appearance | Hardly. A few display choices sit in screens (which buttons a sale shows, in `CheckoutScreen.tsx` from line 436). They can move with the screen |
| 8 | Components with too many duties | `CustomerHome.tsx` holds five tabs, three sub-screens and the timer. `CheckoutScreen.tsx` holds form, sale, countdown and lists. `SignInScreen.tsx` is also the frame for everyone |
| 9 | Navigation supports the design | Not yet ([review](navigation-review.md)). The stores already know which screen is open, so no library is needed |
| 10 | Platform differences possible | Yes, with `Platform` or `.ios.tsx` files. None is used today |
| 11 | Astra possible without replacing rules | Yes for everything in stages A to D. Three wallet details need read-only data from the server (OD-05) |
| 12 | Dependencies needed | See below |
| 13 | First shared parts | See below |
| 14 | Redrawing and long lists | The customer area redraws every second (`CustomerHome.tsx`, line 38); long lists are drawn whole. Correct both before adding pictures and motion (MDA-045) |

## Shared parts, in order

| Part | Replaces | Solves |
|---|---|---|
| Text roles (display, title, body, small, mono) | 57 typed sizes | MDA-001, 010, 015 |
| Button (primary, secondary, danger, link) | 7 copies | MDA-006, 007, 012 |
| Screen, header and bottom action area | Sign-in panel | MDA-002, 003, 005 |
| Icon | Emoji | MDA-008 |
| Field (text, amount, code) | 5 copies | MDA-018, 032, 037 |
| Card, row and banner | 7 copies | MDA-009, 034 |
| Loading, empty and error states | Spinners | MDA-014 |
| *Then the special parts:* loyalty card, reward ticket, program tile, QR screen, sale result | | MDA-021, 023, 031, 033, 034 |

The first seven parts touch every screen. That is the main opportunity of the plan.

## What each change needs

| Kind of change | Examples |
|---|---|
| Possible today | Screen frame, header, Back, buttons, cards, colours, pressed state, bottom bar, simple motion, `FlatList`, `StatusBar` height |
| New JavaScript-only dependency | None needed |
| Expo module that Expo Go already contains | Fonts (`expo-font`, already installed under Expo), icons (`react-native-svg`), safe areas (`react-native-safe-area-context`), vibration (`expo-haptics`). Expo 58 names a matching version for each; confirm with one run in Expo Go before adoption |
| Development build | Native splash screen, push permission, final font check |
| Kotlin or Swift | None needed |
| Physical phone | QR scanning distance, vibration, TalkBack, smoothness, iPhone gestures |

Every new package needs the owner's approval and an entry in [0001](../../../decisions/0001-technology-baseline.md). All four are free.

**Not recommended:** a navigation library, a component kit, another framework or a new state library. Nothing found here needs them.
