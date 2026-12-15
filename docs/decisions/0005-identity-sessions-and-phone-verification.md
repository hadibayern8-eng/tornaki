# 0005 · Identity, sessions and phone verification

- **Status:** Accepted
- **Date:** December 10, 2026. Amended December 11, 2026 by the phase 01 independent-review corrections: keyed code digests (section 7), durable refresh-token replay detection (section 4), client refresh coordination (section 5), persistent backup codes (section 8). Migration `0003_auth_hardening`. Amended December 15, 2026 under owner decision 30 (mobile sign-out during a refresh) and owner decision 31, which replaced that sign-out sequence with the coordinated one in section 5 (*Mobile credential ownership*, *Mobile sign-out*). No API, schema, lifetime or replay rule changed.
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
| Refresh | Rotates the refresh token (and, for web, the CSRF token). Every rotated-away token is kept as a digest in `retired_refresh_tokens` until the session's absolute expiry. Presenting **any** of them again, however old, revokes the whole session (`session.refresh_reuse`, audited with the token's age). There is no grace period: a second concurrent refresh with the same token is a replay too. Clients refresh single-flight instead (section 5). A replay against an already revoked or expired session changes nothing. |
| Refreshes per session | At most 10,000. One every 15 minutes for 30 days is 2,880; the cap bounds retired-token rows per session. At the cap the refresh is refused and the user signs in again. |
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

  The CSRF token comes in the response body and stays in page memory, never in `localStorage` or `sessionStorage`. Cookie-authenticated unsafe requests need `X-CSRF-Token` matching the session's digest and an `Origin` in `CORS_ORIGINS`.
- **Refresh coordination** (both clients). Because the server allows no second use of a refresh token, the clients make sure they never send one by accident:
  - *Single flight.* Every caller in one app or tab shares one refresh until it settles (`apps/mobile/src/refresh.ts`, `apps/web/lib/session-client.ts`). Mobile writes the new tokens to secure storage before any caller continues.
  - *Several browser tabs* share the same cookies. Web refreshes run under one Web Lock (`tornaki-session-refresh`). Each result is shared on a `BroadcastChannel` (`tornaki-session`) with the CSRF token and display name only, never a session token. A tab that waited for the lock and received another tab's result meanwhile uses it instead of refreshing.
  - *Page reload.* The HttpOnly cookies survive but the CSRF token does not. The reloaded tab first asks the open tabs for it (150 ms). Otherwise it refreshes, which returns a new CSRF token, and shares it.
  - *Stale CSRF or expired access token.* An authenticated call that gets `csrf_rejected` (another tab rotated) or `session_expired` makes one coordinated refresh and one retry.
  - *Lost refresh response* (network error or 5xx). The client cannot tell whether the server rotated. It asks `GET /v1/session` with the credentials it holds:
    - If they still work, or only the access token expired, no rotation reached the server, and one retry is safe.
    - If they are no longer recognized, a rotation happened whose response never arrived. The session cannot continue on this device or browser. The client sends the old refresh token once on purpose, so the server revokes the orphaned session, including the tokens nobody received, and then signs out.
    - If even that probe fails, the client keeps its state and tries later.
  - *Mobile credential ownership* (owner decision 31, December 15, 2026; it supersedes the decision 30 `discard()` described in [status](../delivery/status.md#mobile-language-switching-and-state-preservation--december-15-2026)). `apps/mobile/src/refresh.ts` is the only code that reads, writes or deletes the stored tokens; the sign-in flow goes through it (`current`, `adopt`, `refresh`, `signOut`). Every secure-storage operation runs in one queue, one at a time. Each session on the device has a generation, started anew by a sign-in, a sign-out or a refused refresh. Work begun for a generation checks it inside the queue, immediately before it touches storage, so:
    - a refresh that belongs to an ended session never writes tokens, and never deletes another session's tokens, whatever order the storage operations finish in;
    - a delete requested by a sign-out runs after any write already started, and a new sign-in's write runs after that delete;
    - a refresh for an ended session sends no further request (no probe, no replay), and a newer session never joins it;
    - if secure storage refuses a delete, the tokens it still holds are never handed out again in that app process, and the delete is retried on the next read or on **Try again**.
  - *Mobile sign-out* (owner decision 31). Signs out this device only:
    1. The signed-in screens close at once. No authenticated request or refresh starts for the departing session, and no answer that arrives later changes the screen.
    2. A refresh already in flight is allowed to settle, because it rotates the tokens. No second refresh is sent for the same token.
    3. `DELETE /v1/session` with the newest stored access token. If the answer is `session_expired`, or the token is not recognized (`unauthenticated`, which a rotation whose response never arrived also produces), the app makes one coordinated refresh, through the single flight and its lost-response recovery, and sends `DELETE` once more with the new token.
    4. All network work is bounded by one deadline (10 seconds, `SIGN_OUT_DEADLINE_MS`). After it, or after any failure, the stored tokens are deleted whatever the server answered. There are no retries beyond the above, and no queue for later revocation.
    5. The outcome is reported as one of:

       | Outcome | Evidence | Screen |
       |---|---|---|
       | Revocation confirmed | `DELETE` answered 204 | No notice |
       | Session had already ended | The server refused the session's refresh token. A retired token also makes the server revoke the session under the replay rule | "Your session has ended. Sign in again." |
       | Unconfirmed | No answer, the deadline, a lost response or any other answer. An `unauthenticated` answer is never taken as proof | "You are signed out on this device, but Tornaki could not confirm that the session ended on its servers." |
       | Not signed out on the device | Secure storage refused the delete | "Sign-out is not complete…" with **Try again**; nothing signed-in is shown or allowed |

    The web client already signs out the same way: `request('DELETE', '/v1/session')` makes one coordinated refresh on `session_expired` and retries once (`apps/web/lib/session-client.ts`).

  Browsers without the Web Locks API fall back to single flight per tab. Two such tabs refreshing at the same moment can end the session, which is the safe failure.
- **Every client.** Requests with a body must be `application/json`, so a browser cannot send one cross-origin without a CORS preflight. Responses carry `Cache-Control: no-store`.

**6. Phone numbers.**
- Numbers are normalized to E.164 with `libphonenumber-js` (adopted here). Arabic-Indic digits and bidirectional marks are handled first.
- A database index allows one active row per number and one per user.
- A number held by another active account is never reassigned automatically. The attempt is refused and audited (`phone.reassignment_refused`); recycled numbers and appeals go to support, as the business flow says.
- Concurrent claims are serialized with transaction-scoped advisory locks (user first, then number). The unique index is the final guard.
- A phone sign-in never opens an account that only verified the number as an attribute. This protects shared and recycled numbers.
- An account cannot release or replace the number it signs in with until it links another method.

**7. WhatsApp challenges.**
- Six-digit codes. An unkeyed digest of a six-digit code can be reversed by trying all million values, so codes are stored as **HMAC-SHA-256** digests under a server-side key, bound to the challenge ID (`apps/api/src/identity/code-keys.ts`). `phone_challenges.code_key_id` records which key signed each challenge. The key is never stored in the database, in Git or in logs.
- **`VERIFICATION_CODE_KEYS`**: comma-separated `<key id>:<secret>` entries. Key IDs are lower-case, up to 32 characters; secrets are at least 32 characters. The first entry signs new challenges; later entries only confirm challenges they signed. Fails closed:
  - The setting is required whenever `WHATSAPP_MODE` is not `disabled`. A missing or invalid value stops the process at startup.
  - Secrets starting `synthetic-` are refused outside local and test. Only synthetic keys appear in Compose, `.env.example` and tests.
  - Errors name the problem, never the secret. The parsed configuration keeps only a keyring object that does not serialize or print its secrets.
  - A service built without keys sends nothing and confirms nothing.
- **Rotation.**
  1. Deploy with the new key first and the old one second (`new-id:<new>,old-id:<old>`). New challenges use the new key; outstanding ones still confirm with the old key.
  2. Keep the old key until the longest outstanding challenge it signed has expired, then deploy without it. The same keyring signs WhatsApp codes (10 minutes) and retailer contact-email codes (15 minutes, phase 03), so the overlap is **at least 15 minutes**, not the phone lifetime alone (corrected December 12, 2026; a shorter overlap only forces re-sends, never a wrong acceptance).
  3. A challenge whose key has been removed, or one written before keyed digests (no key ID), answers `challenge_expired` without counting an attempt. The user requests a new code. Removing a key early therefore costs only re-sends, never a wrong acceptance.
  4. On suspected key exposure, skip step 1's overlap: deploy the new key alone, and outstanding codes simply expire.
- Valid for 10 minutes. A new send supersedes the previous code. Five attempts per challenge. Comparison is constant-time.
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
- The fake records spent backup codes in PostgreSQL (`mfa_backup_code_redemptions`, digests only). Its primary key keeps a code single-use across API processes, restarts and concurrent attempts: exactly one of several simultaneous redemptions succeeds. A real adapter that keeps backup codes in the platform must give the same guarantee.
- Verification and recovery share one per-user budget ([0008](0008-abuse-rate-limits.md)).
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
  - `apps/api/test/code-keys.test.ts`: keyed digests, key configuration, no secret in output.
  - `apps/web/test/session-client.test.ts` and `apps/mobile/test/refresh.test.ts`: single flight, tabs, lost responses; on mobile also credential ownership under staged storage and network orderings, and every sign-out outcome (decision 31).
  - `apps/mobile/test/sign-in-flow.test.ts`: the sign-out screens, notices and storage failure (decision 31).
  - `packages/domain/test/phone.test.ts`: normalization.
- Integration on PostgreSQL:
  - `apps/api/test/identity.int.test.ts`
  - `apps/api/test/services.int.test.ts`
  - `apps/api/test/review-corrections.int.test.ts`: replay, rotation, backup codes, revocation races.
  - `apps/api/test/api.int.test.ts`
  - `apps/mobile/test/sign-out.int.test.ts`: the mobile modules against the API; the outcome read from the `sessions` row (decision 31).
  - `packages/db/test/identity-schema.int.test.ts`
- Browser: `apps/web/e2e/sign-in.spec.ts` and `apps/web/e2e/session.spec.ts`.

Results are in [status](../delivery/status.md#phase-01-evidence). The real Cognito pool, hosted sign-in, custom-challenge functions and WhatsApp delivery are **not** verified; they stay pending until the proof of concept is observed.

## Consequences

- The fake bearer of phase 00 (`Authorization: Bearer fake-<persona>`) is now a sign-in credential, not a session. The documented demonstration changed accordingly.
- New environment variables: `AUTH_MODE=cognito`, `COGNITO_*`, `WHATSAPP_MODE`, `LOCAL_CODE_SINK_DIR`, `MFA_MODE`, `CORS_ORIGINS` and `TRUST_PROXY_HOPS` for the API, and `HOUSEKEEPING_INTERVAL_MS` for the worker ([local development](../operations/local-development.md#environment-variables)).
- The worker deletes expired working records: rate-limit counters a day after their window, phone challenges after a day, and sessions 30 days after they end. Retired refresh-token digests go once their session's absolute expiry has passed or the session is revoked, and with the session when it is deleted.
- Added by the December 11 corrections: `VERIFICATION_CODE_KEYS` (API), migration `0003_auth_hardening` (`retired_refresh_tokens`, `phone_challenges.code_key_id`, `mfa_backup_code_redemptions`). Readiness requires `0003_auth_hardening`.
- Before a non-local deployment, a real `VERIFICATION_CODE_KEYS` value must be provisioned in the secrets manager ([release readiness](../delivery/release-readiness.md)).
- Before enabling Cognito anywhere, the proof of concept must show browser and mobile handoff, the WhatsApp custom challenge (calling the platform's send limits), the owner MFA factor and quotas ([release readiness](../delivery/release-readiness.md)).
