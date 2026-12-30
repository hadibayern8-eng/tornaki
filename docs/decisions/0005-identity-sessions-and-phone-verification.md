# 0005 · Identity, sessions and phone verification

- **Status:** Accepted
- **Date:** December 10, 2026. Amended December 11, 2026 by the phase 01 independent-review corrections: keyed code digests (section 7), durable refresh-token replay detection (section 4), client refresh coordination (section 5), persistent backup codes (section 8). Migration `0003_auth_hardening`. Amended December 15, 2026 under owner decision 30 (mobile sign-out during a refresh) and owner decision 31, which replaced that sign-out sequence with the coordinated one in section 5 (*Mobile credential ownership*, *Mobile sign-out*). No API, schema, lifetime or replay rule changed. Amended December 16, 2026 under owner decision 36 (ST-05 and ST-06): what a refused refresh establishes, and durable local termination on mobile (section 5, *What the client can confirm*, *Durable local termination*). Again no API, endpoint, schema, lifetime, replay rule or web behavior changed. Amended December 21, 2026 under owner decision 47 (P04-20): every web refresh, session question and wait for the refresh lock has a deadline (section 5, *Refreshes that are never answered*). No API, schema, lifetime or replay rule changed.
  Amended December 30, 2026 under owner decision 77: changing sign-in methods (section 10), and what the app does when an access token is not recognized (section 5). Migration `0020_identity_change_proof`.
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
| `fake` | `fake-<persona>`, or `fake-<persona>.<attempt>` to name one confirmation (section 9), for a persona registered in `SYNTHETIC_PERSONAS` (a `Map`, so inherited names never match), and the local WhatsApp phone challenge | Local and test only: refused by configuration and again by the adapter's constructor |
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
  - *Several browser tabs* share the same cookies. Web refreshes run under one Web Lock (`tornaki-session-refresh`). Each result is shared on a `BroadcastChannel` (`tornaki-session`) with the CSRF token, user ID and display name only, never a session token. A tab that waited for the lock and received another tab's result meanwhile uses it instead of refreshing.
  - *Page reload.* The HttpOnly cookies survive but the CSRF token does not. The reloaded tab first asks the open tabs for it (150 ms). Otherwise it refreshes, which returns a new CSRF token, and shares it.
  - *Stale CSRF or expired access token.* An authenticated call that gets `csrf_rejected` (another tab rotated) or `session_expired` makes one coordinated refresh and one retry. In the app, `unauthenticated` is handled alike (owner decision 77, C43-F02): it comes when a session was ended elsewhere, but also when the token was renewed while the request was on its way. A token renewed meanwhile is used for the retry without another refresh. Otherwise only a refused refresh leads to sign-in; no answer keeps the session. Other refusals with status 401, such as `reauthentication_required`, belong to their operation and end nothing.
  - *One account per call, web* (owner decision 45, P04-13). Tabs share cookies, so the account can change under an open page, with or without a notification. The user ID the API already returned with every session (sign-in, refresh, `GET /v1/session`) identifies the account; names, contact details and tokens never do.
    - **The API decides.** The web client sends that ID as `X-Tornaki-Account`. `SessionGuard` refuses a request whose session belongs to anyone else: 403 `account_changed`, before the CSRF check and any handler. The header is optional and can only refuse; it never authenticates. The mobile app, whose tokens belong to one session, does not send it.
    - **The client** (`apps/web/lib/session-client.ts`) pins each call to its account. After a refresh it repeats the call only for the same account. An answer that arrives after a change is dropped (`answer_dropped`). A late refresh cannot bring back an account that left, in this tab or another.
    - **Same account or another.** A refresh or a new sign-in with the same user ID is the same account, and pending work continues. A sign-out, a refused session or another ID ends it.
    - **Resumed pages.** `confirm()` asks `GET /v1/session` under the refresh lock. The outage and claim pages and, since owner decision 46 (P04-18), the whole dashboard and console (`apps/web/lib/use-account.ts`) hide private content in the same moment their tab is hidden or left, and show it only once the API has confirmed the account. This also covers a page restored by the back button or opened in the background. Without an answer within 10 seconds they stay hidden, keep their state and offer **Try again**.
      - One question is on its way at a time. Hiding a page makes it too old, so it is asked once more, however often the page was hidden meanwhile (`apps/web/lib/account-presence.ts`). An ordinary return costs one `GET` and no refresh; navigation costs nothing more. The question, and any refresh it needs, end within their own deadlines (*Refreshes that are never answered* below), so neither can keep the refresh lock.
      - The same account finds its page as it was: filters, drafts, an unresolved decision, an open second-factor prompt, focus and scroll position. For another account, or none, everything is discarded, including the retailer in the page's address.
      - Changing tabs never signs anyone out.
    - **Private files** (owner decision 46, P04-16; since owner decision 47, SEC-01, also the console's verification documents). `SessionClient.download()` is an ordinary call for one account. Once the file has arrived in full, it asks `confirm()` before handing it to the browser, because another tab may have replaced the account without a notification. If the account changed, or nobody can say, nothing is saved. A file already handed to the device cannot be recalled.
    - **Deployment.** The API must be released before the web pages: an earlier API's CORS policy does not list the header, so browsers would block their requests.
  - *Lost refresh response* (network error or 5xx). The client cannot tell whether the server rotated. It asks `GET /v1/session` with the credentials it holds:
    - If they still work, or only the access token expired, no rotation reached the server, and one retry is safe.
    - If they are no longer recognized, a rotation happened whose response never arrived. The session cannot continue on this device or browser. The client sends the old refresh token once on purpose, so the server revokes the orphaned session, including the tokens nobody received, and then signs out. The server's answer to that replay is a refusal either way, so the client cannot confirm the revocation. Mobile treats a rotation whose new tokens secure storage refuses to save the same way: tokens are never kept outside secure storage.
    - If even that probe fails, the client keeps its state and tries later.
    - Only the API's own refusal (401 or 403 with its error code) is a refusal. A gateway's 401 or 403 without one, a body that is not complete JSON, or one cut off on its way is no answer, and is handled as a lost response.
  - *Refreshes that are never answered, web* (owner decision 47, P04-20; `apps/web/lib/session-client.ts`). A refresh whose answer never comes used to keep the single flight and the Web Lock forever, so no page could recover, not even with **Try again**.
    - **Deadlines.** `LIMIT_MS`, 8 seconds, applies separately to each refresh request, each `GET /v1/session` question and each wait for the refresh lock, up to the last byte of the answer. A request that reaches it is cancelled (`AbortController`, which also stops reading a body that never ends), and a wait is given up through the Web Locks API's own signal. The caller gets a network failure; nothing about the account changes, and the lock is free.
    - **No repetition after a timeout.** A request given up may still reach the server, and if it does, it rotates the session. So the client never sends the same token again by itself after a timeout: it asks `GET /v1/session` once (cookies no longer recognized: the existing deliberate replay that revokes the orphaned session; otherwise a network failure). Only a later call, or the person's **Try again**, sends another refresh. If the first request did rotate in the meantime, that one meets the existing replay rule: the server revokes the session and the page signs out, the safe failure the API was built for. A request that failed at once, without a timeout, is still retried once after the probe, as before.
    - **Other tabs.** A tab that gives up says so on the `BroadcastChannel` (`refresh-unanswered`, no token) and keeps the lock for `QUIET_MS`, 1 second, so that the tab next in line hears it first. A tab that was waiting for the lock and learns of it sends nothing, and fails. Observed before this: the waiting tab sent the same token 12 ms after the first gave up. Without notifications, tabs fall back to each one's own lock wait; a tab of the earlier release that holds the lock forever makes others fail after 8 seconds, never wait forever.
    - **Given-up marker** (owner decision 53, P04-21). The notification alone depended on its timing: CI [run 51109045511](https://github.com/hadibayern8-eng/tornaki/actions/runs/51109045511) and a deterministic unit reproduction showed a waiting tab granted the lock before a late notification (or with none) sending the same refresh token again. Before it frees the lock, a tab that gives up also writes `tornaki.session.refresh-unanswered.v1` to the origin's `localStorage`: `{ id, at }`, a random ID and the time, never a token, CSRF secret or account. A refresh compares the marker as it was when its call began (the refresh itself, an authenticated call that leads to one, or `confirm()`) with the marker once it holds the lock; a different marker, or a notification heard meanwhile, means a refresh was given up after the call began, so it sends nothing and fails with a network failure (**Try again**). Only refreshes already under way when a give-up happened are stopped: a later call compares with the marker it found, so nothing is locked out and the marker needs no expiry. A new sign-in and a sign-out remove it. Storage that is unavailable or refuses (private mode, quota) leaves the notification as before. An unanswered request is announced before anything else, even when the session changed meanwhile (a sign-out, another sign-in, or only a same-account message): CI [run 51158662641](https://github.com/hadibayern8-eng/tornaki/actions/runs/51158662641) showed a late same-account message letting a give-up go unannounced. The marker is never trusted for anything else: the server still decides every session, its replay rule, token lifetimes and the deliberate end of an orphaned session are unchanged.
    - **A late notice of a given-up refresh** (owner decision 62A, P06-R07). The notification used to be counted when it was *heard*. CI [run 51546205690](https://github.com/hadibayern8-eng/tornaki/actions/runs/51546205690): a notice delayed by 1.5 seconds arrived while the person's later **Try again** was waiting for the answer to its session question, was taken for a new give-up, and cancelled that attempt without sending anything; the next one worked. The notice now names its marker and the marker that one replaced (`id`, `replaced`: random IDs, never a token or account). A call remembers the marker and the IDs known when it began. A give-up came before the call, and does not stop it, if its ID was known then or was replaced, directly or through others, by one known then; that covers late, repeated and out-of-order notices. Every other one stops the call, as does a changed marker, exactly as before. **What it cannot place, it treats as new, once:** a first notice heard during the call without shared storage, from a tab of an earlier release (no ID), or of a give-up whose marker was already replaced or removed before this tab read it. The person's next **Try again** then works. Order comes from the IDs, never from a browser's clock; no waiting time changed, and nothing is sent again automatically.
    - **What still ends a session** (unchanged, by design). A given-up refresh that rotated on the server while the browser kept the old cookies: the next refresh or probe finds them unrecognized, and the deliberate replay ends that orphaned session. A tab closed while its refresh is on its way, if that request reached the server: the browser releases the lock and discards the answer, so the cookies were never received; the next tab's refresh meets the replay rule. A later call (not one already waiting) after a give-up whose request then reaches the server. In each, the browser holds no usable credential, so signing in again is the correct outcome.
    - **Bounds.** Once it has the lock, a refresh that gets no answer ends after about 9 seconds (the request, a quick question, the second of quiet; observed 8.0 to 9.6 seconds in Chromium), and at most after 25 (a request that failed just before its deadline, the question and the retry, each at its limit, and the quiet second). A resumed page shows **Try again** after at most 10 seconds, its own limit. **Try again** joins a question still under way, which ends within these deadlines; the next one starts anew.
    - **Late answers.** The page's account cannot be changed by an answer about an earlier session. When this tab signs in or out, or another tab says the account ended or changed, the refresh on its way is cancelled, so its cookies cannot replace the newer ones. Its result is ignored if the session changed meanwhile: it neither brings back a signed-out account, nor replaces one that signed in since, nor ends one with a late refusal.
    - **Restoring a page.** A page that cannot restore its session in time is no longer shown as signed out: the dashboard, console, claim and outage pages say that the account could not be confirmed and offer **Try again**, which restores again. Private content stays hidden until then.
    - **Unchanged:** the API, the replay rule, one coordinated retry per call, no token in browser storage, the account header and continuity rules above. A browser that cannot cancel a request still ends the call at the deadline; only cancellation itself would be missing.
  - *Entered sign-in data, mobile* (owner decisions 64A and 64B). `sign-in-flow.ts` holds the typed number and code. A code belongs to one challenge: it is cleared when the challenge is left and when another arrives. Number and code are both cleared at sign-in, at sign-out and when the session ends on the device, before the token cleanup finishes. Going back from the code keeps the number for correction; going back from the sign-in page clears it too (64B, D2; since decision 71 that page also holds the number, and the phone's Back first clears it). While a request is pending neither can change, so what is shown is what was sent. After a refusal or a lost connection both stay, for correction. Verification stays the server's decision.
  - *Another code, mobile* (owner decision 70, D7). The code page counts the wait down and then offers **Resend code**; only the customer sends. The limits and the replacement rule stay the server's ([data and API](../architecture/data-api.md)); the count on the phone only keeps the button from inviting a refusal, never lasts longer than the server's 60 seconds, and gives way to the wait named in a `rate_limited` answer. What each answer means for the code on the page:

    | Answer to the request | What the server did | The page |
    |---|---|---|
    | 201 with a new challenge | The earlier code ended, a new one is open | The new code can be entered |
    | `rate_limited` | Nothing: the limits are checked first | The earlier code stays as it was; the server's wait is shown |
    | `whatsapp_unreachable`, `verification_unavailable` | Ended the earlier code, sent nothing | *Code not sent*. No code can be entered |
    | No answer in 15 seconds, a 5xx without a code, an unusable answer | Unknown: it may have replaced the code | *New code not confirmed*. No code can be entered, because a new message may belong to a challenge this phone cannot name, and checking it against the earlier one is refused for good |

    **A lost replacement needs one more request.** The endpoint has no operation key and does not say what became of a request, so the app cannot adopt the code that did arrive. It says so, repeats nothing by itself, and offers another code after the wait. Entering the arrived code directly would need the server to accept an operation key and return the same challenge for it: possible later, not approved, not needed for a safe recovery. An ended or locked code is not asked for again; **Resend code** is then the main button.
  - *Start, mobile* (owner decision 70, D9). The configuration and the stored session are asked for together. Every request before the signed-in area, the first one in it, and every wait for the session's storage ends after 15 seconds. A session check or refresh without an answer keeps the stored session, as an offline start always did; a refresh that ends later is still followed. Silent storage counts as unreadable.
  - *Settings of the phone* (owner decision 70, D3 to D5). `tornaki.language.v1` and `tornaki.welcome.v1` lie in the same secure storage under their own keys ([`device-settings.ts`](../../apps/mobile/src/device-settings.ts)). They hold no secret and belong to no account: signing out leaves them, nothing deletes them, and their failure never touches the session. A number, a code or a challenge is never stored. **A language choice is reported to the server only once the phone has kept it** (owner decision 71, C3-R01): otherwise a restart would find nothing stored, take the phone's own language for certain and replace the choice on the server. The app shows the choice at once, tries again to keep it, at the latest with the next registration, and until then leaves the language out. On Android `setItemAsync` resolves even when the file was not written, so `writtenToDisk` in `session.ts` asks through a delete of a key that never exists (*What Android's storage confirms*, below; since decision 71A the session is checked the same way). A storage that refuses for good therefore keeps the server's earlier language.
  - *Mobile credential ownership* (owner decision 31, December 15, 2026; it supersedes the decision 30 `discard()` described in [status](../delivery/status.md#mobile-language-switching-and-state-preservation--december-15-2026)). `apps/mobile/src/refresh.ts` is the only code that reads, writes or deletes the stored tokens; the sign-in flow goes through it (`current`, `adopt`, `refresh`, `signOut`). Every secure-storage operation runs in one queue, one at a time. Each session on the device has a generation, started anew by a sign-in, a sign-out or a refused refresh. Work begun for a generation checks it inside the queue, immediately before it touches storage, so:
    - a refresh that belongs to an ended session never writes tokens, and never deletes another session's tokens, whatever order the storage operations finish in;
    - a delete requested by a sign-out runs after any write already started, and a new sign-in's write runs after that delete;
    - a refresh for an ended session sends no further request (no probe, no replay), and a newer session never joins it;
    - if secure storage refuses a delete, the tokens it still holds are never handed out again, in that app process or after a restart (*Durable local termination* below), and the delete is retried on the next read or on **Try again**.
  - *Mobile sign-out* (owner decision 31). Signs out this device only:
    1. The signed-in screens close at once. No authenticated request or refresh starts for the departing session, and no answer that arrives later changes the screen.
    2. A refresh already in flight is allowed to settle, because it rotates the tokens. No second refresh is sent for the same token.
    3. `DELETE /v1/session` with the newest stored access token. If the answer is `session_expired`, or the token is not recognized (`unauthenticated`, which a rotation whose response never arrived also produces), the app makes one coordinated refresh, through the single flight and its lost-response recovery, and sends `DELETE` once more with the new token.
    4. All network work is bounded by one deadline (10 seconds, `SIGN_OUT_DEADLINE_MS`). After it, or after any failure, the stored tokens are deleted whatever the server answered. There are no retries beyond the above, and no queue for later revocation. Before step 2, the sign-out is recorded in secure storage (*Durable local termination*), so closing the app during the network work cannot undo it.
    5. The outcome is reported as one of (owner decisions 31 and 36):

       | Outcome (`ServerSignOut`) | Evidence | Screen |
       |---|---|---|
       | Revocation confirmed (`revoked`) | `DELETE` answered 204 | No notice |
       | Refresh refused (`refused`) | The server refused the session's refresh token, so no valid access token could be sent. **Not** a confirmation: the session may still be open (*What the client can confirm*) | "You are signed out on this device, but Tornaki could not confirm that the session ended on its servers." |
       | Unconfirmed (`unconfirmed`) | No answer, the deadline, a lost response, a server failure, the deliberate replay, or any other answer. An `unauthenticated` answer is never taken as proof | The same notice |
       | Not signed out on the device | Secure storage refused the delete | "Sign-out is not complete…" with **Try again**; nothing signed-in is shown or allowed, and sign-in is not offered |

    The web client already signs out the same way: `request('DELETE', '/v1/session')` makes one coordinated refresh on `session_expired` and retries once (`apps/web/lib/session-client.ts`).
  - *What the client can confirm* (ST-05, owner decision 36). The refresh endpoint answers 401 `unauthenticated` for a revoked, expired, idle-expired, replayed or unknown token, a disabled user, **and a session at its refresh limit** (section 4), which is refused without being revoked: its row stays open and its access token works until it expires. 403 and 5xx answers carry no such meaning either. So the mobile client takes no refusal as evidence that the server ended a session: only a 204 from `DELETE /v1/session` is. The deliberate replay after a lost rotation is meant to make the server revoke, and the server does, but the device sees only a refusal and reports it as unconfirmed. A refresh that ends the session while signed in leaves the device on the start screen with "Your sign-in can no longer be used on this device. Sign in again." for a refusal, and the unconfirmed notice after a lost rotation. Refresh outcomes: `refused`, `orphaned`, `superseded` (work for an ended or replaced local session; the server was not asked) and `unavailable` (network or server failure; the stored session is kept).
  - *Durable local termination* (ST-06, owner decision 36). Secure storage holds two items, both written with `WHEN_UNLOCKED_THIS_DEVICE_ONLY` (`apps/mobile/src/credential-format.ts`): `tornaki.session.v1`, the tokens as JSON, unchanged since phase 01; and `tornaki.session.termination.v1`, a **termination marker** `{"v":1,"sessionId":…}` that holds no token and exists only while a local termination is unfinished. It names the session whose tokens must not be used again, or `null` when that ID could not be read (then it ends whatever tokens are stored). The credential owner (`refresh.ts`) is still the only code that touches either item, through the same queue.
    - **Ordering.** Sign-out: (1) the signed-in screens close; (2) any unresolved marker from an earlier run is settled, then the stored session is read and the marker naming it is written, before any request; (3) the network work of the sign-out sequence; (4) the tokens are deleted; (5) the marker is deleted. A refused or orphaned refresh runs (2), (4) and (5) at once. A new sign-in writes its tokens over the old ones first, then deletes any marker. Storage gives no transaction across two items, so nothing relies on two writes landing together; each step is ordered so that stopping after it fails closed.
    - **Start.** Before any stored token is used, the marker is read, then the tokens. No marker: the tokens are restored as before. A marker and no tokens: the tokens are deleted all the same, which confirms that they are gone from the disk, then the marker (decision 71A). A marker naming a **different** session than the stored one: a later sign-in replaced the ended tokens before the marker could be deleted, so the stored session is restored and the marker dropped. Otherwise (the same session, an unbound or unreadable marker, unreadable or malformed tokens): those tokens are never used; they are deleted, then the marker. If the delete is refused again, the screen shows "Sign-out is not complete…" with **Try again**, and nothing signed-in is shown, requested or offered. If the marker cannot be read, nothing is restored and no request is sent: "Tornaki could not read the sign-in saved on this device." with **Try again**, which reads again. A language switch re-renders these states only.
    - **Compatibility.** A `tornaki.session.v1` value written by earlier versions reads back unchanged (`displayName` may be absent or `null`; extra fields are ignored) and is rewritten in the same format by the next refresh. Data that is not a complete session (unparsable, cut short, a missing or empty token) never authenticates: it is treated as no session and deleted.
    - **Crash windows and storage failures.**

      | Event | Result |
      |---|---|
      | App closed after tapping **Sign out**, before the marker is confirmed | Nothing was recorded or sent; the next start restores the session. This window is one secure-storage write and its confirmation |
      | App closed after the marker, during the network work or before the delete | The next start deletes the tokens; the server session stays open until idle expiry (as for an unconfirmed sign-out) |
      | App closed after the delete, before the marker delete | The next start deletes the absent tokens once more, which confirms the first delete, then the marker |
      | App closed during a new sign-in, after its write, before the marker delete | The next start restores the new session (the marker names the old one) |
      | Marker write refused | Retried before the delete and again after a refused delete. If the delete succeeds, the sign-out is complete anyway |
      | Token delete refused | Recorded by the marker; the recovery screen; retried on every read, on **Try again** and at every start |
      | Marker read refused at start | Nothing restored; recovery screen with **Try again** |
      | Marker delete refused | Harmless: the tokens are gone, and the marker names the ended session, so it never ends a later sign-in; dropped at a later start or sign-in. An unbound marker left this way would end a later sign-in at the next start (fails closed; it needs an unreadable session at sign-out and a refused marker delete) |
      | Token read refused at start | With a marker: deleted unread. Without: treated as no session; sign-in is offered and its write replaces them |
      | Token write refused at sign-in | Nobody is signed in. The tokens are deleted, the server is asked to end the unused session, and the page says that the sign-in could not be kept. If the delete is refused too: the recovery screen |
      | Token write refused after a refresh | The server rotated but the device cannot keep the new tokens: the session ends after the same deliberate replay as an orphaned one. It is reported as `unsaved`, so that the customer reads what failed (decision 71B) |
      | Every write and delete refused | The running app fails closed: no signed-in screen, no stored token used, the recovery screen, which names a failed sign-in, a failed renewal or the sign-out, and no cause after a restart, because nothing stored tells it (decision 71B, C3-04). `SignOutResult.durable` is false. **Nothing on the device can make this sign-out survive a restart**; if the server still accepts the session, the next start restores it. Revocation is still attempted first. This is a limit of the storage, not a defect to be fixed in the client |

    - **What Android's storage confirms** (owner decision 71A, D5 and D6). With `expo-secure-store` 58.0.4 a refused write looks like a success: `setItemAsync` ignores the answer of Android's `commit`, and the value can be read until the app's process ends. The restart then finds the earlier file. `deleteItemAsync` does pass that answer on. So `session.ts` follows every write with a delete of a key that never exists; Android answers it with success only if the file on the disk holds everything written so far, and otherwise first tries to write it. A write counts only then.

      | Question | Answer |
      |---|---|
      | What is confirmed | Android opened, wrote and closed the file without an error, with this value in it. A start of the app reads it, also after a forced stop |
      | What a refused write may still do | The value stays in memory, and a later write that succeeds puts it on the disk. So refused tokens are deleted, never ignored |
      | What is not covered | Loss of power before the file system has written its cache (Android logs a failed `fsync` and goes on); a damaged file; a key the Keystore no longer has. The first can bring back the state before the last write; the others leave no readable session |
      | What it rests on | The code of this package version and Android's `SharedPreferences`. **Read both again at every update of `expo-secure-store`**; `credential-durability.test.ts` models them and cannot notice a change |
      | iOS | The Keychain's refusal already fails the write. Not observed on a device |

      **Trade-off.** A phone that refuses every write now ends the session at the next refresh, with the usual notice. Before, the session seemed to go on and was lost at the next restart, when the retired token was used again and the server took it for misuse.

    - **Not done**, as before: no persistent revocation queue, no tokens outside secure storage, no retry of revocation at the next start, the same 10-second deadline.

  Browsers without the Web Locks API fall back to single flight per tab. Two such tabs refreshing at the same moment can end the session, which is the safe failure.
- **Every client.** Requests with a body must be `application/json`, so a browser cannot send one cross-origin without a CORS preflight. Responses carry `Cache-Control: no-store`.

**6. Phone numbers.**
- Numbers are normalized to E.164 with `libphonenumber-js` (adopted here). Arabic-Indic digits and bidirectional marks are handled first.
- **Country choice, mobile** (owner decision 71A, D1 to D3; it replaces the three choices of decision 70, D8). The customer picks from every country of the library's phone metadata ([`phone-countries.ts`](../../packages/domain/src/phone-countries.ts)); there is no list of dialing codes kept by hand. Lebanon comes first on a new page.
  - The country only completes a number typed without its own prefix. It says nothing about nationality, market, time zone or language, is never guessed from the phone or its place, and is not stored.
  - A number typed or pasted with `+` or `00` keeps its own prefix. If exactly one country can own it, that country is shown, also against the one chosen. Several countries share some prefixes and even some number ranges (`+61 4…` belongs to Australia, Christmas Island and the Cocos Islands): then a country the customer **chose** stays if it is one of them; otherwise the page shows no flag instead of guessing.
  - **Who put the country there** (owner decision 71C, C3-05). The page keeps it beside the country: `default`, `chosen` (a tap in the list, also on the country already shown) or `inferred` (from a number that only one country can own). Only `chosen` counts beside a shared code. A number that contradicts the choice ends it; clearing the field, Back from the code, the language and a list left without a tap change nothing. It is not stored and not sent, and never changes the destination ([decision 71C](../ux/audits/decision-71c/README.md#3-the-rule)).
  - The library's own answer always names one country and is not used for this.
  - Choosing another country replaces a prefix already in the field. It sends nothing and does not touch a code already asked for.
  - The page names the full destination before anything is sent, by the same function the server uses. The server decides.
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

**9. Proof of identity for a deletion request** (owner decision 75; migration `0019_deletion_identity_proof`). A deletion request needs a sign-in, or a proof, of the last ten minutes. The proof replaces "sign out and in again".
- **Rules.** `packages/domain/src/deletion-proof.ts` holds them, without a clock or database of its own:
  - It counts for **ten minutes from the authentication**, by the server's clock, not from when it was presented. A provider's clock may be 30 seconds ahead.
  - It belongs to **one session, one account and one linked method**, and only the deletion request reads it. It never changes `authenticated_at`, so linking, unlinking and every other sensitive change stay closed; those have a proof of their own (section 10).
  - It is **used up** in the transaction that records the request. `deletion_proof_latest` keeps the newest authentication the session accepted, so neither the same credential nor an older one can bring a proof back.
  - Presenting the same credential again while the proof stands changes nothing and extends nothing.
  - **One confirmation at a provider gives one proof** (owner decision 75C, C4.2-01), whatever time it carries and whichever session of the account presents it. The provider adapter names the authentication (`VerifiedIdentity.authentication`); the first that gives a proof is recorded in `idempotency_records` (`privacy.deletion_proof`), in the same transaction. The time alone was not enough, because a session knows only what it accepted itself and the local fake has no time of its own.
    - *Cognito:* the signed `auth_time`, which refreshed tokens keep. Two authentications of one person within the same second count as one; the second is confirmed again.
    - *Local fake:* the attempt in the credential. Its time is the server's at the first presentation that is accepted, so it cannot show that a confirmation was made earlier and arrived late. A credential without an attempt is one confirmation for ever. The app names a new one at every confirmation, and presents the same one again only while the server has not judged it.
  - It ends with the session and when its method is removed.
- **Eligible methods.** Every method linked to the account: WhatsApp, Google, Apple, Facebook. A provider's credential is matched by issuer and subject, never by email address or name. A WhatsApp code goes to the number the account **signs in with**, which the server finds itself; the caller names no number. **A number kept only as a contact never confirms anything.**
- **Codes.** Purpose `deletion_request` in `phone_challenges`, bound to the account, the session and the linked method. Such a code cannot sign in or verify a number, and theirs cannot give this proof. Lifetime, attempts, digests and send limits are those of section 7.
- **What it stores.** Times and the linked method; for a provider also a SHA-256 digest of issuer, subject and authentication, with the session. No credential, token, code or number. Audit: `privacy.deletion_proof_given` and `privacy.deletion_proof_refused` with method and reason; a refusal does not say whose method was used, in the answer or in the record.
- **Locks.** Giving a proof: the code (if one is checked), the linked methods (shared), the session (for change), the record of the confirmation. Recording a request: the operation key, the linked methods (shared), the session, the request. Removing a method takes the methods before the session as well, so they wait for each other and cannot deadlock. The clock is read after the locks.
- **Not proved yet.** Only the local fakes were used. **Before a pilot** each real provider must show that it returns a new authentication and its real time (`auth_time`, not the time a token was issued or refreshed), that the answer belongs to the session that asked for it (a nonce or an equal means: today a fresh sign-in token of the same person, not yet used for a proof, is accepted from any session of the account), that a silent sign-in with a remembered account is recognized, and that the native flow returns to the running session. A provider that cannot is not offered here ([release readiness](../delivery/release-readiness.md)).

**10. Changing sign-in methods** (owner decision 77; migration `0020_identity_change_proof`). A customer may add Google, Apple or Facebook, and remove one of them. The rules are in `packages/domain/src/identity-changes.ts`, the transactions in `apps/api/src/identity/identity-changes.ts` and `identity-proof.service.ts`.
- **What allows a change.** A sign-in of the last ten minutes, or a **proof for exactly this change**: *add Google*, or *remove this one linked method*. The proof
  - is given by a method already linked to the account (section 9, *Eligible methods*), also by the one to be removed;
  - belongs to one session, account and change, counts for ten minutes from the authentication by the server's clock, and is used up in the transaction that makes the change. A change that fails leaves it;
  - never allows another change or a deletion request, and never touches `authenticated_at`. The deletion proof allows no change either;
  - is one per session. A newer one replaces it, whatever change that named; an older or repeated confirmation neither renews nor moves it;
  - ends with the session and when the method that gave it is removed.
- **Adding needs a second confirmation**, a fresh one of the new identity. It counts once: used for adding, it cannot add again, and none made before a removal brings the method back.
- **One confirmation, one use.** Every use of a provider's confirmation is recorded under the same key as for a deletion request (`idempotency_records`, `privacy.deletion_proof`), so a confirmation serves one purpose, also while instances of the 0019 release still run. The record is per account; that an identity moves between accounts with an old confirmation is prevented by the time of its removal.
- **What is refused.**
  - *An identity of another account.* It is never moved, and accounts are never merged.
  - *A second identity of the same provider* (`provider_already_linked`). Accounts that have several from before keep them; each still signs in and can be removed. Adding one that is already linked succeeds and changes nothing.
  - *WhatsApp,* added or removed. Signing in with it, verifying a number and a number for contact only stay as they are. It cannot be added again before account recovery exists, so a removal would be final.
  - *The last usable method.* Usable means that this server offers it by its configuration: the provider mode, for WhatsApp also `WHATSAPP_MODE`. A contact number is none. Whether a provider works at this moment is not known here.
- **Removing ends every session opened with that method,** in the same transaction, this one too when it is among them. Sessions of other methods stay.
- **Which method is in use.** `GET /v1/me` marks it with `current`. None is marked when the session names no method: one created before methods were recorded for it, or whose method an earlier release moved to another user pool.
- **Under concurrency.** Every decision is made after all waiting, on locked rows read again and by a clock read then.
  - Changes of one account queue on an advisory lock (`user-identities:<user>`), so two additions cannot both find the provider free, and two removals cannot both leave the other method. Then come the linked methods in one order, the sessions by identifier, the session's proof, the record of the confirmation. *Sign out everywhere* takes the sessions in the same order.
  - A sign-in locks its method. If a removal comes first, the sign-in is judged anew and opens no session for it. If the sign-in comes first, the removal ends its session.
  - Two accounts adding one identity meet at the unique index; the one that waited is refused, and ages are judged again after that wait.
  - **There is no database rule for one identity per provider**, because existing accounts may have several. The API enforces it, so an instance of the 0019 release does not ([deployment order](../delivery/release-readiness.md)).
- **Codes.** Purpose `identity_change`, bound to account, session, linked method and change. The rest is as for `deletion_request`.
- **Stored and recorded.** Times, the change and the linked method; no credential, token, code or number. Audit: `identity.change_proof_given`, `identity.change_proof_refused`, `identity.linked`, `identity.link_refused`, `identity.unlinked` with the number of ended sessions, `identity.unlink_refused`.
- **Before a pilot.** All of section 9, *Not proved yet*, holds here too, and weighs more: a confirmation taken from another session could add a method. Freshness **and** binding to the session and purpose must be shown at every real provider. The customer must also be told of a change (decision 77, D12). Signing in with a removed method opens a new account, as before; asking first is a separate future decision (D13).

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
  - `apps/web/test/session-client.test.ts` and `apps/mobile/test/refresh.test.ts`: single flight, tabs, lost responses; `apps/web/test/session-refresh.test.ts`: refreshes that are never answered, with controlled time (decision 47); on mobile also credential ownership under staged storage and network orderings, and every sign-out outcome (decision 31).
  - `apps/mobile/test/sign-in-flow.test.ts`: the sign-out screens, notices and storage failure (decision 31).
  - `apps/mobile/test/credential-lifecycle.test.ts`: every server outcome and its notice, restarts over persistent simulated storage, every storage failure kind, malformed and legacy data (decision 36).
  - `packages/domain/test/phone.test.ts`: normalization.
- Integration on PostgreSQL:
  - `apps/api/test/identity.int.test.ts`
  - `apps/api/test/identity-proof.int.test.ts`, `identity-changes.int.test.ts`, `identity-changes-api.int.test.ts`, `apps/mobile/test/session-ended.int.test.ts`, `packages/db/test/identity-change-schema.int.test.ts` (decision 77).
  - `apps/api/test/services.int.test.ts`
  - `apps/api/test/review-corrections.int.test.ts`: replay, rotation, backup codes, revocation races.
  - `apps/api/test/api.int.test.ts`
  - `apps/mobile/test/sign-out.int.test.ts`: the mobile modules against the API; the outcome read from the `sessions` row (decision 31); the refresh-limit refusal and restarts over persistent simulated storage (decision 36).
  - `packages/db/test/identity-schema.int.test.ts`
- Browser: `apps/web/e2e/sign-in.spec.ts`, `apps/web/e2e/session.spec.ts` and `apps/web/e2e/refresh.spec.ts` (decision 47).

Results are in [status](../delivery/status.md#phase-01-evidence). The real Cognito pool, hosted sign-in, custom-challenge functions and WhatsApp delivery are **not** verified; they stay pending until the proof of concept is observed.

## Consequences

- The fake bearer of phase 00 (`Authorization: Bearer fake-<persona>`) is now a sign-in credential, not a session. The documented demonstration changed accordingly.
- New environment variables: `AUTH_MODE=cognito`, `COGNITO_*`, `WHATSAPP_MODE`, `LOCAL_CODE_SINK_DIR`, `MFA_MODE`, `CORS_ORIGINS` and `TRUST_PROXY_HOPS` for the API, and `HOUSEKEEPING_INTERVAL_MS` for the worker ([local development](../operations/local-development.md#environment-variables)).
- The worker deletes expired working records: rate-limit counters a day after their window, phone challenges after a day, and sessions 30 days after they end. Retired refresh-token digests go once their session's absolute expiry has passed or the session is revoked, and with the session when it is deleted.
- Added by the December 11 corrections: `VERIFICATION_CODE_KEYS` (API), migration `0003_auth_hardening` (`retired_refresh_tokens`, `phone_challenges.code_key_id`, `mfa_backup_code_redemptions`). Readiness requires `0003_auth_hardening`.
- Before a non-local deployment, a real `VERIFICATION_CODE_KEYS` value must be provisioned in the secrets manager ([release readiness](../delivery/release-readiness.md)).
- Before enabling Cognito anywhere, the proof of concept must show browser and mobile handoff, the WhatsApp custom challenge (calling the platform's send limits), the owner MFA factor and quotas ([release readiness](../delivery/release-readiness.md)).
