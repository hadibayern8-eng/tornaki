# Findings

Every difference found by the [decision 63 audit](README.md), measured at `c0b93cb`. The order of correction is in the [implementation plan](implementation-plan.md). The text below is the audit as it was; corrections are recorded in the later decisions. MDA-021 and MDA-022: implemented by [decision 66](../decision-66/README.md), corrected by decisions [66A](../decision-66a/README.md) (C1-01, C1-02, C1-03), [66B](../decision-66b/README.md) (C1-04, C1-05, C1-R02) and [66C](../decision-66c/README.md) (C1-06, C1-07), accepted by [decision 67](../decision-67/README.md). MDA-023 and MDA-024 (C2): implemented by [decision 68](../decision-68/README.md), not accepted yet.

**Severity** (decision 63). *Critical*: breaks an essential interaction, is a serious barrier, or risks harm. *High*: a major visual or navigation difference. *Medium*: a clear inconsistency in a component or layout. *Low*: a small refinement. No finding is Critical: every task can be finished, and no wrong amount or permission was seen. MDA-004 (Android Back) comes closest; it stays High because the way back on the screen works and nothing saved is lost.

| | High | Medium | Low | Total |
|---|---|---|---|---|
| Findings | 17 | 27 | 4 | 48 |

| ID | Finding | Severity | Stage |
|---|---|---|---|
| [MDA-001](#mda-001--no-editorial-heading-fonts) | No editorial heading fonts | High | A · Foundations |
| [MDA-002](#mda-002--every-screen-sits-inside-the-sign-in-panel) | Every screen sits inside the sign-in panel | High | B · App structure |
| [MDA-003](#mda-003--no-screen-hierarchy) | No screen hierarchy | High | B · App structure |
| [MDA-004](#mda-004--android-back-leaves-the-app) | Android Back leaves the app | High | B · App structure |
| [MDA-005](#mda-005--content-runs-under-the-system-bars) | Content runs under the system bars | High | B · App structure |
| [MDA-006](#mda-006--buttons-do-not-follow-the-approved-shape-or-position) | Buttons do not follow the approved shape or position | Medium | A · Foundations |
| [MDA-007](#mda-007--disabled-button-text-cannot-be-read) | Disabled button text cannot be read | Medium | A · Foundations |
| [MDA-008](#mda-008--no-icon-set) | No icon set | Medium | A · Foundations |
| [MDA-009](#mda-009--styles-are-copied-between-screens) | Styles are copied between screens | Medium | A · Foundations |
| [MDA-010](#mda-010--spacing-and-corner-values-are-off-the-approved-scale) | Spacing and corner values are off the approved scale | Medium | A · Foundations |
| [MDA-011](#mda-011--the-cashier-workspace-has-no-identity-of-its-own) | The cashier workspace has no identity of its own | High | D · Cashier and manager |
| [MDA-012](#mda-012--buttons-give-no-sign-that-they-were-touched) | Buttons give no sign that they were touched | Medium | A · Foundations |
| [MDA-013](#mda-013--no-motion-vibration-or-reward-moment) | No motion, vibration or reward moment | Low | E · Quality |
| [MDA-014](#mda-014--loading-empty-and-error-states-are-plain) | Loading, empty and error states are plain | Medium | A · Foundations |
| [MDA-015](#mda-015--type-sizes-do-not-follow-the-design) | Type sizes do not follow the design | Medium | A · Foundations |
| [MDA-016](#mda-016--no-way-to-ask-for-the-code-again) | No way to ask for the code again | High | C · Customer |
| [MDA-017](#mda-017--welcome-language-choice-and-account-creation-are-missing) | Welcome, language choice and account creation are missing | Medium | C · Customer |
| [MDA-018](#mda-018--phone-and-code-entry-lack-guidance) | Phone and code entry lack guidance | Medium | C · Customer |
| [MDA-019](#mda-019--with-the-keyboard-open-the-first-tap-is-lost) | With the keyboard open, the first tap is lost | Medium | B · App structure |
| [MDA-020](#mda-020--there-is-no-home) | There is no Home | High | F · With its checkpoint |
| [MDA-021](#mda-021--wallet-cards-do-not-show-the-kind-of-program) | Wallet cards do not show the kind of program | High | C · Customer |
| [MDA-022](#mda-022--programs-cannot-be-opened) | Programs cannot be opened | High | C · Customer |
| [MDA-023](#mda-023--the-reward-is-not-presented-as-a-reward) | The reward is not presented as a reward | High | C · Customer |
| [MDA-024](#mda-024--short-code-form-differs-from-the-design) | Short code form differs from the design | Low | C · Customer |
| [MDA-025](#mda-025--history-has-no-detail) | History has no detail | High | C · Customer |
| [MDA-026](#mda-026--notices-has-no-design-reference) | Notices has no design reference | Low | C · Customer |
| [MDA-027](#mda-027--there-is-no-profile) | There is no Profile | High | C · Customer |
| [MDA-028](#mda-028--the-deletion-request-is-one-tap) | The deletion request is one tap | Medium | C · Customer |
| [MDA-029](#mda-029--preferences-read-as-a-document) | Preferences read as a document | High | C · Customer |
| [MDA-030](#mda-030--reports-are-plain-text) | Reports are plain text | Medium | C · Customer |
| [MDA-031](#mda-031--program-tiles-are-too-tall-for-a-till) | Program tiles are too tall for a till | High | D · Cashier and manager |
| [MDA-032](#mda-032--the-purchase-form-lists-every-program) | The purchase form lists every program | High | D · Cashier and manager |
| [MDA-033](#mda-033--the-qr-screen-is-not-the-focus) | The QR screen is not the focus | Medium | D · Cashier and manager |
| [MDA-034](#mda-034--sale-results-are-hard-to-tell-apart) | Sale results are hard to tell apart | High | D · Cashier and manager |
| [MDA-035](#mda-035--the-void-question-is-small-and-inline) | The void question is small and inline | Medium | D · Cashier and manager |
| [MDA-036](#mda-036--parked-sales-and-shift-close-are-plain-lists) | Parked sales and shift close are plain lists | Medium | D · Cashier and manager |
| [MDA-037](#mda-037--reward-hand-over-steps-look-alike) | Reward hand-over steps look alike | Medium | D · Cashier and manager |
| [MDA-038](#mda-038--the-countdown-is-announced-every-second) | The countdown is announced every second | Medium | E · Quality |
| [MDA-039](#mda-039--progress-bars-run-the-wrong-way-in-arabic) | Progress bars run the wrong way in Arabic | Medium | C · Customer |
| [MDA-040](#mda-040--arabic-website-offer-breaks-the-currency-sign) | Arabic website offer breaks the currency sign | Medium | C · Customer |
| [MDA-041](#mda-041--outage-receipt-field-looks-broken) | Outage receipt field looks broken | Medium | C · Customer |
| [MDA-042](#mda-042--web-claim-pages-are-plainer-than-the-design) | Web claim pages are plainer than the design | Medium | C · Customer |
| [MDA-043](#mda-043--little-content-fits-on-small-screens-and-with-large-text) | Little content fits on small screens and with large text | Medium | E · Quality |
| [MDA-044](#mda-044--launch-branding-is-incomplete) | Launch branding is incomplete | Low | F · With its checkpoint |
| [MDA-045](#mda-045--the-whole-customer-area-redraws-every-second) | The whole customer area redraws every second | Medium | B · App structure |
| [MDA-046](#mda-046--no-visual-regression-check) | No visual regression check | Medium | E · Quality |
| [MDA-047](#mda-047--staff-have-no-account-area-and-cannot-reach-their-own-wallet) | Staff have no account area and cannot reach their own wallet | Medium | D · Cashier and manager |
| [MDA-048](#mda-048--the-code-field-and-its-button-have-the-same-name-for-screen-readers) | The code field and its button have the same name for screen readers | Medium | B · App structure |

## MDA-001 · No editorial heading fonts

**High** · Every implemented app screen with an editorial heading (wallet, reward, short code)

| | |
|---|---|
| Expected | Libre Baskerville Bold headings in English, Noto Naskh Arabic Bold in Arabic (decision 20) |
| Actual | Every heading is the system bold font |
| Effect | The brand character of the design is lost on the main customer screens |
| Likely cause | Font files not yet approved for the app: provenance, licence and checksums are open (ADR 0012, section 4) |
| Correction | Add the two approved fonts and use them only on the approved headings |
| Needs first | Owner approval of the font files (OD-02); expo-font; a check in a build that loads them |
| When | Stage A · Foundations |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference; the font files, licences and checksums recorded |
| Source | [CustomerHome.tsx, line 714](../../../../apps/mobile/src/CustomerHome.tsx#L714), [SignInScreen.tsx, line 305](../../../../apps/mobile/src/SignInScreen.tsx#L305) |
| Evidence | [cus-wallet-1-en.png](evidence/android/cus-wallet-1-en.png), [cus-wallet-1-ar.png](evidence/android/cus-wallet-1-ar.png), [wallet-wallet-en.png](evidence/comparisons/wallet-wallet-en.png), [wallet-wallet-ar.png](evidence/comparisons/wallet-wallet-ar.png), [rewards-earned-en.png](evidence/comparisons/rewards-earned-en.png) |

## MDA-002 · Every screen sits inside the sign-in panel

**High** · Every implemented app screen after sign-in

| | |
|---|---|
| Expected | Each destination owns the full screen: logo, its own title, its content |
| Actual | A card titled "You are signed in" with a green name banner wraps every screen; cards sit inside it up to three deep; Sign out follows every screen |
| Effect | About a quarter of the first screen is lost, content is narrowed on both sides, and every screen looks like the sign-in result |
| Likely cause | The phase 01 sign-in result became the frame for all later features |
| Correction | Give the signed-in area its own frame; move Sign out to Profile (customer) and to the shift header (staff) |
| Needs first | None beyond layout code |
| When | Stage B · App structure |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [SignInScreen.tsx, line 83-90, 265-281](../../../../apps/mobile/src/SignInScreen.tsx#L83), [SignedInHome.tsx, line 37](../../../../apps/mobile/src/SignedInHome.tsx#L37) |
| Evidence | [cus-wallet-1-en.png](evidence/android/cus-wallet-1-en.png), [csh-tiles-1-en.png](evidence/android/csh-tiles-1-en.png) |

## MDA-003 · No screen hierarchy

**High** · All customer and cashier screens

| | |
|---|---|
| Expected | A header with back arrow and centred logo; four destinations in a bottom bar (decision 19) |
| Actual | Five bordered chips in two rows; Back is a text link or a button at the end; no header changes with the screen |
| Effect | People cannot tell where they are or how to return |
| Likely cause | No navigation layer was in approved scope; each feature added its own |
| Correction | Add one screen header and one back rule over the existing flow stores; the bottom bar follows the owner’s answer on the tab shell |
| Needs first | OD-01 for the destinations; no navigation library is needed |
| When | Stage B · App structure |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference; component tests for header and back |
| Source | [CustomerHome.tsx, line 62-88, 275-277](../../../../apps/mobile/src/CustomerHome.tsx#L62), [CheckoutScreen.tsx, line 529-610](../../../../apps/mobile/src/CheckoutScreen.tsx#L529) |
| Evidence | [cus-wallet-1-en.png](evidence/android/cus-wallet-1-en.png), [cus-handover-en.png](evidence/android/cus-handover-en.png), [wallet-wallet-en.png](evidence/comparisons/wallet-wallet-en.png), [wallet-wallet-ar.png](evidence/comparisons/wallet-wallet-ar.png), [rewards-earned-en.png](evidence/comparisons/rewards-earned-en.png) |

## MDA-004 · Android Back leaves the app

**High** · Every screen below the first (observed on the reward screen)

| | |
|---|---|
| Expected | Back returns to the previous screen (Platform guide) |
| Actual | Back on a reward closed Tornaki and showed the launcher (Expo Go) |
| Effect | A customer or a cashier loses the screen in the middle of a task |
| Likely cause | No BackHandler anywhere |
| Correction | Connect Android Back to the same back action as the header |
| Needs first | None: BackHandler is part of React Native |
| When | Stage B · App structure |
| Accepted when | Maestro check: Back from each sub-screen returns one level; Back during a payment never cancels it |
| Source | [CustomerHome.tsx, line 275-277](../../../../apps/mobile/src/CustomerHome.tsx#L275) |
| Evidence | [cus-handover-en.png](evidence/android/cus-handover-en.png), [probe-after-back-from-reward.png](evidence/android/probe-after-back-from-reward.png) |

## MDA-005 · Content runs under the system bars

**High** · Every implemented app screen that scrolls

| | |
|---|---|
| Expected | Content respects the status and gesture bars |
| Actual | A fixed 48 dp top padding scrolls away: text and buttons pass under the clock and the gesture bar |
| Effect | Text collides with the clock; low buttons sit under the gesture area |
| Likely cause | Fixed padding instead of insets |
| Correction | Fixed header and bottom area that use the measured insets |
| Needs first | A safe-area source: StatusBar.currentHeight (Android only) or react-native-safe-area-context, a new Expo-compatible package |
| When | Stage B · App structure |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference scrolled to the middle and the end, on three screen sizes |
| Source | [SignInScreen.tsx, line 61, 289](../../../../apps/mobile/src/SignInScreen.tsx#L61) |
| Evidence | [csh-tiles-2-en.png](evidence/android/csh-tiles-2-en.png), [csh-tiles-3-en.png](evidence/android/csh-tiles-3-en.png) |

## MDA-006 · Buttons do not follow the approved shape or position

**Medium** · Every implemented app screen

| | |
|---|---|
| Expected | Pill buttons, 56 high, the main action fixed at the bottom |
| Actual | 48 high rectangles with radius 8, placed after the content |
| Effect | The main action is often below the fold; the app and the website look like two products (the website already uses pills) |
| Likely cause | Buttons were styled in each file |
| Correction | One Button component with primary, secondary, danger and link forms; one bottom action area |
| Needs first | OD-03 for the proposed measurements |
| When | Stage A · Foundations |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [SignInScreen.tsx, line 320-338](../../../../apps/mobile/src/SignInScreen.tsx#L320), [CheckoutScreen.tsx, line 662-688](../../../../apps/mobile/src/CheckoutScreen.tsx#L662) |
| Evidence | [auth-start-en.png](evidence/android/auth-start-en.png), [csh-form-end-en.png](evidence/android/csh-form-end-en.png), [authentication-login-en.png](evidence/comparisons/authentication-login-en.png), [authentication-login-ar.png](evidence/comparisons/authentication-login-ar.png), [authentication-phone-en.png](evidence/comparisons/authentication-phone-en.png) |

## MDA-007 · Disabled button text cannot be read

**Medium** · Sign-in, code, collection, preferences

| | |
|---|---|
| Expected | Muted text on the Disabled colour (approved token pair, 5.56:1) |
| Actual | White text on Disabled: 1.24:1 |
| Effect | The person cannot read what the button will do |
| Likely cause | The approved text role is used once in the app, not on buttons; three different disabled styles exist |
| Correction | Use the approved disabled text role in the shared Button |
| Needs first | None |
| When | Stage A · Foundations |
| Accepted when | Contrast check in a component test; new screenshots |
| Source | [SignInScreen.tsx, line 193-199, 338](../../../../apps/mobile/src/SignInScreen.tsx#L193), [CollectionScreen.tsx, line 285](../../../../apps/mobile/src/CollectionScreen.tsx#L285), [CustomerHome.tsx, line 782](../../../../apps/mobile/src/CustomerHome.tsx#L782) |
| Evidence | [auth-start-en.png](evidence/android/auth-start-en.png), [col-entry-en.png](evidence/android/col-entry-en.png), [authentication-otp-en.png](evidence/comparisons/authentication-otp-en.png), [authentication-otp-ar.png](evidence/comparisons/authentication-otp-ar.png), [authentication-otp-invalid-en.png](evidence/comparisons/authentication-otp-invalid-en.png) |

## MDA-008 · No icon set

**Medium** · Every implemented app screen

| | |
|---|---|
| Expected | 22 outline icons in one style |
| Actual | No icons; program emblems are emoji and symbols, which each phone draws differently |
| Effect | Slower recognition; the look changes from phone to phone |
| Likely cause | SVG drawing is not among the dependencies |
| Correction | Add the approved icons and use them for destinations, rows, status and program emblems |
| Needs first | react-native-svg (an Expo-supported native module, included in Expo Go) or icons drawn as PNG |
| When | Stage A · Foundations |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [cashier-tiles.ts, line 94-103, 166](../../../../apps/mobile/src/cashier-tiles.ts#L94), [CashierTiles.tsx, line 153](../../../../apps/mobile/src/CashierTiles.tsx#L153) |
| Evidence | [csh-tiles-1-en.png](evidence/android/csh-tiles-1-en.png), [cus-wallet-1-en.png](evidence/android/cus-wallet-1-en.png), [authentication-login-en.png](evidence/comparisons/authentication-login-en.png), [authentication-login-ar.png](evidence/comparisons/authentication-login-ar.png), [wallet-wallet-en.png](evidence/comparisons/wallet-wallet-en.png) |

## MDA-009 · Styles are copied between screens

**Medium** · Every implemented app screen

| | |
|---|---|
| Expected | Shared components from one source |
| Actual | 149 style definitions under 57 names; 27 names repeat across files and cover 119 definitions; buttons exist in seven copies |
| Effect | Every visual correction must be made up to seven times; variants have already drifted |
| Likely cause | No shared component layer |
| Correction | Create the shared components first, then replace screen by screen |
| Needs first | None |
| When | Stage A · Foundations |
| Accepted when | A source check: no button, panel or field style outside the shared folder |
| Source | [SignInScreen.tsx, line 288-344](../../../../apps/mobile/src/SignInScreen.tsx#L288), [CustomerHome.tsx, line 683-788](../../../../apps/mobile/src/CustomerHome.tsx#L683), [CheckoutScreen.tsx, line 612-690](../../../../apps/mobile/src/CheckoutScreen.tsx#L612), [CollectionScreen.tsx, line 228-291](../../../../apps/mobile/src/CollectionScreen.tsx#L228), [PreferencesScreen.tsx, line 286-340](https://github.com/hadibayern8-eng/tornaki/blob/c0b93cb210715688a973248483aa87860a7fb345/apps/mobile/src/PreferencesScreen.tsx#L286), [CashierTiles.tsx, line 228-299](../../../../apps/mobile/src/CashierTiles.tsx#L228) |
| Evidence | [cus-wallet-1-en.png](evidence/android/cus-wallet-1-en.png), [csh-form-en.png](evidence/android/csh-form-en.png) |

## MDA-010 · Spacing and corner values are off the approved scale

**Medium** · Every implemented app screen

| | |
|---|---|
| Expected | Radii 6, 12 and 20; the approved spacing scale |
| Actual | Radius 8 is used 31 times; gaps of 6 and 8 are typed in; the spacing and type tokens are never imported |
| Effect | Uneven rhythm between screens |
| Likely cause | The tokens are written as web units (rem) that React Native cannot read |
| Correction | Publish a native form of the same tokens and use it |
| Needs first | OD-03 for proposed values |
| When | Stage A · Foundations |
| Accepted when | A source check for typed-in values; new screenshots |
| Source | [SignInScreen.tsx, line 320-338](../../../../apps/mobile/src/SignInScreen.tsx#L320), [CustomerHome.tsx, line 685-700](../../../../apps/mobile/src/CustomerHome.tsx#L685) |
| Evidence | [cus-wallet-1-en.png](evidence/android/cus-wallet-1-en.png) |

## MDA-011 · The cashier workspace has no identity of its own

**High** · All cashier and manager screens

| | |
|---|---|
| Expected | A grey-green work surface and a plum bar with shop and role on every screen |
| Actual | The same cream background and sign-in card as the customer; the shop shows only in one title |
| Effect | A cashier cannot confirm at a glance which shop and role are active |
| Likely cause | The cashier screens reuse the sign-in frame |
| Correction | A cashier frame: work surface, shop and role bar, its own actions |
| Needs first | None: the colour exists as an approved role |
| When | Stage D · Cashier and manager |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [CashierTiles.tsx, line 132-137, 239-240](../../../../apps/mobile/src/CashierTiles.tsx#L132), [CheckoutScreen.tsx, line 612-616](../../../../apps/mobile/src/CheckoutScreen.tsx#L612) |
| Evidence | [csh-tiles-1-en.png](evidence/android/csh-tiles-1-en.png), [csh-form-en.png](evidence/android/csh-form-en.png), [cashier-workspace-shops-ar.png](evidence/comparisons/cashier-workspace-shops-ar.png), [cashier-workspace-tiles-en.png](evidence/comparisons/cashier-workspace-tiles-en.png), [cashier-workspace-tiles-ar.png](evidence/comparisons/cashier-workspace-tiles-ar.png) |

## MDA-012 · Buttons give no sign that they were touched

**Medium** · Every implemented app screen

| | |
|---|---|
| Expected | A pressed colour within 90 ms |
| Actual | No pressed style on any button |
| Effect | People press twice, above all at the till |
| Likely cause | No pressed style was defined |
| Correction | Use the approved pressed colour in the shared Button |
| Needs first | None |
| When | Stage A · Foundations |
| Accepted when | Component test of the pressed style; a short screen recording |
| Source | [SignInScreen.tsx, line 191-201](../../../../apps/mobile/src/SignInScreen.tsx#L191), [CheckoutScreen.tsx, line 357-378](../../../../apps/mobile/src/CheckoutScreen.tsx#L357) |
| Evidence | [auth-start-en.png](evidence/android/auth-start-en.png) |

## MDA-013 · No motion, vibration or reward moment

**Low** · Reward earned, collection, checkout results

| | |
|---|---|
| Expected | Short, purposeful motion and a haptic on success |
| Actual | Nothing moves; results replace each other instantly |
| Effect | The reward moment feels like a form result |
| Likely cause | Not in approved scope so far |
| Correction | Add the few approved motions with React Native Animated, respecting reduced motion |
| Needs first | Haptics need expo-haptics (Expo native module) and a physical device; OD-03 for durations |
| When | Stage E · Quality |
| Accepted when | Screen recordings; a check with reduced motion on |
| Source | [CustomerHome.tsx, line 262-300](../../../../apps/mobile/src/CustomerHome.tsx#L262) |
| Evidence | [cus-reward-en.png](evidence/android/cus-reward-en.png) |

## MDA-014 · Loading, empty and error states are plain

**Medium** · All lists and screens

| | |
|---|---|
| Expected | Skeletons in the shape of the content; an illustrated empty state with one next step |
| Actual | A spinner and a sentence; empty lists are one grey line; one generic error card |
| Effect | The screen jumps when content arrives; an empty screen offers no next step |
| Likely cause | No shared state components |
| Correction | Shared Loading, Empty and Error components |
| Needs first | None |
| When | Stage A · Foundations |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference for each state |
| Source | [CustomerHome.tsx, line 117-141, 155](../../../../apps/mobile/src/CustomerHome.tsx#L117), [CashierTiles.tsx, line 75-100, 141](../../../../apps/mobile/src/CashierTiles.tsx#L75) |
| Evidence | [csh-parked-empty-en.png](evidence/android/csh-parked-empty-en.png), [authentication-launch-expired-en.png](evidence/comparisons/authentication-launch-expired-en.png), [error-and-recovery-network-en.png](evidence/comparisons/error-and-recovery-network-en.png), [error-and-recovery-network-ar.png](evidence/comparisons/error-and-recovery-network-ar.png) |

## MDA-015 · Type sizes do not follow the design

**Medium** · Every implemented app screen

| | |
|---|---|
| Expected | Display 27/38, title 25/35, body 16/23 (proposed values) |
| Actual | Ten sizes from 13 to 40; body mostly 14 to 15; no line height set anywhere |
| Effect | Small, dense text; Arabic lines sit tight |
| Likely cause | Sizes chosen in each file |
| Correction | Text components for each role with a line height for each language |
| Needs first | OD-03 |
| When | Stage A · Foundations |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference; large-text check |
| Source | [CustomerHome.tsx, line 714-721](../../../../apps/mobile/src/CustomerHome.tsx#L714), [CashierTiles.tsx, line 276-284](../../../../apps/mobile/src/CashierTiles.tsx#L276) |
| Evidence | [cus-wallet-1-en.png](evidence/android/cus-wallet-1-en.png), [csh-tiles-1-en.png](evidence/android/csh-tiles-1-en.png) |

## MDA-016 · No way to ask for the code again

**High** · CUS-01-009, resend and ready states

| | |
|---|---|
| Expected | A countdown and then Send again |
| Actual | Only "Use a different number"; the text for sending again exists but only the website uses it |
| Effect | A customer whose message is late must start again |
| Likely cause | The mobile code step was never completed |
| Correction | Add the resend action with its countdown (the API supports a new challenge) |
| Needs first | None |
| When | Stage C · Customer |
| Accepted when | Component tests for the wait and the new code; screenshots of both states |
| Source | [SignInScreen.tsx, line 229-263](../../../../apps/mobile/src/SignInScreen.tsx#L229) |
| Evidence | [auth-code-en.png](evidence/android/auth-code-en.png), [auth-code-ar.png](evidence/android/auth-code-ar.png), [authentication-otp-en.png](evidence/comparisons/authentication-otp-en.png), [authentication-otp-ar.png](evidence/comparisons/authentication-otp-ar.png), [authentication-otp-invalid-en.png](evidence/comparisons/authentication-otp-invalid-en.png) |

## MDA-017 · Welcome, language choice and account creation are missing

**Medium** · CUS-01-001 to 003, 005

| | |
|---|---|
| Expected | A welcome screen, a language choice that is kept, a create-account screen |
| Actual | The app opens on the sign-in panel; the language link is lost after a restart |
| Effect | First-time customers get no explanation; Arabic readers must switch at every start |
| Likely cause | Phase 01 built the sign-in methods only |
| Correction | Welcome and language screens; keep the language on the device |
| Needs first | OD-04 for a separate create-account screen |
| When | Stage C · Customer |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference; a restart check for the language |
| Source | [SignInScreen.tsx, line 44, 72-80, 163-205](../../../../apps/mobile/src/SignInScreen.tsx#L44) |
| Evidence | [auth-start-en.png](evidence/android/auth-start-en.png), [auth-start-ar.png](evidence/android/auth-start-ar.png), [authentication-login-en.png](evidence/comparisons/authentication-login-en.png), [authentication-login-ar.png](evidence/comparisons/authentication-login-ar.png), [authentication-phone-en.png](evidence/comparisons/authentication-phone-en.png) |

## MDA-018 · Phone and code entry lack guidance

**Medium** · CUS-01-007, 008, 009

| | |
|---|---|
| Expected | A country choice with the code filled in; six digit boxes |
| Actual | A plain field that expects the full international number, without an example; one wide code field |
| Effect | Typing mistakes on the first step of the app |
| Likely cause | The phone hint exists in the texts but is not shown |
| Correction | Show the hint, add the country choice, draw six boxes over one field |
| Needs first | None |
| When | Stage C · Customer |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [SignInScreen.tsx, line 181-190, 239-248](../../../../apps/mobile/src/SignInScreen.tsx#L181) |
| Evidence | [auth-phone-invalid-en.png](evidence/android/auth-phone-invalid-en.png), [auth-code-en.png](evidence/android/auth-code-en.png), [authentication-phone-en.png](evidence/comparisons/authentication-phone-en.png), [authentication-phone-ar.png](evidence/comparisons/authentication-phone-ar.png), [authentication-otp-en.png](evidence/comparisons/authentication-otp-en.png) |

## MDA-019 · With the keyboard open, the first tap is lost

**Medium** · Forms (observed on phone entry and on code entry)

| | |
|---|---|
| Expected | One tap sends the form |
| Actual | The first tap on Send code, and on Verify and sign in, only closed the keyboard; a second tap was needed |
| Effect | Looks like a broken button |
| Likely cause | The scroll area uses the default keyboard rule |
| Correction | Set the scroll area to pass taps through (one property) |
| Needs first | None |
| When | Stage B · App structure |
| Accepted when | Maestro check: one tap with the keyboard open sends the form |
| Source | [SignInScreen.tsx, line 61](../../../../apps/mobile/src/SignInScreen.tsx#L61) |
| Evidence | [probe-first-tap-keyboard-en.png](evidence/android/probe-first-tap-keyboard-en.png), [probe-code-first-tap-en.png](evidence/android/probe-code-first-tap-en.png), [auth-code-invalid-en.png](evidence/android/auth-code-invalid-en.png), [authentication-phone-en.png](evidence/comparisons/authentication-phone-en.png), [authentication-phone-ar.png](evidence/comparisons/authentication-phone-ar.png), [authentication-otp-en.png](evidence/comparisons/authentication-otp-en.png) |

## MDA-020 · There is no Home

**High** · CUS-05-013, 16 states

| | |
|---|---|
| Expected | A greeting, the next reward, a ready reward, Scan purchase |
| Actual | The app opens on Wallet. CustomerHome.tsx is the container of five tabs, not this screen |
| Effect | The central screen of the design is absent |
| Likely cause | The tab shell is planned for checkpoint 4 (ADR 0022, section 16), which is on hold; decision 51 (D14) had placed Home in the app |
| Correction | Build Home from the wallet data that already exists, once the owner fixes its milestone |
| Needs first | OD-01 |
| When | Stage F · With its checkpoint |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [CustomerHome.tsx, line 28-111](../../../../apps/mobile/src/CustomerHome.tsx#L28) |
| Evidence | [cus-wallet-1-en.png](evidence/android/cus-wallet-1-en.png), [home-home-en.png](evidence/comparisons/home-home-en.png), [home-home-ar.png](evidence/comparisons/home-home-ar.png) |

## MDA-021 · Wallet cards do not show the kind of program

**High** · CUS-05-021

| | |
|---|---|
| Expected | Stamp dots for a coffee card, visits and points each in their own form, with icon and reward |
| Actual | The same text and thin bar for every program; the emblem and the reward arrive from the server but are not shown |
| Effect | Customers cannot see what they collect or what they will receive |
| Likely cause | The first version showed only balance and threshold; the API does not send the mechanic or unit |
| Correction | Loyalty card component with stamp, visit and point forms |
| Needs first | Two read-only fields in the wallet API (mechanic and unit): a backend change needing its own authorization (OD-05) |
| When | Stage C · Customer |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference; component tests for the three forms |
| Source | [CustomerHome.tsx, line 193-220](../../../../apps/mobile/src/CustomerHome.tsx#L193), [customer-flow.ts](../../../../apps/mobile/src/customer-flow.ts) |
| Evidence | [cus-wallet-1-en.png](evidence/android/cus-wallet-1-en.png), [cus-wallet-1-ar.png](evidence/android/cus-wallet-1-ar.png), [wallet-wallet-en.png](evidence/comparisons/wallet-wallet-en.png), [wallet-wallet-ar.png](evidence/comparisons/wallet-wallet-ar.png) |

## MDA-022 · Programs cannot be opened

**High** · CUS-05-023, 024, 025

| | |
|---|---|
| Expected | A detail screen with progress, reward, rules, dates and participating shops |
| Actual | Wallet cards do nothing when touched |
| Effect | Customers cannot read the rules of a card they hold |
| Likely cause | Not built in phase 05 |
| Correction | Program detail screen |
| Needs first | OD-05 (a read-only program detail endpoint may be needed) |
| When | Stage C · Customer |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [CustomerHome.tsx, line 193-220](../../../../apps/mobile/src/CustomerHome.tsx#L193) |
| Evidence | [cus-wallet-1-en.png](evidence/android/cus-wallet-1-en.png), [wallet-coffee-en.png](evidence/comparisons/wallet-coffee-en.png), [wallet-coffee-ar.png](evidence/comparisons/wallet-coffee-ar.png) |

## MDA-023 · The reward is not presented as a reward

**High** · CUS-05-050, 051, 055, 056, 060, 087

| | |
|---|---|
| Expected | A warm Apricot ticket with the reward picture or icon, then the code as a ticket |
| Actual | A line of text, a sentence and a button |
| Effect | The emotional centre of the product is a plain form |
| Likely cause | The approved Apricot reward role is never used |
| Correction | Reward ticket component for ready, paused, extended and code states |
| Needs first | Photo rights are unresolved in the design package, so use icons first (OD-07) |
| When | Stage C · Customer |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [CustomerHome.tsx, line 262-419](../../../../apps/mobile/src/CustomerHome.tsx#L262) |
| Evidence | [cus-reward-en.png](evidence/android/cus-reward-en.png), [cus-code-en.png](evidence/android/cus-code-en.png), [rewards-earned-en.png](evidence/comparisons/rewards-earned-en.png), [rewards-earned-ar.png](evidence/comparisons/rewards-earned-ar.png), [rewards-short-en.png](evidence/comparisons/rewards-short-en.png) |

## MDA-024 · Short code form differs from the design

**Low** · CUS-05-051, CSH-05-053

| | |
|---|---|
| Expected | Four digits in the reference |
| Actual | Six characters with a countdown |
| Effect | None: the later decision is safer |
| Likely cause | Decision 51 (D7) and ADR 0021 replaced the four digits |
| Correction | Keep six characters; draw them in the ticket style of the reference |
| Needs first | None |
| When | Stage C · Customer |
| Accepted when | Covered by MDA-023 |
| Source | [CustomerHome.tsx, line 355-370](../../../../apps/mobile/src/CustomerHome.tsx#L355), [CollectionScreen.tsx, line 63-75](../../../../apps/mobile/src/CollectionScreen.tsx#L63) |
| Evidence | [cus-code-en.png](evidence/android/cus-code-en.png), [col-entry-en.png](evidence/android/col-entry-en.png) |

## MDA-025 · History has no detail

**High** · CUS-05-022, 057, 058, 059, 062, 091

| | |
|---|---|
| Expected | Rows with icon and amount that open a receipt; past programs apart |
| Actual | Rows show text and a date and cannot be opened; ended programs mix with active ones |
| Effect | A customer cannot check what a purchase earned |
| Likely cause | Only the list was built in phase 05 |
| Correction | History row, receipt detail, past programs |
| Needs first | GET me/purchases/{saleId} already exists; whether it covers every history row is checked at the start of stage C (OD-05) |
| When | Stage C · Customer |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [CustomerHome.tsx, line 542-575](../../../../apps/mobile/src/CustomerHome.tsx#L542) |
| Evidence | [cus-history-en.png](evidence/android/cus-history-en.png), [cus-history-ar.png](evidence/android/cus-history-ar.png), [history-history-en.png](evidence/comparisons/history-history-en.png), [history-history-ar.png](evidence/comparisons/history-history-ar.png), [history-receipt-en.png](evidence/comparisons/history-receipt-en.png) |

## MDA-026 · Notices has no design reference

**Low** · Notices tab

| | |
|---|---|
| Expected | No independent inbox in the reference |
| Actual | A Notices tab with plain cards |
| Effect | Small: the list is useful but unstyled |
| Likely cause | Added by decisions 51 and 52 after the design |
| Correction | Keep the function; the owner decides whether it is a tab or a row in Profile |
| Needs first | OD-08, answered by decision 65A: a row in Profile and a mark on Home |
| When | Stage C · Customer |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [CustomerHome.tsx, line 577-608](../../../../apps/mobile/src/CustomerHome.tsx#L577) |
| Evidence | [cus-notices-en.png](evidence/android/cus-notices-en.png), [cus-notices-ar.png](evidence/android/cus-notices-ar.png) |

## MDA-027 · There is no Profile

**High** · CUS-01-003, 010 to 012, 069 to 075, CUS-04-084, 085

| | |
|---|---|
| Expected | A profile with name, sign-in methods, language, privacy, legal texts, help and Sign out |
| Actual | Account shows reports and the deletion request only |
| Effect | Customers cannot find legal texts, help or their sign-in methods in the app |
| Likely cause | Phase 05 added the two functions that had rules |
| Correction | Profile screen as a list of rows over existing functions; legal and help link to the website pages |
| Needs first | OD-01 for the destination; linking needs approval of its flow |
| When | Stage C · Customer |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [CustomerHome.tsx, line 610-681](../../../../apps/mobile/src/CustomerHome.tsx#L610) |
| Evidence | [cus-account-en.png](evidence/android/cus-account-en.png), [cus-account-ar.png](evidence/android/cus-account-ar.png), [profile-profile-en.png](evidence/comparisons/profile-profile-en.png), [profile-profile-ar.png](evidence/comparisons/profile-profile-ar.png) |

## MDA-028 · The deletion request is one tap

**Medium** · CUS-05-076 to 079

| | |
|---|---|
| Expected | Consequences, a check of identity, then a red confirmation |
| Actual | All text and a normal plum button on one screen; one tap sends the request |
| Effect | An important request can be sent by accident (nothing is deleted by it) |
| Likely cause | Built as one card |
| Correction | Separate confirmation step with the danger button |
| Needs first | None |
| When | Stage C · Customer |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference; component test that one tap does not send |
| Source | [CustomerHome.tsx, line 637-679](../../../../apps/mobile/src/CustomerHome.tsx#L637) |
| Evidence | [cus-account-en.png](evidence/android/cus-account-en.png), [profile-delete-en.png](evidence/comparisons/profile-delete-en.png), [profile-delete-ar.png](evidence/comparisons/profile-delete-ar.png) |

## MDA-029 · Preferences read as a document

**High** · CUS-06-080, 081, 082, 086

| | |
|---|---|
| Expected | A row for each brand with a switch and one line of help |
| Actual | Four paragraphs first, then buttons; the first brand starts below the fold; on and off are told by a button label |
| Effect | Customers cannot see their choices at a glance |
| Likely cause | The legal and uncertain states were built first (decisions 61 and 62) and are required |
| Correction | Brand rows with a state, a screen for each brand, switches where one tap is enough; keep the consent text and every uncertain state |
| Needs first | None for layout; the consent wording stays an owner and legal item |
| When | Stage C · Customer |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference; all 37 preference and registration tests unchanged |
| Source | [PreferencesScreen.tsx, line 84-126, 195-270](https://github.com/hadibayern8-eng/tornaki/blob/c0b93cb210715688a973248483aa87860a7fb345/apps/mobile/src/PreferencesScreen.tsx#L84) |
| Evidence | [cus-prefs-1-en.png](evidence/android/cus-prefs-1-en.png), [cus-prefs-2-en.png](evidence/android/cus-prefs-2-en.png), [cus-prefs-1-ar.png](evidence/android/cus-prefs-1-ar.png), [preferences-marketing-en.png](evidence/comparisons/preferences-marketing-en.png), [preferences-marketing-ar.png](evidence/comparisons/preferences-marketing-ar.png), [preferences-brand-en.png](evidence/comparisons/preferences-brand-en.png) |

## MDA-030 · Reports are plain text

**Medium** · CUS-05-063 to 068

| | |
|---|---|
| Expected | Reason rows, a timeline and one next action |
| Actual | Shop buttons, a text field and a list of sentences |
| Effect | A customer cannot see how far the case is |
| Likely cause | Function first |
| Correction | Status timeline and form components |
| Needs first | None |
| When | Stage C · Customer |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [CustomerHome.tsx, line 421-540](../../../../apps/mobile/src/CustomerHome.tsx#L421) |
| Evidence | [cus-report-form-en.png](evidence/android/cus-report-form-en.png), [complaints-refuse-en.png](evidence/comparisons/complaints-refuse-en.png), [complaints-refuse-ar.png](evidence/comparisons/complaints-refuse-ar.png), [complaints-case-en.png](evidence/comparisons/complaints-case-en.png) |

## MDA-031 · Program tiles are too tall for a till

**High** · CSH-04-007, 008, CSH-05-052

| | |
|---|---|
| Expected | Compact tiles, 131 dp apart: four on the first screen of a 411 × 914 dp phone; Active and Parked with counts |
| Actual | Tiles about 300 dp apart: one whole tile and most of a second. Each has two full-width buttons and up to seven lines of text |
| Effect | The cashier scrolls before every sale |
| Likely cause | Every fact is on the tile |
| Correction | Compact tile that opens the purchase; Verify reward code once per screen; Active and Parked with counts |
| Needs first | None for the tile; the count can use the existing list |
| When | Stage D · Cashier and manager |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference; at least four tiles visible at 411 × 914 dp |
| Source | [CashierTiles.tsx, line 143-212](../../../../apps/mobile/src/CashierTiles.tsx#L143) |
| Evidence | [csh-tiles-1-en.png](evidence/android/csh-tiles-1-en.png), [csh-tiles-1-ar.png](evidence/android/csh-tiles-1-ar.png), [cashier-workspace-tiles-en.png](evidence/comparisons/cashier-workspace-tiles-en.png), [cashier-workspace-tiles-ar.png](evidence/comparisons/cashier-workspace-tiles-ar.png) |

## MDA-032 · The purchase form lists every program

**High** · CSH-04-009 to 018, 025, 026, 060, 066, 067

| | |
|---|---|
| Expected | Enter one card at a time with plus and minus, then review the expected credit |
| Actual | One long form with a field for every program; Generate QR is below the fold; the credit shows only beside the QR |
| Effect | Wrong field, slow entry, no check before the code exists |
| Likely cause | A single form was the shortest correct version |
| Correction | Start from the opened tile, add other programs on request, steppers, a review step from the existing preview data |
| Needs first | OD-05 if the review needs a server preview before the code is issued |
| When | Stage D · Cashier and manager |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference; checkout tests unchanged |
| Source | [CheckoutScreen.tsx, line 67-249](../../../../apps/mobile/src/CheckoutScreen.tsx#L67) |
| Evidence | [csh-form-en.png](evidence/android/csh-form-en.png), [csh-form-end-en.png](evidence/android/csh-form-end-en.png), [csh-form-ar.png](evidence/android/csh-form-ar.png), [checkout-single-en.png](evidence/comparisons/checkout-single-en.png), [checkout-single-ar.png](evidence/comparisons/checkout-single-ar.png), [checkout-offerinput-en.png](evidence/comparisons/checkout-offerinput-en.png) |

## MDA-033 · The QR screen is not the focus

**Medium** · CSH-04-020 to 023, 027, 029, CSH-05-056, 058

| | |
|---|---|
| Expected | A large QR on white, reference and countdown in monospace, a small bar for actions |
| Actual | The code is drawn about 185 dp wide inside two nested cards; the reference is the title in system type; Edit and Void follow directly below |
| Effect | Customers need more time to scan |
| Likely cause | The nested frame limits the width |
| Correction | QR screen component: full width, monospace reference and countdown |
| Needs first | None; scan reliability needs a physical device later |
| When | Stage D · Cashier and manager |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference; the QR stays left to right, black on white with its quiet zone |
| Source | [CheckoutScreen.tsx, line 417-428](../../../../apps/mobile/src/CheckoutScreen.tsx#L417), [CollectionScreen.tsx, line 128-141](../../../../apps/mobile/src/CollectionScreen.tsx#L128) |
| Evidence | [csh-qr-en.png](evidence/android/csh-qr-en.png), [csh-qr-ar.png](evidence/android/csh-qr-ar.png), [qr-presentation-qr-en.png](evidence/comparisons/qr-presentation-qr-en.png), [qr-presentation-qr-ar.png](evidence/comparisons/qr-presentation-qr-ar.png), [qr-presentation-collectqr-en.png](evidence/comparisons/qr-presentation-collectqr-en.png) |

## MDA-034 · Sale results are hard to tell apart

**High** · CSH-04-024, 030 to 036, 039 to 043, 046, 049, 050, 061 to 063, 065

| | |
|---|---|
| Expected | A result screen with icon, colour, amount due, discount and one next action |
| Actual | A one-line banner in the same card; the amount to collect and the discount are not laid out as facts; Finish without offer asks nothing first |
| Effect | The cashier can collect the wrong amount or miss that payment is pending |
| Likely cause | All states share one text layout |
| Correction | Result and approved-payment components; a question before finishing without the offer; outage guidance |
| Needs first | None; the rules stay as they are |
| When | Stage D · Cashier and manager |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference for approved, pending, settled, voided; checkout tests unchanged |
| Source | [CheckoutScreen.tsx, line 275-318, 380-505](../../../../apps/mobile/src/CheckoutScreen.tsx#L275) |
| Evidence | [13-approved-en.png](../../screenshots/phase-04/android/13-approved-en.png), [14-settlement-pending-en.png](../../screenshots/phase-04/android/14-settlement-pending-en.png), [checkout-offerinput-en.png](evidence/comparisons/checkout-offerinput-en.png), [checkout-waiting-en.png](evidence/comparisons/checkout-waiting-en.png), [checkout-waiting-ar.png](evidence/comparisons/checkout-waiting-ar.png) |

## MDA-035 · The void question is small and inline

**Medium** · CSH-04-044, 045, 046

| | |
|---|---|
| Expected | A full question with the sale and a red button |
| Actual | A pink box inside the sale with three buttons |
| Effect | A destructive step looks like the other actions |
| Likely cause | Inline state |
| Correction | Confirmation component |
| Needs first | None |
| When | Stage D · Cashier and manager |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [CheckoutScreen.tsx, line 506-522](../../../../apps/mobile/src/CheckoutScreen.tsx#L506) |
| Evidence | [06-void-confirm-en.png](../../screenshots/phase-04/android/06-void-confirm-en.png), [checkout-void-en.png](evidence/comparisons/checkout-void-en.png) |

## MDA-036 · Parked sales and shift close are plain lists

**Medium** · CSH-04-008, 035 to 038, 048

| | |
|---|---|
| Expected | Rows with reference, time, amount, colleague and remaining time; a shift summary |
| Actual | Cards of text; no summary; Park is one tap without an explanation |
| Effect | Finding one bill among several is slow |
| Likely cause | One shared text list |
| Correction | Sale row and shift summary components |
| Needs first | None |
| When | Stage D · Cashier and manager |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [CheckoutScreen.tsx, line 529-610](../../../../apps/mobile/src/CheckoutScreen.tsx#L529) |
| Evidence | [csh-parked-empty-en.png](evidence/android/csh-parked-empty-en.png), [mgr-shift-en.png](evidence/android/mgr-shift-en.png), [cashier-workspace-queue-en.png](evidence/comparisons/cashier-workspace-queue-en.png), [manager-operations-shift-en.png](evidence/comparisons/manager-operations-shift-en.png), [manager-operations-shift-ar.png](evidence/comparisons/manager-operations-shift-ar.png) |

## MDA-037 · Reward hand-over steps look alike

**Medium** · CSH-05-052 to 059

| | |
|---|---|
| Expected | Code boxes, a clear "Give one free coffee" screen, then the QR |
| Actual | One card whose text changes |
| Effect | A cashier can miss when to hand over the item |
| Likely cause | One text layout |
| Correction | Reuse the code, result and QR components |
| Needs first | None |
| When | Stage D · Cashier and manager |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [CollectionScreen.tsx, line 57-223](../../../../apps/mobile/src/CollectionScreen.tsx#L57) |
| Evidence | [col-entry-en.png](evidence/android/col-entry-en.png), [p05-cashier-reserved-en.png](../../screenshots/phase-05/android/p05-cashier-reserved-en.png), [qr-presentation-collectqr-en.png](evidence/comparisons/qr-presentation-collectqr-en.png), [qr-presentation-collectqr-ar.png](evidence/comparisons/qr-presentation-collectqr-ar.png), [collection-verify-en.png](evidence/comparisons/collection-verify-en.png) |

## MDA-038 · The countdown is announced every second

**Medium** · CSH-04-020 and other QR screens

| | |
|---|---|
| Expected | Announce at meaningful moments |
| Actual | The live region text changes each second |
| Effect | A screen reader talks without a pause |
| Likely cause | The live region is on the ticking text |
| Correction | Announce at one minute, ten seconds and expiry |
| Needs first | None; TalkBack on a device stays pending |
| When | Stage E · Quality |
| Accepted when | Component test of the announcements |
| Source | [CheckoutScreen.tsx, line 251-273](../../../../apps/mobile/src/CheckoutScreen.tsx#L251) |
| Evidence | [csh-qr-en.png](evidence/android/csh-qr-en.png), [qr-presentation-qr-en.png](evidence/comparisons/qr-presentation-qr-en.png), [qr-presentation-qr-ar.png](evidence/comparisons/qr-presentation-qr-ar.png) |

## MDA-039 · Progress bars run the wrong way in Arabic

**Medium** · CUS-05-021 in Arabic

| | |
|---|---|
| Expected | The bar fills from the right |
| Actual | The bar is fixed left to right |
| Effect | The Arabic card reads backwards |
| Likely cause | direction: ltr in the bar style |
| Correction | Remove the fixed direction (one line) |
| Needs first | None |
| When | Stage C · Customer |
| Accepted when | Arabic screenshot with a half-filled bar |
| Source | [CustomerHome.tsx, line 726-732](../../../../apps/mobile/src/CustomerHome.tsx#L726) |
| Evidence | [cus-wallet-1-ar.png](evidence/android/cus-wallet-1-ar.png), [wallet-wallet-ar.png](evidence/comparisons/wallet-wallet-ar.png) |

## MDA-040 · Arabic website offer breaks the currency sign

**Medium** · WEB-04-022, 024 in Arabic (mobile web)

| | |
|---|---|
| Expected | The amount keeps its own order inside the Arabic sentence, as in the app |
| Actual | The offer value shows as "$US 3,50" instead of "US$ 3,50": the currency sign breaks apart inside the Arabic sentence. The digits are right |
| Effect | A customer can misread the value of an offer |
| Likely cause | The amount is not isolated from the Arabic sentence |
| Correction | Isolate the amount, as the app already does |
| Needs first | None. A small web defect that can be corrected apart from the redesign |
| When | Stage C · Customer |
| Accepted when | Web screenshot in Arabic; a browser test |
| Source | [claim.tsx, line 614-617, 702-705](../../../../apps/web/components/claim/claim.tsx#L614) |
| Evidence | [web-offer-ar.png](evidence/web/web-offer-ar.png), [mobile-web-webidentity-ar.png](evidence/comparisons/mobile-web-webidentity-ar.png) |

## MDA-041 · Outage receipt field looks broken

**Medium** · CUS-04-045 on mobile web

| | |
|---|---|
| Expected | A normal field |
| Actual | The receipt reference field is drawn as a thin strip |
| Effect | The customer may not see where to type |
| Likely cause | The receipt and till inputs have no type attribute, so the shared field style (base.css, line 221) does not match them |
| Correction | Use the shared field style |
| Needs first | None |
| When | Stage C · Customer |
| Accepted when | Web screenshot at phone width |
| Source | [outage-form.tsx, line 238-258](../../../../apps/web/components/claim/outage-form.tsx#L238), [base.css, line 221-227](../../../../apps/web/app/[locale]/base.css#L221) |
| Evidence | [web-outage-en.png](evidence/web/web-outage-en.png) |

## MDA-042 · Web claim pages are plainer than the design

**Medium** · WEB-04-001 to 027, WEB-05-012 to 014

| | |
|---|---|
| Expected | Stamps, facts and one main action |
| Actual | Correct content and pills, without the stamp display and picture |
| Effect | The first contact with Tornaki is less inviting |
| Likely cause | Function first |
| Correction | Align after the app components exist, with the same rules |
| Needs first | None |
| When | Stage C · Customer |
| Accepted when | Web screenshots, English and Arabic |
| Source | [claim.tsx, line 590-720](../../../../apps/web/components/claim/claim.tsx#L590) |
| Evidence | [web-choose-en.png](evidence/web/web-choose-en.png), [web-done-en.png](evidence/web/web-done-en.png), [mobile-web-webchoose-en.png](evidence/comparisons/mobile-web-webchoose-en.png), [mobile-web-webchoose-ar.png](evidence/comparisons/mobile-web-webchoose-ar.png), [mobile-web-webmultidone-en.png](evidence/comparisons/mobile-web-webmultidone-en.png) |

## MDA-043 · Little content fits on small screens and with large text

**Medium** · Wallet (measured at 360 × 640 dp, 480 × 1067 dp and 1.5 text size)

| | |
|---|---|
| Expected | The first card visible without scrolling |
| Actual | At 360 × 640 dp only one program card fits; at text size 1.5 the frame and tabs take about 40% of the screen |
| Effect | People with small phones or large text scroll before they see anything |
| Likely cause | The frame of MDA-002 and the two-row tabs |
| Correction | Solved by the new frame; then check again |
| Needs first | None |
| When | Stage E · Quality |
| Accepted when | The same three captures after the new frame |
| Source | [SignInScreen.tsx, line 83-90](../../../../apps/mobile/src/SignInScreen.tsx#L83), [CustomerHome.tsx, line 62-88](../../../../apps/mobile/src/CustomerHome.tsx#L62) |
| Evidence | [small-wallet-en.png](evidence/android/small-wallet-en.png), [font15-wallet-en.png](evidence/android/font15-wallet-en.png) |

## MDA-044 · Launch branding is incomplete

**Low** · Launch and sub-screens

| | |
|---|---|
| Expected | Splash with Logo A; centred logo on sub-screens |
| Actual | No splash is configured (Expo Go shows its own); the logo stays at the start side |
| Effect | Small |
| Likely cause | The native splash was deferred by decision 34 |
| Correction | Configure with the first native build |
| Needs first | expo-splash-screen and a development build: deferred |
| When | Stage F · With its checkpoint |
| Accepted when | A capture from a development build |
| Source | [SignInScreen.tsx, line 64-82](../../../../apps/mobile/src/SignInScreen.tsx#L64) |
| Evidence | [auth-start-en.png](evidence/android/auth-start-en.png), [authentication-launch-expired-en.png](evidence/comparisons/authentication-launch-expired-en.png) |

## MDA-045 · The whole customer area redraws every second

**Medium** · All customer screens

| | |
|---|---|
| Expected | Only the countdown redraws |
| Actual | One timer at the top redraws every tab each second; long lists are drawn in full |
| Effect | Battery use, and stutter once lists and pictures grow |
| Likely cause | The timer sits in the container |
| Correction | Move the timer into the countdown; use FlatList for long lists |
| Needs first | None |
| When | Stage B · App structure |
| Accepted when | A render-count test; a check with 200 rows |
| Source | [CustomerHome.tsx, line 36-41, 552, 589](../../../../apps/mobile/src/CustomerHome.tsx#L36) |
| Evidence | [cus-code-en.png](evidence/android/cus-code-en.png) |

## MDA-046 · No visual regression check

**Medium** · The whole app

| | |
|---|---|
| Expected | Accepted screens are protected |
| Actual | Screenshots are taken by hand for each decision; nothing compares them with the accepted ones |
| Effect | A corrected screen can drift again unnoticed |
| Likely cause | Never in scope |
| Correction | See the visual acceptance standard; a pilot after the first corrected screens |
| Needs first | Owner approval of the pilot |
| When | Stage E · Quality |
| Accepted when | The pilot report |
| Source | [e2e](../../../../apps/mobile/e2e) |
| Evidence | [cus-wallet-1-en.png](evidence/android/cus-wallet-1-en.png) |

## MDA-047 · Staff have no account area and cannot reach their own wallet

**Medium** · CSH-03-005, 006, CSH-02-001 to 003, and any person who is both

| | |
|---|---|
| Expected | A cashier account screen, and a Cashier workspace row in Profile, so one person can use both |
| Actual | A person with an assignment sees only the cashier area; invitations are accepted on the website |
| Effect | Staff who are also customers cannot use their own cards in the app |
| Likely cause | The app picks one home by assignment |
| Correction | Cashier account screen, and the switch from Profile that the design shows |
| Needs first | OD-06 |
| When | Stage D · Cashier and manager |
| Accepted when | New emulator screenshots of the affected screens, English and Arabic, beside the reference |
| Source | [SignedInHome.tsx, line 37-60](../../../../apps/mobile/src/SignedInHome.tsx#L37) |
| Evidence | [csh-tiles-3-en.png](evidence/android/csh-tiles-3-en.png) |

## MDA-048 · The code field and its button have the same name for screen readers

**Medium** · CUS-01-009, verification code

| | |
|---|---|
| Expected | The field is announced as the code to enter, the button as Verify and sign in |
| Actual | Both are announced as "Verify and sign in" |
| Effect | A person using TalkBack or VoiceOver cannot tell the field from the button |
| Likely cause | The field reuses the text of the button (signIn.code.submit) |
| Correction | Name the field from its label (one line) |
| Needs first | None |
| When | Stage B · App structure |
| Accepted when | A component test that finds the field by its own name; TalkBack on a device stays pending |
| Source | [SignInScreen.tsx, line 239-240, 249-257](../../../../apps/mobile/src/SignInScreen.tsx#L239) |
| Evidence | [auth-code-en.png](evidence/android/auth-code-en.png), [auth-code-invalid-en.png](evidence/android/auth-code-invalid-en.png), [authentication-otp-en.png](evidence/comparisons/authentication-otp-en.png), [authentication-otp-ar.png](evidence/comparisons/authentication-otp-ar.png), [authentication-otp-invalid-en.png](evidence/comparisons/authentication-otp-invalid-en.png) |
