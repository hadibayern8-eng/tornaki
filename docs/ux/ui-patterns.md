# Tornaki UI pattern recommendations

**Repository destination:** `docs/ux/ui-patterns.md`  
**Status:** Design recommendations for review. Implementation and device testing are pending.

Start with the interactions that help a retailer publish the right program, a cashier finish checkout, and a customer understand what they earned. On the landing page, let the product demonstration show these interactions. In dashboards, choose a chart for the business question it answers.

## How to use this guide

During Phase 0, import this file and link it from the documentation index. When implementing a screen, use the approved business flow for eligibility, expiry, permissions and billing, and `docs/ux/colors.md` for visual tokens. Take logo artwork and its usage from [the brand guidelines](../brand/guidelines.md) (Logo A, owner decision 17). Never mirror the logo in Arabic layouts. Keep this guide as the home for interaction decisions. **Launch** means recommended when the associated feature ships. **Selective** applies only to the scenario described. **Later** and **Skip** are outside the proposed launch work.

## 1. Forms and inputs

| Pattern | Priority | Tornaki application |
|---|---|---|
| Floating Label | Selective | In compact signup fields, keep the label visible after entry. On the cashier screen, give the value a fixed label such as “Number of coffees” or “Points to add” so the cashier can verify the unit before issuing a QR. |
| Password Meter | Selective | Use only in an approved password-creation flow. Provider sign-in and WhatsApp code entry each use their own controls. |
| Code Boxes | Launch | On phone sign-in, style the WhatsApp code as separate positions backed by one input. Support full-code paste, correction, and a visible resend state. Preserve digit order in Arabic layouts. |
| Tag Input | Launch | In the program editor, render selected locations as removable chips showing brand and branch. Populate them from eligible records using the search control below. |
| Range Slider | Launch | In nearby-alert settings, show Basic’s fixed 50 m as a value. Give eligible tiers a slider up to their permitted maximum, currently 300 m or 1 km. Show the numeric radius and map circle together. Fetch the bounds from plan entitlements. |
| Search Select | Launch | Filter a multi-brand retailer’s location picker by eligible brand, branch and area. Staff lookup screens can reuse the component with their own permission-scoped results. |
| Emoji Rating | Later | A support satisfaction rating can follow case closure. Keep the factual dispute outcome, such as “Reward received”, in a separate field. |
| Drag & Drop | Launch | On the retailer portal, accept verification papers by drop or “Choose file”. On mobile, use the device picker. Show status per file so a retailer can retry one failed upload. |
| Date Range | Launch | Display the program start, end and paid-through date together. During a permitted live extension, lock the start and allow the end to move later within the paid term. Preserve earned progress. |
| Smart Validation | Launch | Explain the specific correction beside the field. Example: “Your paid term ends July 15. Choose July 15 or earlier, or extend your term.” Recheck rules on submission and preserve the draft if eligibility has changed. |

## 2. Buttons and touch feedback

| Pattern | Priority | Tornaki application |
|---|---|---|
| Magnetic | Skip | Keep landing-page signup and download buttons stationary so their pointer and touch targets stay predictable. |
| Liquid Fill | Selective | An optional hover treatment for the landing-page product demo. Keep the CTA legible throughout and provide a static touch version. |
| Glow Border | Skip | Use the selected and reward treatments in the color guide for plans and offers. This preserves a consistent meaning across marketing and checkout. |
| 3D Press | Launch | Give “Generate QR” a subtle pressed state, then a labeled pending state. Guard against double taps until issuance resolves. |
| Confetti Pop | Selective | On the customer device, briefly celebrate a newly confirmed reward. Share one celebration with the reward notification so a single scan triggers it once. |
| Shimmer | Selective | Use a brief wallet-card placeholder while loading. QR issuance and payment need explicit status text. |
| Morph | Launch | Keep the cashier action in place as its label changes from “Generate QR” to “Generating…”. Display the issued QR with “Waiting for scan”. Reserve “Purchase recorded” for server confirmation. |
| Ripple | Launch | Use platform-native touch feedback on program tiles. Keep the QR itself still while the customer scans it. |
| Neon Pulse | Skip | Use a legible expiry date or time for a one-time offer. Continuous pulsing adds little at checkout. |
| Glitch | Skip | Stable controls help staff recognize genuine scan and payment failures. |

### Mobile components

Since owner decision 64 the app's buttons, fields, rows, banners, icons, loading, empty and error states come from `apps/mobile/src/ui`. What each one does in every state, and the Astra component it follows, is in the [component inventory](audits/decision-64/component-inventory.md). They hold no business rule and make no request. Only the sign-in screens use them so far; the signed-in screens keep their earlier styles until their own assignment.

## 3. In-app messages and rewards

A toast appears while the app is open. Nearby offers and inactivity reminders use the separate push-notification flow with its audience, consent and timing rules. A toast can acknowledge a saved result. A receipt, wallet entry or case record lets someone find that result again.

| Pattern | Priority | Tornaki application |
|---|---|---|
| Slide In | Launch | Once the server confirms checkout, return the cashier to program tiles and show “Purchase recorded · 2 coffees”. Keep the next tile immediately usable. |
| Stacked | Selective | Group the offer and purchase outcomes from one scan into one customer receipt. If either needs attention, identify that outcome explicitly using the server result. |
| Progress Toast | Launch | During verification uploads show “2 of 3 uploaded”. After submission show “Awaiting review”. File transfer and document approval are separate steps. |
| Confetti Success | Selective | An alternative presentation for the single customer celebration. Retain the reward details when the toast disappears. |
| Dynamic Island | Later | Consider for a future sustained iOS activity. The current checkout has a short in-app waiting state that both mobile platforms can display. |
| Undo Toast | Selective | Allow a retailer to restore a branch removed from an unpublished program draft. Completed redemptions, payments and published changes follow their approved workflows. |
| Error Shake | Skip | Keep the error and recovery action visible. Example: “This QR expired. Ask the cashier for a new one.” |
| Bubble Pop | Selective | Briefly show the actual increment, such as “+2 stamps”. Keep the authoritative new total, such as “7 of 10”, on the card. |
| Ticker | Later | Start with timestamped activity rows that a retailer can inspect. A scrolling feed can wait for a demonstrated operational need. |
| Achievement Unlock | Launch | On completion, show the named program badge, reward and redemption deadline. Retain the completion badge in history after redemption or expiry. Retain incomplete programs with final progress and an “Ended” label. |

## 4. Charts for retailers and customers

For the first retailer overview, prioritize branch bars and a reward funnel. Define the event, date window, branch scope and counting unit before choosing animation. A loyalty scan measures recorded activity. A repeat-customer metric needs distinct customers with qualifying repeat purchases.

| Pattern | Priority | Tornaki application |
|---|---|---|
| Bar Grow | Launch | Compare branches by confirmed purchases or distinct returning customers. Label the chosen unit and show exact counts beside the bars. Render the values immediately. |
| Line Draw | Selective | Plot weekly returning customers. Keep dates and values visible, including when the retailer changes filters or disables motion. |
| Donut Fill | Selective | Show “68 of 100 earned rewards redeemed”. Count redeemed rewards from the same earned cohort and state the observation cutoff. |
| Bar Race | Skip | Use sorted branch bars for a selected period. A retailer can then read rankings while they stay in place. |
| Area Wave | Later | Consider a filled trend for participation volume once there is a question the existing trend chart cannot answer. |
| Radial Bars | Selective | In the customer wallet, a single ring with “7 of 10 coffees” communicates progress. Use one progress treatment per card. |
| Live Ticker | Later | Introduce a live confirmed-scan count only if the dashboard supports its advertised freshness. Show the last update time. |
| Heatmap | Later | Aggregate confirmed scans by branch-local day and hour. Label the metric “Loyalty scans” so retailers understand what the busiest cells measure. |
| Funnel | Launch | For one program and enrollment cohort, count distinct members enrolled, then members who earned a reward, then members with confirmed redemption by the cutoff. One customer may qualify for all three stages in a day. A support dispute remains a separate outcome. |
| Sparkline Cards | Selective | Pair a small trend with an explicit KPI and comparison period, e.g. “Returning customers this month” and “versus previous month”. Show the comparison only when its data exists. |

## 5. Acceptance scenarios for implementation

| Scenario | Observable result |
|---|---|
| Retailer with multiple brands selects two eligible Dior locations | Search results respect brand and retailer scope. Both locations appear as labeled chips. Removing a chip changes the draft only. |
| Retailer configures nearby alerts | Basic displays 50 m. For adjustable tiers, keyboard or touch input updates distance and map preview together. The API rejects an out-of-plan distance. Frequency uses the plan’s discrete options. |
| Retailer extends a prepaid term mid-program | On an eligible live card the end date can be lengthened to the new limit. The start date, conditions, enrolled customers and recorded progress remain intact. |
| Cashier double-taps Generate QR, then a scan confirmation is delayed | Only one active issuance results from that request. Pending status stays visible until resolved. Confirmed checkout returns to tiles once. Repeated confirmation produces one receipt and one increment. |
| One scan applies an offer and earns the final reward | The customer sees both confirmed outcomes, the reward details and its deadline. The badge is findable in history. Optional confetti runs once and respects reduced motion. |
| Verification upload fails halfway | Completed files remain identified. The failed file offers retry. Approval appears only after a review decision. |
| Dashboard cohort includes someone who bought ten coffees in one visit | The member can progress directly from enrollment to earning. The funnel counts the member once per reached stage. Empty data and an actual zero have distinguishable labels. |
| Arabic layout or reduced-motion preference | Location names, date fields, codes and quantities remain readable. Static labels provide the same outcomes when animation is disabled. Charts retain values and web controls remain usable by keyboard. |

Update this guide when an interaction decision changes. Record implementation progress and test evidence in the project’s delivery and testing documents.

## Import notes

Imported December 10, 2026 from `Tornaki_UI_Pattern_Recommendations.md`, which was supplied beside the implementation pack. The text above is unchanged. Use this guide for interaction recommendations, [colors.md](colors.md) for color decisions and the approved [business flow](../product/business-flow.md) for product rules. Where they differ, the business flow wins:

- **Range Slider (Launch).** Nearby radius and interval settings drive background nearby alerts, which the business flow makes pilot features on every tier. Build the control behind the pilot flag, not as general launch scope.
- **Slide In (Launch).** The cashier returns to tiles after settlement confirmation for promotional sales. For ordinary purchases, the cashier returns as soon as the first scan is registered, without waiting for the shopper's claim or signup.
- **Charts for retailers.** Branch or location comparison is a Growth and Platinum report. Basic reports cover members, completions and rewards collected, so gate branch bars by plan.
