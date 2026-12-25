# Navigation

> This page describes the app at `c0b93cb`. Since [decision 65](../decision-65/README.md) the current description is [mobile navigation](../../../architecture/mobile-navigation.md).

## Today

```text
Sign-in panel ("You are signed in" · language · Sign out)
├── Customer: Wallet | History | Notices | Account | Preferences
│     └── Wallet → Reward → Code, Report
│     └── Account → Report status
└── Staff with an assignment: Shop choice → Program tiles
      └── Purchase form → QR → Sale states
      └── Reward code → Hand over → Collection QR
      └── Parked sales, Shift close (managers)
```

This navigation is **temporary**. It grew one feature at a time and was never presented as the approved one.

## Against decision 19

| Approved | Today | Belongs to |
|---|---|---|
| Home | Absent. `CustomerHome.tsx` is a container, not the Home screen | Checkpoint 4 by ADR 0022; see [OD-01](owner-decisions.md) |
| Discover | Absent | Checkpoint 4 |
| Wallet | Present as a tab, first to open | Completed scope |
| Profile | Absent; Account holds two of its functions | [OD-01](owner-decisions.md) |
| Scan purchase, a separate action | Absent; the phone camera opens the website | Deferred (decisions 41, 51) |
| Own workspace for cashiers | Present in function, not in appearance | Completed scope |

## Behaviour

| Point | Result |
|---|---|
| Selected tab | Clear by colour and announced to screen readers; no icon |
| Tab bar | Wraps into two rows at the top; the design has one bar at the bottom |
| Back on the screen | A text link above the title, or a button at the end |
| **Android Back** | **Closes the app from any depth** (observed on a reward, MDA-004) |
| iPhone swipe back | Nothing would respond (source only) |
| Keeping state | Good. Tabs, drafts and unconfirmed operations survive a tab or language change |
| Changing role | Not possible: a person with an assignment sees only the staff area. Astra's Profile has a Cashier workspace row for this (MDA-047) |
| Questions and dialogs | Inline boxes; no dialog or sheet |

## How ready is Discover?

Not started, correctly. Before it begins it needs the bottom bar, the screen frame, icons and the shared states from stages A and B. Its server part and `expo-location` belong to checkpoint 4, which is on hold.

## Proposal

1. Stage B: one header, one Back rule and Android Back, over the existing stores. No library.
2. A bottom bar that shows **only destinations that exist**. Decision 19 already says so.
3. The first set follows the owner's answer to OD-01. Discover joins at checkpoint 4 without another change of structure.
