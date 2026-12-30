# 0008 · Abuse rate limits for sign-in and verification sends

- **Status:** Accepted for sign-in, verification sends, code attempts and MFA attempts. Claim and redemption limits remain open until phase 04.
- **Date:** December 10, 2026; MFA daily cap added December 11, 2026 (phase 01 independent review)
- **Decider:** Technical lead (implementation phase 01), within the owner's phase 01 authorization
- **Context:** The business flow requires rate limits on "sign-in, verification sends and claim attempts" (*Production reliability and security*), with WAF as the first layer and PostgreSQL-backed shared limits at Launch and Growth, moving to Valkey at Scale (answer 12 of the 17 review questions). [Rate limits](../architecture/overview.md#rate-limits) keeps abuse limits separate from marketing caps and campaign redemption limits. The values were left open in [0001](0001-technology-baseline.md#unresolved). Launch answer 4 sizes WhatsApp conservatively at 250 unique recipients a day and asks to "throttle resends and preserve headroom for login".

## Decision

Fixed-window counters in `rate_limit_counters`, incremented with one atomic upsert per rule (`apps/api/src/rate-limit.ts`).
- Every rule is counted on every attempt, including refused ones.
- A request is refused with 429 `rate_limited` and `retryAfterSeconds` when any rule is over its limit.
- Bucket keys hold SHA-256 digests of phone numbers and addresses, never the raw values.
- The worker deletes counters a day after their window ends.

| Route | Rule | Limit |
|---|---|---|
| `POST /v1/auth/sessions` (sign-in exchange) | Per client address | 30 per 10 minutes |
| Verification send: `POST /v1/auth/phone/challenges` and `POST /v1/me/phone/challenges` | Per number (resend cooldown) | 1 per minute |
|  | Per number | 5 per hour, 10 per day |
|  | Per client address | 20 per hour |
|  | Per signed-in user | 10 per day |
| Code check (`…/verify`) | Per challenge (on the row itself) | 5 attempts, then the challenge is locked |
|  | Per number, across challenges | 15 per hour |
|  | Per client address | 30 per 10 minutes |
| MFA and backup-code check (`POST /v1/auth/mfa/verify` and `/v1/auth/mfa/recovery`, one shared budget) | Per user | 5 per 15 minutes, and 20 per day (daily cap added December 11, 2026) |
| Proof for a deletion request with a provider: `POST /v1/me/deletion-request/proof` (decision 75) | Per user | 10 per 10 minutes, 30 per day |
| Proof for a deletion request by WhatsApp code: `…/proof/phone`, `…/proof/phone/verify` (decision 75) | As for verification sends and code checks above | The same counters: the proof opens no second budget |
| Proof for a change of sign-in methods with a provider: `POST /v1/me/identities/proof` (decision 77) | Per user | 10 per 10 minutes, 30 per day |
| Proof for such a change by WhatsApp code: `…/proof/phone`, `…/proof/phone/verify` (decision 77) | As for verification sends and code checks above | The same counters |
| Adding a method: `POST /v1/me/identities` (decision 77) | Per user | 10 per 10 minutes, 30 per day |
| Removing a method: `DELETE /v1/me/identities/{id}` (decision 77) | Per user | 10 per 10 minutes, 30 per day |
| Retailer registration `POST /v1/retailers` (phase 02) | Per user | 5 per day |
| Evidence upload `POST /v1/retailers/{id}/cases/{caseId}/evidence` (phase 02) | Per user | 60 per hour |
| First scan and pending-claim read: `POST /v1/claims/scan`, `/v1/claims/pending` (phase 04) | Per client address | 60 per 10 minutes |
|  | Per token digest | 20 per 10 minutes |
| Claims: `POST /v1/claims`, `/v1/claims/lookup` (phase 04) | Per user | 30 per 10 minutes, 200 per day |
| Outage receipts: `POST /v1/outage-claims` (phase 04) | Per user | 10 new submissions per day |
|  | Per user, retries of a submission that already created its claim ([0018](0018-checkout-corrections.md)) | 30 per 10 minutes |

Phase 02 also bounds request bodies: 100 KB everywhere except the evidence upload route and, since phase 04, outage receipt claims (8 MB, for 5 MB files as base64). Provider callbacks (`POST /v1/webhooks/{provider}`) carry no server-side limit: a signature check comes first and costs little. The edge WAF rate rule is the first layer there (phase 07).

**Client address.** `TRUST_PROXY_HOPS` sets how many proxies (CloudFront, the load balancer) are trusted for `X-Forwarded-For`. It is 0 when the API is reached directly. A wrong value would let clients choose their own address, so it is set per stage in the deployment configuration.

**Reasoning for the values.**
- The per-number cooldown and hourly cap stop a single number being used to drain WhatsApp tier headroom (launch answer 4).
- The per-address limit stops one client cycling numbers.
- 30 sign-in attempts per 10 minutes is far above a person's need, even on a shared shop network or mobile NAT.
- Five attempts on a six-digit code gives a guessing chance of 5 in 1,000,000 per challenge. The per-number cap stops rotating challenges to get more guesses.
- MFA (phase 01 independent review): 5 per 15 minutes alone allows 480 guesses a day, about 14,400 over a 30-day session, which is 1.4% of a six-digit space. The daily cap of 20 brings that to 600, or 0.06%. Verification and recovery share the budget, so switching endpoints buys nothing. Both routes need a signed-in session, so the per-user key is the right one; an address key would add nothing against an attacker who already holds a session. Backup codes are single-use in PostgreSQL ([0005](0005-identity-sessions-and-phone-verification.md), section 8).
- Sign-in methods (decision 77): the values of the deletion proof, far above what a person needs for at most three providers, with room for mistakes. Each has its own counter, so failed confirmations never stop somebody from removing a method they no longer trust. They bound the tries against the provider's check, and hold for every session of the account together.

All values are pilot defaults, to be tuned from measured traffic. The edge layer (WAF rate rules) is configured in phase 07 and is not part of this record.

## Alternatives considered

- **Sliding windows or token buckets.** Smoother, but they need more state per key. Fixed windows can allow up to twice the limit at a boundary, which is acceptable for abuse protection; business limits are enforced separately and transactionally.
- **In-memory counters.** They do not hold across hosts at Growth. The business flow asks for shared limits.
- **Counting only failures for sign-in.** A credential-stuffing run with valid credentials would never be slowed.

## Evidence

- `apps/api/test/identity.int.test.ts`:
  - the 31st sign-in from one address gets 429 while another address is unaffected
  - a second send to one number within a minute gets 429
  - code attempts count down and lock
- `apps/api/test/services.int.test.ts`: windows reset on the fake clock.
- `apps/api/test/review-corrections.int.test.ts`: the MFA budget allows 20 spread attempts a day and 5 in a burst.
- `apps/api/test/identity-changes-api.int.test.ts`: the limits of decision 77 over HTTP.
- `apps/worker/test/housekeeping.int.test.ts`: counter cleanup.

Results: [status](../delivery/status.md#phase-01-evidence).

## Consequences

- Phase 04 adds claim and redemption limits to the same limiter and to this record.
- At Scale the limiter moves behind the same interface to Valkey, with the degraded policy of follow-up answer 11.
- If the limiter store fails, sign-in and sends fail closed: the request errors rather than skipping the limit.
