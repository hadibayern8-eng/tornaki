# Acceptance review · expected design behavior

Use the scenario selector and Journey-map.csv. This is a design walkthrough, with no service-side assertions tested.

|Path|Inspect|Reject if|
|---|---|---|
|A|Three coffees, QR, registration, claim confirming (one request commits purchase, enrollment, progress and ledger), then 7 → 10 (revision 01, F-01)|Progress changes at camera decode, or an ordinary purchase waits for a separate settlement|
|B|USD 9 total, 3 coffees, 0 sandwiches, USD 4.50 eligible café spend. Sample rules give 3 coffee stamps, 1 visit and 4 points.|Quantity or spend spills into another program|
|C|USD 4.99 → 0, 5.00 → 1, 5.01 → 1. One visit per eligible purchase.|Equality fails or a larger total multiplies visits|
|D, AJ, AK|Choose the compatible group or one exclusive result: one option for the sharing set and one per exclusive program (Breakfast and Lunch, revision 01). All sharing applies automatically. All-exclusive permits just one.|Exclusive and shared results coexist|
|E|Edit before scan, invalidate old code and issue a new five-minute window. Resolve concurrent scan before editing.|Old generation remains usable|
|F, AB|Registered ordinary scan frees till. Restore private signup before earlier of first scan + 24 hours or program end.|Install forced or duplicate receipt created|
|G, Z|Verify identity and WhatsApp, branch, staff exclusion, once-per-number, shopper, cashier and shop limits, global and branch stock. Approval holds one slot. Confirm paid settles atomically; Settlement pending appears only after a lost result (revision 01, F-02).|Anonymous inventory hold or premature credit|
|H, X|Only suspendable bills park. Resume by reference. Unapproved attempt closes after ten minutes or earlier offer expiry. Wait or finish without discount where unsupported.|Timer voids approval or awards a purchase|
|I, AF, AH|Submitted paid receipt remains pending until original committed result recovered.|A second independent payment is offered|
|J, J2, AI|Issuer or authorized same-shop manager voids failed unpaid purchase once. A settled winner goes to manager return.|Cashier can undo settlement|
|K|Ordinary POS sale, receipt, signed-in evidence within 48 hours after restoration, manager match and ledger posting once.|Offline QR or retrospective discount|
|L|Customer shows short code, cashier verifies and hands item over, customer scans staff QR, then history updates.|Scan direction reversed or duplicate release|
|M|Five-minute collection token expires. Reissue only within current pickup rights.|Token expiry ends the reward|
|N, N2, AG|Recompute retained units, apply published pause or honor policy. Escalate collected shortfall for review.|Original receipt overwritten|
|O, U|Manager first response within 24 elapsed hours including weekends. Missed response escalates. Unresolved cases may escalate. Retailer lapse transfers ownership to support.|Customer loses the case or a resolution time is guaranteed|
|P|Protected action fails on revocation, remaining assignments survive.|Stale shop data remains actionable|
|Q|Marketing disabled. Earning and pickup still available.|Consent required for service|
|R|Arabic reflow, isolated currency and code runs, exact eligibility and full action labels.|Reading order changes the choice or amount|
|AL|LBP sale at Harbor Pages: LBP 450,000 meets the LBP 450,000 visit minimum exactly; notebook count per program; Stationery points earns 4 points from its own LBP 200,000 eligible spend, not the total; USD Book points not applicable; no conversion (revision 01, F-11 and closure R01-04).|A USD program earns from an LBP amount, a spend program reads the whole total, or an exchange rate appears|
|AM, AN|An authorized colleague at the same shop resumes a parked sale by reference after the server rechecks assignment and checkout capability; a refused or foreign sale shows one generic "Sale unavailable" result that discloses no shop, reference or status; an already settled sale shows its settled state to the authorized colleague (revision 01, closure R01-03).|Cross-shop resume, disclosure of another shop’s sale, or a repeated payment|

## Commercial and history checks

Use versioned terms. Issuing cashier cannot self-claim. Require a receipt for capped offers and other offers worth at least US$25 or the published local equivalent. Distinguish offer value from basket total. Only use transaction-wide facts where declared. Match scope and reuse key. Keep each item's count and each target's eligible spend separate. The first successful claim joins eligible credited programs. An active extension requires paid coverage, keeps identity and existing progress, shows both dates and never reopens ended earning. Preserve the one-reward limit. Completed badges and incomplete balances stay in history. Ordinary collection closes at program end. An upheld timely refusal or a reward earned by late outage posting after expiry grants an individual seven-calendar-day pickup window from its notification. No new earning window follows.

## Messaging boundary

Consent off initially. Respect channel, program and brand mute, eligibility, shop opening hours, active coverage and campaign dates. Recheck before sending. Enforce three marketing messages per shopper local day, one per brand and quiet hours 21:00–09:00. Requested receipts and case updates stay transactional. Collection nudges count as marketing. Inactivity resets on qualifying purchase. At launch use foreground discovery and opted-in Platinum brand campaigns.

Background pilot only. Basic members at 50 m every seven days. Growth members up to 300 m every three or seven days. Platinum eligible app users up to 1 km at 24 hours, three or seven days or each qualifying return after at least 30 minutes outside. Fixed intervals apply across participating shops per shopper and program. A ready reward may replace the next nudge with pickup. Never bypass daily caps. Category-specific earning, distinct days, advanced reward choices, wheels, passports and referrals remain outside this release plan.
