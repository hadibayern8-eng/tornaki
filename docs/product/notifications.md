# Messaging, location and consent

> **Authority.** This is an implementation contract derived from the [business flow](business-flow.md). Where the two differ, the business flow governs business behavior.

Default brand marketing consent off. Persist wording/version, brand, channel, timestamp and withdrawal. Distinguish identity verification, transactional receipts and marketing. Before dispatch recheck consent, member eligibility, shop opening hours, plan paid state, schedule, local quiet hours and prior deliveries. Lock a delivery reservation with a unique campaign/customer/window key before queuing. Reconcile uncertain delivery without uncontrolled retries.

Basic nearby pilot: members only, 50 m, 7 days. Growth: members, up to 300 m, 3 or 7 days. Platinum: eligible app users, up to 1 km, 24 hours/3 days/7 days/every qualifying visit. Return visit requires 30 minutes outside. Fixed intervals use a customer/program timer across participating branches. A visit is an eligibility event; daily and brand limits still apply. At launch Platinum campaign pushes target opted-in brand followers; other eligible shoppers can discover offers in foreground. Gate background behavior on market, tier, retailer, user permission and verified field performance.

Cap marketing at three per shopper local day and one per brand. Prioritize existing memberships, rotate underexposed brands, group simultaneous events and respect 9 pm–9 am quiet hours. Follow baseline treatment of collection nudges versus requested pickup confirmations. Inactivity timer resets on purchase at any participating shop; schedule only inside the live program. Stop pending pushes after mute, freeze or expiry. Store minimal proximity events; refresh the device shortlist and avoid continuous location uploads.

Measure sent, provider accepted, failed, opened where available, and verified redemption separately. Do not infer incremental sales from redemption alone. Field-test adjacent mall stands on locked iOS/Android devices. Record missed, late and wrong-shop events; do not turn pilot settings on globally after a simulator pass.
