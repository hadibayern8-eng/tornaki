# Decisions for the owner: Stage C7

**All ten are answered by [decision 84](../decision-84/README.md#1-what-the-owner-decided).**

Only what is still open. Already settled and not asked again: notices do not depend on consent ([rules](../../../product/notifications.md)); reports are text only, with one open report for each reward; 24 hours, escalation and seven days (R23); notices from Profile and a mark on Home (OD-08); no red box for what is not an error. Back to the [record](README.md).

| Group | Decisions |
|---|---|
| [A. Before C7.1, notices](#a-before-c71-notices) | C7-D01, D02, D03, D07, D08 |
| [B. Before C7.2, reports](#b-before-c72-reports) | C7-D04, D05; D06 may come with the pictures |
| [C. Before a pilot](#c-before-a-pilot) | C7-D09, D10 |
| [D. Before production](#d-before-production) | None new |

## A. Before C7.1, notices

### C7-D01

**Does every notice open what it is about?** *Example:* Maya reads *A cashier reported handing you a reward. Please confirm whether you received it.* She taps it, and nothing happens.

| | Advantages | Disadvantages |
|---|---|---|
| **Every notice opens its record** | One simple rule; questions can be answered | More ways to test |
| Only rewards and changes | Less work | Reports and deletion still lead nowhere |

**Recommended: the first.** It uses pages that exist. Extends your decision C2-D06, which allowed three kinds.

### C7-D02

**What do the notices say?** *Example:* A manager corrects Nour's purchase, and she reads of a *return*.

| Today | Proposed | بالعربية |
|---|---|---|
| A return was recorded on one of your purchases. | *Part of your purchase at Cedar Cup was returned.* | أُرجع جزء من عملية شرائك في Cedar Cup. |
| The same, whole purchase | *Your purchase at Cedar Cup was returned.* | أُرجعت عملية شرائك في Cedar Cup. |
| The same, correction | *Your purchase at Cedar Cup was corrected.* | صُحّحت عملية شرائك في Cedar Cup. |
| The same, corrected return | *A return at Cedar Cup was corrected.* | صُحّح إرجاع في Cedar Cup. |
| A reward was paused after a return. | *Pickup of a reward is paused.* | عُلّق استلام مكافأة. |
| The shop recorded the outcome of a return review. | *The shop closed a review of your reward.* | أنهى المتجر مراجعة مكافأتك. |
| Your report was rejected. You can still escalate it. | *Your report was rejected. Open it to see the reason.* | رُفض بلاغك. افتحه لمعرفة السبب. |

Below each: the name of the card, or the number of the report.

**Recommended: these sentences,** as a direction. The final texts come to you in both languages with the pictures. The other way, to name the cause of each pause and each rejection in the notice, would need more from the server and say nothing that the opened page does not.

### C7-D03

**May the server's answer for notices be extended, for reading only?** *Example:* Without it the app cannot know that Nour's notice was a correction, nor open it.

| | Advantages | Disadvantages |
|---|---|---|
| **Yes, [three pieces of data](readiness.md#2-the-server)** | The only way to correct F01 and to open a change; old notices become right too; no change of the database | The API must be deployed before the app |
| No | App only | The most serious fault stays; only a vague sentence is possible |

**Recommended: yes.** You allowed such additions in principle (OD-05); each stage still needs your word.

### C7-D07

**Do *How can we help?* and *Contact support* belong to C7?** *Example:* Ziad has a question that is not about a refused reward. Astra draws a page for it, with the answer *Support request saved, REQ-084*.

| | Advantages | Disadvantages |
|---|---|---|
| **Not in C7; a subject of its own before the pilot** | No promise that nobody keeps | Ziad finds no help in the app yet |
| A page with links to history and reports only | Cheap | A page for two ways that exist already |
| Everything as drawn | Complete | New rules, new records on the server, people to answer, perhaps a paid tool |

**Recommended: the first.** The rules name *in-app cases and support email*, but not who answers, how fast, and what is kept. C7 waited for this question since decision 78.

### C7-D08

**How should the app later know that a notice is new?** *Example:* Lina opens the app on Monday. Should Home show a dot for the notice of Sunday, and should it go away on her tablet too?

| | Advantages | Disadvantages |
|---|---|---|
| **The account remembers when the notices were last opened** | Right on every phone; one date for each customer | One small migration and one new address, in C8 |
| The phone remembers | No server | A second or new phone shows everything as new |
| Every notice is marked read on its own | Exact | Most data and most work, for little more |
| No mark | Nothing to build | OD-08 cannot be finished; the place in the bar stays for good |

**Recommended: the first, built in C8 with Home.** In C7 nothing is marked. The answer is wanted now, so that the notices are not built twice.

## B. Before C7.2, reports

### C7-D04

**Does the app ask before a report goes to support?** *Example:* Omar sends a report and taps once more by mistake. *Escalate to Tornaki support* now stands where *Send report* was: the report has left the shop before the shop saw it. This happened in the test.

| | Advantages | Disadvantages |
|---|---|---|
| **Yes, one question, and not directly after sending** | No accident; the shop gets its chance | One tap more |
| Only another place for the button | No tap more | An accident stays possible |
| As today | Shortest | Cannot be undone |

**Recommended: the first.** The right to escalate at any time stays as it is.

### C7-D05

**One page for a report, or several as drawn?** *Example:* Astra shows *Waiting for manager* with a button *View case*, which leads to another page.

| | Advantages | Disadvantages |
|---|---|---|
| **One page: Astra's title, sentence and rows for each state, below them the steps as today** | Everything in one place; the steps are kept | *View case* disappears: a difference to approve |
| Two pages, as drawn | Astra | One tap more to read the shop's answer |
| Today's page, new colors only | Least work | 11 drawn states stay unfinished |

**Recommended: the first.** Notes in neutral colors instead of red, as in C2, C5 and C6.

### C7-D06

**Does the customer enter the time of the refusal?** *Example:* Astra's form has *Local time · Beirut, 13 Dec 2026 16:35*.

| | Advantages | Disadvantages |
|---|---|---|
| **No; the server records when the report was sent, and the customer can write the time in the text** | As in the rules (*text only*); one field fewer | A difference from Astra |
| Yes | The manager finds the shift more easily | A new rule, a migration, and times that are wrong or in the future |

**Recommended: the first.** May be answered with the pictures.

## C. Before a pilot

### C7-D09

**When is the notice about an extended program built?** *Example:* Cedar Cup extends its card by a month. The rules say that participants are told. Today nobody is.

**Recommended: a small assignment of its own before the pilot,** or no extension of programs during the pilot. It is a new kind of notice with a change of the server and the database, and has nothing to do with the redrawing.

### C7-D10

**Who tries these pages with real people?** *Example:* A sentence such as *Your report was rejected* must not sound like an accusation in Arabic.

**Recommended:** a native reader together with the Arabic already waiting; one shop and one member of the team going through a report from sending to the decision on physical phones, over a weekend as well, because the 24 hours run then too. Who answers for support is already listed in [release readiness](../../../delivery/release-readiness.md).

## D. Before production

No new question. Existing ones apply: support staffing and weekends, how long records are kept (D16), and what deletion leaves of them (D15).
