# Integrations and evidence

> **Authority.** This is an implementation contract derived from the [business flow](../product/business-flow.md). Where the two differ, the business flow governs business behavior.

| Integration | Local implementation | Before enabling live |
|---|---|---|
| Cognito Lite + Google/Apple/Facebook | Seed test identities, simulate callbacks and revoked sessions. **Phase 01:** `AUTH_MODE=fake` with registered synthetic personas. `AUTH_MODE=cognito` verifies ID tokens against the configured pool; unit-tested with locally generated keys only ([0005](../decisions/0005-identity-sessions-and-phone-verification.md)). | Prove browser/mobile handoff, subject mappings, MFA recovery, logout and quotas. Use proof of control for account merges |
| Meta WhatsApp authentication | Local code sink scoped to synthetic users; exercise resend and limit exhaustion. **Phase 01:** `WHATSAPP_MODE=fake` delivers only to +1 202 555 0100–0199. Numbers 0190 to 0193 simulate quota exhaustion, timeout before sending, rejection and timeout after sending. | Record approved template, portfolio tier, available headroom and delivery tests. No cap slot consumed when verification cannot be sent. The Cognito custom-challenge functions must use the platform's send limits. |
| NetCommerce candidate + accounting/Odoo | Deterministic capture/decline/refund/dispute fixtures, local accounting sink. **Phase 02:** `PAYMENT_GATEWAY_MODE=fake` (`FakePaymentGateway`: hosted page, stored-method charges, lookups, refunds, signed callbacks; scripted success, decline, timeout before and after acting, duplicate and out-of-order events, lookup errors), `ACCOUNTING_MODE=fake` (one file per accounting event), `WHATSAPP_NOTICE_MODE=fake` for opted-in billing notices ([0010](../decisions/0010-billing-engine-and-payment-gateway.md)). Disputes are not simulated yet. | Written variable-amount renewals, foreign card acceptance, settlement currency, fee and dispute process; test reconciliation and credit notes |
| Amazon Location | Static synthetic shop pins and floor/unit fixtures | Confirm Arabic/English address results, regional availability, pricing and rights to persist geocodes |
| FCM/APNs, SES, Crashlytics | Fake delivery client, local mailbox, scrubbed error sink | Device consent, invalid token cleanup, bounce/complaint alerts, sanitized crash verification |
| S3/private media | Local object store isolated by purpose. **Phase 02:** `EVIDENCE_STORE_MODE=local` (private evidence folder, opaque keys) and `MALWARE_SCAN_MODE=fake` (EICAR detection) ([0011](../decisions/0011-verification-evidence-storage.md)) | Confirm signed access expiry, object and deletion replication, key restore, moderation and evidence access |
| Grafana, CloudWatch, GuardDuty | Development health metrics, logs and failure fixtures | External checks, actionable paging route, budget alarms and auditable test of receipt |

Keep external IDs opaque. Use bounded timeouts, keyed retries, deduplication and an external-reference table for reconciliation. A timeout can occur after the provider has acted. Retry via lookup or idempotency; if uncertain, record a case for reconciliation. Keep candidate gateways configurable per billing entity/market. EU acceptance, entity formation, legal representation, actual fees and platform account approval require external evidence.

Every local fake supports these failure modes so tests can drive them: success, decline or rejection, timeout before the provider acts, timeout after the provider acts, duplicate delivery, out-of-order delivery, and quota or tier exhaustion.

## Provider failure behavior

A failing provider is handled at runtime by the application. It is not a deployment event and never triggers a release rollback. Unhealthy releases are covered by [release rollback](../operations/deployment-and-recovery.md#release-rollback-and-runtime-provider-failures). The required behavior below is approved and applies whatever runtime mechanism is chosen.

| Provider unavailable, slow or exhausted | Required behavior | Source in the business flow |
|---|---|---|
| Meta WhatsApp (a verification send fails or times out, or tier headroom runs out) | When a new verification cannot be sent, show a retry-later state and consume no promotional slot. Customers who are already verified redeem normally. A capped offer falls back to ordinary loyalty credit or settlement without the discount. Ordinary claims through social sign-in continue, and a pending ordinary claim stays valid until its 24-hour or program-end deadline. Phone-only sign-in waits because there is no SMS fallback. Throttle resends, keep headroom for login, and pause campaign enrollment before exhaustion. Alert on failed sends and on drops in template quality or tier. | Launch answer 4; prior answer 3; *Production monitoring and incident response* |
| Payment gateway (timeout, uncertain result, duplicate or out-of-order callback) | Keep the pending state, reconcile by lookup before any new charge, and apply each payment attempt once. See [billing](../product/billing.md#payment-callbacks-duplicates-and-timeouts). | Launch answers 1 and 2; prior answer 12 |
| Push (FCM and APNs) and SES email | The outbox retries a bounded number of times and then moves the item to dead-letter state. Clean up invalid tokens. A failed delivery never changes credit, rewards or deadlines. Alert on unusual push errors and on SES bounces or complaints. | *Production monitoring and incident response* |
| Cognito | Existing sessions continue. New sign-ins and reauthentication may be interrupted. Make no uptime claim. | Prior answer 9 |
| Valkey (Scale only) | Apply the degraded checkout policy. | Prior answer 11 |
| Amazon Location | Address search may fail. A reviewer can still place the pin manually. | Answer 14 of the 17 review questions |

**Runtime breaker mechanism.** Decided in [0007](../decisions/0007-provider-failure-handling.md): a per-process circuit breaker for WhatsApp sends and the Cognito key fetch. It opens after 5 consecutive failures, stays open 30 seconds, then lets one probe through. It sits in front of the bounded timeouts and does not change the required behavior above. Later providers add their own failure classification to that record.
