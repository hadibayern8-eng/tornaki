# Decisions for the owner before Stage C4.3

**Answered by [decision 77](../decision-77/README.md):** D01 A, D02 A, D03 A, D04 stricter than A (the server refuses too), D05 later and before a pilot, D06 A for now.

Six questions. **A recommendation is not an approval.** Already decided and not asked again: a method of another account is refused and accounts are never joined (C4-D07); a warning, and at least one method stays (C4-D08); adding WhatsApp waits for recovery (C4-D09); *sign out everywhere* waits (C4-D10). Back to the [record](README.md).

| ID | Question | Recommended | Needed |
|---|---|---|---|
| [C43-D01](#c43-d01) | May a short confirmation count for one change of sign-in methods? | Yes | **Before any work** |
| [C43-D02](#c43-d02) | May a customer remove WhatsApp? | Not yet | **Before any work** |
| [C43-D03](#c43-d03) | May the page say which method is in use now? | Yes | **Before any work** |
| [C43-D04](#c43-d04) | May a customer add a second Google account? | Not in the app for now | **Before any work** |
| [C43-D05](#c43-d05) | Is the customer told when a method is added or removed? | Yes, by a notice in the app | Before a pilot |
| [C43-D06](#c43-d06) | What happens when somebody signs in with a removed method? | As today, with a clear warning first | Words with the pages; the rule before a pilot |

## Before any work

### C43-D01

**May a short confirmation count for one change of sign-in methods?**

**Example.** Rana signed in last week with Google. She wants to add Apple. The server wants a sign-in of the last ten minutes, so today she could not.

| Option | For | Against |
|---|---|---|
| **A · Confirm once for this one change (recommended)** | Rana stays signed in. The confirmation opens nothing else, not even the deletion request | A small database migration, four API addresses, a security review |
| B · Sign out and in again | No work on the server | Rana loses her place. With the wrong Google account she lands in a new, empty account |
| C · Renew her whole sign-in | Less work | For ten minutes everything sensitive is open, which decision 75 refused |

**What a yes allows:** migration `0020` and the API additions in the [readiness report](readiness.md#5-ways-to-confirm-identity). A sign-in of the last ten minutes still suffices, as for deletion.

### C43-D02

**May a customer remove WhatsApp as a sign-in method?**

**Example.** Karim signs in with WhatsApp and Google, and removes WhatsApp. His number stays on the account for contact. If he later signs in with WhatsApp he is refused: *This number is already verified on another account.* It is his own account. He cannot add WhatsApp again, because adding it is deferred (C4-D09).

| Option | For | Against |
|---|---|---|
| **A · Not until WhatsApp can be added again (recommended)** | Nobody loses a way in that cannot be restored | Karim must wait. His page says why there is no button |
| B · Allow it, with a strong warning | Complete from the start | A step without return, and a misleading refusal to correct first |

### C43-D03

**May the page say which method is in use now?**

**Example.** Maya has Google and Apple. She removes Google and is signed out, because she had signed in with Google. The warning should have said so.

| Option | For | Against |
|---|---|---|
| **A · Yes: *In use now* on that method, and an exact warning (recommended)** | Maya knows before she presses | One new field in the answer of the API; Astra does not draw the mark |
| B · A general warning: *you may be signed out* | No new field | Unclear at the moment that matters |
| C · The method in use cannot be removed | Nobody signs themselves out | Stricter than C4-D08; Maya must sign in with Apple first |

### C43-D04

**May a customer add a second account of the same provider?**

**Example.** Sami has a private and a work Google account. The server accepts both. The page would show two rows *Google* with only a date to tell them apart, because Tornaki keeps no e-mail address.

| Option | For | Against |
|---|---|---|
| **A · The app offers only providers not linked yet (recommended)** | Every row is clear | Sami must remove one Google account to use the other |
| B · Allow several | More freedom | Somebody may remove the wrong one. A clear name would mean storing more personal data |

The server keeps accepting it, and accounts that already have two are shown correctly.

## Before a pilot

### C43-D05

**Is the customer told when a method is added or removed?**

**Example.** Somebody uses Nour's unlocked phone within ten minutes of her signing in, adds their own Google account and removes hers. Nour is not told.

| Option | For | Against |
|---|---|---|
| **A · A notice in the app for every change (recommended)** | Nour can see it wherever she is still signed in | Helps little once she is locked out; a new kind of notice in the database |
| B · A, and a message by WhatsApp | Reaches her outside the app | Real messages cost money; needs approval of the expense |
| C · A waiting period before a removal counts | Time to object | More rules, and a removal that does not work at once |

A is enough for a pilot. B and C belong with account recovery, which does not exist yet.

### C43-D06

**What happens when somebody signs in with a method they removed?**

**Example.** Hala removed Facebook in spring. In autumn she presses *Continue with Facebook*. Facebook is no longer linked to anything, so a **new, empty account** opens. Her cards seem lost. That Facebook account now belongs to the new account and cannot be added to the old one, because accounts are never joined.

| Option | For | Against |
|---|---|---|
| **A · As today, and the question before removing says so (recommended for development)** | No new rule; a freed method is really free | Hala may have forgotten the warning |
| B · Refuse, and say that the method was removed | Hala finds her account | Keeps a link to a removed method; needs rules on how long, and privacy advice |
| C · Ask before any new account is opened | Also helps everybody who picks the wrong button | Changes the ordinary sign-in, which is outside C4.3 |

Look at it again before a pilot, when real customers can show how often it happens.

## Not a question

- **Only methods that Tornaki really offers count as usable.** C4-D08 says *usable*; today every linked method counts. This becomes a [requirement before a pilot](readiness.md#7-real-providers).
- **Astra's words about two accounts** contradict C4-D07 and are replaced. The [proposed words](readiness.md#proposed-words) are approved or changed together with the pages.
