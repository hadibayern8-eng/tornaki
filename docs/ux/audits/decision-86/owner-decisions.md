# Decisions for the owner: Stage C8

Eleven. Ten before the work begins, one before a pilot. Back to the [record](README.md).

**Already decided, not asked again:** Home before checkpoint 4, from existing data (OD-01) · notices from Profile, a mark on Home that screen readers announce (OD-08) · the account remembers, a failed read clears nothing, equal times and several phones are right (C7-D08) · no photograph without a licence (OD-07) · the bar shows only what works (65) · no camera in the app for now (41, 51).

| | Question | Recommendation | Cost |
|---|---|---|---|
| [D01](#c8-d01) | One Home that adapts, or 17 pages? | One | Less work |
| [D02](#c8-d02) | Which card is *Your next reward*? | The one nearest to its own target | None |
| [D03](#c8-d03) | Where do ready rewards stand? | First on Home, and still in the wallet | None |
| [D04](#c8-d04) | What replaces *Scan purchase* and *Discover*? | A sentence for new customers, no button | None |
| [D05](#c8-d05) | Leave out five drawn states? | Yes, for now | Less work |
| [D06](#c8-d06) | What does the mark look like? | A dot on a bell beside the clock | None |
| [D07](#c8-d07) | What clears it? | Opening the list, once it is shown | None |
| [D08](#c8-d08) | May the database and the server be extended for it? | Yes | One migration, one address |
| [D09](#c8-d09) | When does *Notices* leave the bar? | As the last step of C8 | None |
| [D10](#c8-d10) | Keep Home on the phone after a restart? | No | None |
| [D11](#c8-d11) | What must be seen before a pilot? | The list below | Time |

## A. Before C8

### C8-D01

**Is Home one page that adapts, or 17 pages?** Astra draws each situation as a page of its own, with a Back arrow. *Example:* Maya has a reward ready **and** a card with 9 of 10 stamps **and** no connection. That is three of the drawn pages at once.

- **One page (recommended):** greeting; what needs attention; the next reward; the way to the wallet. Red only for real failures, as decided in C2, C5, C6 and C7.
- **17 pages:** closer to the drawing, and it cannot show two situations together.

### C8-D02

**Which card stands under *Your next reward*?** *Example:* Maya has 7 of 10 stamps at Cedar Cup, 450 of 500 points at Harbor Pages, and 1 of 2 visits at a barber.

| | Shows | |
|---|---|---|
| **Nearest to its own target (recommended)** | Harbor Pages, 90% | Compares shares, never stamps with points. Equal shares: the card that ends first |
| Fewest missing | The barber, 1 visit | Compares visits with points, which says nothing |
| Ends first | Whatever ends first | May show a card with no progress |
| Used last | The last shop | Needs more from the server |

A card that is complete, ended, or earned already is never *next*.

### C8-D03

**Where do ready rewards stand?** C2-D02 kept them in the wallet *until Home exists*. *Example:* Omar has five rewards ready; one ends today.

- **Home shows up to three, the wallet keeps all (recommended).** Order: first a question to the customer, then ready rewards, the earliest deadline first, then paused ones. *All in your wallet* follows when there are more.
- Home shows them all and the wallet none: closer to Astra; Home becomes long, and the wallet incomplete.

### C8-D04

**What stands where Astra has *Scan purchase* and *Discover*?** Neither exists in the app. *Example:* Rana has just signed in and has no card.

- **A sentence, no button (recommended):** *Scan the QR code at the till with your phone's camera to collect your first stamp.* Only on the empty Home. The wording comes with the pictures, for every kind of card.
- A button that opens a page of instructions: one page more.
- A camera in the app: a package, a permission and its own stage; decided against for now.

### C8-D05

**May five drawn states be left out for now?**

| State | Why |
|---|---|
| *One pending claim*, *Payment pending*, *No eligible card* | Only the browser that scanned knows. The app would need a new list on the server |
| *Three stamps added* | Possible, for one more request at every start. History is one touch away |
| *One card ended* | The app cannot know whether the customer has seen it. It stands under *Past programs* |

**Recommended: yes.** *Example of the price:* Nour scans on the website, closes it before signing in there, and Home does not remind her. The alternative is an extension of the server of its own, after C8.

### C8-D06

**What does the mark look like, and where is it?** Astra drew none. *Example:* *Your reward is ready* arrived for Lina overnight.

- **A bell beside the clock, with a dot (recommended).** It opens the notices; Back returns to Home. A screen reader says *Notices, new*.
- A dot on *Profile* in the bar: no new symbol, but one more step and easily misunderstood.
- A number instead of the dot: says more, looks like a debt to clear. The technique would allow it later.

### C8-D07

**What clears the mark?** *Example:* Lina has 30 new notices. The page shows 20.

- **The list was opened and shown: all 30 count as seen (recommended).** This is what you approved, *when the notices were last opened*.
- Only what was scrolled past: more exact, more work, and the dot stays for weeks.

After the update, every customer with older notices sees the dot once. That is recommended as well: it may be a pickup not yet noticed.

### C8-D08

**May C8 extend the database and the server?** One small table with two numbers for each account, two more fields in the answer of the notices, one address that says *seen*. You approved *one date for each customer*. The assessment found that a date can, rarely, **miss** a notice ([why](readiness.md#what-makes-it-difficult)).

- **Two numbers instead of a date (recommended):** the same size, no gap.
- A date: a little simpler; a notice could stay unmarked.

Without this permission Home can be built, without a mark, and *Notices* stays in the bar.

### C8-D09

**When does *Notices* leave the bar?** OD-08 says: after both ways are implemented **and verified**.

- **As the last step of C8 (recommended),** once the mark and the way through Profile were seen on the emulator. You see the result before you accept the stage.
- After your acceptance, as a change of its own: safer by one step, and the navigation is tested twice.

### C8-D10

**Does the phone keep Home after the app was closed?** *Example:* Maya opens the app in a garage without a connection.

- **No (recommended):** Home says that there is no connection and offers *Try again*. While the app runs, the last state stays visible with its time.
- Yes: cards and rewards are stored on the phone. Somebody else with the phone could read them; storage, deletion at sign-out and age need rules. Astra draws it (*Last saved progress*).

## B. Before a pilot

### C8-D11

**What must be seen before real customers use Home?** Recommended, added to the existing requirements: the Arabic read by a native reader; TalkBack and VoiceOver; two real phones of one customer, with the mark; an iPhone; and whether reading notices **on the website** also clears the mark. Recommended for the last: yes, when the website is next changed.
