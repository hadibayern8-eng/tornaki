# What Home may say, and from which record

Every fact drawn on Astra's Home, with where it comes from today. Back to the [record](README.md).

**Rule:** Home repeats what the server recorded. It adds nothing up across cards, estimates nothing, and leaves out what it does not know. Stamps, visits, points and currencies are never added to each other.

## 1. The drawn facts

| Fact | Source today | Result |
|---|---|---|
| Name in the greeting | Name of the signed-in session; may be empty | Use; without a name only the greeting |
| *7 of 10 stamps*, the stamps | `GET /v1/me/wallet`: balance, target, kind of card | Use; the same component as the wallet |
| *3 left for a free coffee* | Target minus balance of this one card; name of the reward | Use; a subtraction, not an estimate |
| *Ends 31 Dec · 22:00 Beirut* | End and time zone of the program | Use, in the program's zone |
| Brand, name of the card, symbol | The same answer | Use |
| Which card is *next* | **No rule exists** | [C8-D02](owner-decisions.md#c8-d02) |
| *Free bookmark · Ready for pickup* | Rewards in the same answer, with state and deadline | Use; paused or questioned rewards are never called ready |
| *Pickup ends today* | Deadline and zone of the reward | Use the date and time. *Today* only as a day in that zone |
| *Last updated at 10:15* | Time of the server in the last answer | Use; gone after a restart ([C8-D10](owner-decisions.md#c8-d10)) |
| Shop, for example *Gemmayzeh* | Not in the answer. A card can be valid at several shops | Leave out; the shops are on the page of the card |
| Photograph | None licensed (OD-07) | Leave out; the approved symbol |
| *Earning paused* | Only `GET /v1/me/programs/{id}` | Ask for the one card shown ([readiness](readiness.md#2-loading)) |
| *One pending claim*, *Payment pending*, *No eligible card* | The browser that scanned the purchase. The app has no list of claims | Leave out ([C8-D05](owner-decisions.md#c8-d05)) |
| *Three stamps added* | `GET /v1/me/history`, one more request | Leave out at first (C8-D05) |
| *One card ended* | `GET /v1/me/wallet?view=past`; nothing says whether the customer has seen it | Leave out; *Past programs* in the wallet (C8-D05) |
| *Explore Gemmayzeh*, nearby offers | Discover, checkpoint 4 | Deferred |
| Something new among the notices | **Nothing is stored** | [Readiness](readiness.md#1-the-mark-for-new-notices) |

## 2. The order of the wallet matters

The wallet answers 20 cards at a time, **the newest program first**. That is not the order Home needs.

*Example:* Maya has 24 cards. Her coffee card, 9 of 10 stamps, belongs to the oldest program, and a reward there ends tonight. On the first page neither appears. A Home built from that page would name the wrong *next reward* and stay silent about tonight.

Home must therefore know **all** current cards before it says *next* or counts rewards. The server allows 50 per request, so nearly every customer needs one request; [how](readiness.md#2-loading).

## 3. What must not be claimed

| Never | Because |
|---|---|
| *Your next reward* while cards are still unread, or after a failed read without older data | Another card may be nearer |
| *Nothing new* when the notices could not be read | It is not known |
| A total across cards | Stamps and points are different things |
| *Ready* after the deadline passed while Home was open | The server would refuse the pickup |
| Progress of a purchase just made before the server recorded it | It may not count |
