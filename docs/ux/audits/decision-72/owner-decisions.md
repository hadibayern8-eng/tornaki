# Decisions and findings for Stage C4

> **Answered (December 29, 2026):** decision 73 approved a policy for each question ([policies](../decision-73/policies.md)). The text below is the state before the answers. [Decision 74](../decision-74/README.md#the-open-findings) examines C4-F01, C4-F02 and C4-F11 again and adds C4-F13.

Questions only the owner can answer, and faults that need no answer. **A recommendation is not an approval.** Decisions already taken (OD-01 to OD-08, C3-D01 to C3-D08) are not reopened. Back to the [record](README.md).

## The questions at a glance

| ID | Question | Recommended | Needed |
|---|---|---|---|
| [C4-D01](#c4-d01) | How does a customer prove who they are before a deletion request? | A code or provider sign-in **inside** the running session: a small API addition | **Before C4** |
| [C4-D02](#c4-d02) | How much of the sign-in methods is part of C4? | See the methods first; add and remove them in a second assignment | **Before C4** |
| [C4-D03](#c4-d03) | Which rows does Profile show? | Only rows that lead somewhere; the customer's reports and notices keep a row | **Before C4** |
| [C4-D04](#c4-d04) | Whose words on the deletion pages: Astra's or the app's? | Astra's layout with the app's words | **Before C4** |
| [C4-D05](#c4-d05) | Is *Verify it's you* shown every time? | Only when the last proof is older than ten minutes | Before the deletion pages |
| [C4-D06](#c4-d06) | Does signing out ask first? | Yes for customers, as drawn; staff wait for stage D | Before the sign-out page |
| [C4-D07](#c4-d07) | What does the app say when a method belongs to another account? | It refuses, without promising to join the accounts | Before linking |
| [C4-D08](#c4-d08) | What happens when the customer removes the method they signed in with? | Say beforehand that this may sign them out | Before linking |
| [C4-D09](#c4-d09) | Can WhatsApp be **added** as a sign-in method? | Not in C4 | Later stage |
| [C4-D10](#c4-d10) | Does the app offer *Sign out on all devices*? | Not in C4 | Later stage |
| [C4-D11](#c4-d11) | What does *How can we help?* lead to? | Wait for C7 | Later stage |
| [C4-D12](#c4-d12) | Can a customer change their name? | No, for now | Later stage |
| [C4-D13](#c4-d13) | Can a customer take back a deletion request? | Decide together with the processing rules | **Before production** |

**Already required before production, not asked again:** approved Terms and Privacy Policy, account recovery (64A, D9), deletion processing and retention, real sign-in providers. See [release readiness](../../../delivery/release-readiness.md).

## Before authorizing C4

### C4-D01

**How does a customer prove who they are before a deletion request?**

- **Today:** the server accepts a request only within ten minutes of a sign-in. After that, the app shows *For your security, sign in again before you send this request*, and no button ([picture](evidence/android/deletion-reauth-411-en.png)).
- **Should be:** Astra CUS-05-077, *Verify it's you*, in the middle of the journey. The business flow (R23) requires a recent sign-in and names no method.
- **Example:** Rana opened the app yesterday and wants to delete her account. She must find *Sign out*, sign in, return to Account and press the button within ten minutes. Nothing tells her so.
- **Impact:** most customers who ask for deletion meet a dead end.

| Option | For | Against |
|---|---|---|
| **A · Proof inside the running session (recommended).** The server sends a code to the account's **own** number, or checks one of its own linked providers, and renews the time of the proof | As Astra draws it. Cannot open another account. Nothing on screen is lost. Linking methods needs the same step | A small addition to the API and its contract, with a security review |
| B · The ordinary sign-in, inside the journey | No API change | It always makes a **new** session: the signed-in pages are rebuilt, the old session stays open unless ended separately, and a mistyped number **creates a new account** |
| C · A button that signs out and starts again | Smallest | The journey breaks; the customer must find the way back alone |

- **Effort:** A medium, B medium with more risk, C small. **Approval needed:** yes, A changes the API. **When:** before C4 is authorized. If the owner prefers no API change, C is safer than B.

### C4-D02

**How much of the sign-in methods is part of C4?**

- **Today:** the server can list, add and remove Google, Apple and Facebook, and keeps a verified number. The app shows none of it.
- **Should be:** Astra CUS-01-070 (*Account access*), 011 and 012. Business flow: *link login methods to customer accounts*, with proof of both.
- **Example:** Karim signed in with Google and cannot see whether his WhatsApp number is known to Tornaki.
- **Impact:** one lost sign-in method means a lost account, because recovery does not exist yet.
- **Options:** **A** everything in one assignment. **B** the page shows the methods (reading only) in the first assignment; adding and removing in a second one. **C** nothing until real providers exist.
- **Recommended: B.** Adding and removing change who can enter an account and need their own security review. They also need D01 first. Until real providers exist, they can be tested with the local stand-ins only.
- **Effort:** reading small; adding and removing medium. **Approval needed:** yes, scope. **When:** before C4.

### C4-D03

**Which rows does Profile show?**

- **Today:** Account has *Preferences*, the list *Your reports*, the deletion text and *Sign out*. Notices have their own place in the bar.
- **Should be:** Astra CUS-01-069 has seven rows. The approved [navigation rule](../../../architecture/mobile-navigation.md) says: *Only destinations that work are shown*.
- **Example:** a customer taps *Cashier workspace* or *Shops near you* and reaches nothing.
- **Impact:** Astra's page, built literally, has dead rows and **loses** *Your reports*, which Astra's Profile does not have.

| Row | Recommended in C4 | Why |
|---|---|---|
| Account access | Yes | D02 |
| Language | Yes | The page exists since C3 |
| Messages from shops | Yes | Opens today's Preferences; its look is C5 |
| **Notices** | Yes, **and** the place in the bar stays | OD-08. The bar loses it only after Home has its mark (C8) |
| **Your reports** | Yes | Not drawn by Astra. Its look is C7 |
| Privacy & permissions | Yes, with *Notification access* (the phone's settings, which work today) and *Delete account* | Camera and nearby shops do not exist |
| Terms of use, privacy policy | No | No approved text exists |
| How can we help? | No | [D11](#c4-d11) |
| Cashier workspace | No | OD-06 is undecided |

- **Options:** **A** as in the table. **B** all rows as drawn, some leading to *not available yet*.
- **Recommended: A.** **Effort:** small. **Approval needed:** yes, it differs from Astra. **When:** before C4.

### C4-D04

**Whose words on the deletion pages: Astra's or the app's?**

- **Today:** *We record your request now. Nothing is deleted yet…*, the counts of what is pending, and *You stay signed in*.
- **Should be:** business flow R23: a request is recorded and acknowledged; it deletes, anonymizes, disables and signs out **nothing**.
- **The conflict:** Astra writes *Deletion is pending*. Its Arabic page, also in revision 01, says *الحذف قيد المعالجة*: *deletion is being processed*. That is not true, and no processing rules exist. Astra also points to a privacy policy that does not exist, and shows no pending rewards.
- **Example:** Maya reads *being processed* and stops collecting a free coffee that is still hers.
- **Impact:** a promise about personal data that Tornaki does not keep.
- **Options:** **A** Astra's pages with the app's approved words. **B** Astra's words. **C** new legal wording first.
- **Recommended: A.** C follows with the policy, before production.
- **Effort:** small. **Approval needed:** yes, a difference from Astra. **When:** before C4.

## Before a particular step

### C4-D05

**Is *Verify it's you* shown every time?**

- **Today:** within ten minutes of a sign-in no further proof is asked. **Should be:** R23 says *recently authenticated*; Astra draws the page in every journey.
- **Example:** a customer signs in and asks for deletion two minutes later. Astra asks for a second code at once.
- **Impact:** one more WhatsApp message and one more step, or slightly less protection of an unlocked phone.
- **Options:** **A** only when the proof is older than ten minutes. **B** always.
- **Recommended: A**, the existing server rule. The page *Submit deletion?* still asks in every case. **Effort:** none extra. **Approval needed:** yes. **When:** before the deletion pages.

### C4-D06

**Does signing out ask first?**

- **Today:** one tap signs out. **Should be:** Astra CUS-01-075, *Sign out?*, with a red button and *Cancel*.
- **Example:** a thumb slips while scrolling Account; the customer needs a new WhatsApp code to return.
- **Impact:** small, but it costs a message each time.
- **Options:** **A** ask customers now, staff in stage D. **B** ask everybody now. **C** never ask.
- **Recommended: A.** The cashier pages are stage D, and a till that changes hands needs a fast sign-out. If a cashier ever asks a question here, it belongs to that review. **Effort:** small. **Approval needed:** yes. **When:** before the sign-out page.

### C4-D07

**What does the app say when a method belongs to another account?**

- **Today:** the server refuses; accounts are never joined ([0005](../../../decisions/0005-identity-sessions-and-phone-verification.md)). The app has no words for it.
- **Should be:** business flow: *proof of control of both identities*, and earlier redemptions are reconciled. Astra 011 says they *must be reconciled before linking*, which reads as if the app does it.
- **Example:** Omar has stamps under Google and others under WhatsApp. He expects one wallet after linking.
- **Impact:** disappointed customers, or a wrong promise.
- **Options:** **A** a plain refusal: *This sign-in already belongs to another Tornaki account. Accounts are not joined.* **B** build the joining of accounts: large, touches the ledger.
- **Recommended: A.** B stays a later, separate question. **Effort:** A small, B large. **Approval needed:** yes, wording. **When:** before linking.

### C4-D08

**What happens when the customer removes the method they signed in with?**

- **Today:** the server ends every session of that method, possibly the one in use. It does not tell the app which method that is. The last method can never be removed.
- **Should be:** no rule; Astra draws no removal at all.
- **Example:** Karim removes Google, which he used this morning, and is suddenly on the sign-in page.
- **Impact:** surprise; no loss of data.
- **Options:** **A** one honest sentence before every removal: *If you signed in with it, you will be signed out here.* **B** a read-only addition to the API that marks the method in use. **C** no removal in the app.
- **Recommended: A.** **Effort:** A small, B small with an API change. **Approval needed:** yes. **When:** before linking.

## Can wait for a later stage

### C4-D09

**Can WhatsApp be added as a sign-in method?**

- **Today:** a number can be verified as a **contact** on a Google account, but it does not become a way to sign in. Signing in with that number is refused: *already verified on another account*. A customer with WhatsApp only can change the number only after another method exists.
- **Should be:** business flow names Google, Apple, Facebook and WhatsApp as equal ways to sign in, and requires proof before a number moves.
- **Example:** a Google customer verifies her number, loses the Google account, and cannot enter with WhatsApp.
- **Impact:** one safe way back is missing. It touches account recovery.
- **Options:** **A** later, together with account recovery. **B** in C4: API change and rules for recycled numbers.
- **Recommended: A.** **Effort:** medium to large. **Approval needed:** yes. **When:** with recovery, before production.

### C4-D10

**Does the app offer *Sign out on all devices*?**

- **Today:** the server can do it. Nothing shows devices or offers it; Astra draws neither. **Should be:** no rule.
- **Example:** a phone is stolen; the customer wants to end its session from a new one.
- **Impact:** without it, the old session lives until it expires.
- **Options:** **A** record it, not in C4. **B** a row in *Account access*.
- **Recommended: A**, and then as part of recovery. **Effort:** small. **Approval needed:** yes, a new function. **When:** later.

### C4-D11

**What does *How can we help?* lead to?**

- **Today:** no general support request exists. Reports about a refused reward work; the outage receipt is on the website; history opens from the wallet.
- **Should be:** Astra CUS-01-074 and CUS-04-084, 085; business flow asks for customer support and names no channel.
- **Example:** a customer with a wrong stamp presses *Contact support*. Who answers, where and when?
- **Impact:** a promise that needs people, not only a page.
- **Options:** **A** wait for C7 (reports and support). **B** a page with only the two links that work.
- **Recommended: A.** **Effort:** B small; a real support request is large. **Approval needed:** yes. **When:** C7; staffing before production.

### C4-D12

**Can a customer change their name?**

- **Today:** the name comes from the provider and cannot be changed. A customer with WhatsApp only has none; the app writes *your account*. **Should be:** Astra shows a name; no document asks for editing.
- **Example:** Facebook gives *Mimi 🌸*; the customer would prefer *Maya*.
- **Impact:** cosmetic. Staff see a name only when an outage receipt is reviewed.
- **Options:** **A** show it as it is. **B** a field to change it: API, contract, rules for names.
- **Recommended: A.** It collects nothing more. **Effort:** B medium. **Approval needed:** only for B. **When:** later.

## Before production

### C4-D13

**Can a customer take back a deletion request?**

- **Today:** no. The database knows the state *withdrawn*, but nothing sets it. One open request per customer. **Should be:** no rule exists; Astra draws none.
- **Example:** Maya asks for deletion, then earns a reward and changes her mind.
- **Impact:** harmless while nothing is processed; serious once deletion runs.
- **Options:** **A** decide with the processing and retention rules. **B** build it now.
- **Recommended: A.** Until then the page does not promise it. **Effort:** B small to medium. **Approval needed:** yes, a customer right. **When:** before deletion is processed.

## Findings that need no decision

Each is observed on the emulator or read in the code at `e5ee5bf`. The *When* column proposes a place; nothing was corrected.

| ID | Today | Should be, and source | Example | Impact | Options | Recommended | Effort | Owner approval | When |
|---|---|---|---|---|---|---|---|---|---|
| C4-F01 | **One tap sends the deletion request.** The filled button stands on the Account page itself, in view on opening ([picture](evidence/android/account-411-en.png)) | A separate question: Astra 078 | A scrolling thumb records a request that cannot be taken back | High for trust, none for data | Own pages; or a dialog | Own pages, as drawn | S | With C4 | Deletion pages |
| C4-F02 | The repeated proof is a dead end. If the ten minutes end while the page is open, the refusal even offers *Try again*, which cannot help ([picture](evidence/android/deletion-refused-411-en.png)) | Astra 077 | [D01](#c4-d01) | High | [D01](#c4-d01) | [D01](#c4-d01) | M | D01 | Deletion pages |
| C4-F03 | A refused request for lack of a recent sign-in answers 401 for methods and numbers, 403 for deletion | One answer for one meaning; the [contract](../../../architecture/data-api.md) records both | None for the customer: the app renews a session only for another code | Low | Leave; or align | Leave; a shared reader in the app | S | No | Linking |
| C4-F04 | No own words for six answers about methods and numbers (last method, number used to sign in, other account, old proof, wrong number, already verified) | A sentence that says what to do | *Something went wrong* when removing the last method | Medium, once linking exists | — | Add in both languages | S | With D07 | Linking |
| C4-F05 | *1 open reports, 0 outage claims* | Plural forms, as the wallet has | Reads as a fault | Low | — | Plural forms; leave out zeros | S | No | Deletion pages |
| C4-F06 | Astra 077 draws the code as one field | Revision 02: six boxes | — | None | — | Reuse the code field of C3 | S | No, revision 02 is accepted | Deletion pages |
| C4-F07 | Notices have no *read* mark anywhere, app or server | OD-08 needs a mark for **new** notices on Home | The mark cannot be built from what exists | Blocks a part of C8, not C4 | — | Plan it in C8 | M | In C8 | C8 |
| C4-F08 | The header link switches the language on every signed-in page | Decision 65A: it goes when Profile holds the language | — | Low | — | Remove it for customers in C4; staff have no Profile and keep it until stage D | S | No, already decided | Profile |
| C4-F09 | `CustomerHome.tsx` holds four unrelated pages; `customer-flow.ts` has 1,397 lines | One reason to change per file | — | Slower and riskier changes | — | [Structure](technical-readiness.md#4-proposed-structure) | S | No | First step |
| C4-F10 | Pages of Account use sizes and colours written in the file | The shared parts of stage A | Titles and cards differ from the wallet | Visual only | — | Shared parts | S | No | Every page |
| C4-F11 | A lost answer repeated **after** the ten minutes is refused for lack of a recent sign-in, although the request is already recorded. Read in the code, not observed | The recorded request is shown, whatever the age of the sign-in | The customer signs in again for a request that exists | Low: nothing is recorded twice | The app reads the status after such a refusal; or the server answers a known key first | The app reads the status and shows the receipt | S | No | Deletion pages |
| C4-F12 | The daily limit is told in seconds: *Try again in 37874 seconds* ([picture](evidence/android/deletion-limited-411-en.png)) | A time a person can read | Reached only after ten tries in a day | Low | Hours and minutes; or *Try again tomorrow* | Hours and minutes, also for other long waits | S | No | Deletion pages |
