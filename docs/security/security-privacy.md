# Security, identity and privacy

> **Authority.** This is an implementation contract derived from the [business flow](../product/business-flow.md). Where the two differ, the business flow governs business behavior.

Treat QR links, mobile clients, webhook bodies and tenant-supplied content as untrusted. Maintain an inventory of data flows across shopper devices, retailer dashboard, internal operations, payment provider, Meta, AWS and accounting. Record which fields transfer and their purpose. Use the product’s market-readiness and retention rules; legal signoff remains external evidence.

Each actor's allowed scope and its required verification are kept in [roles and permissions](../product/roles-permissions.md). Enforce that matrix server-side on every request.

Use Cognito behind an identity adapter. Store provider issuer/subject mappings in the platform. Account linking requires proof of control of both identities. Normalize verified phone numbers, enforce uniqueness among active identities, log reassignment decisions. MFA recovery must not silently transfer ownership. Keep staff and purchaser roles distinguishable and check all retailer staff assignments for capped offers.

Use least-privilege workload credentials, HTTPS on each production hop, encryption at rest, protected secrets and signed short-lived private document access. Restrict document type/size and quarantine unreviewed uploads. Save only necessary metadata. Use high-entropy single-use claim tokens, store digests, never log secrets, raw OTPs, full claim links, receipt photos or precise coordinates. Apply OTP resend limits, route caps and degraded-mode rules; the limit layers and their storage by stage are in [rate limits](../architecture/overview.md#rate-limits). Web sessions require secure cookie and CSRF protections where applicable. Mobile secrets belong in OS-protected storage. Keep card data in hosted checkout.

**Identity controls implemented in phase 01** (decisions [0005](../decisions/0005-identity-sessions-and-phone-verification.md), [0006](../decisions/0006-tenant-isolation.md), [0007](../decisions/0007-provider-failure-handling.md), [0008](../decisions/0008-abuse-rate-limits.md)):

- **Deny by default.** A global session guard admits only health checks and the sign-in routes without a session.
- **Server-side scope.** Staff scope is read from active assignments in PostgreSQL on every request. Owner capabilities need an MFA-verified session.
- **Sessions.** Platform sessions are revocable. Tokens are stored as digests: a 15-minute access token, a rotating refresh token, a 7-day idle limit and a 30-day absolute limit. Every rotated-away refresh token is remembered (as a digest) for the session's lifetime, and presenting any of them revokes the session.
- **Web.** HttpOnly, `Secure`, `SameSite=Strict` cookies, a session-bound CSRF token kept in page memory only, an origin allowlist and JSON-only bodies. Tabs coordinate refreshes with a Web Lock and share the CSRF token over a `BroadcastChannel`; nothing goes to `localStorage` or `sessionStorage`.
- **Mobile.** Tokens are kept in OS-protected storage. Refreshes are single-flight.
- **Verification codes.** Stored only as HMAC-SHA-256 digests under a server-side key (`VERIFICATION_CODE_KEYS`), compared in constant time. The key lives in the secrets manager outside local and test; synthetic keys are refused there. Missing keys stop startup. Rotation and outstanding-code behavior: [0005](../decisions/0005-identity-sessions-and-phone-verification.md), section 7.
- **Protected writes** recheck the actor's assignment and session inside their own transaction, so a concurrent revocation or sign-out cannot be outrun ([0006](../decisions/0006-tenant-isolation.md), point 5).
- **MFA.** Backup codes are single-use in PostgreSQL. Verification and recovery share one per-user budget of 5 per 15 minutes and 20 per day. Without a configured factor, owner actions are denied.
- **Phone numbers.** Normalized to E.164 and unique among active identities in the database. Reassignment is refused and audited. A phone sign-in never opens another account's verified number.
- **Linking.** Needs a recent sign-in plus a fresh credential for the new identity. Accounts are never merged by email.
- **Audit records** hold masked numbers only: no tokens, codes, keys or provider payloads.
- **No fallback.** Fake providers are refused outside local and test, and a missing or invalid real provider configuration stops startup.

Real Cognito, WhatsApp and MFA factors are not yet verified.

Implement account deletion in app and via public web route; handle disputes/holds and restore-time deletion replay. Use the baseline’s retention schedule for evidence, operational records, history and backups. Log privileged access without copying sensitive payloads. Include dependency and secret scanning in CI, test tenant isolation in PostgreSQL and API, and record review evidence before paid launch.
