# Decision 73 · Stage C4.1: Profile, account access, language and signing out

Customers now have a Profile. It leads to everything about their own account that works today, shows how they can sign in, holds the language, and asks before signing out.

> **Accepted (December 29, 2026):** [decision 74](../decision-74/README.md) accepts this record with 73A and closes Stage C4.1 for development. The text below is the state before that. C4.2 is assessed there and not authorized.

**State:** Stage C4.1 is **implemented, not accepted**. [Decision 73A](../decision-73a/README.md) (December 29, 2026) accepts its direction, approves its visual differences and corrects two faults, C4.1-01 and C4.1-02; the parts below say where. It waits for independent verification and the owner's decision. **Stage C4 is not complete:** proof of identity and the deletion pages (C4.2) and changing sign-in methods (C4.3) are not authorized. C5 to C8, stages D, E and F and phase 06 checkpoint 4 are not authorized. OD-06 is undecided. Production readiness is not granted.

Baseline: `b53222c`.

| Document | Answers |
|---|---|
| This page | What changed, how it is built, what differs from Astra, what is open |
| [Policies of C4](policies.md) | What the owner approved for C4-D01 to C4-D13, and what of it exists |
| [Traceability matrix](traceability-matrix.csv) | Every screen and state of C4, one row each |
| [Decision 73A](../decision-73a/README.md) | The two corrections after the independent review |
| [Index of pictures](evidence/index.csv) | Every picture with its device, state and origin |

## 1. Owner decisions (December 29, 2026)

| | Decision | State |
|---|---|---|
| D1 | [Decision 72](../decision-72/README.md) and the closure of Stage C3 accepted | Recorded |
| D2 | The policies of C4 approved | [Recorded](policies.md) |
| D3 | Stage C4.1 only | Kept |
| D4 | Profile replaces Account, after Astra | Delivered |
| D5 | Linked methods and the masked number for reading, with the existing API | Delivered |
| D6 | The language in Profile; how it is detected and kept is unchanged | Delivered |
| D7 | Preferences, reports and notices kept | Delivered |
| D8 | Customers are asked before they sign out | Delivered |
| D9 | The deletion request stays as it is until C4.2 | Kept; moved to its own page |
| D10 | OPS-DB-01 recorded for its own investigation before a retailer pilot | [Recorded](../../../delivery/release-readiness.md), nothing investigated or changed |
| D11 | Both languages, comparison with Astra, targeted tests, Android emulator | [Part 6](#6-checks) |
| D12 | C4.2, C4.3, C5 to C8, D, E, F and checkpoint 4 not authorized | In force |

## 2. What a customer sees

| Page | Astra | Opened from | What it does |
|---|---|---|---|
| Your profile | CUS-01-069 | The bar | Name and *Personal account*; six rows; *Sign out* |
| Account access | CUS-01-070 | Profile | The linked methods with their dates, and the verified number, masked. Reading only |
| Language | CUS-01-003 | Profile | The page of Stage C3. Nothing changes before *Save* |
| Messages from shops | — (C5) | Profile | Today's Preferences, unchanged |
| Privacy & permissions | CUS-01-071 | Profile | The phone's settings for notifications; the way to the deletion request |
| Your reports | — (C7) | Profile | The list that stood on Account, on a page of its own |
| Notices | — (C8) | Profile and the bar | One list, two ways to it; Back returns to the one used |
| Sign out? | CUS-01-075 | Profile | *Sign out* or *Cancel* |
| Delete my account | CUS-05-076 (C4.2) | Privacy & permissions | The earlier section, same words, same one button |

The bar is **Wallet · Notices · Profile**. Customers have no language link in the header any more; before sign-in and for staff it stays. Where Back leads: [mobile navigation](../../../architecture/mobile-navigation.md#customer).

**Not shown, because nothing works behind them:** terms, policy, help, cashier workspace, account recovery, camera, nearby shops, signing out everywhere, editing the name, linking and removing methods.

## 3. How it is built

- **A module of its own:** [`apps/mobile/src/profile/`](../../../../apps/mobile/src/profile/), one small file for each page. The old Account page was removed from `CustomerHome.tsx`.
- **No new API, database, package, session, native or CI change.** `GET /v1/me` already told the methods and the masked number. Everything else existed.
- **Navigation** stays in `customer-flow.ts`: one parent for each page. Profile asks the server for nothing; each page reads what it shows when it opens.
- **Private data.** [`account-access.ts`](../../../../apps/mobile/src/profile/account-access.ts) checks the answer whole and keeps only methods, dates and the masked number, in memory, while the page is open. Identifiers are dropped at once. Nothing is stored or logged. A number that is not masked is refused, not shown. **Corrected by 73A:** the check accepted any text with at most five digits; now only the server's own mask passes, and an answer that contradicts itself is refused.
- **Late answers.** Only the newest read counts. Leaving the page, signing out or another customer ends the reader, so an old answer has nowhere to arrive.
- **A number that signs in, and one for contact only.** The server keeps the number of a WhatsApp sign-in and the verified number the same. So the page can say which of the two it is without a new field.
- **Signing out** still runs the one function of [0005](../../../decisions/0005-identity-sessions-and-phone-verification.md). The page only asks before it. For 300 ms after it opens the red button does not answer, because it appears almost where the first one was pressed.
- **A double press never sends the deletion request.** The pictures of Arabic on a small phone showed its button exactly where *Delete account* was pressed. The same 300 ms hold there too. **Corrected by 73A:** they were checked when the press ended, so a press that began inside them could still act ([`DeliberateButton.tsx`](../../../../apps/mobile/src/ui/DeliberateButton.tsx)).

## 4. Beside Astra

*Small* is 360 × 640 dp with text 1.5; the others are 411 × 914 dp with text 1.0. Astra's drawings exist in one size. Each board shows Astra, the app before (`e5ee5bf`) and now. Boards are scaled and use fewer colours; the unaltered pictures are in [`evidence/android/`](evidence/android/).

| Subject | Boards |
|---|---|
| Profile | [English](evidence/comparisons/profile-411-en.png) · [Arabic](evidence/comparisons/profile-411-ar.png) · [English small](evidence/comparisons/profile-360x15-en.png) · [Arabic small](evidence/comparisons/profile-360x15-ar.png) |
| Account access | [English](evidence/comparisons/access-411-en.png) · [Arabic](evidence/comparisons/access-411-ar.png) · [English small](evidence/comparisons/access-360x15-en.png) · [Arabic small](evidence/comparisons/access-360x15-ar.png) |
| Account access: loading, failure, nothing, out of date | [English](evidence/comparisons/access-states-411-en.png) · [Arabic](evidence/comparisons/access-states-411-ar.png) · [English small](evidence/comparisons/access-states-360x15-en.png) · [Arabic small](evidence/comparisons/access-states-360x15-ar.png) |
| Privacy & permissions, deletion request | [English](evidence/comparisons/privacy-411-en.png) · [Arabic](evidence/comparisons/privacy-411-ar.png) · [English small](evidence/comparisons/privacy-360x15-en.png) · [Arabic small](evidence/comparisons/privacy-360x15-ar.png) |
| Sign out? | [English](evidence/comparisons/sign-out-411-en.png) · [Arabic](evidence/comparisons/sign-out-411-ar.png) · [English small](evidence/comparisons/sign-out-360x15-en.png) · [Arabic small](evidence/comparisons/sign-out-360x15-ar.png) |
| Language | [English](evidence/comparisons/language-411-en.png) · [Arabic](evidence/comparisons/language-411-ar.png) · [English small](evidence/comparisons/language-360x15-en.png) · [Arabic small](evidence/comparisons/language-360x15-ar.png) |
| Messages, reports, notices, a customer without a name | [English](evidence/comparisons/entries-411-en.png) · [Arabic](evidence/comparisons/entries-411-ar.png) · [English small](evidence/comparisons/entries-360x15-en.png) · [Arabic small](evidence/comparisons/entries-360x15-ar.png) |

### Differences

| Page | Difference | Kind |
|---|---|---|
| 069 | Rows for reports and notices | Approved (C4-D03) |
| 069 | No rows for terms, help and cashier | Approved (C4-D03, C4-D11); OD-06 |
| 069 | Bar with Notices, without Home and Discover; no history icon in the header | Temporarily deferred (C8, C6) |
| 069, 071 | An icon that fits each row; Astra repeats one person. In 071 a bell for notification access | Approved for the current scope (73A, D2) |
| 070 | No *Link a method* and *Recover access* | Approved (C4-D02), until C4.3 and the recovery design |
| 070 | A part of its own for the verified number, saying whether it signs in | Required by business rules |
| 070 | The sentence under the title says what the page lists. Astra's speaks of proving ownership to add a method, which cannot be done yet | Approved for the current scope (73A, D2) |
| 070 | The date of each method | Approved for the current scope (73A, D2) |
| 070 | One icon for every method instead of the companies' marks, whose official files are still missing | **Temporarily** approved, until official artwork is available and approved (73A, D3) |
| 070 | Loading, failure, nothing linked, out of date | Not drawn; asked for by the assignment |
| 071 | No rows for camera, nearby shops and policy | Approved (C4-D03) |
| 075 | — | None found beyond the platform |
| 003 | The language in use is marked and stands first | Required: opened from Profile, it shows what is chosen |
| 076 | The deletion page has the earlier words and one button | Temporarily deferred (C4.2) |
| All | Android's own type, status bar and gesture bar | Required by the platform |

The judgment is the implementer's and awaits independent review.

## 5. How much of C4 exists

Counted as in decision 72: the same 28 applicable states, *partly* never counted as done. Each figure can be counted in the [matrix](traceability-matrix.csv).

| | Decision 72 | Now |
|---|---|---|
| **Works fully** | 11 of 28, 39% | **17 of 28, 61%** |
| Works partly | 5, 18% | 3, 11%: account access, proof of identity, submitting the deletion |
| Does not exist | 12, 43% | 8, 29% |
| **Follows the design** | 3 of 28, 11% | **10 of 28, 36%** |
| Drawn by Astra, works fully | 2 of 14, 14% | 6 of 14, 43% |
| Drawn by Astra, follows the design | 1 of 14, 7% | 5 of 14, 36% |

*Your profile* and *Privacy & permissions* count as working fully because the owner approved them with the working rows only (C4-D03).

**Still to do in C4:** proof of identity in the session and the deletion pages (C4.2); adding and removing methods (C4.3). Terms, policy and help wait for approved texts and destinations.

## 6. Checks

Local, on December 29, 2026. The full suites run in CI on the pushed commit.

| Check | Result |
|---|---|
| Unit tests, `apps/mobile` and `packages` | 4,053 passed |
| Component tests of the app | 444 passed, 52 of them in the new `profile.test.tsx` |
| All integration tests of the app, with the built API and PostgreSQL 17 | 129 passed in 9 files |
| JavaScript bundles for Android and iPhone | Built; nothing was run on an iPhone |
| Format, lint, types | Clean |
| New Maestro journeys, `phase06/profile-p73` and `-ar`: every page, *Cancel*, Back, language, signing out | 2 of 2 passed |
| Existing Maestro journeys whose way changed, and `smoke` | 20 of 20 passed |

**Why existing tests changed.** Only the way to a page: *Profile* for *Account*, reports and deletion on their own pages, the language in Profile instead of the header, and the question before a customer signs out. What they assert about rewards, reports, consent, notices and requests is the same. One assertion was added: a double press on *Delete account* sends nothing. It fails without its protection.

**First attempts that failed.** The new journeys stopped once, because Expo Go loses a link that arrives before its first page; they now wait for that page. `customer-complaints-p54`, its Arabic twin and `preferences-switch-p61` failed at first because of how they were started, with empty report numbers and with a database another journey had used. They passed on fresh databases without a change to the journeys or the app. `entry-p71a` was first given the number that the fake WhatsApp always refuses, and passed with another.

**Pictures.** 78, on the Android emulator with Expo Go, the local API and fake providers, at `e7914ca`; one was taken again at `dc34f54`. That commit adds the wait before the deletion button answers and changes nothing visible. Loading, failure, *nothing linked* and *out of date* were made by a local proxy that delays, refuses or empties an answer.

## 7. Open

| | |
|---|---|
| **C4-F01, C4-F02, C4-F11** | **Open, for C4.2.** The deletion request goes out at one tap; after ten minutes the page asks for a new sign-in without offering one. Examined again, with C4-F13, by [decision 74](../decision-74/README.md#the-open-findings) |
| Staff in the page before the role is known | If the app cannot read who signed in, *Sign out* asks there, because it may be a customer. A cashier could meet the question in that one place |
| Reports and the deletion request | They use the shared text, banners and buttons now, not the earlier local styles. Their words and behaviour are the same; their design follows in C7 and C4.2 |
| Not observed | iPhone, physical phones, installed builds, real sign-in providers, real WhatsApp, screen readers, a phone that refuses to open its settings (tested with a stand-in only) |
| Pilot and production requirements | All kept ([release readiness](../../../delivery/release-readiness.md)), with OPS-DB-01 added |
