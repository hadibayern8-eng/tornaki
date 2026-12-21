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
- **Mobile.** Tokens are kept in OS-protected storage, read and written only by one credential owner, one operation at a time. Refreshes are single-flight. Sign-out revokes the server session when the server can be reached, refreshing first if the access token expired, and deletes the tokens either way. Only a 204 from `DELETE /v1/session` is presented as a confirmed server-side end; a refused refresh only means the user signs in again (ST-05). Every local termination is first recorded as a termination marker in the same OS-protected storage, which holds no token, so a restart cannot restore a session the device ended; while the marker names the stored session, its tokens are never used and their removal is retried, with a recovery screen if storage keeps refusing (ST-06). If secure storage refuses every write and delete, the running app fails closed, but nothing can guarantee the sign-out across a restart ([0005](../decisions/0005-identity-sessions-and-phone-verification.md), section 5).
- **Verification codes.** Stored only as HMAC-SHA-256 digests under a server-side key (`VERIFICATION_CODE_KEYS`), compared in constant time. The key lives in the secrets manager outside local and test; synthetic keys are refused there. Missing keys stop startup. Rotation and outstanding-code behavior: [0005](../decisions/0005-identity-sessions-and-phone-verification.md), section 7.
- **Protected writes** recheck the actor's assignment and session inside their own transaction, so a concurrent revocation or sign-out cannot be outrun ([0006](../decisions/0006-tenant-isolation.md), point 5).
- **MFA.** Backup codes are single-use in PostgreSQL. Verification and recovery share one per-user budget of 5 per 15 minutes and 20 per day. Without a configured factor, owner actions are denied.
- **Phone numbers.** Normalized to E.164 and unique among active identities in the database. Reassignment is refused and audited. A phone sign-in never opens another account's verified number.
- **Linking.** Needs a recent sign-in plus a fresh credential for the new identity. Accounts are never merged by email.
- **Audit records** hold masked numbers only: no tokens, codes, keys or provider payloads.
- **No fallback.** Fake providers are refused outside local and test, and a missing or invalid real provider configuration stops startup.

Real Cognito, WhatsApp and MFA factors are not yet verified.

**Controls added in phase 02** ([0009](../decisions/0009-platform-staff-and-privileged-access.md), [0010](../decisions/0010-billing-engine-and-payment-gateway.md), [0011](../decisions/0011-verification-evidence-storage.md)):

- **Platform staff** have their own roles, never derived from retailer roles. Every capability needs MFA. Document review, moderation and finance are separated, conflicts of interest are refused, and denials are audited.
- **Dual control** for manual payment resolutions, refunds, adjustments, bank-transfer matches and compensation grants: enforced by role, by the service and by database checks. A system suggestion never counts as the proposal; a named proposer and a different named approver are both required, and their roles are rechecked inside the transaction (migration 0005, [0013](../decisions/0013-billing-corrections.md)).
- **Payment outcomes.** Timeouts, unexpected answers and exceptions from the gateway are recorded as uncertain, never as failures, so a retry can never charge twice. Gateway errors are not logged with their payloads; attempts record only the outcome code.
- **Verification evidence:**
  - Stored privately under opaque keys with no filenames.
  - The type is sniffed from the file, and files are limited to 5 MB.
  - Uploads are quarantined until scanned clean; infected files are deleted.
  - Only the assigned reviewer can read a file, during review, as a `no-store` attachment.
  - Every access and refusal is audited without content.
  - Retailers cannot download evidence back.
- **Billing integrity:**
  - Prices and credits come only from server quotes, bound to the subscription version and expiring.
  - Callbacks are verified over the raw body with a timestamp tolerance and stored once.
  - Redirects never activate anything; one open attempt per invoice.
  - Payment commands use `Idempotency-Key`.
  - Card data stays in hosted checkout; the platform stores provider token references only.
  - Payment payloads are never logged or audited, only identifiers and amounts.
- **Invitations:** single-use tokens kept as digests and carried in the URL fragment. User-ID invitations can be accepted only by that user.
- **Shop-manager revocation** (revision R4) uses the same in-transaction locks as owner revocation.
- **Shift start operation keys** (ST-04, owner decision 37; [data and API: shift start](../architecture/data-api.md#shift-start-st-04)):
  - An `Idempotency-Key` is required. It is bound to the user, the session and the shop, so it is useless from another session or for another shop (409, no effect).
  - Every replay repeats the assignment and session checks inside the transaction. A revoked assignment, a signed-out, revoked or expired session, or a foreign shop is refused exactly as for a new request; a key is never a credential.
  - A replay returns permissions computed now, never a stored copy. Once the cashier selected another shop, it is `shift_superseded` and cannot restore the earlier shop.
  - Records hold a request hash and the selected shop only, no token or session identifier.
  - Keys are unique per user and command across every session (ST-09, owner decision 38); a collision is refused (`idempotency_key_reused` or a replay with no effect), never applied.
  - Concurrent shift starts on one session are serialized at the session lock (ST-07, decision 38), with the same assignment-then-session order against revocation, sign-out, refresh and protected writes; the user-row lock that refresh takes was narrowed to `FOR SHARE` so a refresh cannot deadlock with a claimed shift start ([0006](../decisions/0006-tenant-isolation.md)). Error messages for refused replays name no key, session or database detail.

**Controls added in phase 04** (checkout; [0017](../decisions/0017-checkout-transactions.md)):

- **Claim tokens.** 32 random bytes, stored as digests, single use. Claim links carry the token in the URL fragment, which no server or `Referer` sees; the page removes it from the address bar. Tokens never enter audit, replay, outbox or log records. Screenshots of a QR are masked before they enter Git.
- **One exception to "nothing in browser storage":** the private pending-claim token (not a session credential) is kept in `localStorage` until the claim completes or expires, so a shopper can sign up and return. Beside it are the operation keys, the chosen programs and, once a claim was sent, the user ID of the account that sent it (owner decision 45), so that no other account can finish it. Since owner decision 46 the time of the scan is stored too, another account is never shown the chosen programs, and an answer about one purchase cannot change the record of another ([0020](../decisions/0020-proof-capacity-and-related-purchases.md), section 6). The record itself can be read with the browser's own tools by anyone using that browser profile. No name, contact detail, receipt or proof is stored.
- **No claimant disclosure.** A consumed QR gives a stranger the same answer whoever claimed it. Cashiers never see the shopper's identity.
- **Offers.** Verified number, staff exclusion, once per number (by the number itself, so moving it to another account does not reset it) and stock are decided on locked rows. An anonymous scan reserves nothing.
- **Revocation.** Every command rechecks the assignment and session inside its transaction; a long poll rechecks both before each answer.
- **Competing receipts** ([0018](../decisions/0018-checkout-corrections.md)). A manager can neither approve nor reject one of several customers claiming one receipt; the case goes to support uncredited. Submissions and decisions of one receipt are serialized in the database.
- **One credit per purchase** ([0019](../decisions/0019-outage-reconciliation-and-proof-scans.md)). An online purchase credited through an outage claim is linked to it and closed, in the API and by a database trigger, so editing its receipt or reissuing its QR cannot credit it again. A shopper who scans or claims it learns only that it was already processed.
- **Reconciliation data.** The outage review shows matching online purchases by reference, state, time, receipt and till, never their shopper. Purchases without a receipt are shown only when they are the claimant's own. Cursors are checked against the shop.
- **Potentially related purchases** ([0020](../decisions/0020-proof-capacity-and-related-purchases.md)). The same manager permission, checked on every read. Reference, time, state, receipt, till and a recorded total only: no customer, token, proof or balance. Cursors must be purchases of the same shop and window.
- **Outage claim in the browser.** The request and its proof stay in memory until the outcome is known, never in browser storage.
- **A new purchase code while another is unfinished** (owner decision 47, P04-21). The code waits in the page's memory only, unused, until the shopper chooses; the warning names nobody and shows nothing of the unfinished purchase when it belongs to another account ([0020](../decisions/0020-proof-capacity-and-related-purchases.md), section 7).
- **Sessions that get no answer** (owner decision 47, P04-20). Every web refresh, session question and wait for the refresh lock ends within 8 seconds and is cancelled; a refresh given up is not repeated by the client, so a late request can at worst end the session through the replay rule ([0005](../decisions/0005-identity-sessions-and-phone-verification.md), section 5).
- **Verification documents in the console** (owner decision 47, SEC-01, phase 02 maintenance). Downloaded through `SessionClient.download()` for the reviewer on screen: the request names its account, is refused under another (`account_changed`, before the case or file is read), and once the file has arrived the API is asked again whose session it is; otherwise nothing is saved. Assignment, MFA, scan status, retention and audit are unchanged.
- **One account per page** (owner decision 45, P04-13; [0005](../decisions/0005-identity-sessions-and-phone-verification.md), section 5). People who share a browser share its cookies. A web request names its account, and the API refuses it under any other, so a pending claim, its proof or a manager's decision cannot run as whoever signed in since. A sign-out or another account discards the details, proof, preview, claim history, receipt and phone entry on screen, and late answers are dropped. This does not depend on messages between tabs. A tab that was hidden shows nothing private until the API confirms its account.
- **POS parking** is read from the shop's row. The request field was removed and is refused; only the owner, with MFA, changes the setting, and each change is audited.
- **Proof scanning** ([0019](../decisions/0019-outage-reconciliation-and-proof-scans.md)). One attempt per file at a time, at most every five minutes. Only the attempt that still owns the proof can commit a verdict; a replaced one records, audits and deletes nothing. Until a clean verdict is committed the file can be neither read nor approved. A file is deleted only after its rejection is committed, and is recorded as deleted only once storage confirmed it; a failed deletion is audited and tried again. Work in progress is bounded per process, counting calls that outlived their timeout until they really end ([0020](../decisions/0020-proof-capacity-and-related-purchases.md)).
- **Outage receipts.** Private storage, quarantine and scanning as for verification evidence, in a separate table that platform reviewers cannot reach. Only the same shop's manager reads a file, and each read is audited without content. Retention is provisional (90 days after closure, owner decision 41, D4, kept by decision 42): the date is recorded, nothing is deleted until legal confirmation, and cases with support stay open.

Implement account deletion in app and via public web route; handle disputes/holds and restore-time deletion replay. Use the baseline’s retention schedule for evidence, operational records, history and backups. Log privileged access without copying sensitive payloads. Include dependency and secret scanning in CI, test tenant isolation in PostgreSQL and API, and record review evidence before paid launch.
