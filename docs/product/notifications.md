# Messaging, location and consent

> **Authority.** This is an implementation contract derived from the [business flow](business-flow.md). Where the two differ, the business flow governs business behavior.

Default brand marketing consent off. Persist wording/version, brand, channel, timestamp and withdrawal. Distinguish identity verification, transactional receipts and marketing. Marketing consent is required for every nontransactional reminder: promotional and campaign messages, inactivity, progress-based and near-completion reminders, nearby shop and program reminders, and unsolicited pickup or collection nudges. Authentication and verification, factual receipts, factual reward-earned confirmations, requested pickup confirmations and complaint responses are separate and carry no promotional content (business-flow revision R14, owner decision 23). Marketing off never removes earned rights or transaction information; OS notification permission still governs push. Before dispatch recheck consent, member eligibility, shop opening hours, plan paid state, schedule, local quiet hours and prior deliveries. Lock a delivery reservation with a unique campaign/customer/window key before queuing. Reconcile uncertain delivery without uncontrolled retries: an uncertain marketing notification is never sent again, and a later answer for the same provider call only corrects the record ([0022, section 7.8](../decisions/0022-discovery-campaigns-and-reporting.md#78-provider-calls-late-answers-and-reconciliation-p06-01)).

Basic nearby pilot: members only, 50 m, 7 days. Growth: members, up to 300 m, 3 or 7 days. Platinum: eligible app users, up to 1 km, 24 hours/3 days/7 days/every qualifying visit. Return visit requires 30 minutes outside. Fixed intervals use a customer/program timer across participating branches. A visit is an eligibility event; daily and brand limits still apply. At launch Platinum campaign pushes target opted-in brand followers; other eligible shoppers can discover offers in foreground. Gate background behavior on market, tier, retailer, user permission and verified field performance. Feature flags only narrow those gates and are changed only by an authorized platform administrator (revision R26; [0022, section 3.4](../decisions/0022-discovery-campaigns-and-reporting.md#34-feature-flags-and-their-administration-p06-05)).

Cap marketing at three per shopper local day and one per brand. Prioritize existing memberships, rotate underexposed brands, group simultaneous events and respect 9 pm–9 am quiet hours. Collection nudges are marketing; requested pickup confirmations are transactional (R14). Inactivity timer resets on purchase at any participating shop; schedule only inside the live program. Inactivity reminders: Basic after 30 days while the program is still active; Growth and Platinum choose the interval per program (business flow, *Recommended plan features*; the allowed choices are owner decision P06-D08). Sending hours: Basic during shop opening hours; Growth chooses days and hours within opening hours; Platinum also schedules one-time offer campaigns (precedence with quiet hours: owner decision P06-D09). Stop pending pushes after mute, freeze or expiry. Store minimal proximity events; refresh the device shortlist and avoid continuous location uploads.

Measure sent, provider accepted, failed, opened where available, and verified redemption separately. Do not infer incremental sales from redemption alone. Field-test adjacent mall stands on locked iOS/Android devices. Record missed, late and wrong-shop events; do not turn pilot settings on globally after a simulator pass.

## Eligibility matrix (decision 57)

Recorded under owner decision 57 (P06-R01) from the active rules: R14, and the launch answer *Who gets a Platinum campaign?* ("send campaign pushes to customers who explicitly opted into marketing from that brand. Eligible non-members can discover the offer in the foreground"). Each row still needs the plan feature, account, subscription, OS permission and geographic conditions. The architecture that enforces it is [0022](../decisions/0022-discovery-campaigns-and-reporting.md#5-consent-eligibility-and-enforcement-p06-r01).

| Customer for a brand | Foreground discovery | Promotional and reminder notifications |
|---|---|---|
| Member, with that brand's marketing consent | Permitted | Eligible |
| Member, without it | Permitted | Prohibited |
| Non-member, with explicit consent for that brand | Permitted | Eligible where the approved audience includes non-members (Platinum) |
| Non-member, without it | Permitted | Prohibited |

- **Two questions, both required.** *Audience eligibility* is whom a plan may address: Platinum may address eligible non-members. *Permission to send* is the brand consent R14 requires. A marketing message goes only to someone who passes both. This removes the apparent conflict C2 in the [readiness review](../delivery/phase-06-readiness.md#7-business-rule-conflicts-and-gaps). **P06-D05 is answered by owner decision 61 (D7, revision R29):** explicitly opting into a brand's marketing is following that brand; there is no separate follow state, and a customer may opt in without membership or a purchase. How a campaign's eligible non-member audience is bounded beyond consent stays with the plan rules and checkpoint 7.
- **Nothing implies consent.** Consent is never granted by installing the app, opening a brand page, joining or earning in a program, scanning a QR code, collecting a reward, granting notification or location permission, or a retailer's plan change. It is one explicit customer action per brand, off by default. A missing record means no consent.
- **Separate controls, checked separately.** These are all distinct, and each is enforced on its own:
  - marketing consent;
  - brand mute and program mute;
  - the device's notification permission and location permission;
  - account eligibility (active, not synthetic, device still signed in);
  - campaign eligibility;
  - subscription entitlement (freeze and expiry block marketing);
  - geographic eligibility (market and pilot flags).

  Transactional notices never pass through marketing consent, caps or quiet hours, and never carry promotion.
- **Withdrawal and mutes.** Both are immediate: no marketing send starts after they commit. Neither ever affects earned rights, wallet access, purchase history, collection, complaints or transactional notices. A notification already handed to the notification service cannot be recalled.
- **The consent record.** Each grant and withdrawal records the brand, the wording version and its language, where it was captured (app or web, which screen), the marketing channels it covers, the server time and the operation. Withdrawal history is kept. Final wording waits for legal review (P06-D19); only a synthetic wording is used locally. Retention waits for P06-D18. **P06-D15 is answered by owner decision 61 (D9, revision R30):** the marketing channels are push notifications and the in-app updates list only; email, WhatsApp and SMS marketing are not authorized, and a later channel would need new consent and its own decision. Transactional communications stay separate (D10).
- **Asking after enrollment (revisions R31 and R32, owner decisions 62A and 63).** The claim result of a first enrollment in a brand may ask, once per brand, with an unticked opt-in after the purchase is confirmed. **Not implemented:** scheduled with the brand page for checkpoint 4 ([0022, section 26.3](../decisions/0022-discovery-campaigns-and-reporting.md#263-the-moment-after-enrollment-d8-d9)).

## Delivery accounting (decision 58)

Approved by owner decision 58 (D4, D5) for the daily allowance and reminder timers. The mechanics are in [0022, section 7.4](../decisions/0022-discovery-campaigns-and-reporting.md#74-exposure-accounting) and [section 7.7](../decisions/0022-discovery-campaigns-and-reporting.md#77-reminder-timers).

| What happened to a marketing notification | Daily and brand allowance | Reminder timer |
|---|---|---|
| Accepted by the notification service on some device | Used | Advanced |
| Uncertain: it may have been shown | Used (conservative); never sent again | Advanced (conservative) |
| Definitively failed on every device that was tried | Given back | Restored |
| Suppressed before dispatch (consent, mute, cap, freeze…) | Never used | Never advanced |
| Withheld before any device could receive it | Given back | Restored |
| Accepted on one device, failed on another | Used once, never per device | Advanced once |
| Failed on some devices, uncertain on others | Kept until definitive evidence; given back only if every uncertain device is later shown to have failed | Kept, restored with it |

- A failed or withheld notification never becomes the starting point of a timer, and giving back an allowance or restoring a timer never overrides a newer notification, purchase, completed reward or timer. An allowance given back belongs only to the day it was taken from.
- **Travel and changes of zone.** The shopper's local day stays the accounting day. A change of zone, device or reported zone takes effect only at the next exposure day, and no exposure day is shorter than 23 hours: the shortest daylight-saving day. Travel therefore never opens a short extra allowance ([0022, section 8.4](../decisions/0022-discovery-campaigns-and-reporting.md#84-exposure-day-transitions-p06-04)). A notification can be sent only within the exposure day it was counted in. Which zone is the shopper's is answered by owner decision 59 (below).
- How grouped alerts use brand slots, and the reserved third slot, stay owner decision P06-D07.

## Time zones and several devices (decision 59)

Approved by owner decision 59 (D2 to D9; business-flow revision R27). Mechanics: [0022, sections 8.2, 8.5 and 8.6](../decisions/0022-discovery-campaigns-and-reporting.md#85-three-coordinated-allowance-checks-p06-tz01-decision-59).

- **The shopper's zone is detected automatically** from the zone configured on the app device (an IANA zone), reported at registration, start-up and return to the foreground; the newest valid report from the shopper's app in the last 30 days decides. A browser never sets it; an invalid or older report changes nothing. No GPS, IP location or outside service is used, and the zone says nothing about where the shopper really is. Manual choice of a home zone is deferred.
- **Server time decides.** A phone's clock never decides an allowance, a deadline or eligibility.
- **Three checks protect the daily limits**, and all must pass before a device receives a marketing notification:
  1. the shopper's accounting day (sticky, at least 23 hours, keeping its zone while open);
  2. the shopper's current local calendar date;
  3. the receiving device's own local calendar date, in its own zone.

  Each counts logical notifications, never device attempts: at most three, and one per brand, in each. A device that already had three that local date, or one from that brand, receives nothing more that date; quiet hours (21:00 to 09:00) are checked on each device in its own zone. Other devices may still receive; with none eligible the notification waits, is suppressed or is withheld under the rules above.
- **Implemented as pure rules** (phase 06 checkpoint 2); **device reports implemented** in checkpoint 3 (the app reports its zone at start-up, sign-in and foreground resume; the server validates it, stamps its own time, ignores stale registrations and updates the customer zone by the rule above). The sending engine applies the checks in checkpoint 5; until then no marketing notification is sent at all.

## Consent, preferences and devices (decision 61)

Implemented in phase 06 checkpoint 3 (owner decision 61; revisions R29 and R30). Mechanics: [0022, section 24](../decisions/0022-discovery-campaigns-and-reporting.md#24-decision-61-checkpoint-3-consent-preferences-and-devices).

| Control | Who changes it | What it does | What it never does |
|---|---|---|---|
| Brand marketing consent | The customer only, explicitly, per brand (Account · Preferences on the web, Profile · Preferences in the app). Turning it off always works, also when the brand has closed or no wording is available (owner decision 62) | Records one consent event (wording, its language, web or app, screen, the two approved channels, server time, operation) and the current state | Granted by anything else; changed by a mute; bundled into sign-in, purchase, enrollment, collection or terms |
| Brand mute | The customer, also for a closed brand they already know | Suppresses that brand's marketing while consent stays as it is | Creates or removes consent |
| Program mute | The customer | Suppresses marketing about that one program | Affects the brand's other programs or its consent |
| Device notification permission | The device's operating system | Shown on the device; a binding without a granted (or unknown, with a token) permission never receives push | Grants marketing consent. In this Expo Go build the app cannot read or request it and reports unavailable honestly |
| Device binding | The app's own registration from the customer's session; sign-out | One installation per account and session; a new account, a new session or a moved token detaches the earlier binding. Its push token follows the latest sign-in that held it (owner decision 62A) | Moves to another account; outlives its session for delivery; goes back to an earlier sign-in |
| Transactional messages | Unchanged phase 01 to 05 paths | Verification, security and operational messages continue | Pass through marketing consent, mutes or caps |
