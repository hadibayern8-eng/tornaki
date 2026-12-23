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

- **Two questions, both required.** *Audience eligibility* is whom a plan may address: Platinum may address eligible non-members. *Permission to send* is the brand consent R14 requires. A marketing message goes only to someone who passes both. This removes the apparent conflict C2 in the [readiness review](../delivery/phase-06-readiness.md#7-business-rule-conflicts-and-gaps). Whether "following" a brand is a state of its own, and the exact bounds of an eligible non-member, stay owner decision P06-D05.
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
- **The consent record.** Each grant and withdrawal records the brand, the wording version and its language, where it was captured (app or web, which screen), the marketing channels it covers, the server time and the operation. Withdrawal history is kept. Final wording waits for legal review (P06-D19); only a synthetic wording is used locally. Retention waits for P06-D18. No new marketing channel exists until P06-D15 is answered, and a later channel needs new consent.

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
- **Travel and changes of zone.** The shopper's local day stays the accounting day. A change of zone, device or reported zone takes effect only at the next exposure day, and no exposure day is shorter than 23 hours: the shortest daylight-saving day. Travel therefore never opens a short extra allowance ([0022, section 8.4](../decisions/0022-discovery-campaigns-and-reporting.md#84-exposure-day-transitions-p06-04)). A notification can be sent only within the exposure day it was counted in. Which zone is the shopper's stays owner decision P06-D06.
- How grouped alerts use brand slots, and the reserved third slot, stay owner decision P06-D07.
