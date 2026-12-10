# 0005 · Identity, sessions and phone verification

- **Status:** Accepted
- **Date:** December 10, 2026
- **Decider:** Technical lead (implementation phase 01), within the owner's phase 01 authorization
- **Context:** The business flow approves Amazon Cognito Lite for shopper accounts, subject to a proof of concept. Its requirements:
  - Sign-in with Google, Apple, Facebook or a mobile number (*Customer signup and checkout*, step 1).
  - WhatsApp phone verification, with no SMS fallback (launch answer 4; [0001](0001-technology-baseline.md#deferred)).
  - "Short-lived credentials, server-revocable sessions and retailer-role authorization in the API" (answer 13 of the 17 review questions; *Implementation and operating decisions*).
  - Normalized phone uniqueness in PostgreSQL; never merge by email; recovery that matches the stable provider subject to the internal UUID (launch answer 5).
  - Proof of control of both identities when linking (*Cashier checkout*).
  - MFA for retailer owners and platform administrators, with backup codes and a support-verified recovery path that never silently transfers ownership.

  [Security and privacy](../security/security-privacy.md) adds secure cookies and CSRF protection for web sessions, OS-protected storage for mobile secrets, and no tokens or raw codes in logs.

## Decision

**1. The provider proves identity; the platform owns the session.** A client completes sign-in with the provider and sends the resulting credential to `POST /v1/auth/sessions`. The API verifies it through an `IdentityProvider` port, maps it to a canonical user and issues its own session.
- Existing sessions therefore keep working while Cognito is unavailable, as [integrations](../architecture/integrations.md#provider-failure-behavior) requires.
- Revocation is a database update that takes effect on the next request.

**2. Provider modes** are selected by `AUTH_MODE`, with no fallback between them:

| Mode | Verifies | Where |
|---|---|---|
| `fake` | `fake-<persona>` for a persona registered in `SYNTHETIC_PERSONAS` (a `Map`, so inherited names never match), and the local WhatsApp phone challenge | Local and test only: refused by configuration and again by the adapter's constructor |
| `cognito` | Cognito ID tokens. RS256 only; signature checked against the pool's JWKS; exact issuer; audience in `COGNITO_CLIENT_IDS`; `token_use=id`; `exp`, `iat`, `nbf` and `auth_time` within 30 seconds of leeway | Any environment. `COGNITO_REGION`, `COGNITO_USER_POOL_ID` and `COGNITO_CLIENT_IDS` are all required and format-checked; the pool must belong to the region. Missing or invalid settings stop the process. |
| `disabled` | Nothing | The default |

- Tokens are verified with `node:crypto`. No JWT library is added: the checks fit in one tested module (`apps/api/src/auth/jwt.ts`).
- JWKS keys are cached for an hour. An unknown key ID refetches at most once a minute.
- Only one federated identity per token is accepted. Native username or password users are refused, because they are not a business-flow method.

**3. Canonical identity model** (migration `0002_identity`):
- `users` has an internal UUID, independent of any provider subject.
- `linked_identities` stores the provider issuer and subject, unique among active rows. For Cognito federation it also stores the upstream social provider and its user ID, also unique among active rows.
- When a rebuilt pool issues a new subject for a known upstream identity, the mapping moves to the new subject and the move is audited (`identity.reconciled`).
- No email is stored or matched.

**4. Sessions.** Tokens are opaque, 256-bit random values: `tka_` (access), `tkr_` (refresh) and `tkc_` (CSRF). They are stored only as SHA-256 digests.

| Rule | Value |
|---|---|
| Access token lifetime | 15 minutes; every request reads the session row |
| Refresh | Rotates the refresh token. Presenting a refresh token that was already rotated away revokes the whole session (`session.refresh_reuse`). |
| Idle limit | 7 days without a refresh |
| Absolute limit | 30 days |
| Recent authentication for linking or unlinking identities and releasing a number | Within 10 minutes |
| MFA freshness for owner actions | 12 hours; after that the session needs a new MFA verification (added by the phase 01 security review) |
| Revocation reasons | Sign-out, sign-out everywhere, refresh reuse, identity unlinked; user disabled and support reserved |

These lifetimes are technical defaults, not business rules. Change them by superseding this record.

**5. Web and mobile clients.**
- **Mobile** receives the tokens in the response body. It keeps them in `expo-secure-store`, which uses the iOS Keychain and Android Keystore-backed storage (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`). It sends `Authorization: Bearer`.
- **Web** receives two cookies, both `Secure` and `SameSite=Strict`:
  - `__Host-tornaki_access`: `HttpOnly`, path `/`.
  - `__Secure-tornaki_refresh`: `HttpOnly`, path `/v1/auth/sessions`, so it is sent only to the refresh and sign-in routes.

  The CSRF token comes in the response body and stays in page memory. Cookie-authenticated unsafe requests need `X-CSRF-Token` matching the session's digest and an `Origin` in `CORS_ORIGINS`.
- **Every client.** Requests with a body must be `application/json`, so a browser cannot send one cross-origin without a CORS preflight. Responses carry `Cache-Control: no-store`.

**6. Phone numbers.**
- Numbers are normalized to E.164 with `libphonenumber-js` (adopted here). Arabic-Indic digits and bidirectional marks are handled first.
- A database index allows one active row per number and one per user.
- A number held by another active account is never reassigned automatically. The attempt is refused and audited (`phone.reassignment_refused`); recycled numbers and appeals go to support, as the business flow says.
- Concurrent claims are serialized with transaction-scoped advisory locks (user first, then number). The unique index is the final guard.
- A phone sign-in never opens an account that only verified the number as an attribute. This protects shared and recycled numbers.
- An account cannot release or replace the number it signs in with until it links another method.

**7. WhatsApp challenges.**
- Six-digit codes, stored as SHA-256 digests bound to the challenge ID.
- Valid for 10 minutes. A new send supersedes the previous code. Five attempts per challenge.
- Sending happens outside any database transaction.
- In `fake` mode the local code sink delivers only to the fictional block +1 202 555 0100–0199.
- Provider outcomes:
  - **Sent:** the challenge is usable.
  - **Timeout:** the challenge stays open ("uncertain"), because the provider may have delivered.
  - **Rejected:** answers `whatsapp_unreachable`.
  - **Quota exhausted, provider error or open breaker:** the challenge is closed and the API answers `verification_unavailable` with a retry-after.

  With Cognito, the custom-challenge Lambda functions own phone sign-in. Building them is part of the pending proof of concept, and they must call the same limits.

**8. MFA and recovery** are adapter contracts in phase 01 (`apps/api/src/auth/mfa.ts`):
- `MfaAdapter`: verify a factor, redeem a single-use backup code.
- `AccountRecoveryAdapter`: open an assisted-recovery case, which changes nothing by itself.
- `MFA_MODE=fake` (local and test only) accepts the synthetic code. `disabled`, the default, makes every MFA-bound action unavailable, so owner actions are denied rather than allowed without MFA.
- Which real factor backs owner MFA is not decided; it is part of the Cognito proof of concept and administrative MFA pricing.

## Alternatives considered

- **Use Cognito access tokens directly as API credentials.** They cannot be revoked server-side before they expire, and a Cognito outage would end every session. The business flow asks for server-revocable sessions.
- **A JWT library such as `jose`.** It is well regarded, but only one algorithm and one issuer are needed. The verification is short, fully unit-tested (algorithm confusion, `none`, tampering, key rotation, expiry) and adds no dependency.
- **Regular-expression phone normalization.** It cannot strip national trunk prefixes per country, so `+961 03 123456` and `+961 3 123456` would become two numbers and bypass the uniqueness rule. That is a security defect, which justifies the dependency.
- **Matching accounts by verified email or phone during social sign-in.** The business flow forbids merging by email, and matching by phone would let a shared or recycled number open someone else's account.
- **Automatic merge when the identity to link already has an account.** Refused instead (`identity_linked_to_another_account`). The business flow requires a linking flow that "reconciles prior redemptions", and redemptions arrive in phase 04. Merging two established accounts waits for that.

## Evidence

- Unit:
  - `apps/api/test/jwt.test.ts`: Cognito tokens, keys, breaker.
  - `apps/api/test/auth.test.ts`: configuration, fakes, MFA contracts.
  - `packages/domain/test/phone.test.ts`: normalization.
- Integration on PostgreSQL:
  - `apps/api/test/identity.int.test.ts`
  - `apps/api/test/services.int.test.ts`
  - `apps/api/test/api.int.test.ts`
  - `packages/db/test/identity-schema.int.test.ts`
- Browser: `apps/web/e2e/sign-in.spec.ts`.

Results are in [status](../delivery/status.md#phase-01-evidence). The real Cognito pool, hosted sign-in, custom-challenge functions and WhatsApp delivery are **not** verified; they stay pending until the proof of concept is observed.

## Consequences

- The fake bearer of phase 00 (`Authorization: Bearer fake-<persona>`) is now a sign-in credential, not a session. The documented demonstration changed accordingly.
- New environment variables: `AUTH_MODE=cognito`, `COGNITO_*`, `WHATSAPP_MODE`, `LOCAL_CODE_SINK_DIR`, `MFA_MODE`, `CORS_ORIGINS` and `TRUST_PROXY_HOPS` for the API, and `HOUSEKEEPING_INTERVAL_MS` for the worker ([local development](../operations/local-development.md#environment-variables)).
- The worker deletes expired working records: rate-limit counters a day after their window, phone challenges after a day, and sessions 30 days after they end.
- Before enabling Cognito anywhere, the proof of concept must show browser and mobile handoff, the WhatsApp custom challenge (calling the platform's send limits), the owner MFA factor and quotas ([release readiness](../delivery/release-readiness.md)).
