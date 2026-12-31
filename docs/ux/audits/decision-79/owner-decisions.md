# Decisions for the owner before and after Stage C5

Questions as they were put; **answered since by [decision 80](../decision-80/README.md#2-the-decisions-for-c5)**, D09 and D10 by keeping them for later. Back to the [record](README.md). Decisions made earlier are not asked again: consent per brand (R29), two channels (R30), when consent is asked elsewhere (R31, R32).

| | Question in short | Recommended | Needed |
|---|---|---|---|
| [C5-D01](#c5-d01) | Save at once, or with a button? | At once | **Before C5** |
| [C5-D02](#c5-d02) | One long page, or a page for each brand? | A list, and a page for each brand | **Before C5** |
| [C5-D03](#c5-d03) | Which controls on a brand's page? | One switch for offers, and mutes set apart | **Before C5** |
| [C5-D04](#c5-d04) | Where does the consent text stand? | On the brand's page, above the switch | **Before C5** |
| [C5-D05](#c5-d05) | What is the page called? | *Messages from shops* | **Before C5** |
| [C5-D06](#c5-d06) | A page of its own for *Marketing is off*? | No, a sentence | Before that step |
| [C5-D07](#c5-d07) | Build the page about phone notifications now? | Yes, with honest text | Before that step |
| [C5-D08](#c5-d08) | Remind of an unconfirmed change outside the page? | Yes, in Profile and before sign-out | Before that step |
| [C5-D09](#c5-d09) | Who approves the consent text and the Arabic? | A lawyer and a reader | Before the pilot |
| [C5-D10](#c5-d10) | Must the app remember an unconfirmed withdrawal already in the pilot? | Yes | Before the pilot |

**Five answers are needed before C5: D01 to D05.** *As recommended* is enough.

## A. Before C5 is authorized

### C5-D01

**Is a choice saved at once, or only when the customer presses *Save preferences*?**

| | Advantages | Disadvantages |
|---|---|---|
| **At once** (today) | Stopping messages works with one press. Nothing is lost on leaving. The protection against double sending stays | Differs from Astra: no button |
| A button, as Astra drew | Several choices together | Who forgets the button still gets messages. Several changes can succeed in part. New protection has to be built |

*Example:* Rana turns off three shops and closes the app. At once: all three are off. With a button: none is.

**Recommended: at once.** Withdrawing must be easy, and it is what works today. Technically: nothing to build, against a new way of saving.

### C5-D02

**One long page, or a list of shops with a page for each?**

| | Advantages | Disadvantages |
|---|---|---|
| **A list, and a page for each brand** | Every shop and its state at a glance. The text and the result are where the choice is made. Close to Astra's two pages | One more press for each change |
| Everything on one page (today) | No second page | Long: on a small phone the first shop is several screens down |
| One set of switches for all shops, as Astra's first page | Shortest | There is no consent for all shops (R29). It would need a new rule |

*Example:* Karim is a member of twelve shops and wants to stop one. In the list he sees which are on, opens that one and turns it off.

**Recommended: the list and a page for each brand.** The app has all the data for it.

### C5-D03

**Which controls does a brand's page have?** Astra draws three switches (*Brand offers*, *Coffee card reminders*, *Marketing push alerts*) and a button *Mute marketing*.

| | Advantages | Disadvantages |
|---|---|---|
| **One switch *Offers and reminders*; below it, apart, *Pause this shop* and a pause for each program** | Says exactly what is stored. Pausing and withdrawing have two names | Fewer switches than drawn |
| The three switches as drawn | Looks like Astra | Two of them have nothing behind them: consent covers offers and reminders and both channels together (R14, R30) |
| Only the switch, no mute | Simplest | Takes away something approved (61) |

*Example:* Maya wants offers from the bakery, but nothing about its coffee card. She leaves the switch on and pauses the coffee card. Her stamps stay.

**Recommended: the first.** No new rule. The words *Pause* or *Mute* are the owner's choice; today it is *Mute*.

### C5-D04

**Where does the customer read what turning on means?**

| | Advantages | Disadvantages |
|---|---|---|
| **On the brand's page, above the switch** | Always there when the choice is made. No extra press | A few lines more on the page |
| A question after the press | Shorter page | One more step |
| Once at the top of the list (today) | Shown once | Can be out of view, or gone: C5-F01 |

*Example:* Rana opens Cedar Cup, reads two lines and turns the switch. If the lines cannot be loaded, the switch is locked and says why.

**Recommended: the first.** Turning off never needs the text.

### C5-D05

**Is the page called *Messages from shops* or *Marketing preferences*?** Today the row in Profile has the first name and the page the second.

| | Advantages | Disadvantages |
|---|---|---|
| ***Messages from shops*** | One name; Astra's; plain words | The website says *Marketing preferences* until it is changed |
| *Marketing preferences* | As the website | Against Astra; the row in Profile would change |

**Recommended: *Messages from shops*, in the app.** Shorter first sentences on the pages come with it; every new text is submitted for approval in both languages, as in C4.

## B. Before a part of C5

### C5-D06

**Does *Marketing is off* get a page of its own, as Astra drew?** *Example:* Karim turns off a shop. Either a new page appears with a button to the wallet, or the switch goes to *Off* with the sentence *You still earn and collect as before*.

**Recommended: the sentence.** He stays where he was and can go on with the next shop. A page of its own would interrupt after every change. Its content is kept. Technically both are small.

### C5-D07

**Is the page about the phone's notifications built now?** This version of the app cannot receive notifications nor ask for permission.

| | Advantages | Disadvantages |
|---|---|---|
| **Now, with today's honest sentence and the way to the settings** | The structure is right; later only the state changes | *Allowed* and *blocked* cannot be seen until there is an installed build |
| Later, with real notifications | Seen once, whole | The card stays on the first page and pushes the shops down |

**Recommended: now.** Astra's sentence *Allow device alerts for updates you request* waits until it is true.

### C5-D08

**Does the app remind of a change it could not confirm, outside the page?** *Example:* Rana turns off a shop in the metro, no answer comes, she goes to Profile and signs out. Today nothing tells her that it is open.

**Recommended: yes, small:** a line on the row in Profile, and a sentence in *Sign out?*. The change itself stays as it is. Without it C5 is still complete.

## C. Before a pilot with a retailer

### C5-D09

**Who approves the consent text, and who reads the Arabic?** The text today is a draft, and the server refuses it for real customers (P06-D19). *Example:* without approval nobody in the pilot can turn on offers; everything else works.

**Recommended:** a lawyer for the consent text in both languages, a native reader for all Arabic texts. Free of charge for the development of C5; the review itself may cost something and would be a separate decision.

### C5-D10

**Must the app remember an unconfirmed change after it was closed, already in the pilot?** Decided: before production (62, D10). *Example:* Karim withdraws, the answer is lost, he closes the app. He believes it is off. Usually it is; if the request never arrived, he still gets offers.

| | Advantages | Disadvantages |
|---|---|---|
| **Before a pilot in which marketing is really sent** | No customer is left in a wrong belief | A separate piece of work: protected storage, bound to the customer |
| Before production, as decided | Pilot sooner | The risk stands during the pilot |
| In C5 | Done at once | Makes C5 larger, touches sign-out and account change |

**Recommended: the first, as an assignment of its own.** A pilot without marketing messages does not need it.

## D. Before production

No new question. What stands: approved wording, durable recovery, real notifications on installed builds, all in [release readiness](../../../delivery/release-readiness.md#phase-06-production-requirements-owner-decision-59).

## E. Can wait

| | Until |
|---|---|
| Pictures of the shops in the list | OD-07 is taken up |
| The same names and layout on the website | After C5 |
| The date since when a shop's offers are on. The server sends it; the website shows it, the app does not | Any time |
