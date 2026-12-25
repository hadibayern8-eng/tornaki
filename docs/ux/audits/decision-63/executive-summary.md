# Executive summary

## The short answer

**Tornaki's mobile app works, but it does not yet look like the design you approved.** Think of a shop whose tills, stock and safe all work, while the walls are still unpainted and there are no signs.

You can see it here: [the pictures, side by side](evidence/comparisons/README.md).

## The numbers

Corrected on December 25, 2026: the first edition counted 32 more screens as checked although no picture showed them ([why](../decision-64/audit-corrections.md)).

Astra designed 196 screens. 169 belong to the app and 27 to the mobile website.

| App screens | Number |
|---|---|
| Belong to a later stage, by your decisions | 44 |
| **Due so far** | **125** |
| · Fully follow the design | **0** |
| · Follow it in part | 54 |
| · Differ substantially | 8 |
| · Missing | 20 |
| · Differ for a good reason you approved | 1 |
| · Need your decision | 5 |
| · Could not be judged from a picture | 37 |

"Follow it in part" is not a pass. It means the right information and actions are there, in a different look.

## What is good

- Every rule behind the screens works and is tested: sign-in, purchases, rewards, consent.
- Colours come from one approved source, and the logo is correct.
- Arabic reads from right to left throughout, with one exception, the progress bars (MDA-039).
- The code separates rules from appearance. **The look can be replaced without touching the rules.**

**Closest to the design:** sign-in, the code step and shift close.
**Furthest from it:** wallet, rewards, preferences and the cashier's program list.

## The five main problems

1. **Everything sits in the sign-in box.** "You are signed in" stays on top of every screen, and the real content is squeezed below ([MDA-002](findings.md)).
2. **There is no proper navigation.** Five small buttons stand in for Home, Discover, Wallet and Profile. The phone's Back button closes the app (MDA-003, MDA-004).
3. **The loyalty feeling is missing.** No stamps, no icons, no warm orange reward ticket, no elegant headings (MDA-001, MDA-008, MDA-021, MDA-023).
4. **The till is slow to use.** Fewer than two programs fit on the screen, where the design fits four. The purchase form lists every program at once (MDA-031, MDA-032).
5. **Some screens do not exist:** Profile, program details, receipt details and "send the code again" (MDA-016, MDA-022, MDA-025, MDA-027).

There are 48 findings: 17 high, 27 medium, 4 low. None is critical.

## Is it difficult to correct?

It is a real piece of work, but not a restart. The app keeps its technology. Seven shared parts (screen frame, header, button, field, card, status banner, text) correct most of what you see on every screen. After that come the special parts: loyalty card, reward ticket, program tile and QR screen.

The [plan](implementation-plan.md) has five stages before discovery begins. It costs no money.

## What we need from you

Eight answers, in [owner decisions](owner-decisions.md). Decision 64 answered the first three: Home and Profile come before checkpoint 4, the fonts are approved, and Astra's measurements are the starting values. Five remain.

## Not checked

iPhone, physical phones, and some rare error screens. They are listed as unverified, not as good.
