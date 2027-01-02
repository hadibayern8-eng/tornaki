# Tornaki · location-based loyalty platform
Business flow and launch decisions · December 10, 2026

> **Import note.** This is the approved business source of truth for Tornaki. It was imported on December 10, 2026 from `product/Loyalty_Business_Flow_2026-12-10 (4).md` inside `Loyalty_Claude_Code_Implementation_Pack.zip`. The owner selected it as `Loyalty_business_flow_2026-12-10(4).md`. The only change on import is this note and the project name in the title above; everything below is the original text, except the owner-approved revisions listed in [baseline.md](baseline.md#approved-revisions) (revision R1, December 10, 2026: cashier permissions in **Retailer permissions and cashier invitations**; revisions R2 to R4, December 11, 2026: business-verification documents in **Retailer account and subscription**, uncertain automatic renewal payments in **Subscription experience**, and shop-manager cashier revocation in **Retailer permissions and cashier invitations**; revision R5, December 11, 2026: the first paid term starts on the successful payment date, superseding the earlier approval-date rule, in **Retailer account and subscription**; revisions R6 to R9, December 11, 2026: compensation, refund funding, retries after late failure and extensions with a scheduled shop removal, in **Subscription experience**; revision R10, December 11, 2026: proportional allocation of mixed card and account-credit payments, in **Subscription experience**; revision R11, December 12, 2026: the bank-transfer payment date, in **Subscription experience**; revisions R12 and R13, December 12, 2026: renewal timing by the actual successful payment date, in **Subscription experience**, and the inclusive Visit card minimum, in **Program template catalog**). The sections up to **Verification before paid launch** govern. **Earlier business-flow wording and review record** is a historical appendix, kept for reference and not active. Provenance and the revision procedure are in [baseline.md](baseline.md). Conflicts found on import are in [the import report](../delivery/import-report.md).

This edition incorporates the follow-up review. Numerical limits, prices and recovery targets identified as recommendations are pilot defaults to validate. Costs were recalculated on December 10, 2026 with a staged infrastructure plan (Launch, Growth, Scale) and one $700/month support employee per full 200 paying retailers; see **Staged operating budget and cost coverage**.

## Launch answers · eight outstanding questions

1. **May a live loyalty program be extended? Yes.** Once term payment settles, the owner may lengthen an active program through the new paid-through date. Never shorten it or reopen an expired program. Keep the program ID, progress, badges, reward quantities and one-reward limit. Atomically version the end date, show the previous and new deadlines, notify participants, and reschedule expiry and collection messages. Existing upheld complaint pickup windows remain protected. Recompute renewal reminders against the new paid-through date and cancel superseded jobs. On upgrade, credit the unused fraction of each shop and base invoice line in each stacked period, including 100% of future unused lines. A rejected pending shop receives reconciliation across all affected periods, including extension charges, prior refunds and credits. Never pay the same value twice.
2. **Has NetCommerce confirmed the three requirements? No evidence of merchant-specific confirmation is on file.** Finance must get written acquirer terms for variable-amount off-session merchant-initiated charges, Gulf-issued cards, presentment versus settlement currencies, and dispute notices, evidence deadlines, fees and appeal channels. Run initial authorization, increased and decreased renewals, declined renewal, refund and dispute-notification tests. Use customer-authorized hosted checkout or eligible bank transfer while automatic renewal is unqualified. The acquirer/network decides disputes; NetCommerce conveys outcomes according to its contract. [NetCommerce terms](https://netcommerce.com.lb/terms-conditions/)
3. **Gulf fallback.** Recommend qualifying a UAE operating entity, business bank account and Stripe UAE for AED first. Confirm SAR presentment, settlement currency, Saudi card acceptance, invoicing and local acquiring requirements independently; qualify a Saudi-licensed acquirer or local entity if required. These are candidates. Budget incorporation, KYC, tax and migration before committing; a gateway change may require fresh customer mandates. Prepare beneficial-owner, source-of-funds and business records for bank underwriting. FATF increased monitoring calls for a risk-based approach. [FATF Lebanon](https://www.fatf-gafi.org/en/countries/detail/Lebanon.html) · [Stripe countries](https://stripe.com/global)
4. **WhatsApp launch tier.** Business verification, approved authentication templates and this portfolio’s live tier are unverified. Use 250 unique outbound recipients in a rolling 24 hours as a conservative new-portfolio assumption and capture WhatsApp Manager/API evidence before launch. Target at least 2,000 for a larger campaign and size the actual launch to verified capacity. Preserve headroom for login, throttle resends and pause campaign enrollment before exhaustion. Already-verified eligible customers can redeem normally. If a new verification cannot be sent, show a retry-later state, offer ordinary loyalty or settlement without discount, and consume no promotional slot. Social sign-in alone never bypasses the offer’s verified-number requirement. [Meta messaging limits](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits/)
5. **Recovery identity.** Yes. Reauthenticate social users with the same trusted provider configuration, validate the token/issuer/audience and match the stable provider subject to the internal UUID. Preserve previously verified phone status only when the mapping and revocation data are trustworthy. Never merge by email. Queue ambiguous or changed identities for assisted recovery. Phone-only users verify on their next login, paced to actual portfolio headroom. From the Scale stage, when Ireland becomes the recovery region, pre-request quotas there, deploy and warm-test custom-challenge Lambda in both regions, and drill bursts, cold starts and degraded-mode feedback. At Launch and Growth, deploy and test the challenge functions in Frankfurt before the first customer signup, keep the encrypted identity-mapping export and recover within the primary region. Alert on Cognito throttles, oldest unpublished outbox event, template quality/tier drops and, from the Scale stage, time spent in degraded Valkey mode. [Cognito quotas](https://docs.aws.amazon.com/cognito/latest/developerguide/quotas.html)
6. **API edge.** From Launch, serve the website and API through a CloudFront flat-rate plan that includes AWS WAF and DDoS protection: Free until about 28 paying retailers, then Pro at $15/month to about 300. Apply managed baseline rules and route-specific rate controls, with PostgreSQL-backed limits on the server. Above about 300 retailers, move to pay-as-you-go CloudFront with a WAF web ACL. Disable caching of authenticated traffic and claims, forward required authorization information, and test the 25-second long poll. Restrict load balancer or server ingress to CloudFront origin-facing addresses where supported, validate a rotated origin header, and default-deny unmatched requests. The staged operating budget carries the CloudFront plan and WAF from Launch. [AWS origin restrictions](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/restrict-access-to-load-balancer.html)
7. **Staffing and operating-cost coverage.** Before the first paying retailer there are no people or operations costs. The founder and existing team cover support, verification, moderation, reconciliation and on-call until 200 paying retailers. From then on, hire one support employee at $700/month for each full 200 paying retailers. Founder salary, an administration allowance and a contracted 24/7 operations provider are outside this model. Under the staged operating budget, monthly pilot operating-cost coverage starts at **about 11 paying two-shop Basic retailers** at the provisional 5% collection fee, and every modeled point through 5,000 retailers covers its operating costs. Full business profitability is reported separately.
8. **EU customers and representation.** Plan to accept EU users at launch if readiness is complete. The Lebanese entity is responsible for commissioning an Article 3 territorial-scope assessment, assessing location monitoring, and appointing an external Article 27 representative in writing in an eligible EU member state when required. No representative is currently identified or appointed. Publish their contact details and privacy notice, establish rights-request handling and review transfers and subprocessors before EU activation. If readiness slips, defer EU-targeted signup, offers and location processing while other eligible markets launch. Frankfurt hosting alone does not decide applicability. [GDPR Articles 3 and 27](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng/)

## Prior decisions · 15 follow-up questions

| # | Question | Recommended rule |
|---|---|---|
| 1 | Can a monthly retailer extend coverage mid-term? | Yes. Add **Subscription → Extend term** on the same plan. Append 3 or 12 prepaid months to the current paid-through date for all subscribed shops. Preview the total, discounts, revised renewal date and treatment of scheduled changes. Resolve a pending cancellation or downgrade explicitly before charging. Commit the extension once on settlement. After settlement, the owner may separately extend a live loyalty program up to the new paid-through date. The original date applies until the owner confirms the extension. |
| 2 | Can the till park a sale, and for how long? | Confirm POS capability with each pilot retailer. Enable parking only where staff can also suspend the bill in their POS. Otherwise offer **Wait** or **Complete without discount**. Close a parked discount attempt after 10 minutes or earlier offer expiry. Atomically resolve conflicts with redemption. Closing the attempt does not create a sale or post loyalty credit: the cashier must confirm the actual purchase. The five-minute first-scan window and ordinary 24-hour claim deadline remain distinct. |
| 3 | Who can use limited offers without WhatsApp or with a shared number? | At pilot launch retain one verified WhatsApp number per active identity for capped benefits and disclose this before the customer queues. Family members sharing a number can earn ordinary loyalty individually using social login; the shared number confers one limited-offer entitlement under the applicable campaign rules. Measure exclusions by market before introducing another verification channel. Match normalized verified numbers across all active retailer roles; unlinked alternate identities remain a fraud risk. |
| 4 | How do reminders and every-visit alerts count? | Keep every qualifying visit as a pilot trigger. A marketing delivery still consumes one of three daily slots and the brand’s one daily slot. Near-completion and proximity-based collection nudges count. A requested pickup confirmation, complaint resolution or receipt is transactional, with no promotional copy, and bypasses the marketing cap. Explain this on the Platinum pricing screen. |
| 5 | Where is the billing entity and which gateway leads? | Recommend a Lebanese operating entity for the pilot, subject to incorporation, banking and accountant confirmation. NetCommerce is the first provider to qualify for hosted checkout and recurring charges. Obtain written acceptance, fees, USD settlement, signed callback details, refunds and chargeback procedures. Run end-to-end tests before paid activation. This is a recommendation, not a claim of incorporation or a signed agreement. [Provider capabilities](https://netcommerce.com.lb/payment-gateway-lebanon/) |
| 6 | Which terms allow bank transfer? | Offer transfer on three-month and annual invoices. Allow monthly only through a confirmed low-cost domestic collection channel. Generate a unique invoice reference, send transfer instructions 14 days early and reconcile cleared funds before extending coverage. Route unmatched and delayed payments to finance. |
| 7 | What budget and cost-coverage threshold should the pilot use? | Use the staged operating budget: Launch on one Lightsail server, Growth on high-availability Lightsail, Scale on ECS/RDS. Support staff is one $700/month employee per full 200 paying retailers, with none before 200. Monthly pilot operating-cost coverage starts at about 11 active two-shop Basic accounts; full business profitability is reported separately. |
| 8 | Should shops have active-member limits? | Keep ordinary earning available to all members. Measure distinct platform-wide monthly active identities and each retailer’s share of activity. Set a pilot review trigger of 1,000 active shoppers per shop for two consecutive months; contact the retailer about capacity or campaign pricing. Avoid surprise fees or declining checkout. Shared customers count once in identity budgeting. |
| 9 | Pay for replicated Cognito, or accept an outage? | Choose Lite plus a tested export-based standby. Accept temporary interruption to new sign-ins and reauthentication. Apply the eight-hour full-service target at Scale after a timed Ireland drill; do not sell uninterrupted sign-in. Reconsider native replication when outage exposure justifies the cost. |
| 10 | How does another API task wake a long poll? | At Launch and Growth, publish a sale-ID/status-version event with PostgreSQL LISTEN/NOTIFY after commit. From the Scale stage, publish it via Valkey after PostgreSQL commits, using a durable outbox for retries. Subscribe, then re-read status to close the race. A missed event is recovered by a version check on timeout or reconnect. Keep polls at 25 seconds and check all proxy timeouts. |
| 11 | What works if Valkey fails? | Applies from the Scale stage, when Valkey is introduced. Allow ordinary purchase credit with stricter per-task limits, database idempotency and server-side authorization. Suspend new OTP sends and promotional redemptions until shared limits recover. Give parked sales an explicit temporary status; allow checkout without the offer. Bound fallback status reads to protect PostgreSQL. |
| 12 | Who owns billing state? | The platform owns terms, entitlements, proration and available credits. The gateway records capture, settlement and refunds and conveys acquirer/network dispute decisions. Odoo owns posted tax invoices, credit notes and accounting entries. Process signed events idempotently, reconcile by invoice and transaction references daily, and send mismatches to finance. |
| 13 | Does staging match production? | By stage. At Launch, test on developer machines or a temporary server built from the same images and IaC. At Growth, start an on-demand staging copy of the Lightsail setup for releases, restore drills and load tests. From the Scale stage, use separate AWS accounts and the same IaC modules, ECS services, network paths, RDS, Valkey, Cognito tier, queues and monitoring; use smaller capacity for daily work and temporarily match production sizing for acceptance, failover and restore tests. |
| 14 | Which regions serve the pilot? | Recommend Frankfurt (eu-central-1) primary for eligible pilot customers. Copy encrypted backups to Ireland (eu-west-1) from Launch, and activate Ireland as the recovery region at the Scale stage. Validate service availability, latency and both storage locations before activating a market. These regions involve international transfers for Gulf customers. Review contracts, subprocessors, remote access and sector-specific obligations; use a separate approved regional deployment for restricted customers, or defer their paid activation. [Saudi transfer regulation](https://sdaia.gov.sa/en/SDAIA/about/ArchivesRegulationsAndPolicies/RegulationonPersonalDataTransferoutsideKingdomEN.pdf) |
| 15 | Who cleans up the deployment instructions? | The technical lead owns the governing architecture and release runbook. Launch and Growth run on Lightsail with the same container images and IaC that the Scale stage deploys to ECS/RDS. The staged operating budget is the active budget; the December 9 Lightsail estimate stays in the historical appendix. |

### Production release and recovery by stage

**Launch (0–100 paying retailers).** Run the API and worker as Docker containers on one Lightsail server (2 GB, then 4 GB) with an encrypted single-zone managed PostgreSQL database (2 GB; the smallest bundle is not encrypted at rest). Use the database's automatic backups and seven-day point-in-time restore, plus a daily encrypted dump to S3 in Ireland under a separate account. Serve the website and API through a CloudFront flat-rate plan with AWS WAF: Free until about 28 retailers, then Pro. Deploy the Cognito WhatsApp challenge functions and enable GuardDuty before the first customer signup. Keep rate limits and long-poll wake-ups in PostgreSQL. Build images in CI and deploy them with Docker Compose. After a server or database failure, restore from backup, typically within 30–60 minutes with up to five minutes of data loss, follow the till outage procedure in Cashier checkout, and publish no uptime commitment.

**Growth (about 100–1,000 paying retailers).** Run two or three Lightsail servers behind an Application Load Balancer with HTTPS targets, with high-availability PostgreSQL (2 GB, then 4 GB, then 8 GB) and CloudFront with WAF in front: Pro to about 300 retailers, then pay-as-you-go. Require TLS on the load-balancer-to-instance hop. Validate CloudFront-to-origin restrictions, private connectivity and health checks in Frankfurt; replace the allowance with regional hourly, capacity and network costs before migration. Keep the Launch backup routine. [AWS integration guidance](https://repost.aws/knowledge-center/lightsail-add-application-load-balancer)

**Scale (about 1,000+ paying retailers, a Gulf launch with residency requirements, or chain contracts with service levels).** Move to the ECS/RDS design below.

**Stage moves.** Prepare Growth at about 100 paying retailers and Scale at about 1,000. Move when any trigger trips: the 95th-percentile checkout confirmation exceeds two seconds under peak load; sustained CPU, memory, database connections or storage pass about 70% of tested capacity; or a retailer needs availability the current stage cannot deliver. Rehearse the migration and rollback on staging before the move.

At the Scale stage, build and scan container images in CI, push immutable images to ECR, and pin digests in versioned ECS task definitions. Run independent API and worker services with separate task roles and scaling policies. Place private tasks across two zones behind an HTTPS ALB accessible only through the API CloudFront distribution with AWS WAF. Provide zonal NAT egress for Meta and gateway calls, and use S3 gateway endpoints and selected interface endpoints after comparing cost. Run backward-compatible migrations as a single locked one-off ECS task before rolling traffic. Health-check the new tasks, use deployment circuit-breaker rollback and delay destructive schema changes until the prior version retires.

Use bilingual Arabic/English application-owned sign-in screens and external-system-browser handoff for social login. Preserve claim state across handoff and keep WhatsApp available on the web. Measure web claim completion and subsequent app installation with consent. Enforce normalized phone uniqueness in PostgreSQL. Exercise sign-in challenge bursts in load tests, monitor Cognito quota usage and price any quota increase before large campaigns.

For identity recovery, export the mapping of the internal customer UUID to verified provider identifiers, phone verification state, staff roles and revocations into an encrypted isolated backup at every stage. From the Scale stage, rebuild the standby pool, app clients, providers, callback URLs and challenge functions from IaC. A new pool issues different subjects. Use fresh provider sign-in for linked social users and on-demand WhatsApp verification for phone-only users, then reconcile mappings against the durable ledger and replay revocations before enabling claims. Do not assume password, staff MFA or live session portability; rehearse privileged recovery separately. Reinitialize Valkey with conservative limits before reopening promotions. Use customer-managed keys and explicit restore permissions for cross-account database copies. Replicate S3 evidence, deletes and deletion manifests, and test removal in both regions. Restore secrets and deep-link association files, validate DNS/TLS, replay and deduplicate gateway/Meta callbacks, then reopen checkout after reconciliation. Define failback and prevent dual writers.

Cap ordinary recovery snapshots at 12 months, propagate deletions on restore, and separate documented legal holds. Retain minimal verification decisions, reviewer, date and reason for the retailer relationship plus 24 months as a proposed dispute window, subject to local review. Keep the shorter raw-evidence retention. Launch moderation with a bilingual human reviewer, an Arabic/English rules list and an image screening queue (candidate: Amazon Rekognition moderation labels). Test regional language and image false positives before automatic enforcement. Target one business day for ordinary content and immediate triage of urgent abuse. When an external on-call provider is contracted, grant it read-only diagnostics by default; log and expire incident-specific elevated access and require internal approval for billing, evidence access or destructive changes.

Run one external checkout probe every minute and two every five minutes; check landing and readiness every ten minutes from three regions. In 30 days this is 86,400 API executions assuming one billed minute per check. Alert on real cashier errors between checks and on synthetic budget consumption.

## Staged operating budget and cost coverage

USD per month before tax, recalculated December 10, 2026. Revenue assumes two-shop Basic retailers paying $15 monthly less a provisional 5% all-in payment fee, or $14.25 each. Support staff is one employee at $700/month for each full 200 paying retailers, with none before 200. There are no people or operations costs before the first paying retailer. "–" means the item is not used at that stage; "0" means it is deployed but costs nothing at that volume.

| Retailers | Stage | AWS Compute | AWS Database | AWS Load balancer | AWS Valkey | AWS NAT & network | AWS Storage & backups | AWS Staging | AWS CloudFront + WAF | AWS Lambda | Monitoring & GuardDuty | AWS support plan | Help desk & status page | Accounting, app stores, email & domain | NetCommerce fee | Maps | Cognito | WhatsApp & email | Business verification | Support staff (people) | Total costs | Revenue after fees | Monthly result |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 0 | Launch | 12 | 30 | – | – | – | 3 | – | 0 | 0 | 25 | 0 | 0 | 40 | 0 | 0 | 0 | 5 | 0 | 0 (0) | 115 | 0 | −115 |
| 30 | Launch | 12 | 30 | – | – | – | 3 | – | 15 | 0 | 25 | 0 | 0 | 40 | 25 | 8 | 0 | 13 | 8 | 0 (0) | 179 | 428 | +249 |
| 100 | Launch | 24 | 30 | – | – | – | 6 | – | 15 | 0 | 25 | 0 | 0 | 40 | 25 | 25 | 55 | 32 | 25 | 0 (0) | 302 | 1,425 | +1,123 |
| 200 | Growth | 48 | 60 | 30 | – | – | 4 | – | 15 | 0 | 140 | 75 | 60 | 150 | 25 | 50 | 165 | 60 | 50 | 700 (1) | 1,632 | 2,850 | +1,218 |
| 400 | Growth | 88 | 120 | 30 | – | – | 9 | – | 25 | 0 | 213 | 92 | 80 | 183 | 25 | 100 | 385 | 120 | 100 | 1,400 (2) | 2,970 | 5,700 | +2,730 |
| 600 | Growth | 88 | 120 | 30 | – | – | 14 | – | 30 | 0 | 268 | 104 | 94 | 204 | 25 | 144 | 587 | 176 | 138 | 2,100 (3) | 4,122 | 8,550 | +4,428 |
| 800 | Growth | 132 | 230 | 30 | – | – | 20 | – | 35 | 0 | 303 | 113 | 101 | 213 | 25 | 183 | 771 | 227 | 163 | 2,800 (4) | 5,346 | 11,400 | +6,054 |
| 1,000 | Scale | 376 | 671 | 73 | 180 | 290 | 197 | 308 | 140 | 29 | 339 | 122 | 108 | 222 | 25 | 222 | 955 | 278 | 189 | 3,500 (5) | 8,224 | 14,250 | +6,026 |
| 1,500 | Scale | 491 | 862 | 92 | 220 | 360 | 253 | 376 | 190 | 38 | 428 | 144 | 126 | 244 | 25 | 319 | 1,415 | 406 | 253 | 4,900 (7) | 11,142 | 21,375 | +10,233 |
| 2,000 | Scale | 607 | 1,053 | 110 | 260 | 430 | 310 | 443 | 240 | 47 | 517 | 167 | 143 | 267 | 25 | 417 | 1,875 | 533 | 317 | 7,000 (10) | 14,761 | 28,500 | +13,739 |
| 3,000 | Scale | 838 | 1,436 | 147 | 340 | 570 | 423 | 579 | 340 | 64 | 694 | 211 | 179 | 311 | 25 | 611 | 2,795 | 789 | 444 | 10,500 (15) | 21,296 | 42,750 | +21,454 |
| 4,000 | Scale | 1,069 | 1,818 | 183 | 420 | 710 | 537 | 714 | 440 | 82 | 872 | 256 | 214 | 356 | 25 | 806 | 3,715 | 1,044 | 572 | 14,000 (20) | 27,833 | 57,000 | +29,167 |
| 5,000 | Scale | 1,300 | 2,200 | 220 | 500 | 850 | 650 | 850 | 540 | 100 | 1,050 | 300 | 250 | 400 | 25 | 1,000 | 4,635 | 1,300 | 700 | 17,500 (25) | 34,370 | 71,250 | +36,880 |

**Stages.**

- **Launch (0–100 paying retailers):** one Lightsail server ($12 at 2 GB, $24 at 4 GB), an encrypted single-zone managed PostgreSQL database ($30 at 2 GB; the $15 bundle is excluded because it is not encrypted at rest), S3 backups and a CloudFront flat-rate plan. The Free plan covers about 28 retailers; from there, Pro at $15/month covers about 300 and includes AWS WAF and DDoS protection. The Cognito WhatsApp challenge functions and GuardDuty run from the first customer signup; the functions stay within the Lambda free tier. Rate limits and long-poll wake-ups use PostgreSQL. Staging runs on developer machines or a temporary server.
- **Growth (about 100–1,000):** two or three Lightsail servers ($24 at 4 GB or $44 at 8 GB each), an Application Load Balancer with HTTPS targets ($30/month provisional allowance), high-availability PostgreSQL ($60 at 2 GB, $120 at 4 GB, $230 at 8 GB) and on-demand staging. CloudFront Pro continues to about 300 retailers; beyond that, pay-as-you-go CloudFront with a WAF web ACL costs less than the $200 Business plan.
- **Scale (about 1,000+):** ECS on Fargate, RDS PostgreSQL Multi-AZ, Valkey, NAT, a permanent staging account, pay-as-you-go CloudFront with WAF, and the challenge functions above the Lambda free tier. These lines are interpolated from the previous selected-stack allowances between their 500- and 5,000-retailer columns.

**Request basis.** The document's workload assumptions imply about 32,500 API requests per retailer per month, including cashier status checks, plus 86,400 synthetic checks. CloudFront flat-rate allowances are not hard limits and have no overage charges, but choose the plan from measured requests and bytes. Flat-rate plans require a paid AWS account, not a free-tier account.

**Services.** Up to 100 retailers the platform runs mostly on free tiers: $25 for Grafana, CloudWatch basics and GuardDuty, AWS Basic support, free help-desk and status-page plans, and $40 for accounting, app stores, email and domain. Cognito is free up to 10,000 monthly active users, about 50 retailers at 250 shopper relationships and 80% uniqueness. From 200 retailers each service line follows the previous selected-stack allowances. NetCommerce's $25 fixed fee starts with the first paying retailer; its $250 setup fee is one-time.

**Low-volume coverage check.** Below the first CDN upgrade, the model uses $115 baseline, $25 gateway cost once the first retailer pays, and $0.80 per retailer in additional usage. The usage estimate interpolates $24 across the 30-retailer row ($8 maps, $8 incremental messaging and $8 verification). The $5 baseline messaging allowance is already included in $115.

| Monthly paying retailers | Modeled cost | Revenue after 5% fees | Monthly result |
|---:|---:|---:|---:|
| 1 | $140.80 | $14.25 | −$126.55 |
| 10 | $148.00 | $142.50 | −$5.50 |
| 11 | $148.80 | $156.75 | +$7.95 |

**Monthly pilot operating-cost coverage.** Revenue after fees covers the modeled operating costs from about **11 paying retailers**, or about 13 if every retailer pays annually at the $12.50/month equivalent. Every modeled point from 30 to 5,000 retailers covers its costs. This is an operating-cost threshold, not business profitability. The margin steps down briefly at each change: moving from Launch to Growth costs about $507/month at once (+$1,123 at 100 retailers, about +$616 at 101), and each support hire costs $700 (about +$1,905 at 199 retailers, +$1,218 at 200). Recalculate after the NetCommerce quote and the first AWS invoices.

**Full business profitability.** Not yet modeled. Add founder pay, an administration allowance, customer acquisition, a contracted 24/7 operations provider (planned from the Scale stage or when uptime is promised), independent audits, legal work and taxes to these totals, and report the result separately.

**Funding.** Zero-retailer monthly operating cost is $115. With one paying retailer the modeled monthly loss is $126.55. Fund cumulative losses based on the expected signup schedule. One-time costs need separate funding: incorporation of the Lebanese and any UAE entity, legal terms and GDPR work, the penetration test, the NetCommerce setup fee, the $25 Google Play registration and marketing.

## Answers to the 17 review questions

These are recommended operating rules for the pilot. Cost scenarios are planning assumptions. The founder owns commercial approval, and the technical lead owns implementation and test evidence.

| No. | Question | Decision and reason |
|---|---|---|
| 1 | Why limit programs to the paid term? | Keep this deliberate rule for fixed-date campaigns so the shop can fund what it publishes. Explain the maximum date before subscription checkout. Progress stays in history at expiry. Monthly shops can run short challenges, and shops wanting a longer campaign can prepay a longer term or extend a live program after paying for more coverage (launch answer 1). A freeze preserves history and open disputes. Upheld refusals and qualifying post-expiry outage credits have individual collection windows. |
| 2 | What identifies a customer for limited offers? | For capped or once-per-customer offers require sign-in and a verified WhatsApp phone number, unique across active identities. Enforce one redemption per verified number where the terms specify once per customer. This reduces repeat claims but a person can control multiple numbers. Require proof before relinking a number; handle recycled numbers and appeals through support. Ordinary loyalty purchases can use social login alone. Block all active staff of the operating retailer from capped offers and send collusion patterns to independent platform review. |
| 3 | Can the cashier start another sale? | Yes. **Park sale** stores the pending transaction under the assigned shop and returns to the tiles immediately. Another cashier can resume it only with permission at the same shop. Pending offers do not reserve inventory. Show the sale reference and final server outcome before handing over a discount. **Finish without offer** atomically closes discount eligibility and preserves ordinary points. |
| 4 | Must a new customer install the app at the till? | Offer a mobile web claim first, using the same account and phone verification as the app. The scan opens the installed app where available; otherwise the browser can complete the claim. Invite installation after confirmation. A cashier can park the sale during sign-in. A later claim cannot change a bill already settled without the discount. |
| 5 | How are three daily alerts shared? | Apply consent, quiet hours, cooldown and local-day limits first. Group eligible offers, allow one marketing notification per brand per day, and prioritize opted-in loyalty memberships. Within the same priority, rotate toward the least recently shown eligible brand, then use proximity as a tie-breaker. Reserve the third slot until later in the day for an eligible underexposed brand. Count grouped notifications once and record exposure for every included brand. No retailer can buy priority. |
| 6 | How long is data kept after lapse? | Proposed defaults: 90 days for reactivation, then remove retailer operating access and purge unnecessary working copies. Keep a minimal customer-visible badge and transaction summary for 24 months after program close, subject to valid deletion requests. Delete raw verification evidence 90 days after case closure unless a documented obligation requires longer. Keep billing evidence and open disputes on a country-specific schedule approved before activation; restrict legal holds, review them regularly, and age deletions out of backups. |
| 7 | Who reviews public content? | A platform reviewer approves the first public shop profile and first offer before publication. Subsequent edits undergo automated screening with human review for flagged content, material changes and high-risk claims. Provide a Report action, immediate unpublish control, decision history and appeal route. Retailers cannot approve their own flagged submissions. |
| 8 | Where do people costs and the P&L live? | The staged operating budget carries support staff at one $700/month employee per full 200 paying retailers. Before 200, the founder and existing team handle verification, support, moderation, reconciliation and on-call; the support role absorbs these duties as it grows. The founder owns the consolidated P&L and assigns finance to reconcile invoices, deferred revenue, credits and fees monthly. Calculate verification hours from submissions × minutes per review. Budget weekend escalation coverage separately from a shop manager’s 24-hour response duty. |
| 9 | Card or bank transfer in Lebanon? | Offer both. Use hosted card checkout as the default for automatic renewal once NetCommerce qualifies stored-card renewals (launch answer 2), and transfer for quarterly or annual manual prepaid terms. Start with a 50/50 split for cash-flow sensitivity until the first 30 paid retailers provide evidence. Send transfer invoices 14 days ahead, or at signup if less time remains. Accept proof for investigation, activate on reconciled funds, and escalate bank delays before expiry. |
| 10 | VAT display and Gulf billing currency? | For B2B plans show net price, applicable tax and gross amount due together before payment. Issue invoices in the charged currency. Start with USD in Lebanon where supported and introduce AED in the UAE and SAR in Saudi Arabia once the gateway and accountant validate settlement, invoice rules and credit notes. Show the currency before signup and obtain local tax advice before paid activation. |
| 11 | Is Platinum worth three times Basic? | Use $30 versus $10 as a price to test. Sell capped promotions, opt-in brand campaigns and attribution reports. Give pilot merchants a campaign preview and a first-month results report. Measure renewals, repeat purchases and value per redemption before treating the price as permanent. Exclude background proximity from guaranteed benefits. |
| 12 | Which store backs rate limiting? | At Launch and Growth, keep shared limits for OTP, sign-in and redemption endpoints in PostgreSQL, with CloudFront and WAF rate limits as a first layer from Launch. From the Scale stage, move them to managed Redis-compatible Valkey. Record actual allocations and redemptions durably in PostgreSQL. During a limiter outage apply the degraded checkout policy in follow-up answer 11. Price the cache explicitly. |
| 13 | Which identity provider and what cost? | Select Amazon Cognito Lite for shopper accounts, subject to a successful WhatsApp custom-challenge, social-linking, browser and mobile proof of concept. Keep short-lived credentials, server-revocable sessions and retailer-role authorization in the API. Price administrative MFA, WhatsApp delivery and any higher-tier protections separately. See the scale model below. |
| 14 | Which maps provider? | Choose Amazon Location Service Maps and Places for map tiles, address search and geocoding. Save a reviewer-confirmed pin, floor and unit. Test Arabic and English searches in Beirut and Gulf malls, support manual pin placement, and price the correct storage rights for persisted geocodes. Keep device proximity detection local. |
| 15 | When and who chooses the production platform? | Use the staged plan: Launch on one Lightsail server with single-zone managed PostgreSQL, Growth on high-availability Lightsail, prepared at about 100 paying retailers, and Scale on ECS on Fargate across two zones, an HTTPS Application Load Balancer and RDS PostgreSQL Multi-AZ, prepared at about 1,000 retailers or earlier for a Gulf residency, chain service-level or uptime requirement. Move when a stage trigger trips (see Stage moves). Keep the same container images, standard PostgreSQL and IaC throughout so each move is a planned migration. The technical lead signs the security, load and restore results for each stage; the founder signs the budget and launch decision. |
| 16 | Is 50,000 retailers a two-year target? | Treat it as a long-term design scenario. No acquisition forecast supports it as a two-year commitment. Track shops, active shoppers, concurrent pending checkouts and campaign volume quarterly. Use the staged budget points from 0 to 5,000 retailers as intermediate planning scenarios and buy capacity against measured demand. |
| 17 | Who covers nights outside Beirut? | At Launch and Growth, the founder and team are on call, with best-effort nights and no published uptime commitment. From the Scale stage, or when uptime is promised, contract a 24/7 operations provider for first-line paging and triage until an internal rotation is sustainable. A named internal engineer is the escalation owner with a named backup. Require a 10-minute acknowledgement target, access-controlled runbooks and tested handoff. Keep one-hour database recovery an internal drill target until contracted coverage and restore tests demonstrate it. |

### Checkout load, cost and recovery

For QR status, use an event-driven long poll of up to 25 seconds with jittered reconnects and a status version. Subscribe only while the cashier views the sale. Parking or backgrounding ends that subscription. On resume, fetch current state once. Configure CloudFront and any load balancer timeouts above the poll timeout. For weak networks, retry with backoff and the existing purchase identifier.

| Monthly workload at 50,000 retailers | Calculation | Result |
|---|---|---:|
| Base API model | 150 million purchases × 8 requests plus 10 million distinct shoppers × 20 requests | 1.4 billion |
| Old two-second poll, 20-second wait | Base plus 10 polls per purchase | 2.90 billion |
| Long poll, illustrative mean of 1.5 status requests per purchase | Base plus 225 million status requests | 1.625 billion |
| Status concurrency at an illustrative peak of 500 QR issues/second | 500 × 20 seconds average visible wait | 10,000 simultaneous waits |

The base eight requests exclude status checks. Measure wait times, reconnects, idle connections, campaign fan-out and outlier sign-ins in load tests. Before paid launch, test 10 QR issues per second for 15 minutes with a concurrent 10,000-recipient campaign; from the Growth stage, repeat it with one server or API task unavailable. These are starting acceptance scenarios rather than a demand forecast.

**Identity economics.** Lite direct/social MAU illustration: 1 million costs $4,635/month. At 12.5 million distinct MAUs the tier calculation is $495 + $4,140 + $29,250 + $6,250 = $40,135/month. At 80% uniqueness, 10 million MAUs cost $33,885. Verify regional tiers, free-tier eligibility, extra quota and negotiated discounts. At a $0.015 Essentials rate plus $0.0045 replication, 12.5 million represents roughly $244,000/month before discounts or free allowances. [AWS Cognito pricing](https://aws.amazon.com/cognito/pricing/) · [Replication tiers](https://aws.amazon.com/about-aws/whats-new/2026/06/amazon-cognito-multi-region/)

**50,000-retailer sensitivity.** 12.5 million shopper relationships × 80% uniqueness gives 10 million distinct MAUs and $33,885 for Lite identity. With $11,375 WhatsApp, $25,000 infrastructure excluding API edge, $5,000 maps and $5,000 telemetry, the previous-scope subtotal is **$80,260/month**. Using shopper-based traffic yields 1.625 billion API requests and about $975 in WAF request fees at $0.60/million. Add ACL/rules, CDN requests and bytes, challenge Lambda, support, verification and other operating lines separately. At the higher 1.675 billion request stress case, WAF requests cost about $1,005. Neither subtotal is the full operating budget. [WAF pricing](https://aws.amazon.com/waf/pricing/)

**Financial operations.** Use an accounting system that issues tax invoices and credit notes from the first paying retailer. Odoo Accounting is the candidate, subject to local accountant approval of localization and tax invoice formats; the accountant's existing tool is acceptable at Launch. Recognize prepaid service over the coverage term and reconcile account credits and refunds to the gateway. On chargeback, open a finance case, preserve supporting evidence, prevent double refunds and temporarily restrict disputed paid features under the published terms. Protect existing customer history and disputes. Budget for accounting licenses, gateway percentage and fixed fees, paid iOS builds, status page, on-call coverage and taxes as distinct lines. Reconcile actual costs with the staged operating budget monthly.

**Consent and controls.** Ask for brand-specific marketing opt-in on the brand page or immediately after enrollment, with the switch initially off. Store wording version, time, brand and channel; provide immediate withdrawal in settings. Use versioned flags scoped to market, retailer and plan for background alerts, wheel and branch passports. Maintain a per-customer/program progress row in the ledger transaction and reconcile it against the ledger. For large capped campaigns allocate inventory to branches with an atomic global ceiling and audited reallocation.

**Feature-flag administration (revision R26, owner decision 58).** Only an active Tornaki platform administrator who holds the explicit feature-flag management permission, signed in with MFA, may change a feature flag, and each change must give a reason. Customers, cashiers, shop managers, retailer owners, platform moderators, support employees, Support Supervisors and finance personnel without that separately granted administrator authority cannot, nor can a suspended, revoked or inactive administrator. Every change is versioned and kept in an immutable history recording the flag, its scope, the previous and new values and versions, the administrator, the time and the reason. Flags are off unless switched on. A flag never overrides customer marketing consent, brand mutes, operating-system permissions, retailer subscription eligibility, plan entitlements, tenant isolation, financial restrictions, mandatory privacy controls, explicit owner restrictions or production release blockers. A flag cannot make available a pilot feature that has not been separately authorized: real background geofencing stays unavailable until it is authorized and its technical prerequisites are met.

**Recovery and monitoring.** At Launch and Growth, use the managed PostgreSQL seven-day point-in-time restore and a daily encrypted dump to S3 in Ireland under an isolated account. From the Scale stage, configure RDS point-in-time backups with a 35-day retention window and longer-lived snapshots under a documented schedule, and copy encrypted backups into an isolated account and secondary region where supported. Alert on backup age and time a full restore monthly, including keys, application startup, integrity checks and cutover. Verify the 24-hour backup freshness target, retry missed copies and alert before the maximum age. At Scale, measure the eight-hour full-service recovery target in Ireland at realistic size. Retain three-region synthetic checks, alert on real checkout failures and sample successful traces at 1% initially while prioritizing error traces within a bounded budget. [RDS retention](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithAutomatedBackups.BackupRetention.html)

## Launch scope

Worldwide signup is the launch objective. Enable EU signup once the EU launch conditions below are met. Retailers worldwide can create accounts and start onboarding. Lebanon is the first marketing focus, followed by the Gulf and wider MENA. Discovery shows participating shops wherever they operate. Before requesting verification documents, show whether billing and shop activation are supported in the retailer’s country. Configure mobile storefront distribution and test international WhatsApp signup for the intended markets.

## Retailer account and subscription

Retailers sign up through a public landing page and use a web dashboard to manage their brands, locations, loyalty programs, and promotional offers. Customers use the mobile app.

Before the first program can go live, the platform verifies the retailer’s contact details (email and mobile number), proof that the retailer owns the listed shop, and the business’s official documents. The platform verifies each brand once for that retailer, then verifies each physical shop or stand before activating it, including the first location under each brand. For example, a second Dior stand requires location verification only. The first Guerlain shop requires both brand and location verification. For each location, the retailer submits a map pin, floor or unit where applicable, and a supporting document linking the retailer to the shop or stand. If the document gives only a shared mall address or otherwise leaves the specific location unclear, the reviewer requests a storefront photo or confirmation from mall management. To operate under a third-party brand name, the retailer provides an authorization letter, an agreement, or direct confirmation from the brand or its authorized representative showing that the retailer may operate under that name. An independent shop selling the brand’s products runs its loyalty programs under its own verified shop name.

Business verification follows a configurable, country-specific verification policy. Lebanon is the initial launch market. The policy asks for: the official commercial registration or an accepted equivalent; proof of authority to represent the business; government-issued identification of the authorized representative, subject to privacy and legal review; the tax registration certificate where legally applicable; the shop address and location information for each shop; and brand ownership or authorization evidence where applicable, particularly for franchises. Authorized Tornaki reviewers review submissions manually. A case can be pending review, approved, returned for additional information, or rejected with a reason, and the retailer can resubmit. Business verification and individual shop verification are separate: adding a shop does not require the retailer to resubmit valid company-level documents. The shop approval, subscription activation, rejection and refund rules in this section are unchanged. The exact accepted Lebanese document names and their legal validity remain subject to local legal validation before paid launch, and provisional document classifications are not presented as legally verified.

The retailer selects one feature plan for its whole account and a subscription term of 1 month, 3 months, or 1 year. The retailer pays for the entire selected term upfront. Base-plan pricing uses the standard monthly rate for one month, three times that rate for three months, and ten times that rate for twelve months of coverage. The same annual discount applies to additional shops subscribed for a full year: each costs ten times its plan-specific monthly add-on rate. For a new account, payment becomes due when the first shop is approved, and the first term begins on the date that payment is confirmed (revision R5). Every plan includes one shop. Once the included shop is used, the retailer must subscribe to an additional shop at its plan’s monthly add-on rate before it can create that shop in the dashboard. It can then enter the location details and submit evidence for verification. The new shop can go live after approval. If location evidence is missing or can be corrected, the retailer may resubmit it. If the platform issues a final rejection, it cancels that shop’s add-on and refunds all fees paid for that add-on, including the prorated first charge. Billing for each additional shop starts on the day the retailer subscribes to it, including the period before verification is complete. The retailer and its subscribed shops share one renewal date. At subscription, an additional shop incurs a prorated charge for the remainder of the current billing period. For an annual subscription, calculate that upfront charge using the discounted annual add-on price and the fraction of the term remaining. At the proposed Basic rate, half a year remaining costs $25 on a $50 annual add-on. The shop renews on the retailer’s shared renewal date. Beginning at the next renewal, the main plan and all subscribed additional shops renew together on one bill. Each shop is one brand at one physical location, so two brands in the same mall count as two shops. All activated shops receive the selected plan’s features. The retailer still chooses which shops participate in each loyalty program.

Verification approval of the first shop makes the retailer eligible to pay; approval alone does not start the first paid term (revision R5, which supersedes the earlier rule that billing began on approval). The first paid term starts on the date the payment is verified as successful, after that approval, and benefits activate only on confirmed settlement. The retailer receives the complete purchased duration, and the shared paid-through date is calculated from the successful payment date. A browser redirect is never evidence of payment, and a delayed confirmation never moves a term that is already established. For example, if a shop is approved on January 1 and the monthly subscription is paid successfully on January 21, the first term runs from January 21 to February 21. An unpaid initial subscription has no renewal grace period.

On upgrade, the retailer can choose a fresh term of 1 month, 3 months, or 1 year, regardless of its previous term. Before confirmation, the retailer sees the total due for the selected term across the base plan and subscribed shop add-ons. The higher plan starts once the net amount due is settled. All shops share the new renewal date at the end of that term. Credit the unused prepaid value of the base plan and each active shop add-on against the new term. For each line, multiply the actual prepaid charge after discounts by its unused fraction of the paid service period. Preview the credit, new-term price, net amount due and new renewal date. Apply the credit once when the switch commits. For example, with ten twelfths of a $350 annual term remaining, the credit is approximately $291.67. Carry any excess forward as noncash account credit, itemize it on the invoice and apply it once against the next charge. Keep credit allocated to its source invoice and shop. If a pending shop is finally rejected after an upgrade, reconcile the cash paid, credit applied and credit remaining before refunding that add-on. Show the reconciliation to the owner. A frozen retailer may purchase a new term at the higher tier; restore access only after settlement and cancel obsolete retries.

A downgrade takes effect on the retailer’s next renewal date. All subscribed shops keep the current plan through the paid period. At renewal, the lower plan takes effect and the invoice uses its base price and additional-shop rates.

Illustrative pricing: monthly plans of $10, $20, or $30 with a sample additional-shop fee of $5 on the $10 plan. BRF starts with one Dior shop on the $10 plan. Adding its two remaining Dior shops and three Guerlain shops brings its monthly total to $10 + (5 × $5) = $35. Prices are provisional.

## Subscription experience

At checkout, the retailer chooses automatic or manual renewal before paying. Show the upcoming renewal date and the full next-term price across all subscribed shops. With automatic renewal, the platform charges the retailer on that date. With manual renewal, it sends a reminder and the retailer confirms payment. For both renewal modes, send the retailer a reminder 3 days before a 1-month term renews, 7 days before a 3-month term renews, and 14 days before a 1-year term renews. Each reminder covers the retailer’s entire account, including all subscribed shops. Email it to the billing contact and display it on the Subscription page. Also send it by WhatsApp if the retailer opts in. Simplicity is a design requirement throughout the subscription lifecycle.

If an automatic renewal payment fails, immediately freeze plan benefits across all subscribed shops. Notify the retailer immediately, show the next automatic retry date, and keep billing actions available to update the payment method or pay now. A successful automatic or manual payment restores the plan benefits and cancels pending retries for that renewal. After a late payment, the full selected term starts on the successful payment date. All subscribed shops share the resulting renewal date. For example, if a monthly renewal fails July 1 and succeeds July 4, benefits resume July 4 and the next renewal is August 4. Retry the unpaid renewal 24 hours and 72 hours after the original failed charge. If both retries fail, stop automatic attempts for that renewal, keep benefits frozen, and show Pay now on the retailer dashboard.

If a manual renewal remains unpaid at the paid-through deadline, apply the same immediate freeze and show Pay now. Manual renewal never initiates automatic charge attempts. During a freeze, block new earning, publishing, campaigns and nearby alerts across the account. Cashiers see the frozen status and cannot issue new purchase QRs. Customers retain access to history, earned reward records and complaints. Honor already-earned rewards through their existing collection deadlines using collection-only access. Preserve pending purchases already accepted before the freeze through their original claim deadlines. A freeze does not extend program dates or reopen expired rewards.

**Uncertain automatic renewal payment.** An automatic renewal whose payment result is uncertain, for example because the gateway timed out, is distinct from a definitively failed payment. The existing subscription keeps its benefits for a confirmation grace period of at most 72 hours. Customer rewards legitimately earned during grace stay valid whatever the payment outcome. While the uncertainty persists, the platform automatically queries the payment provider 15 minutes, 1 hour, 6 hours and 24 hours after the attempt, and escalates an attempt still unresolved after 24 hours to finance, with a resolution target of two business days from escalation. If the payment is still unresolved after 72 hours, benefits freeze under the existing freeze rules. If the provider definitively confirms failure, the existing failed-payment rules apply without duplicating attempts or retry schedules. If the payment was captured on the original renewal date, the new term starts on that date, even when confirmation arrives later; a genuinely late payment keeps the successful-payment-date rule. If benefits were frozen while the payment had in fact already succeeded, the retailer receives proportional noncash subscription credit for the unavailable days, and the shared renewal date is preserved.

While a payment is uncertain, no further charge, scheduled retry, Pay now or bank-transfer settlement is accepted against the same invoice, and upgrades, term extensions and additional-shop purchases wait. Another payment is allowed only after a definitive failure or documented provider confirmation that the payment did not settle. If duplicate payments nevertheless settle, the later duplicate is refunded to its original payment method, or held as account credit only when the retailer asks for it. The same duplicate-payment protection applies to a manual hosted checkout that returns without confirmation. The confirmation grace period applies only to existing subscriptions reaching renewal, never to an unpaid initial subscription.

The retailer immediately sees a pending-payment banner on the dashboard and receives an email at the billing contact, and a WhatsApp message only where the retailer opted in and it is permitted; each tells the retailer not to pay again. The retailer is also told when the payment is confirmed, fails, freezes at the grace limit or is refunded. Customers receive no merchant billing notification; cashiers see the relevant pending or frozen operational status. Finance reconciliation records the invoice and attempt identifiers, provider references, amounts, lookup history and evidence. A manual resolution needs an authorized finance actor and a different authorized approver. Every transition, decision, compensation and refund is audited. The accounting event posts only on confirmed settlement, and an overdue reconciliation case escalates to the billing alert owner.

**Compensation for incorrectly frozen benefits (revision R6).** The proportional noncash credit equals the net eligible subscription charge (excluding tax, after applicable discounts) multiplied by the actual unavailable duration and divided by the corresponding paid service duration. Durations are exact elapsed time, not rounded days, and the amount is rounded once to the nearest minor unit, half up. Only time inside the paid service period during which benefits should have been available counts, the shared renewal date is preserved, and the same unavailable period is never compensated twice. A finance actor proposes the credit and a different authorized approver approves it before it is issued. For example, a net $60 subscription covering exactly 30 days and incorrectly frozen for exactly two days receives $4 of noncash credit.

**Refunding a rejected additional shop after an upgrade (revision R7).** The refund follows the original funding sources of the shop's paid charges: the remaining eligible cash-funded portion returns to its original payment method, and the eligible portion funded by account credit is restored as noncash account credit. Value already returned through unused upgrade credit or earlier refunds is deducted, and no refund exceeds the remaining eligible value. All of the shop's fees remain refundable, including prorated initial charges and prepaid extensions. Refunds involving upgrades or mixed funding need a finance proposer and a different approver.

**Allocating a mixed card and account-credit payment (revision R10).** When an invoice is paid partly by card and partly with account credit, the value is allocated across the invoice's eligible line balances in proportion to those balances, using a deterministic largest-remainder method, so the allocated amounts add up exactly to the original value. Unused upgrade credit is applied first to the new charge of the shop it came from. Each allocated amount keeps its original funding source through later upgrades and refunds, and a refund returns only the remaining eligible value, each part to its original source. Complex refunds keep the mandatory finance proposer and different approver.

**Retries after a late failure confirmation (revision R8).** Automatic retries stay at 24 and 72 hours after the original renewal attempt, at most two per renewal, and never while an earlier attempt is uncertain. If a failure is confirmed after the first threshold but before the final one, the overdue retry may run. If that retry then fails, the remaining retry does not run merely because the final threshold passed while the earlier attempt was unresolved. If both thresholds passed while payment was uncertain, only one overdue retry may run after the failure is confirmed. When the last permitted retry fails, automatic charging stops and Pay now is offered. The retry schedule never restarts and no extra grace period is created; manual payment stays blocked while any attempt for the invoice is unresolved.

**Extending a term with a scheduled shop removal (revision R9).** Before buying an extension, the owner either keeps the shop (cancelling its scheduled removal, so the extension covers it) or confirms the removal (the extension covers only the remaining shops). The original removal date, the extension start, the covered shops and the exact amount are shown before confirmation. A removal is never reversed silently, a shop is never charged beyond its confirmed removal date, and its paid access continues until that date.

**Bank-transfer payment date (revision R11).** A subscription term paid by bank transfer is calculated from the verified value date on which the funds cleared, not from the finance approval date and not from the date the retailer initiated the transfer. Benefits are never activated before authorized finance reconciliation confirms receipt, and the mandatory dual finance approval is retained. The original bank value date and the finance approval time are kept separately. An invalid or future value date is rejected, never replaced by the approval date. An initial subscription is never dated before verification approval made the retailer eligible to pay. The existing rules for on-time renewal, late renewal, upgrades and term extensions are unchanged, and the bank reference and existing financial idempotency controls prevent a second settlement. Where an administrative delay leaves paid service unavailable, the approved compensation rules apply: noncash credit, with a named finance proposer and a different approver. For example, a retailer eligible to pay transfers funds for a three-month subscription that clear on January 1; finance approves on January 3; benefits activate on approval, and the subscription is paid through April 1. The value date is read as a calendar day in the market's time zone, starting at its local midnight; final validation with finance and the bank provider belongs to paid-launch readiness.

**Renewal timing by the successful payment date (revision R12).** The actual verified successful payment date decides whether a renewal keeps its original renewal date or starts a new full term. A payment whose verified capture is at or before the original renewal deadline is on time: the new term starts on the original renewal date, even when its confirmation arrives later. A payment captured after that deadline is genuinely late and starts a new full term from the actual successful capture, whatever caused the delay, including a late original attempt, a platform renewal worker that ran late, a successful retry after a definitive failure or a late manual card payment. A verified bank transfer is dated by its approved cleared-funds value date under the bank-transfer rules (revision R11): on or before the deadline it keeps the original renewal date; after it, the new term starts on that value date. The time a notification, a webhook, a worker run, a reconciliation or a finance approval happened never replaces the successful payment time. The confirmation grace period of at most 72 hours from the original renewal deadline only keeps benefits available while a qualifying automatic renewal payment is uncertain; it never changes when the payment happened, a delayed worker never extends it, and a definitive failure ends it. Customer rewards legitimately earned during grace stay valid. An unpaid gap before a genuinely late payment is not compensated; when paid service was actually unavailable, the approved compensation rules apply. A late confirmation never moves an on-time renewal date, and a genuinely late paid term is never shortened to preserve the old date.
Recommended retailer-facing flow:

| Action | What the retailer sees |
|---|---|
| Choose a plan | Compare Basic, Growth and Platinum, then select a term. Display the total for the full term, the included shop, the additional-shop price and any annual savings. |
| Set up the first shop | Show verification progress and explain that approval makes the account ready to pay and that the term starts on payment. Provide a direct action to supply missing evidence. |
| Manage a subscription | Use one Subscription page showing plan, term, shops, paid-through date, renewal choice and next total. Offer direct actions to add a shop, change plan, manage renewal or view invoices. |
| Add a shop | Preview the amount payable today through the shared renewal date and the updated renewal total. Payment unlocks location setup. Show verification status and any resulting refund against that location. |
| Upgrade or downgrade | For an upgrade, display the new term price, unused-value credit, amount due today and the new renewal date. For a downgrade, display the future effective date and the lower next bill. |
| Renew | Label automatic renewal “Charge me automatically” and manual renewal “Remind me to pay.” Show a payment confirmation or an actionable retry message. Offer automatic renewal only where the gateway supports stored-card renewals. |
| Extend term | Append a prepaid three-month or annual term for all subscribed shops. Preview the full price and new renewal date before payment. |
| Schedule a loyalty program | Show the last eligible end date in the date picker so the retailer can plan around paid coverage. |

### Cancellation and shop removal

When the owner cancels the subscription, renewal turns off immediately and all subscribed shops retain access through the paid term. Customers can complete programs and collect rewards through their published deadlines. Removing an additional shop also takes effect at the next renewal. The shop stays active through its paid term and drops off the next bill while the remaining shops renew together.

Before the paid term ends, the owner can reverse either request from the dashboard using **Keep subscription** or **Keep this shop**. Show the updated renewal date and total. Reversing the request incurs no charge that day.

## Retailer permissions and cashier invitations

Only the retailer account owner can approve and complete paid subscription changes. Managers can prepare loyalty program drafts. Only the retailer account owner can publish them. After publication, the owner may correct a typo or replace an image. Changing earning conditions, rewards or participating shops requires a new program. The owner may extend a live program’s end date under the term-extension rule. Existing participants can finish under the original terms.

**Campaign and offer roles (revision R25, owner decision 57).** Cashiers cannot create, schedule or publish campaigns or promotional offers. A shop manager may draft campaigns and offers only within the shops where the manager is actively assigned. The retailer account owner may draft them and, with MFA, schedule or publish them. Tornaki platform moderators review campaign and offer content where the approved rules require a review; a moderator's review never grants retailer publishing authority.

Cashiers install the app on a personal or shop-owned phone and create an account under the retailer’s control. The cashier role is limited to these actions within the cashier's active retailer and shop assignments: issuing authorized purchase and reward-collection QR codes for the assigned shop; confirming payment within the authorized shop and checkout workflow; voiding the cashier's own unsettled sales where the checkout rules permit; and verifying reward short codes within the authorized scope. The server enforces active retailer and shop assignments on every cashier request. Cashiers have no managerial, financial or campaign permissions. The same-shop manager permissions and the detailed checkout rules below are unchanged.

The owner can invite cashiers to any of the retailer’s shops. A shop manager can invite cashiers to their assigned shop. The inviter selects the location and shares an invitation link, shows an invitation QR code for the cashier to scan, or invites an existing user by user ID.

A shop manager can also revoke a cashier’s assignment at a shop where the manager is actively assigned, with a recorded reason. A manager cannot revoke an assignment at another shop or retailer, and cannot revoke another manager or the retailer owner; cashiers cannot revoke assignments. The retailer owner’s revocation permissions and MFA requirement are unchanged. A revocation takes effect on every device at the cashier’s next protected request, and no protected write that is still running can rely on the assignment once the revocation has committed. Historical transactions stay attributed to the original cashier, and the cashier’s other valid shop assignments stay active.

## Creating a loyalty program

When publishing a loyalty program or promotional offer, the retailer must choose an end date on or before the current subscription term’s end date. Apply the same paid-through check when extending a live program. For example, if BRF’s Platinum term ends June 30, June 30 is the latest permitted end date even for an offer starting June 25. An expected future renewal does not extend that limit.

Collect the shop’s time zone and weekly opening hours during location setup. Opening and closing times that are equal are invalid (for example 09:00 to 09:00, or 00:00 to 00:00); a shop open for a whole day is entered explicitly as 00:00 to 24:00, and 24:00 is used only as a closing time (revision R28, owner decision 60). Use local hours for nearby alerts. Set one explicit time zone and one published cutoff for each shared program across its shops. For spend-based conditions select one supported currency per program, including USD or LBP where supported. A Visit card or Spend target uses that one currency for both its spend condition and any fixed monetary reward (revision R15). An item stamp card has no spend condition, so its fixed monetary reward may use any supported currency. Item rewards and percentage rewards carry no currency and are unaffected. A program published before R15 with a fixed reward in another currency keeps its original published terms, and customers keep the entitlements they earned under them, subject to the existing lifecycle rules: no currency is converted, the program is not closed early, and its terms and customer rewards are not rewritten or recalculated (owner decision 36). Display it at checkout and in customer terms.

The retailer names the program, sets its required start and end dates, chooses the earning conditions and reward, and selects the participating shops. Loyalty mechanics can include item counts, points, or a spinning wheel. Rewards can include an item or a discount.

For example, a retailer could run **Christmas Royal** at two Dior shops from June 15 through July 15. Customers can combine purchases at either participating shop and collect their reward at either. A separate Guerlain program keeps its own purchase progress.

When publishing a program, the retailer chooses whether qualifying purchases may also earn credit in another program. Customers can see this rule in the terms before buying. Automatically credit all eligible sharing programs when every eligible program permits sharing. If any program is exclusive, show the customer one choice for the set of sharing programs, if present, plus one choice per exclusive program. Record their selection on the same purchase. Each program belongs to one brand and one operating retailer.

When a cashier leaves, revoke the shop assignment and invalidate access for that shop on every device. Preserve historical transactions under the original cashier ID. Provide owner MFA recovery with backup codes and a support-verified recovery path. Document permissions by role and shop scope for owners, managers, cashiers, verification reviewers and support agents.

## Cashier checkout

A cashier can use one account at multiple assigned shops under the same retailer. A single assignment opens directly to checkout. With multiple assignments, the cashier selects the shop at the start of the shift. Every QR issued belongs to that shop.

The checkout home screen shows one tile per active loyalty program at the selected shop. The cashier opens a tile, enters the program-specific quantity, points, spend or other required detail, and generates one QR. When eligible programs share credit, reuse the entered details and prompt only for any missing fields required by the other qualifying program. A single scan credits the eligible programs under their published rules.

A purchase QR has a visible five-minute countdown for its first scan. If it expires unscanned, the cashier can generate a fresh QR using the existing purchase details. Before the first scan, tapping **Edit** immediately invalidates the old QR and preserves the entered values. Generating the corrected QR starts a new five-minute countdown.

Give every purchase a platform transaction ID and record its shop, cashier, time and earning inputs. Capture the retailer’s receipt reference when available and require it for offers classified as high value. Use both references for returns and dispute lookup. Block self-claims by the issuing cashier and exclude the retailer’s active staff from its capped offers. Flag unusual issuing patterns, recurring recipients and repeated corrections for shop management and independent platform review. Set cashier and shop limits for promotional redemptions before campaign publication. A verified account-linking flow requires proof of control of both identities and reconciles prior redemptions. Shared devices are review signals. For the pilot require a receipt for capped offers and for other offers worth at least US$25 or a published local-currency equivalent.

**A manager never decides about their own purchase (revision R35, owner decision 89; approved, not implemented).** A manager may not approve, correct, return, reverse a return, resolve a complaint or decide a review about a purchase or reward of their own. Another authorized manager of the shop or Tornaki support does it. What staff may buy and the block on self-claims stay as they are. It is a server-side authorization change of its own, required before one person can change between the staff and the customer workspace, and before a pilot.

On a connection failure, show Pending until the server returns Confirmed or Expired. Retry the original transaction using the same identifier. If confirmation was lost, recover its recorded result. Only server-confirmed transactions authorize a till discount. Keep offline QR issuance outside the launch flow.

**Platform outage at the till.** Complete the sale in the shop POS and give the shopper the receipt. Pause new promotional discounts and QR issuance while checkout is unreachable. After restoration, the shopper signs in and submits the shop, purchase time, receipt reference and proof of purchase within 48 hours of service restoration. A shop manager matches the request to the POS record and the customer account, confirms eligible items and handles competing claims through support. Use the retailer, location, business date, till and receipt reference to deduplicate against both ordinary purchases and earlier outage claims. Reconcile any pending transaction first. The ledger records the original purchase time, approval time, customer and reviewer. Retries cannot credit twice.

**Declaring an outage (revision R16, owner decision 42).** Only authorized Tornaki platform administrators, with MFA, declare a production platform outage and its restoration, and a second, different authorized administrator confirms each declaration and each restoration. Monitoring may detect and report an incident but never declares one. Retailers, shop managers and cashiers cannot declare a platform outage. A declaration covers the whole platform or named markets. The actual outage and restoration times are recorded separately from the times they were entered and confirmed. The 48 hours stay measured from the actual restoration, with the extension below. Corrections follow an audited procedure. Production outage claims stay closed until these capabilities are built and verified.

**Time to claim after a delay (revision R18, owner decision 43).** The normal deadline is 48 elapsed hours after the actual restoration. When a late entry or confirmation kept eligible customers from submitting, they get at least 48 elapsed hours from the moment submission actually became available to them. The later deadline applies. An audited correction may extend eligibility. A deadline already communicated to customers is never shortened. Global and market outages that overlap at a location count there as one continuous outage, ending at the last applicable restoration. Separate outages keep separate windows, and a market outage affects only its own locations. The times of the incident, restoration, entry, confirmation, availability of submission and each correction are recorded separately. Like revision R16, this is approved policy for production and is not built yet.

**Who decides a contested receipt (revision R19, owner decision 43).** Shop managers review claims and refer contested ones. They never reject one unresolved claim to decide which customer gets the credit. Tornaki support agents may investigate and gather evidence. Only a dedicated **Tornaki Support Supervisor** decides who owns a contested receipt; being a platform administrator does not confer that authority. Evidence may include the original receipt and POS records; the retailer, shop, local business date, till and receipt reference; the time and amount; relevant customer history; existing online purchases, outage claims and ledger records; the retailer's confirmation; and earlier decisions with their audit history. Every final decision records a reason and stays in an auditable history. Where ownership cannot be established, the claim stays unresolved and uncredited, and its evidence is kept. The support tools and the Support Supervisor role are not built yet.

**An online purchase nobody scanned (revision R19, owner decision 43).** A purchase whose QR expired without a scan is shown to the manager and does not block an otherwise eligible outage approval. The approval closes that online purchase for good: editing it, changing its receipt or till, or generating a new QR can never credit the purchase again. It is not voided, and nobody records a failed payment or cancelled bill that did not happen. A live QR or an unresolved online purchase is still reconciled first.

**Potentially related purchases (revision R20, owner decision 44).** An online purchase may carry no receipt reference, or another one, because it was corrected, removed or replaced. While reviewing a claim, the manager is therefore also shown the same shop's online purchases that nobody ever scanned and that were made within 15 minutes before or after the claimed purchase time. They are possible matches for the manager to compare with the POS records, or to refer to support. They never block, approve or reject a claim, and never link, change, credit or void a purchase by themselves. No customer is named beside them. Matching by receipt stays authoritative.

**Parking by shop (revision R17, owner decision 42).** Each shop records whether staff can suspend a bill in its POS: supported, unsupported or unknown. Unknown is the default until the retailer confirms it. Only a supported shop can park a sale; elsewhere the cashier waits or completes without the discount. The retailer's owner sets it during shop onboarding and may change it later, with an audit record. A change applies to new sales; a sale already created keeps the capability it started with. A cashier cannot override the setting.

Evaluate the sale against the program rules, paid coverage and expiry at the original purchase time. If delayed posting completes a program after expiry, give that customer seven calendar days from the reward-ready notification to collect. Display the individual deadline and allow collection-only access. The program stays closed to new earning. Outage credits cover ordinary loyalty only. Test a receipt submitted twice, a competing claimant and a purchase in the final minute of a program.

After credit has been awarded, the cashier alerts the shop manager about any error. The manager corrects the purchase and records the reason. The customer sees the adjustment in their history.

## Customer signup and checkout

1. A customer creates one app account using Google, Apple ID, Facebook, or a mobile number.
2. At checkout, the cashier enters the qualifying purchase details, selects any applicable offer, and generates a single-use purchase QR code.
3. The first successful purchase claim automatically enrolls the customer in each program receiving credit. One scan records the purchase, eligible program progress and any applicable approved offer. For promotional sales return to the tiles after settlement confirmation; for ordinary purchases return after the first scan is registered. For an ordinary purchase the shopper scans once, opens the app or the mobile claim page and signs in to receive credit. If signup is pending, keep the same private claim link valid until the earlier of 24 hours or program end and release the cashier immediately.
4. For capped or customer-specific offers, require a signed-in account and verified WhatsApp number before granting the discount. Web and app use the same account. The cashier can park the pending sale and start the next one. Check eligibility and inventory atomically when the customer confirms. No slot is consumed on anonymous scan. Resume the sale by reference before handing over the benefit. If the cashier settles without the offer, close discount eligibility atomically and allow ordinary loyalty credit. Retries cannot duplicate a grant.

5. When creating an offer, the retailer decides whether purchases using it also earn loyalty credit. Customers see this rule before checkout.

**An unfinished purchase on the same phone (revision R21, owner decision 47).** The phone or browser keeps one pending purchase. If the shopper opens another purchase code while a claim for the kept purchase was sent and its outcome is not yet known, and its claim time has not ended, Tornaki warns them before the new code is used: **You have an unfinished purchase**. Returning to the previous purchase is the main action and leaves the new code unused; continuing with the new purchase is a separate, explicit choice, and only a usable answer for the new code replaces the kept purchase. If the new code is refused, has expired or its answer is lost, the kept purchase stays. When the unfinished purchase belongs to another account, or to nobody signed in, the warning says only that one is unfinished, never whose it is or what it holds. Nothing changes the claim deadlines, the one-time use of a code or the one kept purchase. *Clarified by revision R22 (owner decision 48):* that other account may still continue, explicitly, after this generic warning; the warning explains that continuing may remove the earlier purchase's recovery information from this browser, and the second customer never submits the earlier customer's claim. A usable answer is a complete one, with everything the purchase page needs; an incomplete or malformed answer replaces nothing, and because it does not show whether the code was used, the code is not sent again by itself.

**Promotional sale settlement.** Offer approval displays **Offer approved · awaiting payment** and holds the slot against the cap. After successful payment in a nonintegrated POS, the cashier selects **Confirm paid**, verifies the receipt reference and returns to the tiles. An integrated POS can send the equivalent verified payment event. Record the actor, time, receipt and final state. Release earned credit for use when settlement is confirmed. Approval, settlement and void are individually idempotent, and competing settlement/void requests can produce only one final outcome.

Before settlement, the issuing cashier or same-shop manager may select **Void** after verifying the POS bill was cancelled or payment failed. Reverse any provisional credit and release an active offer slot exactly once. After settlement only a manager can record a return under the returns flow. If connectivity fails after POS payment, preserve the sale reference, show **Settlement pending**, and recover server state before retrying Confirm paid. Keep the slot held; the 10-minute unapproved parking timeout does not void an approved discount. The manager reconciles unresolved sales against POS receipts at shift close. Cover payment failure, lost acknowledgement and simultaneous confirm/void in launch tests.

Maintain a ledger of earning, redemption, reversal and correction entries. Link each entry to its customer, program, originating transaction and authorizing actor. Correct mistakes with linked adjustments and derive progress from the ledger so the customer, manager and support agent see the same history.

## Returns and reward eligibility

When a refund is recorded, the app automatically recalculates progress in every still-in-progress program credited by the original purchase. For a partial return, the items kept continue to count under each program’s earning rules. For example, returning one cup that earned one stamp moves a customer from 7/10 to 6/10. When publishing a program, the retailer chooses what happens if a return takes the customer below the threshold after earning a reward but before collection. The retailer may honor the reward until its original deadline or pause collection until the customer qualifies again within the program dates. Customers see this rule in the terms before purchasing. If a customer has already collected the reward and a return takes them below the qualifying threshold, the app links the return to the collected reward and sends the case to the shop manager. The manager reviews the case and records the resolution.

**Returns, corrections and their review (revision R23, owner decision 51).** Only an authorized manager of the shop where the purchase was made records or corrects its return; another shop or retailer cannot. Every return carries a reason, and the POS return or refund reference whenever the original purchase carries a POS receipt reference; no receipt photograph is required. Tornaki remembers each purchase's original inputs and every return and correction of them, and computes what the remaining items or spend earn under the purchase's original published program version and earning rules, so several partial returns, visit minimums and whole earning units stay exact. A return in a program that has already ended is recorded against the purchase but does not recalculate that program: closed history, earned rights and approved exceptional pickup windows stay as they are. A manager correction restates what the customer actually bought, with a mandatory reason; Tornaki computes the difference, which may raise or lower the credit, only while the program is open. A mistaken return is corrected by a new, traceable record; recorded purchases and ledger entries are never rewritten, and no free-form balance change exists. A returned purchase that used a limited promotional offer keeps that offer consumed: neither the offer slot nor the customer's once-per-number use is restored, and the return is linked to the redemption for reporting. When a return takes a customer below the threshold after collection, the collection record stays, the progress is recalculated, the return is linked to the collected reward and the shop manager records one outcome with a reason: kept by the customer, settled with the customer at the till, or other with an explanation. The customer sees the outcome, and it brings no automatic penalty, negative balance, ban or financial liability.

**The POS refund business date (revision R24, owner decision 52, D5).** Whenever a POS return or refund reference is entered, the manager also enters the business date on which that refund was made in the POS. The form starts with the purchasing shop's current business date, and an earlier legitimate date can be chosen; it can be neither before the original purchase's business date nor after the shop's current business date, and no maximum return period is imposed. One POS refund is one refund for the retailer, the purchasing shop, that refund business date, the till and the reference as written (leading zeros count): entered again on another day or under another operation, it is refused as already recorded, while the same reference on another business date or till is another refund. Tornaki keeps the refund business date apart from the original purchase's business date and from the moment it recorded the return, with the manager, the till, the reason and the purchase. A return without a POS receipt on the purchase keeps the reference optional, and no receipt photograph is required.

## Notifications and promotional offers

| Trigger | Audience and behavior |
|---|---|
| Nearby, Basic plan | A participating shop can reach nearby members of its program. Joining through one participating shop makes the customer eligible at the others. |
| Nearby, Platinum plan | A shop can reach eligible nearby app users, including people who have never purchased from it. |
| Inactivity | One timer runs per customer per program. A purchase at any participating shop restarts it. |
| One-time promotion | A Platinum shop can promote a one-time offer by push to customers opted into that brand’s marketing. The cashier can attach it to the purchase QR at checkout. |

Background nearby alerts are pilot features on every tier. Foreground discovery and consented campaign pushes are the launch paths. Nearby notifications require the customer's location and notification permissions. Nearby reminder settings are fixed at 7 days and 50 m on Basic. Growth offers intervals of 3 or 7 days and a radius slider up to 300 m. Platinum offers 24 hours, 3 days, 7 days, or every nearby visit, and a radius slider up to 1 km. In every-visit mode, a return to a shop qualifies after at least 30 consecutive minutes outside its radius.

For fixed intervals, the last nearby alert starts one timer per customer and program across all participating locations. Passing another branch during that interval does not trigger a repeat. This is separate from the inactivity timer based on purchases. Customers can mute one program or all marketing from a brand and continue earning and collecting rewards. When several shops qualify simultaneously after preferences and timing checks, send one grouped notification that opens the list of eligible updates.

Once a customer earns a reward, their next eligible nearby reminder for the program becomes a collection reminder. The existing timer and mute preferences still apply. Nearby reminders for that completed program stop when the reward is collected or expires.

**Marketing consent for reminders (revision R14, owner decision 23).** Brand-specific marketing consent, off by default, is required for every nontransactional message: promotional offers and campaign messages; inactivity reminders; progress-based and near-completion reminders; nearby shop and program reminders; and unsolicited reward pickup and collection nudges, including the collection reminder above. Separate from marketing, and sent without that consent: authentication and verification messages, factual purchase receipts, factual reward-earned confirmations, requested pickup confirmations, and complaint responses and resolution notices. A transactional message never carries promotional content that would bypass marketing consent. Existing consent records, withdrawal, quiet hours, daily and per-brand limits and eligibility rules still apply, and operating-system notification permission still governs push delivery. Turning marketing off never removes earned loyalty rights or access to transaction information. Background proximity stays a pilot under its permission and market restrictions, and program expiry, subscription freeze and notification eligibility rules are unchanged.

**Following a brand is consenting to its marketing (revision R29, owner decision 61, D7 and D8).** Explicitly opting into a brand's marketing is following that brand for marketing purposes; there is no separate follow state. A customer may opt into a brand's marketing without being a loyalty member or having made a purchase, and such a customer may qualify as an eligible non-member where the plan permits it. Membership, enrollment, purchases, QR claims, discovery, location permission, notification permission and installing Tornaki never grant marketing consent.

**Marketing channels (revision R30, owner decision 61, D9 and D10).** The approved marketing delivery channels are mobile push notifications and the in-app marketing updates list. Email, WhatsApp and SMS marketing are not authorized. Transactional communications, including verification, security and operational messages, stay separate from marketing and unchanged.

**Asking for consent after enrollment (revision R31, owner decision 62A, D8).** A successful purchase claim that creates the customer's first enrollment in a brand or applicable loyalty relationship may serve as the "immediately after enrollment" moment at which marketing consent is asked. The purchase and enrollment are confirmed first and the brand is named. The opt-in is optional, starts unticked and carries the approved wording. It never affects the purchase, enrollment, loyalty progress or reward, and declining or ignoring it costs the customer nothing. It is never repeated after every purchase, and it respects existing preferences and earlier withdrawals. **Once per brand (revision R32, owner decision 63, D4):** the invitation appears once for each brand, after the customer's first enrollment in it, however many of that brand's programs the customer joins later.

**Time zones and several devices (revision R27, owner decision 59).** The customer's local time zone is detected automatically from the time zone configured on the customer's app device (an IANA zone such as Asia/Beirut); the customer does not maintain a home zone, and a manual override is deferred. Tornaki's server clock (UTC) stays the authoritative business clock: a phone's clock never decides QR validity, purchase eligibility, reward or collection deadlines, campaign eligibility, marketing allowances, subscription validity, claim deadlines or any financial operation. GPS, coordinates, IP location and outside time-zone services are never used to determine or check a customer's zone, and a reported zone is not treated as the customer's real location. The approved marketing limits (three per shopper local day, one per brand, quiet hours from 21:00 to 09:00) are protected three ways at once: within the customer's accounting day, which keeps its zone while open and is never shorter than 23 hours, so a change of zone or device cannot reopen an allowance; within the customer's current local calendar date; and within each receiving device's own local calendar date. A device whose own date already has three marketing notifications, or one from that brand, receives nothing more that date; quiet hours are checked on each device in its own zone; other devices may still receive. Purchases, opening hours, program schedules and campaign schedules keep their own shop, program or campaign zones, and future schedules keep their intended local time if a government changes its zone's rules, without changing past records.

## Completion, collection, and history

A customer can complete the conditions in a single day. Buying all ten qualifying cups on June 15 earns the reward immediately. Each customer earns the reward once per named program and receives a completion badge that stays in their history.

| Outcome | Customer record |
|---|---|
| Customer meets the condition | Completed, with a badge. The reward awaits collection until the program ends. |
| Cashier verifies the earned reward | The customer opens the earned reward and shows its short code. The cashier enters the code in the program tile to verify eligibility and see the exact reward to hand over. |
| Cashier hands over the reward | The cashier displays a single-use collection QR. The customer scans it to confirm receipt. The QR is valid for five minutes. If it expires unscanned, the reward remains available until its collection deadline and the cashier can issue a fresh QR. |
| Program ends before collection | The reward expires. The customer keeps the badge and completed history. |
| Program ends before the condition is met | The history records the program as incomplete, with progress such as 8/10 cups. |

The program ends automatically on its published end date. Both earning and ordinary reward collection close at that deadline. Show the exact collection deadline when the reward is earned. Preserve completed and incomplete program history.

**Collection with customer confirmation (revision R23, owner decision 51).** The customer opens the earned reward and shows its short code; the cashier enters it; Tornaki checks the reward and holds it for that cashier against any simultaneous collection; the cashier sees the exact reward, hands it over and shows a single-use collection QR; the customer scans it with the phone's camera and confirms receipt, and only then is the collection recorded, once. The cashier can never mark a reward collected. **Only the customer confirms receipt (revision R24, owner decision 52, D4):** no cashier, manager, retailer owner, Tornaki support employee or administrator can mark a reward collected, and no staff-side way to do so exists; a cashier may report a handover the customer did not confirm, a manager may investigate and release a wrongly held reward with a mandatory reason, and support may investigate complaints and coordinate remedies within its permissions. A reward paused after a return can never be collected through any path; the pause ends any handover question still open, keeping its history, and the customer keeps every complaint right. A collection QR is valid until the earlier of five minutes after it is shown and the reward's collection deadline (a QR shown at 23:57 before a 23:59 deadline lives two minutes); none is shown after the deadline. A QR that expires unscanned releases the hold, and while the reward stays eligible and within its deadline the cashier can show a fresh one. If the customer leaves without confirming, the cashier may report the handover: the attempt history is kept, other collection attempts are blocked, nothing is marked collected and the customer is asked in the app whether they received it; answering yes records the collection, answering no ends the hold and keeps the reward and every complaint right, and the manager may release a hold for a reward that was not handed over. Collection is limited to the participating shops of the same program and continues during a subscription freeze. The loyalty wallet holds loyalty records only, with no monetary or stored value.

## Refused reward and support

The customer can report a refusal from the reward record. The shop manager has 24 elapsed hours from the time the customer files the complaint to give a first response, including weekends. If the manager misses this deadline, the case automatically escalates to platform support. Investigation may continue after a timely first response. The customer can also escalate if the case remains unresolved.

If the retailer’s subscription expires with a reward complaint still open, platform support takes over immediately, even if the manager’s 24-hour response window is still running. If the complaint is upheld, support coordinates pickup with the retailer.

If the customer reports the refusal before expiry and the manager or support upholds it, that customer has seven calendar days to collect the earned reward, starting when the app notifies them that it is available for pickup. The program's published end date still applies to everyone else.

**Complaint handling (revision R23, owner decision 51).** A complaint is text only. The manager may uphold or reject it with a reason; a generic automatic acknowledgement is not a response. An upheld complaint filed before expiry keeps the later of the customer's existing collection deadline and seven calendar days, in the program's time zone, from the confirmed in-app notice that the reward is available; it never shortens an entitlement or an earlier individual extension, and it applies to that customer only. The customer may escalate an unresolved complaint to Tornaki support at any time, and after a rejection until the later of seven calendar days from the rejection notice and the reward's collection deadline. The 24 elapsed hours, weekends and holidays included, the automatic escalation of a missed first response, the immediate support takeover when the retailer's subscription actually expires (paid coverage ended without renewal, or a cancellation took effect; a freeze is not expiry) and the preservation of disputes and their timers through a freeze are unchanged. A minimal Tornaki support role with MFA handles escalated complaints: queue, case, investigation and pickup notes, uphold or reject with a reason, resolution history, with audited access. Retailer staff see only the case and purchase references, the reward, times, the shop and necessary operational details, never the customer's name, phone or account; support may see a masked phone number; every staff read of these records is audited. Complaint and pickup notices are transactional.

## Recommended plan features for review

The nearby intervals and radii are confirmed pilot settings. Background delivery is subject to field and policy validation. All three plans include one shop, additional shops at the chosen plan’s rate, shared programs across selected locations, purchase and reward QR codes, badges, history, and complaint handling.

| Feature | Basic | Growth | Platinum |
|---|---|---|---|
| Loyalty mechanics | Stamps and threshold points | Growth reminders and reporting at launch. Wheel in pilot | Growth mechanics plus capped offers. Branch passports in pilot |
| Nearby audience (background pilot) | Program members | Program members | Members and eligible nearby non-members |
| Nearby radius (background pilot) | Fixed at 50 m | Slider up to 300 m | Slider up to 1 km |
| Nearby reminder interval (background pilot) | 7 days | 3 or 7 days | 24 hours, 3 days, 7 days, or every qualifying visit |
| Sending hours | During shop opening hours | Choose days and hours within opening hours | Also schedule one-time offer campaigns |
| Inactivity reminders | After 30 days if the program is still active | Choose the interval per program | Same as Growth |
| Promotional pushes for one-time offers | Unavailable | Unavailable | Included |
| Reports | Members, completions, rewards collected | Adds repeat purchases and comparison by location | Adds new customers acquired and offers redeemed by campaign |

For example, Growth could remind a member with 8 of 10 stamps during a retailer-selected window. Platinum could invite an eligible nearby non-member to try an offer, then track whether that person claims it at checkout. Participating shops share the program’s fixed-interval reminder timer for each customer.

## Research and proposed launch pricing · December 8, 2026

Lebanon is the initial market for pricing research and retailer outreach. Published monthly prices provide benchmarks. Merchant willingness to pay, support costs and local app usage still need validation.

| Benchmark | Published monthly offer |
|---|---|
| [MenuFlex, Lebanon](https://loyalty.menuflex.app/en) | $19 for one branch, $49 for two, $99 for five. Extra branch $10. Its digital stamp cards work without installing an app. |
| [Loopy Loyalty](https://loopyloyalty.com/pricing/) | $25 for one location, $69 for three, $95 for ten. Unlimited customers on all plans. |
| [Loyalzoo](https://loyalzoo.com/pricing/) | $77 Grow with stamps or points and basic marketing. $167 Smart adds targeting and advanced reporting. Includes broader membership functionality. |

| Pilot price proposal | Basic | Growth | Platinum |
|---|---:|---:|---:|
| First shop per month | $10 | $20 | $30 |
| Each extra brand-location per month | $5 | $8 | $12 |
| BRF with six shops per month | $35 | $60 | $90 |

Lead with loyalty on Basic, automated return visits on Growth and measurable offer discovery on Platinum. Keep member and cashier fees out of the pilot. Offer Growth merchants progress-based and inactivity-based targeting. Define a new customer in Platinum reports as a first recorded purchase for the relevant brand. Launch discovery in the foreground and offer consented campaign pushes as available. Pilot background proximity before selling it. Apple requires explicit in-app consent and opt-out for marketing pushes. Google Play restricts background location to core user-benefiting functions and disallows location requests solely for ads or analytics. Android geofence events can arrive minutes late. [Apple review guidelines §4.5.4](https://developer.apple.com/app-store/review/guidelines/) · [Google Play background location](https://support.google.com/googleplay/android-developer/answer/9799150) · [Android geofencing](https://developer.android.com/develop/sensors-and-location/location/geofencing)

Pilot in one retail area. Record reviewer minutes per brand and location, complaint volume and time spent resolving escalations before considering verification fees. Measure first-scan-to-claim completion, nearby opted-in audience, campaign-linked first purchases, support cost and paid renewal. Use these to assess the permanent prices and the value of Platinum before broader rollout.

## Expanded feature recommendations · December 8, 2026

The following catalog includes future features. Threshold points use the published earning schedule and unlock one named reward within the program dates. Only schedule an inactivity reminder if it can fire while the program is active. Manager drafts and owner publication apply across tiers. Each tier includes the capabilities of the preceding tier. A retailer buys one tier for its account and adds brand-locations at that tier’s rate.

| Capability | Basic | Growth | Platinum |
|---|---|---|---|
| Earning | Units purchased, qualifying visits, or points on eligible spend | Category-specific earning, distinct-day challenges, scheduled bonus points | Multi-step missions and branch passports within one brand |
| Rewards | One free item, fixed discount, or percentage discount at completion | Customer chooses one of several rewards, or earns one spin at completion | Branch-specific physical prize allocation and campaign budgets |
| Audiences | Members of the participating program | Groups by progress, last purchase, or earned-but-uncollected status | Eligible nearby non-members and brand-scoped first-purchase campaigns |
| Messages | Standard inactivity reminder and nearby member reminders | Selected days and hours, near-completion and expiry reminders | Scheduled one-time offer campaigns, in-app discovery, eligible audience estimate where available |
| Campaign operations | Cashier purchase and collection QR codes, manager corrections with reason | Duplicate a seasonal program, preview rules on sample purchases, branch comparison | Campaign calendar across brands and redemption caps per offer or branch |
| Reports | Enrolled, completed, collected, expired, disputed | Completion rate, collection rate, repeat visits, time to completion, location filters | Campaign-linked first purchases for each brand, reward cost and cost per attributed first purchase when cost data is supplied |

### Program template catalog

| Tier | Template | Example and business rule |
|---|---|---|
| Basic | Item stamp card | Ten qualifying coffee cups unlock one reward. Three cups on one receipt earn three stamps. |
| Basic | Visit card | Five qualifying transactions, each with eligible transaction spend greater than or equal to the published minimum, unlock a gift (revision R13: with a $5.00 minimum, $4.99 earns no visit and $5.00, $5.01 or $50.00 each earn one visit). For separate shopping days, use a distinct-day rule. |
| Basic | Spend target | Earn one point per eligible dollar. At 100 points choose the published reward. Points belong to that named program. |
| Growth | Category discovery | Buy an item from each of two selected categories during the program. Two items in the same category complete one condition. |
| Growth | Quiet-hours points | Give double points on Tuesday afternoons toward the same completion threshold. End the multiplier on schedule. |
| Growth | Return-visit challenge | Buy on three different days within the published dates. Three receipts on the same day count for one day. |
| Growth | Reward choice | On completion choose a free drink or a discount. Choosing and collecting one closes the entitlement. |
| Growth | Completion wheel | Meeting the published condition unlocks one spin. The proposed wheel assigns one available prize and records the outcome for collection and support. Define prize availability and substitution before release. |
| Platinum | Branch passport | Complete one qualifying purchase at each of two selected Dior shops to earn one gift. Separate Guerlain programs keep their own progress. |
| Platinum | Referral | Later option. A referral qualifies after the invited customer’s first verified brand purchase. Define returns and self-referral handling before launch. |
| Platinum | First-purchase offer | Publish a gift-with-purchase offer for the first 30 qualifying claims. Show availability, stop issuing once allocated, and honor issued claims through their stated collection period. |

**Visit card minimum (revision R13).** A transaction qualifies for a Visit card when its eligible transaction spend, in the program currency and exact minor units, is greater than or equal to the published minimum. One qualifying transaction earns one visit, however many items it contains; legitimate separate transactions on the same day may each qualify; the same transaction never credits the same program twice. A distinct-day condition is a separate advanced mechanic, and one reward per customer per named program is unchanged.
A reminder triggered by progress or inactivity can operate without location. Nearby delivery has separate consent, platform eligibility, and reliability requirements. Test nearby delivery at the confirmed plan radii and group simultaneously eligible shop updates. A merchant's upgrade should never change a customer’s marketing preferences.

### Checkout and measurement

Start with cashier-entered quantity or eligible spend. Enable category rules only where the cashier can select from a short, maintained product list or a POS supplies item data. Record qualifying purchase reversals with a reason. Keep spending, redemption and reporting scoped to the selected brand and program. Show the same terms to cashiers and customers, including participating shops, time limits and offer stacking. Any promotional stock cap must be visible before commitment. Earned loyalty rewards remain subject to the agreed collection and complaint rules.

Use the checkout funnel to explain results: first scans, successful claims, customers making a second recorded purchase, program completions and verified collections. Compare equivalent cohorts or periods. Platinum can show distinct first recorded brand purchasers tied to a campaign. Cost per attributed first purchaser equals recorded campaign cost divided by that count. A claim is evidence of redemption, not proof of incremental sales. A later holdout test can estimate additional purchases caused by a campaign.

### Delivery priorities

Launch with Basic earning rules, the shared QR and support flow, Growth reminders and branch reporting, and Platinum capped offers and campaign redemption reporting. Pilot the wheel, branch passports, referrals and POS imports after checkout works reliably and retailer demand is demonstrated. Brand VIP status and birthday benefits are later options. VIP status would require a separate decision about status duration and eligibility across named programs.

### Feature research

- Square documents visit, spend, item and category earning. Its reports can break down loyalty activity by location. [Earning rules](https://developer.squareup.com/docs/loyalty-api/loyalty-programs) · [Loyalty reporting](https://squareup.com/help/gb/en/article/6467-view-your-square-loyalty-metrics)
- LoyaltyLion documents purchase and birthday rewards, product bonuses, customer segments and activity-triggered campaigns. [Program rules](https://help.loyaltylion.com/collections/build-your-program) · [Segments and flows](https://help.loyaltylion.com/en/articles/2064301-navigating-loyaltylion)
- Talon.One documents one-time achievements and progress against a target. [Achievements](https://docs.talon.one/docs/dev/concepts/entities/achievements)
- Smile lists referrals, VIP programs, bonus events and product rewards. [Plan features](https://smile.io/pricing)
- Voucherify documents issuance caps, redemption limits, promotion budgets and stacking controls. [Monitoring](https://www.voucherify.io/promotion-monitoring) · [Promotion rules](https://www.voucherify.io/promotion-engine)

## Languages, frameworks, and deployment

| Component | Launch choice | Responsibility |
|---|---|---|
| Customer and cashier mobile app | React Native and TypeScript | One iOS and Android codebase. Customers scan and claim. Cashiers issue QR codes at assigned shops. The API authorizes each operation. |
| Device integrations | Swift for iOS, Kotlin for Android | Use native modules where needed for Core Location, Android geofencing and app links. Share the screens in React Native. |
| Public website, retailer dashboard and admin interface | Next.js, React and TypeScript | Export static web assets to S3 and deliver through CloudFront. Authenticated screens request live data from the API. |
| Backend | Node.js, NestJS and TypeScript | One modular REST API with an OpenAPI specification for accounts, shops, subscriptions, loyalty, offers, checkout and complaints. Keep API instances stateless so either can handle a retry. |
| Database and reporting | Managed PostgreSQL and SQL migrations | Keep the purchase record, loyalty credit and attached offer redemption in one transaction. Unique claim identifiers prevent duplicate credit. Use SQL for initial retailer reports. |
| Background jobs | NestJS worker with a durable PostgreSQL queue | Schedule reminders, expiry and campaign deliveries. Bound worker concurrency and database connections to preserve checkout capacity. Retry jobs safely across worker tasks. |
| Identity and communications | Google, Apple and Facebook sign-in, Meta WhatsApp Cloud API, Firebase Cloud Messaging with APNs on iOS, Amazon SES | Link login methods to customer accounts. *Revision R34 (owner decision 77):* a customer may add Google, Apple or Facebook, one of each, and remove them while one usable method stays; each change needs a sign-in of the last ten minutes or a confirmation for that change alone. WhatsApp can be neither added nor removed until account recovery exists. Accounts are never merged. Use WhatsApp for phone verification, push for app alerts and SES for transactional email. Microsoft 365 serves the four business mailboxes. |
| Build and release | Git, GitHub, GitHub Actions and Docker; Docker Compose on Lightsail at Launch and Growth; ECR and ECS Fargate at Scale | Keep mobile, web, API and worker in one repository. Build and test each change. Run the migration once, then roll the API and worker independently with health checks and rollback: container restarts on Lightsail, task definitions on ECS. |

Use an HTTPS claim link on the platform domain. Apple Universal Links and Android App Links open installed apps. For a new installation, the landing page retains a private pending claim that the customer can reopen after signup. Verify the full flow on both platforms, including retries and the existing first-scan and claim deadlines.

For nearby alerts, monitor a shortlist of shops on the device. The backend checks consent, membership or discovery eligibility, the retailer’s active plan, and the reminder interval. Pilot the 50 m setting in malls on locked iOS and Android phones and measure missed, late and wrong-shop alerts before marketing background performance.

### Production reliability and security

Use the staged release and recovery design above. Before each stage goes live, validate origin TLS, service availability in Frankfurt, recovery permissions and the staged operating budget; validate failover latency from the Growth stage.

Before paid launch, load-test checkout at twice the forecast busy-hour peak while a campaign is sending. From the Growth stage, take one server or API task out of service during the test. Proposed acceptance targets are a confirmation within two seconds for 95% of purchase scans on representative mobile connections and zero lost or duplicate confirmed purchases. Exercise database failover and restore a backup into an isolated environment. Track scan latency, claim errors, job backlog and database saturation. Assign alert ownership and document rollback and recovery steps.

| Area | Required control |
|---|---|
| Retailer and shop access | Enforce tenant, assigned-shop and role checks on every API operation. Test cross-retailer and cross-shop isolation. Require MFA for retailer owners and platform administrators. |
| QR and billing integrity | Use unpredictable, single-use expiring tokens. Atomically claim rewards and purchases. Verify payment webhook signatures, deduplicate events, and audit refunds, adjustments and permission changes. |
| Private data and credentials | Encrypt traffic and stored records. Restrict database access to the application servers or authorized task security groups. Keep verification evidence in private S3 storage with short-lived access links. Restrict secrets to the services that need them and exclude tokens, verification codes and sensitive documents from logs. |
| Abuse and maintenance | Rate-limit sign-in, verification sends and claim attempts. Rebuild and patch container images and dependencies, and patch Lightsail server operating systems at Launch and Growth. Monitor checkout health with Grafana Cloud Pro, mobile crashes with Firebase Crashlytics, AWS infrastructure signals with CloudWatch, and AWS threat findings with GuardDuty. |
| Account deletion | Provide an in-app deletion request and a public web request page. Define verification, handling of open disputes and applicable retention obligations. [Google Play user data policy](https://support.google.com/googleplay/android-developer/answer/10144311). *Revision R23 (owner decision 51):* the request is made signed in and recently authenticated (the public page leads to sign-in), shows pending rewards and open complaints, needs explicit confirmation, and is recorded and acknowledged with a status; submitting it deletes, anonymizes, disables and signs out nothing, and outstanding rewards and disputes stay usable. Processing and final retention periods wait for legal confirmation; indefinite retention is not an approved production policy. *Revision R33 (owner decision 75):* in the app, a customer whose sign-in is older than ten minutes confirms with any sign-in method linked to the account, without signing out. The confirmation counts for ten minutes, once, for this request only; a number kept only as a contact is never enough. |
| Location privacy | Request consent, honor opt-outs, and retain only the location events necessary to deliver the feature. |

Keep shared rate limits in PostgreSQL until the Scale stage, then use Valkey. Keep ClickHouse, Redshift and Kubernetes/EKS deferred. Revisit an analytics store when reporting competes with checkout. At the Scale stage, configure ECS autoscaling and capacity limits from measured peaks.

### Production monitoring and incident response

| Signal | Launch implementation |
|---|---|
| Checkout availability | Use the one-minute/five-minute checkout schedule and ten-minute landing/readiness schedule above. Check the landing page, API readiness and a scripted checkout. The checkout uses a dedicated test retailer to issue a QR, claim it, retry and verify exactly one credited purchase. Isolate synthetic records from billing, merchant reporting and customer notifications. |
| Cashier experience | Measure real scan-to-confirmation latency and successful claims. Track the 95th percentile against the proposed two-second target. Classify expired QRs separately from unexpected errors. |
| Mobile stability | Use Firebase Crashlytics for iOS and Android. Track crashes by release, operating system and customer or cashier workflow. |
| Billing and delivery | Alert on stuck renewals, payment webhooks that fail or remain unprocessed, unusual push-provider errors, and SES bounces or complaints. Assign each alert an operator and a recovery action. |
| Workers and providers | Alert on the age of the oldest queued job, failed WhatsApp verification sends and delayed loyalty reminders. |
| Hosts, database and security | Track healthy server or task count, restarts, storage capacity, database connection pressure and backup freshness. Send sustained checkout failures and high-severity GuardDuty findings to the responsible operator and verify alert delivery. |
| Privacy and cost | Exclude claim tokens, authentication codes, phone numbers and precise customer locations from telemetry. Review ingestion, synthetic usage and the first invoice before revising the budget. |

The updated synthetic schedule forecasts 86,400 executions per 30 days. Track billed duration, extra probes and retries. [Synthetic billing](https://grafana.com/docs/grafana-cloud/platform/pricing-and-usage/synthetic-monitoring/)

## Recommended launch decisions

### Retailer and customer experience

| Question | Recommended launch rule |
|---|---|
| How do points work? | A retailer publishes an earning rate, rounding rule and threshold. For example, one point per whole dollar of eligible spend, with 100 points unlocking one named reward. Show progress before and after each scan. Returns reverse the original award. Named programs award once and preserve history across an owner-confirmed end-date extension. Evaluate repeatable cards and spendable wallets as separate products. |
| What happens on lapse or downgrade? | A lapse preserves history and support. Ordinary earning and collection close at the published deadline, with the documented upheld-complaint and post-expiry outage-credit exceptions. Preview a downgrade before confirmation. At renewal clamp future campaign radii, intervals and schedules to the new tier, disable incompatible campaigns and preserve historical progress and dispute records. |
| Who gets a Platinum campaign? | At launch send campaign pushes to customers who explicitly opted into marketing from that brand. Eligible non-members can discover the offer in the foreground. Nearby background delivery stays in pilot. Apply a pilot ceiling of three marketing alerts per customer per day across retailers, group simultaneous alerts, and observe local quiet hours of 9 pm to 9 am. |
| Who can take over a retailer? | Require owner MFA, acceptance by the verified successor, and an audit record. If the owner is unavailable or the business was sold, platform support verifies the legal representative and ownership documents before transferring access and revoking old sessions. Display the operating retailer on each shop and provide a brand-dispute channel. |
| How are shoppers supported? | Launch the core journeys and help content in Arabic and English with right-to-left layouts. Offer in-app cases and support email. The retailer is responsible for reward fulfillment. Platform support investigates unresolved refusals or closure and may suspend promotions. Publish escalation and remedy terms following legal review. |
| When does shop billing begin? | Retain payment before adding a shop and the refund for final rejection. Target an initial verification response within two business days. Show pending status and measure review time before introducing fees. |
| Which plans and prices? | Pilot Basic, Growth and Platinum at $10, $20 and $30 monthly with $5, $8 and $12 per extra shop respectively. Keep existing three-month and annual terms. Show renewal prices before purchase. Revisit regional prices, trials and negotiated chain contracts using actual conversion and retention. |
| How does the wheel work? | Pilot a single spin after completion with published prize availability and an explicit collection deadline. Reserve inventory atomically and replay the original outcome on retry. Release only after operational and jurisdiction-specific promotion review. |

### Implementation and operating decisions

- **Identity and checkout.** Validate Cognito Lite by testing all four sign-in methods, WhatsApp verification and MFA recovery. Use revocable server-side sessions, short-lived access tokens and an assignment check on each cashier operation. Use the bounded long-polling flow specified in follow-up 10 and the checkout load model.
- **Mobile delivery.** Pilot React Native with Expo development builds on physical devices. Validate native geofencing, deep links and crash reports before selecting the release toolchain. Version the API, publish the minimum supported build and test compatibility before raising it. Use localization files shared by language teams.
- **Data and operations.** Use bounded database connection pools, tenant isolation tests, a cross-host rate limiter and OpenTelemetry request IDs across the API and worker. Verify required geospatial extensions on the chosen database. Add dependency scanning, encrypted secret storage, infrastructure as code, a dedicated production account from Launch (with a separate staging account from the Scale stage), CloudTrail, root MFA and budget alerts. Send transactional email from a dedicated authenticated subdomain.
- **Recovery and paging.** Targets follow the stage. At Launch, restore a failed server or database from backup within about one hour, with up to five minutes of data loss, follow the till outage procedure, and publish no uptime commitment. From Growth, target zero lost confirmed purchases and service recovery within five minutes for a host failure. At every stage, target at most five minutes of loss and one hour to restore after database corruption, within the primary region. During regional loss at Launch and Growth, identity and checkout may be unavailable until Frankfurt recovers; Ireland backups target at most 24 hours of lost data. At Scale, adopt an eight-hour full-service regional restoration target only after an Ireland drill restores identity, database, API, secrets and routing and completes a checkout. Validate targets with timed drills before publishing commitments. Name a primary and backup on-call contact and publish a retailer status page.
- **Scale.** At 50,000 shoppers the model implies 200 retailers and 600,000 purchases per month. Validate the two-second checkout target under peak traffic with one API task unavailable. At 50,000 retailers the same assumptions imply 100,000 shops, 150 million purchases, 1.625 billion modeled API requests including the illustrative status traffic and 450 GB of new purchase data per month. These figures exclude location events and notification fan-out. Benchmark the next scale step before growth reaches tested capacity. Evaluate dedicated campaign workers and SQS when backlog threatens timely delivery, replicas when reporting slows checkout, and partitioning when measured table growth warrants it. Use the staged operating budget and measured peak load for capacity approval and stage moves.
- **Revenue and cost.** Under the same two-shop Basic assumption, 200 retailers generate $3,000/month and 50,000 generate $750,000/month before annual discounts, fees and churn. Build a monthly forecast by plan mix, shop count, market, payment costs and retention. Use the staged operating budget, which includes support staff, the help desk, status page, verification checks and AWS support. Fund founder pay, administration, legal work, incorporation, marketing and contracted on-call separately. Model WhatsApp by destination and provider eligibility using current rates.
- **Payments and market readiness.** Apply the worldwide signup objective and EU readiness condition above. Qualify the proposed Lebanese entity and NetCommerce after written confirmation of onboarding, hosted checkout, recurring charges, refunds and credit notes. Pilot a reconciled bank transfer for manual renewal where supported. Activate only after cleared funds. Retain WhatsApp as the phone-code channel and offer social sign-in. Publish supported storefronts, languages, billing countries and support coverage.
- **Privacy and eligibility.** Obtain market-specific review of tax, data transfers, retention, age eligibility, retailer screening and reward liability. Publish consumer terms, retailer terms, privacy notices and data-processing terms. Restrict retailer exports to authorized fields and documented permissions. Decide local rollout eligibility following review.

### Verification before paid launch

Record the chosen AWS region and architecture with regional cost estimates, gateway acceptance and supported currencies, recovery drill results, real-device performance and storefront eligibility. Test capped-offer races, voided redemptions that reopen a slot only once, post-outage credit posting, identity linking, frozen renewals, downgrade enforcement, credit carryforward, refunds after an upgrade, ownership transfer and session revocation before release. Use the staged operating budget above and validate it with regional quotes and measured usage.

## Earlier business-flow wording and review record

The preceding sections govern implementation. This appendix preserves earlier wording, examples, estimates and reviewer proposals for reference. Proposals quoted below have historical status. For example, the current checkout accepts a verified web claim, uses long polling and grants capped offers only after eligibility is confirmed. The December 9 Lightsail figures are historical; the staged operating budget governs.

### Earlier edition · Loyalty_Business_Flow

**Location-based loyalty platform**

> Business flow · Updated December 9, 2026

**Retailer account and subscription**

> On upgrade, the retailer can choose a fresh term of 1 month, 3 months, or 1 year, regardless of its previous term. Before confirmation, the retailer sees the total due for the selected term across the base plan and subscribed shop add-ons. The higher plan starts once the net amount due is settled. All shops share the new renewal date at the end of that term. Credit the unused prepaid value of the base plan and each active shop add-on against the new term. For each line, multiply the actual prepaid charge after discounts by its unused fraction of the paid service period. Preview the credit, new-term price, net amount due and new renewal date. Apply the credit once when the switch commits. For example, with ten twelfths of a $350 annual term remaining, the credit is approximately $291.67. If the credit exceeds the new charge, the handling of the excess must be decided before enabling that switch.

**Creating a loyalty program**

> When publishing a program, the retailer chooses whether qualifying purchases may also earn credit in another program. Customers can see this rule in the terms before buying. If a purchase qualifies for two programs that both allow shared credit, one scan credits both automatically. If either requires exclusive credit, the customer chooses one eligible program after the same scan.

**Cashier checkout**

> Give every purchase a platform transaction ID and record its shop, cashier, time and earning inputs. Capture the retailer’s receipt reference when available and require it for offers classified as high value. Use both references for returns and dispute lookup. Flag unusual cashier issuance, repeat recipients and corrections for manager review.

**Customer signup and checkout**

> 3. A customer with the app scans once. Their first successful purchase scan enrolls them in the relevant loyalty program. The same scan records the purchase and redeems any attached offer. The cashier sees confirmation, applies any offer, and the app returns automatically to the program tiles.

> 4. If the app is missing, the first scan directs the customer to the App Store or Google Play. The cashier app returns to the tiles as soon as the first scan is registered, freeing the cashier to serve the next customer. The purchase stays pending through installation and signup. The customer has up to 24 hours from the first scan to claim it, subject to the program’s published end date, whichever comes first. The customer taps **Claim** to finish without scanning again.

>    For a capped discount granted at the till, atomically consume one offer slot on server confirmation of the first scan, including when app installation is pending. Confirm the discount to the cashier before returning to the tiles. Keep customer enrollment and loyalty credit pending until claim. Expiry of an unclaimed purchase does not release a discount already granted. A retry returns the same outcome and consumes no extra slot. If the cap is reached, show the cashier that the discount is unavailable before applying it.

**Notifications and promotional offers**

> | One-time promotion | A Platinum shop can create a one-time offer and promote it by push notification. The cashier can attach it to the purchase QR at checkout. |

**Recommended plan features for review**

> The nearby reminder intervals and radii are confirmed. Other proposed feature assignments remain under review. All three plans include one shop, additional shops at the chosen plan’s rate, shared programs across selected locations, purchase and reward QR codes, badges, history, and complaint handling.

> | Loyalty mechanics | Stamp programs at launch. Points pending rules | Growth reminders and reporting at launch. Wheel in pilot | Growth mechanics plus capped offers. Branch passports in pilot |

**Expanded feature recommendations · December 8, 2026**

> The following catalog includes future features. Points require an earning and redemption decision before sale. Only schedule an inactivity reminder if it can fire while the program is active. Manager drafts and owner publication apply across tiers. Each tier includes the capabilities of the preceding tier. A retailer buys one tier for its account and adds brand-locations at that tier’s rate.

**Production reliability and security**

> The current cost model assumes two application servers in separate availability zones behind a Lightsail load balancer and an encrypted high-availability PostgreSQL with a standby in another zone. Choose the initial AWS region after measuring checkout latency from Lebanon, the Gulf and representative distant markets. This design covers a host or zone failure within one region. Before paid deployment, compare Lightsail with end-to-end TLS and edge protection against ECS/Fargate, an Application Load Balancer and RDS Multi-AZ in the candidate region. Verify encryption from load balancer to origin, limits on direct origin access, failover latency and checkout performance. Reprice the selected configuration. Define and test separate maximum data-loss and recovery-time targets for host failure, database corruption and regional or account loss. An isolated backup copy needs a restore drill; its frequency must support the selected data-loss target. [AWS load balancer guidance](https://repost.aws/knowledge-center/lightsail-add-application-load-balancer)

> Keep Redis, ClickHouse, Redshift and Kubernetes/EKS deferred. Revisit Redis for measured queue or cache pressure, an analytics store when reporting competes with checkout, and ECS/Fargate autoscaling with RDS Multi-AZ if peak traffic outgrows the tested Lightsail configuration.

**Technology services and monthly operating costs**

> **Production budget, December 9, 2026.** Estimate **$195.35/month** at low usage for redundant production by the first paying shop, plus the **$25 one-time** Android publishing fee. Retain **$224.35/month** as the working budget pending the first usage review. This leaves $29/month for variation. A single-server preproduction setup under the same Grafana allowance would be approximately $123.35/month. All amounts are USD before tax. AWS usage estimates use US East reference pricing. Reprice for the selected deployment region and actual recipient-country mix.

**Workload and scaling**

> **Deferred services.** Standalone EC2, Amazon RDS, Lambda, Redshift and cloud-based location tracking each have a $0 launch allocation. Lightsail supplies compute and PostgreSQL, the app worker runs scheduled jobs, and PostgreSQL supplies initial reporting. Evaluate alternatives when measured demand or recovery requirements justify them.

**Open decisions**

> - Select the AWS region using measured latency and regional prices. Confirm the initial country coverage for mobile distribution and merchant billing.

> - Select a payment gateway supporting Lebanese merchant onboarding, prepaid terms, automatic renewals, prorated additions, refunds and signed payment notifications.

> - The base price and additional-shop rate for each of the three plans.

> - Remaining Growth features and proposed sending-hour controls.

> - Choose threshold points, a spendable balance, or both. Define repeatable cards separately from fixed-date, single-reward programs. Define wheel earning, prize allocation and collection before release.

> - Set a high-value offer threshold, excess upgrade-credit treatment, and dispute and retention rules appropriate to supported jurisdictions.

> - Confirm the billing entity and supported countries with the gateway. Test renewals, failures, proration and refunds before enabling paid activation in each supported market.

### Earlier edition · Loyalty_Business_Flow_Recommended_2026-12-10

**Location-based loyalty platform**

> Recommended launch edition · December 10, 2026

**Cashier checkout**

> Give every purchase a platform transaction ID and record its shop, cashier, time and earning inputs. Capture the retailer’s receipt reference when available and require it for offers classified as high value. Use both references for returns and dispute lookup. Block self-claims by the issuing cashier. Flag unusual issuing patterns, recurring recipients and repeated corrections for shop management and independent platform review. Set cashier and shop limits for promotional redemptions before campaign publication. A verified account-linking flow requires proof of control of both identities and reconciles prior redemptions. Shared devices are review signals. For the pilot require a receipt for capped offers and for other offers worth at least US$25 or a published local-currency equivalent.

**Customer signup and checkout**

> 3. For an ordinary purchase, a signed-in customer scans once. The first successful claim enrolls them and credits the eligible programs. If installation or signup is needed, register the first scan, release the cashier to the program tiles and retain a private claim link. Claim by the earlier of 24 hours after first scan or the program’s published end. The customer taps **Claim** without rescanning.

> 4. **Every capped or customer-specific offer requires sign-in before the cashier grants it**, including first-purchase, members-only and once-per-customer offers. The initial scan opens the same purchase link. An unsigned customer sees **Sign in to use this offer** and the cashier sees **Waiting for customer**. An anonymous scan consumes no slot. After authentication, the server checks the offer dates, verified eligibility, remaining inventory and cashier authorization in one transaction. Evaluate first-purchase eligibility before recording this purchase. On success, consume one slot, record redemption and eligible credit once, then show **Apply offer** and return to the tiles after cashier acknowledgement. A retry retrieves the same result.

>    If the offer expires, sells out, or the customer prefers to leave before signing in, show the reason or allow **Continue without offer**. Confirm this choice with the customer, close the pending discount request and retain ordinary purchase credit under its existing deadline. Serialize this action with redemption so only one outcome can commit. A later signup cannot retroactively activate the till discount.

**Implementation and operating decisions**

> - **Identity and checkout.** Prefer a maintained identity provider or library after testing all four sign-in methods, WhatsApp verification and MFA recovery. Use revocable server-side sessions, short-lived access tokens and an assignment check on each cashier operation. Poll the QR status every two seconds while displayed, backing off on errors and stopping after confirmation or expiry.

> - **Scale.** At 50,000 shoppers the model implies 200 retailers and 600,000 purchases per month. Validate the two-second checkout target under peak traffic with one host unavailable. At 50,000 retailers the same assumptions imply 100,000 shops, 150 million purchases, 1.45 billion modeled API requests and 450 GB of new purchase data per month. These figures exclude location events and notification fan-out. Benchmark the next scale step before growth reaches tested capacity. Evaluate dedicated campaign workers and SQS when backlog threatens timely delivery, replicas when reporting slows checkout, and partitioning when measured table growth warrants it. Compare protected Lightsail and ECS/Fargate with Multi-AZ RDS before selecting paid production.

### Review 1 · Initial gap analysis

<details>
<summary>Read the complete original review</summary>

# Loyalty Platform Gap Review

Dec 9, 2026 · @hadi

The location-based loyalty platform's business flow (dated December 9, 2026) is detailed on billing and checkout, and its cost arithmetic holds. The totals check out: $195.35/month, $2,369 for year one, and every scenario column.

The gaps cluster in five places: how long programs can last, checkout fraud, payments and tax across countries, staff costs missing from the budget, and a hosting setup with a low ceiling.

## The six gaps to fix first

These six would block launch or undercut revenue if shipped as written.

1. **Programs can't outlive the billing term.** A program must end on or before the current term ends, and renewal doesn't extend it. Changing the end date requires a new program, so monthly retailers can only run programs of a month or less.
   - Customers lose their progress at every renewal, so a 10-stamp coffee card can't work. Basic's 30-day inactivity reminder would rarely fire inside a one-month program.
   - Recommendation: let retailers extend the end date once more time is paid, or allow open-ended programs that pause if payment lapses. Prefer extensions: they keep the billing rule simple and protect customer progress.
2. **Each customer earns a reward only once per program.** Ordinary stamp cards and points programs repeat. The "Spend target" template is really a stamp card counted in points.
   - Recommendation: decide whether cycles repeat and whether points work as a balance customers spend. If so, model a ledger of every credit and deduction.
3. **Nothing stops checkout fraud.** A cashier can issue purchase QRs without a sale and scan them with their own or a friend's account. No QR is linked to a receipt, and one person can sign up several times (Google, Apple, Facebook, phone).
   - Recommendation: a receipt or transaction number on each purchase.
   - Recommendation: per-cashier and per-shop issuing limits, and a block on cashiers earning at their own shop.
   - Recommendation: reports that flag unusual activity, and duplicate-account detection by phone number and device.
4. **Payment and tax are listed as open, but they block launch.** [Stripe](https://stripe.com/global) serves only businesses registered in its 51 supported countries and regions; Lebanon isn't one of them. Stripe Atlas can incorporate a US company for founders based elsewhere.
   - Many Lebanese retailers can't keep a card on file for automatic renewal.
   - Selling worldwide brings VAT and GST: EU rates, UAE 5%, KSA 15%, Lebanon 11%.
   - Recommendation: choose the company's country of registration first. Add a manual payment path (cash collection, wallet, bank transfer) and consider a merchant of record or a tax-calculation service.
5. **Staff costs aren't in the budget.** Every brand and location is verified by hand, including calls to mall management. Complaints need a first response within 24 hours, weekends included, so support must be staffed seven days a week.
   - One manual check can cost more than several months of a $5 add-on.
   - Recommendation: add reviewer and support salaries to the budget now, and time each review during the pilot to learn the real cost per check.
   - Recommendation: charge a one-time verification fee per new brand and location, so review cost doesn't eat the $5 add-on.
   - Recommendation: run weekend support on a rota for the pilot. At scale, use a business-verification (KYB) vendor and a document checklist per country.
6. **The plans sell features the document says aren't ready.** The document says to pilot background proximity before selling it. Yet the plans differ by radius and interval, including Platinum's 1 km every-visit alerts to non-members.
   - Basic's fixed 50 m radius is half the 100–150 m minimum that [Android's geofencing guide](https://developer.android.com/develop/sensors-and-location/location/geofencing) recommends.
   - The spinning wheel, Growth's headline feature, is deferred to a pilot.
   - At launch, Growth is mostly reminders and reports. Platinum is capped offers plus in-app discovery while the app is open.
   - Recommendation: sell only what works at launch. Mark proximity alerts as beta and stop using radius and interval as plan differences until the pilot measures missed and wrong-shop alerts.
   - Recommendation: raise Basic's radius to at least 100 m, and lead Growth with targeting and reports rather than the wheel.

## Business flow

The flow leaves key states undefined: what a payment freeze means for customers, what happens at lapse, and how rewards survive a program's end.

- **"Frozen" isn't defined for customers.** After a failed payment, can customers still earn, or collect rewards they already earned? Do the cashier's program tiles turn off? Nothing defines the end state after the last retry: no suspension date, cancellation or data-retention rule.
  - Recommendation: during a freeze, keep live programs scannable and earned rewards collectable; pause only new programs, campaigns and nearby alerts. Suspend the account after 14 unpaid days and delete its data 90 days later.
- **Manual renewal has no lapse rule.** Nothing says what happens when a manual-renewal retailer simply doesn't pay.
  - Recommendation: treat an unpaid manual renewal exactly like a failed automatic one, with the same freeze, reminders and suspension date.
- **No collection window after a program ends.** Earning and collection close at the same moment, so a customer who completes the card on the last evening must collect at once. Add a separate collection deadline.
  - Recommendation: close earning on the end date and collection 14 days later, and show both dates in the program terms.
- **Upgrades forfeit prepaid value.** BRF on annual Basic pays $350 a year ($100 plus five $50 add-ons) and would forfeit about $292 by upgrading after two months. That penalizes the main expansion path and invites chargebacks; credit unused time instead.
  - Recommendation: subtract the unused value of the current plan and add-ons from the upgrade charge, and show that credit on the confirmation screen.
- **Billing starts at different points.** The first shop is billed from approval, but extra shops from the day they're added, before verification. A slow review costs the retailer money, and no review time is promised.
  - Recommendation: take payment when the shop is added but charge only from approval to the shared renewal date, refunding the difference. Promise a review time, such as two business days.
- **There's only one owner.** Nobody else can approve billing or publish programs, ownership can't be transferred, and a lost MFA device has no recovery path. Roles are undefined for brand manager, billing contact, verification reviewer and support agent.
  - Recommendation: allow a second owner, add a support-verified ownership transfer, and issue MFA backup codes. Publish a role matrix covering every retailer and platform role.
- **The cashier lifecycle is undefined.** Define how access is removed when a cashier leaves and how several cashiers share one shop phone. Owners can invite an existing user by ID, so decide whether a customer account can also be a cashier; it matters for fraud.
  - Recommendation: keep cashier accounts separate from customer accounts, sign cashiers out remotely when they're removed, and let cashiers switch on a shared phone with a PIN.
- **Offers on pending claims are unclear.** If the customer doesn't have the app yet, does the cashier give the discount at the till? Does a pending claim take one of the "first 30" slots, and what if it's never claimed?
  - Recommendation: give the discount at the till on the first scan, hold a capped slot for 24 hours, and release it if the claim expires.
- **Returns can't be matched to purchases.** No receipt reference is stored, so it's unclear who records a refund and how it links to the original purchase.
  - Recommendation: capture a receipt number with each purchase and let the manager look up the purchase by it to record the refund.
- **Credit across three or more programs is unclear.** The shared-versus-exclusive rule covers only two programs. Define the outcome when some programs share credit and one doesn't.
  - Recommendation: offer the customer a choice between the exclusive program and the whole set of sharing programs, never both.
- **Brand questions are open.** Can one program span brands? How does discovery show several retailers running the same brand? What happens when a brand owner disputes a retailer's right to use its name?
  - Recommendation: limit each program to one brand at launch, show the operating retailer's name on every shop in discovery, and publish a takedown process for brand owners.
- **The platform has no leverage over reward handover.** Support "coordinates pickup" after an upheld complaint but can't act if the retailer refuses or has closed. The terms need to assign liability.
  - Recommendation: make honoring earned rewards a retailer obligation in the terms, with suspension as the penalty. State in the customer terms that rewards depend on the retailer.
- **Selling worldwide needs basics the document doesn't cover:**
  - Time zones for program end dates and renewal dates. Recommendation: store each shop's time zone and end programs at 23:59 shop time.
  - Shop opening hours, which Basic's sending rule needs but nobody collects. Recommendation: collect weekly hours during location setup.
  - Currency for spend programs, including Lebanon's dual USD/LBP pricing. Recommendation: set one currency per program, and use USD for spend programs in Lebanon.
  - Arabic and right-to-left layout. Recommendation: build right-to-left support into the design system from the first screen.
  - Terms of service, a privacy policy and a data-processing agreement for retailers. Recommendation: have a lawyer draft all three before the pilot.
  - Whether retailers own or can export their members' personal data. Recommendation: keep the platform as the data owner and let retailers export only contacts who consented to that retailer.
  - In-app account deletion, which Apple requires. Recommendation: add it to the profile screen before the first store submission.
  - A minimum customer age. Recommendation: set 16 as the minimum and ask for date of birth at signup.
- **Phone signup is WhatsApp-only.** Customers in markets where WhatsApp isn't common can't verify. Add SMS as a fallback.
  - Recommendation: send SMS only when WhatsApp delivery fails, and promote Google and Apple sign-in to cut code volume.
- **Retailers aren't screened against sanctions lists.** Payment providers will require checks on retailers and their owners, especially in Lebanon.
  - Recommendation: screen each retailer and its owners at signup and at renewal with a screening service. Hold activation on any match until it's reviewed.
- **There's no overall alert cap per customer.** Grouped notifications help, but a mall with many Platinum shops in every-visit mode could still flood a customer.
  - Recommendation: cap marketing alerts at three per customer per day across all retailers, and add quiet hours in the customer's time zone.

## Software engineering

The architecture covers the happy path well but leaves offline checkout, the loyalty ledger and proximity limits undesigned.

- **No plan for poor connectivity.** Mall basements and Lebanese power and internet cuts will hit checkout, and both issuing and scanning a QR need the server. Define the behavior when the connection drops.
  - Recommendation: let the cashier app sign purchase QRs with a per-device key while offline, queue them, and confirm within 24 hours. Flag offline volume in fraud reports.
- **The cashier's "confirmed" signal isn't designed.** Choose polling or a live connection (WebSocket or server-sent events). Check that the load balancer supports it across two servers.
  - Recommendation: start with polling every 1–2 seconds while a QR is open. It works with stateless servers; move to server-sent events only if load requires it.
- **Stamps and points need a ledger.** Record every credit, reversal, correction and return as an entry instead of overwriting a counter. Returns, manager corrections, disputes and audits all depend on it.
  - Recommendation: one append-only ledger table, keyed by customer and program, with balances computed from it. Never update or delete an entry; reverse it with a new one.
- **The billing logic is complex.** Shared renewal dates, prorated add-ons, partial refunds, freezes and retries add up. Build on the payment provider's subscription engine and define rounding and currency precision.
  - Recommendation: keep proration and retries in the provider's engine and mirror only its state locally. Turn every worked example in the business flow into an automated test.
- **Proximity alerts have hard platform limits** ([Android geofencing](https://developer.android.com/develop/sensors-and-location/location/geofencing)):
  - Android caps each app at 100 active geofences per device user, and iOS at 20. The on-device shortlist needs refreshing from coarse location sent to the server, which is location data in its own right. Recommendation: refresh the 20 nearest eligible shops when the phone reports a significant location change, and keep no location history.
  - On Android 8 and later, a background app gets geofence events only every couple of minutes. Recommendation: market alerts as "when you're nearby," never as instant.
  - Indoors, 50 m circles overlap and will trigger alerts for the wrong shop. Consider a dwell trigger (alert only after the customer stays a while) or grouping alerts by mall. Recommendation: measure missed and wrong-shop alerts in the pilot malls before fixing any radius.
- **Old app versions need handling.** Add API versioning, a forced-update path and a plan for urgent fixes given app-store review times.
  - Recommendation: version the API in the URL, support the two latest app versions, and have the app check a minimum-version endpoint at launch.
- **Plan features need central enforcement.** Check plan limits on the server. On downgrade, define what happens to radius, intervals, wheel programs and schedules.
  - Recommendation: keep one entitlements table per plan that the API checks on every write. At a downgrade, trim settings to the new plan's limits and tell the retailer what changed.
- **Capacity points are missing:**
  - Rate limiting across two servers without Redis has to live in Postgres or at the edge. Recommendation: use a Postgres rate-limit table for now, plus WAF rate rules at the edge.
  - Campaign jobs run on the same burstable servers as checkout and will compete for CPU. Recommendation: move the worker to its own server.
  - The small database needs a connection pooler such as PgBouncer. Recommendation: run PgBouncer on each application server.
  - Confirm PostGIS (for map and distance search) is available on Lightsail's managed Postgres. Recommendation: test it now; if it's missing, that's another reason to choose RDS.
- **The testing plan only covers load.** Add tests for billing edge cases, checks that the API still matches older app versions, and end-to-end tests on real devices.
  - Recommendation: make billing and checkout tests block every merge, and run device tests on the current and previous iOS and Android versions.
- **Security gaps:**
  - No code or dependency scanning. Recommendation: turn on GitHub code scanning and Dependabot.
  - No penetration test before launch. Recommendation: book one before paid launch.
  - No hosted payment form named to keep card data off your servers and PCI scope light. Recommendation: use the payment provider's hosted checkout page.
  - No secrets store named. Recommendation: use AWS Systems Manager Parameter Store with encrypted values.
  - No CloudTrail audit log. Recommendation: enable CloudTrail for every region.
  - No retention period for verification documents. Recommendation: delete them 12 months after approval unless local law requires longer.

## Pricing: costs, bundles and revenue

Infrastructure alone breaks even at about 20 single-shop Basic retailers, or about 6 the size of BRF, before payment fees and staff. The rest of the pricing model has these gaps.

- **There's no revenue model.** The document has no projections, customer acquisition cost, churn or break-even.
  - Recommendation: build a 24-month model from retailer count, shops per retailer, plan mix, churn and staff cost. Update it monthly with pilot data.
- **Payment fees matter at $10.** A typical card fee of about 3% plus $0.30 takes about 6% of a $10 charge. Refunding a prorated add-on usually doesn't return the provider's fee.
  - Recommendation: steer retailers toward 3-month and annual terms, where one fee covers several months, and include fees in the price model.
- **One USD price applies everywhere.** Plan regional pricing for the Gulf versus Lebanon, and a policy for existing customers when prices rise. Basic at $10 is about half MenuFlex's $19.
  - Recommendation: label $10 as an introductory Lebanon price, locked for 12 months for pilot retailers. Test higher prices when you launch in the Gulf.
- **The 3-month term has no discount,** so few will choose it. There's also no free trial.
  - Recommendation: price the 3-month term slightly below three monthly payments, or drop it. Make the first month after approval free so retailers can see results before paying.
- **There's no plan for large chains.** Chains need invoicing, volume discounts and contracts. A 200-shop Platinum chain pays about $2,418 a month with no way to negotiate.
  - Recommendation: add an Enterprise option from 20 shops, with annual invoicing, a lower per-location rate and a signed contract.
- **Real costs are left out.** Recommendation: give each item below its own budget line before setting final prices.
  - staging environment
  - iOS builds (macOS build machines cost extra in CI)
  - support desk tool
  - verification tooling
  - SMS fallback
  - WhatsApp billing reminders
  - legal work
  - web application firewall (WAF)
  - status page
  - penetration test
  - Grafana overages
- **WhatsApp costs vary by country, and the expansion markets cost more.** Meta charges a higher [authentication-international rate](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/authentication-international-rates) in Saudi Arabia, the UAE and Egypt, among others. Kuwait, Oman, Iraq and Morocco joined that list on October 1, 2026.
  - The higher rate applies only when the sending business is based outside the recipient's country.
  - It starts once a business sends more than 750,000 such messages in a moving 30-day period, and that eligibility is permanent.
  - Recommendation: model costs country by country instead of applying the Lebanese rate everywhere. Alert well before the threshold, and push Google and Apple sign-in to keep code volume down.
- **The workload model doesn't add up.** 3,000 purchases per retailer per month across 250 active shoppers means 12 loyalty purchases per shopper per month. That's high outside cafés, and location events and push fan-out aren't modeled at all.
  - Recommendation: rebuild the model from pilot measurements of shoppers, purchases per shopper, location events and pushes, each counted separately.
- **There's no high-usage scenario.** The model stops at 500 retailers. A global product needs a 5,000–50,000 retailer case, which is where Lightsail stops working.
  - Recommendation: add 5,000- and 50,000-retailer scenarios on RDS and ECS, and use them to set the trigger for migrating.

## Deployment, hosting and monitoring

Lightsail fits the pilot but has a low ceiling, and the plan lacks staging, recovery targets and monitoring for billing and messaging.

- **Lightsail has a low ceiling.**
  - Its [managed databases](https://docs.aws.amazon.com/en_us/lightsail/latest/userguide/amazon-lightsail-faq-databases.html) come in six sizes, and the docs describe a failover standby but no read replicas. Reports will compete with checkout early.
  - A [Lightsail load balancer](https://repost.aws/knowledge-center/lightsail-considerations-for-use) can't use AWS WAF or AWS Shield, set a TLS policy, or write access logs.
  - AWS points to its [Application Load Balancer](https://aws.amazon.com/ru/premiumsupport/knowledge-center/lightsail-add-application-load-balancer/) for encryption all the way from the load balancer to the server. That conflicts with the document's "encrypt traffic" control.
  - Moving to ECS and RDS later means migrating a live database under load. At the current size the price difference is likely small, so compare it now.
  - Recommendation: keep Lightsail for the Lebanon pilot only. Before paid rollout in the Gulf, move to RDS PostgreSQL Multi-AZ, ECS on Fargate and an Application Load Balancer.
- **The API has no edge protection.** CloudFront serves only the static site. Put the API behind CloudFront with AWS WAF too.
  - Recommendation: route the API through CloudFront with AWS managed rules and rate-based rules. Reject requests at the origin that lack a secret header CloudFront adds.
- **One region serves customers everywhere.** Take a position on data storage and transfer under GDPR, Saudi and UAE data-protection laws, and Lebanon's Law 81/2018. In mainland China, Google sign-in and Firebase push don't work, so exclude China or plan for it.
  - Recommendation: choose the region by measured latency and publish where data is stored. Use standard data-transfer clauses in the terms, and leave mainland China out of the app stores at launch.
- **Deployments are fragile.**
  - There's no infrastructure as code. Recommendation: define every resource in Terraform or AWS CDK from day one.
  - Docker Compose on plain servers means manual OS patching and drift between servers. Recommendation: rebuild servers from images instead of patching by hand, or move to ECS.
  - Rolling deploys need database changes that old and new versions can both run with. Recommendation: add new columns first and remove old ones a release later.
  - Staging is excluded from the budget, so failover drills and load tests have nowhere to run. Recommendation: budget a small staging copy and run every drill and load test there.
- **Backups and recovery aren't defined.** There's no target for acceptable data loss or recovery time. There's no backup copy in another region or AWS account, which is cheap and protects against a compromised account.
  - Recommendation: target at most 5 minutes of lost data and 1 hour to recover. Copy nightly backups to another region and another AWS account, and test a restore monthly.
- **Monitoring misses whole areas:**
  - billing: renewal job success, failed payment webhooks, spikes in declined charges. Recommendation: alert on any failed renewal job and on declines above the usual rate.
  - push delivery errors. Recommendation: track FCM and APNs error rates and remove dead device tokens.
  - email bounce and complaint rates, since too many can get SES sending paused. Recommendation: route SES bounce and complaint notices to an alert.
  - on-call paging, and a status page for retailers. Recommendation: set up paging with a weekly rota and publish a status page.
  - a target for how fast notifications arrive. Recommendation: alert when the oldest queued reminder is more than 5 minutes late.
  - checks run every 5 minutes, so an outage can go unnoticed for several minutes. Recommendation: run the checkout check every minute from one probe and the other two every 5 minutes from three probes. That's about 95,000 executions a month, inside the 100,000 included.
- **The load-test target has no number.** "Twice the forecast busy-hour peak" means nothing without the forecast. Set concurrent scans per mall and campaign size.
  - Recommendation: take peak scans per minute per mall from the pilot, multiply by the planned malls, and add the largest campaign send.

## Contradictions inside the document

Eight statements in the business flow conflict with each other and need one answer each.

| Topic | One part says | Another part says | Recommendation |
| --- | --- | --- | --- |
| Program end dates | Apply the same check when changing the end date | Changing the end date requires a new program | Allow extending the end date up to the paid term, never shortening it; any other change needs a new program |
| Manager drafts with owner approval | Base flow for every plan | Listed as a Platinum-only capability | Keep it on every plan; it's a safety control, not a premium feature |
| Spinning wheel | Growth plan feature | Deferred to a pilot after checkout works reliably | Remove it from Growth's launch features and add it when the pilot ends |
| Platinum mechanics | "Same as Growth" | Adds multi-step missions and branch passports | List missions and branch passports as Platinum features marked "after pilot" |
| Proximity | Radii and intervals are confirmed | Pilot background proximity before selling it | Mark radii and intervals as provisional until the pilot measures accuracy |
| Points | Basic sells points | Detailed points rules are an open decision | Write the points rules before launch, or launch Basic with stamps only |
| Encryption | Encrypt traffic | Lightsail load balancer to server isn't encrypted end to end | Move to an Application Load Balancer with HTTPS through to the servers |
| Global customers | Customers worldwide from day one | WhatsApp-only phone verification; no Firebase push in China | Add SMS fallback and leave mainland China out of the stores at launch |

## Sources

Platform facts were checked against these pages in December 2026.

- [Stripe global availability](https://stripe.com/global)
- [Android: Create and monitor geofences](https://developer.android.com/develop/sensors-and-location/location/geofencing)
- [Meta: WhatsApp authentication-international rates](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/authentication-international-rates)
- [Meta: WhatsApp pricing changes, 2026](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/deprecated/)
- [AWS: Lightsail managed databases FAQ](https://docs.aws.amazon.com/en_us/lightsail/latest/userguide/amazon-lightsail-faq-databases.html)
- [AWS: Lightsail considerations for use](https://repost.aws/knowledge-center/lightsail-considerations-for-use)
- [AWS: Add an Application Load Balancer to Lightsail](https://aws.amazon.com/ru/premiumsupport/knowledge-center/lightsail-add-application-load-balancer/)

</details>

### Review 2 · Follow-up on scale and business rules

<details>
<summary>Read the complete original review</summary>

I compared the updated file with my earlier review. It fixes about half of what I raised:

- credit for unused prepaid value on upgrade
- what a freeze means for customers and cashiers
- a transaction ID and a ledger for every purchase
- removing cashier access when they leave, and owner MFA recovery
- shop time zones, opening hours and program currency
- account deletion
- targets for data loss and recovery time
- billing alerts
- the new cost lines

The biggest gap is still open: a program still can't run past the paid term, and the new freeze rules assume it can.

### Scale: from 1 to 50,000+

"50,000 users" gives very different loads depending on whether it means shoppers or retailers. These figures use the document's own assumptions: 250 shoppers per retailer, 2 shops each, 50 purchases per shop per day, 8 API calls per purchase, 3 KB per purchase.

|                                    |                                50,000 shoppers |                                                  50,000 retailers |
| ---------------------------------- | ---------------------------------------------: | ----------------------------------------------------------------: |
| Retailers                          |                                            200 |                                                            50,000 |
| Shops                              |                                            400 |                                                           100,000 |
| Purchases per month                |                                        600,000 |                                                       150 million |
| API requests per month             |                                    5.8 million | 1.45 billion (about 560/s on average, peaks several times higher) |
| New purchase data per month        |                                         1.8 GB |                                                            450 GB |
| WhatsApp codes per month           |                                          5,000 |                 1.25 million (about $11,400 at the Lebanese rate) |
| Fits the current Lightsail design? | Yes, between the 100- and 500-retailer columns |                                                                No |

- **The low end (1 user):** the floor is $195/month in fixed costs plus staff. Running the $123.35 preproduction setup until the first paying shop is a sensible start.
- **50,000 shoppers:** the current design copes with this.
- **50,000 retailers:** this needs autoscaled containers, RDS or Aurora with read replicas, monthly table partitions, a separate queue for sending campaigns, Redis, and a recovery region. It also needs business verification that doesn't depend on a person reviewing each of 100,000 locations. The document stops at 500 retailers and has no plan for this jump.

### Business flow

- **Programs still can't outlive the paid term, and the freeze rules now contradict that (lines 30 and 60).** A program must end on or before the term ends, so at renewal every program, collection deadline and pending claim has already expired. The freeze rules, which honor earned rewards and keep pending purchases, therefore protect nothing. Monthly retailers still get one-month programs that reset customer progress, and Basic's 30-day inactivity reminder (line 150) almost never fires. Let retailers extend a live program's end date when they pay for a new term.
- **There's still no collection window after a program ends (line 129).** A customer who completes the card on the last day has to collect it the same day. Close collection 7–14 days after earning ends.
- **"Once per program" is still written as a rule (line 119),** while the open decisions consider repeatable cards (line 359). Decide before launch, because stamp cards are your Basic product.
- **New: offer rules are checked before you know who the customer is (line 92).** A capped discount is granted at the first scan, before anyone signs in. This causes two problems:&#x20;
  - A "first purchase" or "once per customer" offer can't be enforced. A repeat customer can get it every time by never claiming.
  - Any phone camera can trigger the discount, so a cashier can use up the cap alone.

  Require a signed-in app scan for capped and first-purchase offers, and cap each cashier separately.
- **Fraud checks raise flags but don't stop anything (line 80).** Flags go to the shop manager, who may be part of the fraud. There's still no duplicate-account detection, so one person with Google, Apple, Facebook and phone accounts gets four rewards. Nothing says whether a cashier can also earn as a customer. Add platform-level review, hard caps per cashier and per day, and detection of duplicate phones and devices.
- **Add-on shops are still billed before verification, with no promised review time (line 14).**
- **Ownership can't be transferred.** Recovery was added, but a sold business or a departing owner has no path.
- **New: the upgrade credit has gaps (line 18).**&#x20;
  - What happens when the credit is larger than the new charge is still open. I'd keep it as account credit, never a cash refund.
  - Also undefined: refunds for an add-on that is rejected after an upgrade, upgrading during a freeze, and VAT credit notes for the credit.
- **Still missing:**&#x20;
  - **Downgrades:** what happens to radius, schedules and wheel programs.
  - **Shared credit:** rules for three or more programs (line 68).
  - **Brands:** programs across brands, several retailers running the same brand in discovery, and a takedown process.
  - **Rewards:** who is liable when a retailer refuses a reward or has closed.
- **Basics for global users are still missing:**&#x20;
  - Arabic, right-to-left layout and translations
  - terms of service, a privacy policy and a data-processing agreement
  - who owns customer data and whether retailers can export it
  - a minimum customer age
  - a support channel and language for customers
  - phone verification by SMS when WhatsApp isn't available (line 235)
  - a platform-wide cap on alerts per customer
- **Payments and tax are only partly addressed (lines 355 and 361).** The billing entity and gateway are open decisions, but there's still no manual way to pay (cash collection, wallet, transfer) for Lebanese retailers without usable cards, and no VAT/GST plan. Lebanon doesn't appear on Stripe's list of supported countries, so where you register the company decides which gateways you can use. [stripe](https://stripe.com/global)
- **Retailers aren't screened against sanctions lists.** At 50,000 retailers this has to be automated with a business-verification vendor.

### Software engineering (code and technologies)

- **Login sessions must be revocable.** "Invalidate access for that shop on every device" (line 70) doesn't work with long-lived, self-contained tokens (JWTs). Use short-lived access tokens, server-side sessions you can revoke, and a check of the cashier's shop assignment on every request.
- **The login system itself isn't chosen.** Building social sign-in, account linking, phone OTP, MFA and recovery in-house is a lot of security work. A managed identity provider or a well-vetted library lowers the risk.
- **The cashier's "Confirmed" mechanism is still undefined (line 82).** Pick polling or server-sent events, and confirm the load balancer supports it.
- **The mobile toolchain is unstated.** Decide Expo or bare React Native, and how to ship updates without a store release. CodePush shut down with App Center in 2025, so the usual choice is EAS Update. Also needed: iOS build machines, API versioning, and a minimum supported app version.
- **Sending campaigns at scale.** Firebase sends one message per request per device. A large Platinum campaign on a Postgres queue running beside checkout won't hold up at retailer scale. Move sending to SQS with controlled concurrency, and remove dead device tokens.
- **Data growth.** Split purchase and ledger tables into monthly partitions, add an archive policy, and keep running progress totals so screens don't recompute the whole ledger.
- **Still missing:**&#x20;
  - Postgres row-level security as a second layer of tenant isolation
  - rate limiting across servers without Redis
  - a connection pooler
  - reporting kept off the main database
  - confirmation that PostGIS (for map and distance search) is available
  - a test strategy beyond load testing
  - a translation framework
  - request tracing (OpenTelemetry) across API and worker
  - a named secrets store
  - CloudTrail and dependency scanning
- **Email setup.** SES and Microsoft 365 share one domain. Send transactional mail from a subdomain with SPF, DKIM and DMARC configured, and request SES production access early.

### Pricing: costs, bundles and revenue

- **There's still no revenue model.** At 200 retailers the BRF-sized Basic plan brings in about $7,000/month. At 50,000 retailers it's about $1.75M. Staff, payment fees and tax, not infrastructure, decide whether you make money. All three are still outside the totals (line 340).
- **Staff costs are measured but not budgeted.** Recording reviewer minutes in the pilot (line 174) is good. Still, a 24-hour first response that includes weekends needs paid cover now. Put in a placeholder budget line.
- **Plan value at launch is thin.** Platinum costs three times Basic. Its headline features (alerts to nearby non-members, branch passports) are pilot-only, and line 151 doesn't say who receives its launch campaign pushes. Define that audience, or give Platinum a launch discount.
- **Still missing:**&#x20;
  - regional pricing
  - a price-lock policy for existing retailers
  - a discount on the 3-month term
  - a free trial
  - an enterprise tier for chains, which matters most at scale
- **WhatsApp costs vary by country.** The cost table still uses only the Lebanese rate. Meta's higher authentication-international rate kicks in after more than 750,000 qualifying messages in a rolling 30-day window, and it applies only when the business is based in a different country from the recipient; once triggered, the status never expires. At 50,000 retailers you would pass that volume. [developers.facebook.com](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/authentication-international-rates)
- **Cost lines still missing:**&#x20;
  - support desk tool
  - business-verification vendor
  - SMS fallback
  - WhatsApp billing reminders
  - legal work
  - status page
  - product analytics
  - AWS support plan
  - Grafana usage at scale

### Deployment, hosting and monitoring

- **The architecture decision is deferred, but the costs assume it (line 244).** The Lightsail versus ECS/RDS comparison is the right step. Given the 50,000+ goal, decide now and set the triggers for migrating, because every cost and runbook depends on it.
- **The AWS account setup is missing.**&#x20;
  - There's no infrastructure as code, and Docker Compose still means patching servers by hand.
  - Split production, staging and backups into separate AWS accounts.
  - Turn on CloudTrail, MFA on the root account, and AWS Budgets alarms.
- **Recovery targets are required but not set.** Propose numbers, for example at most 5 minutes of lost data and 1 hour to recover from a host failure, and longer for losing a whole region or account.
- **Region choice and data residency are unchanged.** There's no position on GDPR, Saudi and UAE data laws, or China, where Google sign-in and Firebase push don't work.
- **Monitoring gaps:**&#x20;
  - no on-call paging tool or rota
  - no status page for retailers
  - checks still run only every 5 minutes (line 263)
  - no request tracing, log retention policy or cost alerts
- **The load-test target still has no number before launch.** Pilot data will give one. Before the Gulf launch, also test at the volumes of the next scale step.

### Contradictions still in the document

- **Proximity:** line 141 still says the radii and intervals are "confirmed," and line 205 tests at "the confirmed plan radii." Lines 111 and 172 call background alerts pilot features. Basic's 50 m is also still below Android's recommended minimum geofence radius of 100–150 m. [developer.android.com](https://developer.android.com/develop/sensors-and-location/location/geofencing)
- **Freeze rules versus end dates:** the freeze rules keep rewards and claims alive past the term (line 30), but line 60 ends every program by the term end.
- **Once per program versus repeatable cards:** line 119 states a fixed rule that line 359 leaves open.
- **Worldwide customers versus WhatsApp-only verification:** "Customers worldwide from day one" (line 6) doesn't fit phone verification that only works through WhatsApp.

</details>

### Review 3 · Seventeen launch questions

<details>
<summary>Read the complete original review</summary>

What's left is mostly about scale. Four problems now matter most:

- **Program end dates:** a program still can't run past the paid term.
- **Duplicate accounts:** "once per customer" can be beaten with several accounts.
- **Polling:** checking QR status every 2 seconds isn't in the workload model.
- **Lightsail limits:** the database and backup setup hits hard limits well before 50,000 retailers.

### Business flow

- **A program still can't run past the paid term (line 62).** This is unchanged across three editions. The date picker hint "plan around paid coverage" (line 44) suggests it's deliberate, to push longer terms. Either way, monthly retailers can only run one-month programs, and their customers start from zero every month. The freeze rules (line 32) still protect rewards that, under this rule, have always expired by renewal. *(Question 1)*
- **"Once per customer" really means once per account.** Signing in proves an account, not a person. One shopper with Google, Apple, Facebook and phone accounts gets a capped offer four times. Account linking (line 82) only works when the shopper volunteers it. *(Question 2)*
- **Collusion is still open.** Only the cashier who issued the QR is blocked from claiming it (line 82). A colleague or friend can still claim. Block or flag claims from any staff account of the same retailer on capped offers.
- **New: signing in at the till slows the queue.** A capped offer for a new customer means installing the app and signing up while the cashier sees "Waiting for customer." In a mall with weak signal, that can take minutes. *(Questions 3 and 4)*
- **New: paying by bank transfer can freeze a retailer who already paid.** Line 377 activates manual renewals only after funds clear, which can take days. Send bank-transfer invoices earlier, for example 14 days before the term ends, or accept proof of payment.
- **New: the daily alert cap has no sharing rule.** Three marketing alerts per customer per day across all retailers (line 362) means retailers compete for the same slots. Without a rule, big senders crowd out small ones. *(Question 5)*
- **New: how brand marketing consent is captured isn't defined.** You need:&#x20;
  - where and when the opt-in is asked
  - that it's off by default
  - a record of the wording, time and version
  - a way to withdraw
- **New: there's no content moderation.** Retailer names, images and offer text appear in public discovery worldwide, but no review or reporting flow is defined. *(Question 7)*
- **New: subscription chargebacks aren't handled.** Nothing says what happens when a retailer disputes a card charge after activation.
- **New: there's no retention period after a lapse.** "A lapse preserves history" (line 361), with no limit. That adds storage cost and privacy exposure. *(Question 6)*

### Software engineering (code and technologies)

- **New: polling isn't in the load model.** Line 371 polls every 2 seconds, while line 316 assumes 8 API requests per purchase. If a QR stays on screen about 20 seconds on average, that's about 10 polls per purchase. At 50,000 retailers that's roughly 1.5 billion more requests a month, about double the modeled load. Sign-in waits push it higher.&#x20;
  - Hold each request open for up to about 25 seconds (long-polling), or push status to the cashier's phone.
  - Either way, add the traffic to the model.
- **The rate limiter has no named store.** Line 373 requires a cross-host rate limiter while Redis stays deferred (line 259). A limiter in Postgres puts writes on the database that checkout uses. *(Question 12)*
- **New: the identity provider's cost is missing.** Managed identity is usually priced per monthly active user. At millions of shoppers it can become one of your largest costs, and it isn't in any budget. *(Question 13)*
- **New: no maps or geocoding provider is chosen.** Map pins at location setup, address search and the discovery map all need one, and none is chosen or budgeted. *(Question 14)*
- **Progress reads will get slow.** "Derive progress from the ledger" (line 98) is right for correctness. Also keep a progress-per-program row updated in the same transaction, so screens don't replay the ledger.
- **New: there's no feature-flag system.** Pilot features (background alerts, wheel, branch passports) need switching on per retailer, market and plan.
- **Capped offers can create a hot spot.** Consuming slots one at a time against one database row is fine for "first 30." A big multi-shop campaign needs counters split across shops or slots reserved in advance.

### Pricing: costs, bundles and revenue

- **There's still no profit and loss picture.** The revenue figures are now in (line 376), but people costs stay outside "per scope," and no other budget holds them. Reviewing 100,000+ locations by hand, plus support with a 24-hour first response that includes weekends, will cost more than the infrastructure. *(Question 8)*
- **There's no cost estimate at scale.** The cost table still stops at 500 retailers. The 50,000 figures in line 375 describe workload only, with no cost.
- **New: there's no accounting system.** Prepaid annual terms create revenue you haven't earned yet, and noncash credits are money you owe retailers. You need tax invoices and credit notes in several currencies. No system is named for any of this.
- **Platinum's value at launch is still thin.** Platinum costs 3 times Basic. At launch it offers capped offers, pushes to brand followers and campaign reports. Its non-member reach is still a pilot. *(Question 11)*
- **Tax treatment and billing currency are open.** It's not decided whether prices include VAT, or whether Gulf retailers are billed only in USD. *(Question 10)*
- **Cost lines still missing:** an identity provider, maps, an accounting system, payment fees, and paid mobile builds.

### Deployment, hosting and monitoring

- **The database hits a hard ceiling.**&#x20;
  - The largest Lightsail managed database tops out at 8 vCPUs, 32 GB of memory and 960 GB of SSD storage. At 50,000 retailers you add about 450 GB a month, so it fills in just over 2 months. Even at 5,000 retailers (about 45 GB a month) it fills in under 2 years. [aws.amazon.com](https://aws.amazon.com/about-aws/whats-new/2026/01/larger-managed-database-bundles-lightsail)
  - Moving to a larger database instance means creating a snapshot and restoring it, which means a new database and a cutover. [aws.amazon.com](https://aws.amazon.com/ru/blogs/aws/new-managed-databases-for-amazon-lightsail/)
  - Decide the platform before production data piles up. *(Questions 15 and 16)*
- **Your data-loss target for database corruption sits right at the platform's limit.** A point-in-time restore goes back at most seven days, in five-minute steps, and always creates a new database. [aws.amazon.com](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-creating-a-database-from-point-in-time-backup.html)&#x20;
  - "At most five minutes of loss" (line 374) therefore has no margin.
  - Corruption found after seven days can't be restored this way, so keep longer-lived snapshots as well.
- **The regional-loss target needs your own backups.** Lightsail documents copying instance and block storage disk snapshots between regions, but not database snapshots. [aws.amazon.com](https://docs.aws.amazon.com/en_us/lightsail/latest/userguide/amazon-lightsail-copying-snapshots-from-one-region-to-another.html)&#x20;
  - The 24-hour data-loss target needs nightly database exports to S3 in another region and AWS account.
  - At hundreds of GB, restoring may take longer than the 8-hour recovery target. Time it in the drill.
- **On-call coverage is thin.** One primary and one backup contact (line 374) can't cover worldwide 24/7 against a 1-hour restore target for long. *(Question 17)*
- **Monitoring at scale:**&#x20;
  - Synthetic checks still run every 5 minutes.
  - Grafana usage overages stay outside the budget, and they grow with traces and logs. Plan trace sampling.
  - The load test must include the polling traffic.
- **Basic's 50 m radius** is still below the 100–150 m minimum that Android's geofencing guide recommends. The pilot measurements in line 242 are the right check. [developer.android.com](https://developer.android.com/develop/sensors-and-location/location/geofencing)

### Questions about my concerns

You can answer by number.

**Business flow**

1. Is limiting program end dates to the paid term deliberate, to push retailers toward 3-month and annual terms? If so, are you comfortable that monthly retailers' customers lose their progress every month?
2. For capped and once-per-customer offers, should "one customer" mean one verified phone number? Or is one account enough, accepting some abuse?
3. While one customer installs the app and signs in for an offer, can the cashier start the next sale? Or does the till wait?
4. For first-time customers, would you accept a web claim page (sign in with Google or Apple in the browser, no install)? Or is getting the app installed the point?
5. When more than three retailers want to reach the same customer in a day, who gets the slots: the nearest shop, the customer's existing memberships, or first come?
6. How long do you keep a lapsed retailer's data and its customers' history?
7. Who reviews retailer names, images and offer text before they appear in public discovery?

**Pricing**

8. Where will the people budget live (reviewers, 7-day support, sales), and who owns the full profit and loss?
9. Do you expect Lebanese retailers to pay mostly by card or by bank transfer?
10. Will prices be shown with or without VAT, and will Gulf retailers be billed in USD or local currency?
11. Is Platinum at three times Basic justified at launch, given what it actually delivers on day one?

**Engineering**

12. Which store will back the cross-server rate limiter while Redis is deferred?
13. Which identity provider are you leaning toward, and have you priced it at millions of active shoppers?
14. Which maps and geocoding provider will power location setup and discovery?

**Hosting and operations**

15. When does the Lightsail versus ECS/RDS decision have to be made, and who signs it off?
16. Is 50,000+ retailers a two-year target or a long-term ceiling? The answer decides whether launching on Lightsail is worth the later migration.
17. Who covers on-call outside Beirut working hours, given the 1-hour restore target?

</details>


## Lightsail reference costs for comparison

These December 9 scenarios are historical. The Launch and Growth stages again use Lightsail, but current costs, including identity, maps and services, are in **Staged operating budget and cost coverage**.

**Historical Lightsail estimate, December 9, 2026.** Estimate **$195.35/month** at low usage for redundant production by the first paying shop, plus the **$25 one-time** Android publishing fee. Retain **$224.35/month** as the working budget pending the first usage review. This leaves $29/month for variation. A single-server preproduction setup under the same Grafana allowance would be approximately $123.35/month. All amounts are USD before tax. AWS usage estimates use US East reference pricing. Reprice for the selected deployment region and actual recipient-country mix.

### Services and payment schedule

| Service | Launch configuration and use | Price basis |
|---|---|---|
| AWS Lightsail application server | Two Linux servers, each with 2 vCPUs, 4 GB RAM and 80 GB SSD for APIs and background jobs across retailers | Published bundle, $24/month per server, $48/month for two. [Lightsail pricing](https://aws.amazon.com/lightsail/pricing/) |
| Lightsail managed PostgreSQL | Encrypted 2 GB instance with 80 GB SSD for accounts, shops, purchases, rewards and complaints | Published bundle, $30/month standard or $60/month high availability. [Managed database prices](https://aws.amazon.com/lightsail/pricing/) |
| Lightsail load balancer | Route checkout traffic to healthy application hosts | $18/month. [Lightsail pricing](https://aws.amazon.com/lightsail/pricing/) |
| Amazon S3 | Landing page, dashboard assets, shop logos and program images. Store retailer verification documents privately | About $0.12/month for 5 GB at $0.023/GB-month, plus requests. [S3 pricing](https://aws.amazon.com/s3/pricing/) |
| Amazon CloudFront | Deliver the static landing page and dashboard. Both use the shared API where needed | $0/month launch plan. Budget $15/month for Pro in larger scenarios. [CloudFront plans](https://aws.amazon.com/cloudfront/pricing/) |
| Lightsail snapshots | Additional retained backups | $0.05/GB-month. A 40 GB allowance costs $2/month. [Snapshot pricing](https://aws.amazon.com/lightsail/pricing/) |
| Amazon CloudWatch | AWS logs, alarms and database metrics. Track checkout errors and notification-worker delays | $6/month launch allowance, metered by usage. [CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/) |
| Amazon GuardDuty | AWS account-level threat detection | $5/month launch allowance, metered by enabled protections and usage. [GuardDuty pricing](https://aws.amazon.com/guardduty/pricing/) |
| Grafana Cloud Pro | Host and application telemetry, external availability checks and scripted checkout | Starts at $19/month plus usage. Includes 100,000 API test executions/month. [Pricing](https://grafana.com/pricing/) · [Usage dimensions](https://grafana.com/docs/grafana-cloud/platform/pricing-and-usage/) |
| Firebase Crashlytics | Mobile crash reporting by release and operating system | $0 for mobile crash reporting. [Crashlytics](https://firebase.google.com/products/crashlytics) |
| Microsoft 365 Business Basic | Four licensed business mailboxes | $7/user/month paid annually, or $336/year for four. [Microsoft Lebanon-market pricing](https://www.microsoft.com/en/microsoft-365/business/compare-all-microsoft-365-business-products-b?market=lb) |
| Apple Developer Program | Publish and maintain the iOS app | $99/year, equivalent to $8.25/month. [Apple membership](https://developer.apple.com/programs/whats-included/) |
| Google Play Console | Publish and maintain the Android app | $25 once at registration. [Google registration](https://support.google.com/googleplay/android-developer/answer/6112435) |
| Standard .com domain | Website, dashboard and company email domain | $11.81/year reference registration and renewal price, about $0.98/month. [Domain pricing](https://porkbun.com/products/domains/com) |
| Amazon SES | Transactional emails including invitations, receipts and renewal reminders | $0.10 per 1,000 outbound emails at the modeled base sending rate, plus applicable data charges. [SES pricing](https://aws.amazon.com/ses/pricing/) |
| Direct Meta WhatsApp Cloud API | Phone verification using authentication templates. Count delivered codes, including resends | Lebanese recipient estimate of $0.0091/code, or $9.10 per 1,000. Billing reminders use a separate message category. Apply the recipient-country rate worldwide from launch. [Meta pricing basis](https://whatsappbusiness.com/products/platform-pricing/) · [Lebanon rate reference](https://easytawasul.com/en/pricing-lb) |
| Firebase Cloud Messaging | Mobile push delivery for loyalty, nearby offers and reward collection | No direct messaging fee. Backend processing is included in the AWS workload. [Firebase pricing](https://firebase.google.com/pricing) |

### Low-usage production baseline

| Monthly equivalent | Budget |
|---|---:|
| AWS including two hosts, load balancer, HA database, storage, backups and monitoring allowances | $139.12 |
| Grafana Cloud Pro base fee and Firebase Crashlytics | $19.00 |
| Four mailboxes, Apple membership and domain | $37.23 |
| **Estimated redundant production total** | **$195.35** |

At this workload for twelve months, allow approximately **$2,369 for year one**, including Google registration. The four mailboxes, Apple membership and domain account for $446.81 of annual cash payments already included in the monthly equivalent.

### Workload and scaling

There is no minimum or assumed opening user count. **10,000 monthly active shoppers** is a future planning milestone. Under the assumptions below it corresponds to 40 retailers, 80 shops and about 4,000 purchases per day. Validate capacity against peak concurrent checkouts and campaign bursts. The scenarios illustrate costs as demand grows.

Assume two shops per retailer, 50 loyalty purchases per shop per day and 30 days per month. Model 250 active shoppers per retailer, eight API requests per purchase and 20 more per active shopper per month. Estimate 3 KB of database growth per purchase including indexes. Use device-side proximity checks and send relevant events to the backend. Peak checkout traffic, log volume and actual query performance determine when to resize. WhatsApp code volumes are independent usage assumptions. Calibrate café and fragrance-shop workloads separately from pilot measurements. Count location events and campaign deliveries independently of purchases and record peak scans per minute and the largest campaign burst.

| Monthly workload or cost | Production baseline, 0 retailers | 10 retailers | 100 retailers | 500 retailers |
|---|---:|---:|---:|---:|
| Shops | 0 | 20 | 200 | 1,000 |
| Purchases | 0 | 30,000 | 300,000 | 1,500,000 |
| API requests from modeled customer activity | 0 | 290,000 | 2.9 million | 14.5 million |
| New purchase data | 0 GB | 0.09 GB | 0.9 GB | 4.5 GB |
| S3 storage retained | 5 GB | 20 GB | 100 GB | 500 GB |
| Application servers | $48 | $48 | $48 | $88 |
| Managed PostgreSQL | $60 | $60 | $60 | $120 |
| Load balancer and CDN | $18 | $18 | $33 | $33 |
| S3 storage and snapshots | $2.12 | $3.46 | $8.30 | $26.50 |
| CloudWatch and GuardDuty allowances | $11 | $17 | $35 | $90 |
| SES sending | $0 | $0.10 | $1 | $5 |
| **AWS subtotal** | **$139.12** | **$146.56** | **$185.30** | **$362.50** |
| Grafana base fee and Crashlytics, before usage overages | $19 | $19 | $19 | $19 |
| Mailboxes, Apple and domain | $37.23 | $37.23 | $37.23 | $37.23 |
| Delivered Lebanese WhatsApp codes | 0 | 250 | 2,500 | 12,500 |
| WhatsApp authentication | $0 | $2.28 | $22.75 | $113.75 |
| **Total monthly estimate** | **$195.35** | **$205.07** | **$264.28** | **$532.48** |

The 100-retailer scenario uses two 4 GB application servers and a 2 GB high-availability database. At 500 retailers the model uses two 8 GB servers and a 4 GB high-availability database. These are configurations to load-test.

**Reference scenario exclusions.** Standalone EC2, Amazon RDS, Lambda, Redshift and cloud-based location tracking each have a $0 allocation in this Lightsail comparison. Lightsail supplies compute and PostgreSQL, the app worker runs scheduled jobs, and PostgreSQL supplies initial reporting. Evaluate alternatives when measured demand or recovery requirements justify them.

**Budget scope.** Shared production technology, store publishing accounts and modeled usage are included. Staff, office, equipment, payment-processing fees, taxes, staging, Grafana usage overages and separately billed features, paid CI or mobile builds, multi-region recovery, separately billed WhatsApp reminders, S3 request charges and transfer overages are outside the totals. Retailer subscriptions are assumed to be purchased through the web dashboard.

### Additional launch costs to price

| Budget line | Basis for estimate |
|---|---|
| Staging and load testing | Environment size and hours needed for peak checkout and failover rehearsals |
| Security testing and API edge protection | Prelaunch assessment, remediation verification, chosen load balancer and applicable WAF fees |
| Recovery drills and isolated backups | Retained storage, transfer, temporary restore environment and drill frequency |

These lines are pending estimates outside the $195.35 reference total. The $224.35 working allowance must be reviewed after the architecture comparison and first usage measurements.

