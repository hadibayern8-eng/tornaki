# Security, identity and privacy

> **Authority.** This is an implementation contract derived from the [business flow](../product/business-flow.md). Where the two differ, the business flow governs business behavior.

Treat QR links, mobile clients, webhook bodies and tenant-supplied content as untrusted. Maintain an inventory of data flows across shopper devices, retailer dashboard, internal operations, payment provider, Meta, AWS and accounting. Record which fields transfer and their purpose. Use the product’s market-readiness and retention rules; legal signoff remains external evidence.

Each actor's allowed scope and its required verification are kept in [roles and permissions](../product/roles-permissions.md). Enforce that matrix server-side on every request.

Use Cognito behind an identity adapter. Store provider issuer/subject mappings in the platform. Account linking requires proof of control of both identities. Normalize verified phone numbers, enforce uniqueness among active identities, log reassignment decisions. MFA recovery must not silently transfer ownership. Keep staff and purchaser roles distinguishable and check all retailer staff assignments for capped offers.

Use least-privilege workload credentials, HTTPS on each production hop, encryption at rest, protected secrets and signed short-lived private document access. Restrict document type/size and quarantine unreviewed uploads. Save only necessary metadata. Use high-entropy single-use claim tokens, store digests, never log secrets, raw OTPs, full claim links, receipt photos or precise coordinates. Apply OTP resend limits, route caps and degraded-mode rules; the limit layers and their storage by stage are in [rate limits](../architecture/overview.md#rate-limits). Web sessions require secure cookie and CSRF protections where applicable. Mobile secrets belong in OS-protected storage. Keep card data in hosted checkout.

Implement account deletion in app and via public web route; handle disputes/holds and restore-time deletion replay. Use the baseline’s retention schedule for evidence, operational records, history and backups. Log privileged access without copying sensitive payloads. Include dependency and secret scanning in CI, test tenant isolation in PostgreSQL and API, and record review evidence before paid launch.
