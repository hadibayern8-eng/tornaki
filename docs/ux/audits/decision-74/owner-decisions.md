# Decisions for the owner before Stage C4.2

Six questions. **A recommendation is not an approval.** The policies C4-D01 to C4-D13 are not reopened. Back to the [record](README.md).

| ID | Question | Recommended | Needed |
|---|---|---|---|
| [C42-D01](#c42-d01) | May the server accept a confirmation that counts only for the deletion request? | Yes | **A · before any work** |
| [C42-D02](#c42-d02) | The app only, or the website too? | The app only | **A · before any work** |
| [C42-D03](#c42-d03) | May a customer confirm with any linked method? | Yes, any | B · before the server part |
| [C42-D04](#c42-d04) | Are the proposed words approved, without a privacy policy? | Yes | B · before the pages |
| [C42-D05](#c42-d05) | Must Google, Apple and Facebook ask the customer again? | Yes | C · before a pilot |
| [C42-D06](#c42-d06) | Who answers a real request during a pilot? | A named person | C · before a pilot |

**D · Before production** nothing new is asked. Already required there: processing and retention of deletion requests, taking a request back (C4-D13), approved terms and privacy policy, account recovery, real providers. See [release readiness](../../../delivery/release-readiness.md).

## A · Before any work

### C42-D01

**May the server accept a confirmation that counts only for the deletion request?**

**Example.** Rana signed in last week. She opens *Delete account*, gets a WhatsApp code, enters it and sends her request. Today she must sign out, sign in and find the page again within ten minutes.

| Option | For | Against |
|---|---|---|
| **A · A confirmation for this one purpose (recommended)** | Rana stays where she is. The code opens nothing else | One small database migration, three new API addresses, a security review |
| B · Renew her whole sign-in | Slightly less work | For ten minutes the same code also allows adding or removing sign-in methods |
| C · Leave it as it is | No work | Most customers meet a dead end |

- **Security:** A gives the least power. **Customer:** A and B feel the same. **Effort:** medium.
- **What a yes means:** the migration `0019` and the API additions of the [architecture](architecture.md) are allowed, and a confirmation of the last ten minutes satisfies the business rule *recently authenticated* (R23) **for the deletion request alone**. The business flow says so in the same change.

### C42-D02

**The app only, or the website too?**

**Example.** Karim uses the website. After ten minutes it also asks him to sign in again, without a button.

| Option | For | Against |
|---|---|---|
| **A · The app only (recommended)** | One reviewable step. The website keeps working unchanged | The website keeps its dead end until its own stage |
| B · Both | The same help everywhere | More pages, another set of designs and tests |

- **Security:** no difference; the server rule is one. **Effort:** B adds a small to medium part. The server part serves both.

## B · Before a specific step

### C42-D03

**May a customer confirm with any linked method, or only with the one used to sign in?** Before the server part.

**Example.** Maya signed in with Google and has also linked her WhatsApp number. Google is not reachable.

| Option | For | Against |
|---|---|---|
| **A · Any method linked to the account (recommended)** | Maya uses WhatsApp. One blocked provider does not stop her | None beyond today: each of these methods can already open the account |
| B · Only the method of this sign-in | One page less | A dead end when that method fails |

- The method used to sign in stands first. A contact number is never offered. **Effort:** small.

### C42-D04

**Are the proposed words approved, and may the pages do without the privacy policy for now?** Before the pages are built.

**Example.** Sami has sent his request. Astra's last page has one button, *View privacy policy*. No approved policy exists, so the button would lead nowhere.

| Option | For | Against |
|---|---|---|
| **A · Astra's layout, the [proposed words](journeys.md#2-words), and *Back to Profile* until a policy is approved (recommended)** | Every button leads somewhere, every sentence is true | Differs from Astra in words and one button |
| B · Wait for the policy | Nothing to change later | C4.2 waits for a legal text |
| C · Build Astra literally | Nearest to the drawing | A dead button, and in Arabic a false statement (C4-D04) |

- **Effort:** small. The policy itself stays required before production.

## C · Not needed until a pilot

### C42-D05

**Must Google, Apple and Facebook ask the customer again when confirming?**

**Example.** Somebody picks up Nour's unlocked phone and presses *Confirm with Google*. Google may say *yes* without asking anything.

| Option | For | Against |
|---|---|---|
| **A · Ask again wherever the provider allows it, and refuse an old confirmation (recommended)** | The confirmation means something | One more step for the customer; must be tried with real providers |
| B · Accept a silent confirmation | Fastest | Proves little more than holding the phone |

- Cannot be observed locally. The server design already refuses an old confirmation. **Effort:** small, inside the work on real providers. Real WhatsApp codes cost money for each message; nothing is spent before the owner approves it.

### C42-D06

**Who answers a real request during a pilot, and until when?**

**Example.** Hala, a real customer of the first shop, sends a request. It is recorded and she gets a notice. Nobody is told to act on it.

| Option | For | Against |
|---|---|---|
| **A · A named person checks the list and answers by hand, within a period the owner sets with legal advice (recommended)** | Honest towards the first customers | Manual work; needs a short written procedure |
| B · Offer the request only once processing is built | No manual work | A pilot without a way to ask for deletion, which the business flow and app stores require |

- **Effort:** small, no code. This does not replace the approved processing and retention rules.

## Conflicts found

| Conflict | How it is resolved |
|---|---|
| R23 speaks of a recent sign-in; C4-D01 of a proof inside the session | C42-D01 |
| Astra's Arabic page says that deletion is being processed | Already decided: C4-D04 |
| Astra's pages point to a policy that does not exist | C42-D04 |

No approved rule has to be withdrawn.
