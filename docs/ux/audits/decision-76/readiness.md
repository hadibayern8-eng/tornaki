# Readiness of Stage C4.3

How adding and removing sign-in methods works today, and what the stage needs. Read from the code at `5645b8f`; nothing was run. **Every proposal here is PROPOSED AND NOT AUTHORIZED.** Back to the [record](README.md).

## 1. What exists

| Part | Today |
|---|---|
| Reading | `GET /v1/me` gives each method with its identifier, kind and date, and the masked number. The app shows it on *Account access* and drops the identifiers |
| Adding | `POST /v1/me/identities` with a fresh credential. An identity of another account is refused; one already here is answered as such |
| Removing | `DELETE /v1/me/identities/{id}`. The last one is refused; every session opened with the removed one ends |
| Condition | Both need a sign-in of the last ten minutes (`recentlyAuthenticated`, [`identity.service.ts`](../../../../apps/api/src/identity/identity.service.ts)) |
| Records | Adding, removing and a refused other account are written to the audit log |
| The app | No button, no page and no words for any change |

**The server's part is a good base and not enough.** It has no way to confirm inside a session (C43-F01), and five of its rules have gaps that do not matter while nobody can press a button (C43-F03 to C43-F07).

## 2. Identity and data: fourteen answers

| Question | Answer |
|---|---|
| What makes an identity unique? | Issuer and subject of the provider; for a social sign-in through a user pool also the provider's own subject. Unique among linked ones, by database indexes. Never the e-mail address |
| Several of the same provider? | Allowed by the server. The customer could tell them apart only by date ([C43-D04](owner-decisions.md#c43-d04)) |
| Does the app keep identifiers? | No, on purpose since C4.1. Removing needs them |
| Can it use them without storing or logging them? | Yes: in memory while the page is open, in the address of one request, never on the screen, in storage or in a message |
| Does the API say which method is in use? | No. The session knows it (`sessions.identity_id`). The deletion status lists that kind first, which is an order and not a statement |
| Does removing end all its sessions? | Yes, app and website, in the same transaction, except in the race of C43-F03. Phones of ended sessions get no more messages |
| Is a number for contact counted as a method? | No. Only linked identities count |
| Two changes at once? | Removals wait for each other on the rows of the account, so the second sees the first and the last method stays. Two accounts adding the same identity: one succeeds |
| A lost answer? | Read `GET /v1/me`. **Adding:** the method is there or not; the same credential sent again answers *already linked*. **Removing:** the identifier is gone or not; if the method in use was removed, the answer is 401, because the session ended |
| Cards, rewards, history, complaints, consents, shops? | Unchanged. They belong to the account, never to an identity. Adding Google, Apple or Facebook adds no number |
| An open deletion request or proof? | A request stays as it is. A proof ends when its method is removed |
| Are repetition protection and audit enough? | Adding and removing are safe to repeat in effect, with the exception C43-F04. The audit lacks how many sessions ended, and refused removals |
| Is freshness judged at the right moment? | No, before waiting for locks (C43-F05) |
| Can a late answer reach another customer? | Not for reading: an answer after leaving, signing out or a change of customer is dropped, with tests. The new pages must keep this |

## 3. Confirmed faults

Confirmed means: it follows from the code. None was reproduced by running it, and **none is reachable from the app or website today**, except C43-F02, rarely.

| ID | Fault | Effect | Goes to |
|---|---|---|---|
| **C43-F01** | A sign-in older than ten minutes can neither add nor remove, and nothing in the app can renew it. The proof for deletion rightly does not help | Dead end for most customers | C4.3.1 |
| **C43-F02** | The app notices the end of a session only when the server answers `session_expired`. A session ended elsewhere answers `unauthenticated`: pages say *Sign in again to continue* without a way to do it, until the app is restarted | Rare today: neither the app nor the website offers a removal or *sign out everywhere*, but a session at the end of its longest life gets the same answer. Removing methods would make it common | C4.3.1 |
| **C43-F03** | A sign-in reads the identity without locking it. If a removal commits in between, the new session belongs to a removed method and is not ended | Narrow race; that session could last up to 30 days | C4.3.1 |
| **C43-F04** | A provider's confirmation can be used again for adding. A late or repeated request after a removal adds the method again | For ten minutes after a real authentication; always with the local provider | C4.3.1 |
| **C43-F05** | Adding judges the age of both confirmations before it waits for locks; removing does so for the session | An age slightly over ten minutes can pass, by at most the waiting time (a statement is stopped after 15 s) | C4.3.1 |
| **C43-F06** | No limit on attempts to add or remove | Unlimited tries against the provider check. Known since [decision 74](../decision-74/README.md) | C4.3.1 |
| **C43-F07** | With the user pool, the address for adding would accept a WhatsApp identity | Contrary to C4-D09. The local provider has none, so it cannot happen locally | C4.3.1 |
| **C43-F08** | Removing WhatsApp has no way back, and a later sign-in with that number is refused as belonging to *another* account, which is the customer's own | Misleading, and permanent until recovery | [C43-D02](owner-decisions.md#c43-d02) |
| **C43-F09** | Signing in with a removed Google, Apple or Facebook opens a new, empty account, and that identity can then not return | The customer believes the cards are lost | [C43-D06](owner-decisions.md#c43-d06) |
| **C43-F10** | The API does not name the method in use | No exact warning | [C43-D03](owner-decisions.md#c43-d03), C4.3.1 |
| **C43-F11** | The app keeps no identifiers | It cannot ask for a removal | C4.3.2 |
| **C43-F12** | No words for `last_identity`, `identity_linked_to_another_account`, `identity_not_found`, `phone_mismatch` and `phone_is_sign_in_identity` (C4-F04, still open) | A general message | C4.3.2 |
| **C43-F13** | After the method in use is removed, the ordinary sign-out of the app would say that it could not be confirmed, although the server ended the session | A false warning | C4.3.2 |

## 4. Risks and missing evidence

**Possible, not shown:**

- *Sign out everywhere* and a removal lock sessions in different orders and might stop each other. PostgreSQL would end one of them; nothing is lost.
- Removals lock the rows of an account without a fixed order.
- The same person under a rebuilt user pool would be told *another account* when adding.
- Adding answers *already linked* while that method is being removed at the same moment.
- A linked method counts as usable even if Tornaki no longer offers its provider.
- Whoever holds a recently signed-in phone can add their own method and remove the others, and the customer is not told ([C43-D05](owner-decisions.md#c43-d05)).
- `GET /v1/me` reads its parts one after another, so one answer can mix the state before and after a change.

**No evidence yet:** the age limit after waiting for a lock; a sign-in during a removal; a new account after signing in with a removed method; a second use of a confirmation after a removal; a real race over the last two methods; the answers for a method already removed and, when adding, for a provider that cannot be reached; every flow of the app; every real provider.

**Existing evidence:** *account linking* in [`identity.int.test.ts`](../../../../apps/api/test/identity.int.test.ts) (adding, repeating, another account, the end of sessions, the last method, two accounts at once); the ten-minute rule for both confirmations when adding in [`services.int.test.ts`](../../../../apps/api/test/services.int.test.ts); two removals and *sign out everywhere* during adding in [`review-corrections.int.test.ts`](../../../../apps/api/test/review-corrections.int.test.ts); a deletion proof that opens neither adding nor removing in [`deletion-proof.int.test.ts`](../../../../apps/api/test/deletion-proof.int.test.ts); reading in [`account-access.test.ts`](../../../../apps/mobile/test/account-access.test.ts) and its integration test.

## 5. Ways to confirm identity

| | A · Ordinary new sign-in | **B · Confirmation for one change, in the session** | C · Fresh credential sent with the change itself |
|---|---|---|---|
| Customer | Leaves the page, signs out and in | Stays; confirms, then answers the question | Stays; the last button opens the provider |
| Separate accounts | The other account may open | Only a method of this account is accepted | Same as B |
| A new account by accident | **Possible** | Impossible: nothing is created | Impossible |
| Running session | Replaced; unanswered requests are lost | Kept | Kept |
| Sensitive operations | Ten minutes for all of them | One named change | One change |
| Replay | The sign-in's own rules | Used once, recorded | Needs the same record |
| Lost answer | A new session, unclear state | Read the methods; the proof is used or still there | The credential is spent, and the customer confirms again to be sure |
| Existing API | Unchanged | Additions only | A changed request for removing |
| Database | Nothing | One table, one more purpose of codes | The purpose of codes, and the replay record |
| Work | S on the server, M in the app | M and M | M and M |
| Real providers | Works | Needs a return to the running session | The same; two providers in a row when adding |

**Recommended: B.** It is the way decision 75 took, and the only one that keeps the session and cannot open another account. Its price is one migration and a security review. A is cheaper and fails exactly the customers who have two Google accounts on their phone. C stores a little less, and leaves a customer with a lost answer worse off.

**Rejected:** renewing the time of the whole session, and letting the proof for deletion open anything else.

### Rules of the proposed confirmation

1. It belongs to one session, one account and one change: *add*, or *remove* with the identifier of that method.
2. It counts for ten minutes from the authentication, by the server's clock, read after all locks are held.
3. It is used up in the transaction that makes the change. A failed change leaves it.
4. Any method of this account can give it; a number for contact cannot. The method to be removed may confirm its own removal.
5. A sign-in of the last ten minutes suffices without it, as approved for deletion (difference 3).
6. It never changes `authenticated_at`. It does not open the deletion request, and the deletion proof does not open it. One provider confirmation serves one purpose.
7. **Adding needs two things:** this confirmation for the account, and a fresh credential of the new method, itself used once.

### Proposed API and database

| | Proposal |
|---|---|
| `GET /v1/me` | A new field `current` on each identity |
| New addresses | `GET` and `POST /v1/me/identities/proof`; `POST …/proof/phone`; `POST …/proof/phone/verify` |
| `POST /v1/me/identities`, `DELETE …/{id}` | Same address, answers and errors; they also accept the matching confirmation |
| Migration `0020` | Additive: a small table with one row for each session, deleted with it, and one more purpose for codes. The columns of `0019` are untouched |
| Locks | Identities in a fixed order, then the session, then the record of the confirmation |

An older app keeps working: it ignores the new field and never calls the new addresses.

### What can be used again

| As it is | After making it general | Not |
|---|---|---|
| `judgeProof` in the domain package; codes and their limits; the record of used confirmations; audit | The verification flow, the list of local people and the code page in [`deletion/`](../../../../apps/mobile/src/deletion/); the proof service on the server | The columns, addresses and purpose of the deletion proof |

Making them general must not change the deletion pages: their tests pass unchanged.

## 6. Beside Astra

The drawings: [070 Account access](../../mobile/final-design/03-Customer/profile/CUS-01-070-account-android-en.png) ([Arabic](../../mobile/final-design/03-Customer/profile/CUS-01-070-account-android-ar.png)), [011 Link a sign-in method](../../mobile/final-design/03-Customer/authentication/CUS-01-011-link-android-en.png) ([Arabic](../../mobile/final-design/03-Customer/authentication/CUS-01-011-link-android-ar.png)), [012 Control check](../../mobile/final-design/03-Customer/authentication/CUS-01-012-proof-android-en.png) ([Arabic](../../mobile/final-design/03-Customer/authentication/CUS-01-012-proof-android-ar.png)). Pictures of the app: [English](../decision-73/evidence/comparisons/access-411-en.png), [Arabic](../decision-73/evidence/comparisons/access-411-ar.png), [large text](../decision-73/evidence/comparisons/access-360x15-en.png), [loading and failures](../decision-73/evidence/comparisons/access-states-411-en.png). No new picture was made.

| Subject | Astra | The app or the proposal |
|---|---|---|
| Layout, header, Back | Title, muted lead, buttons at the foot | The same frame exists |
| Rows, dates | **None drawn**, only a sentence | Rows with a date (approved, 73A) |
| Icons of providers | None drawn here | One shared icon, approved for development only. Official files and their terms stay a [release blocker](../../../delivery/release-readiness.md#phase-06-production-requirements-owner-decision-59) |
| Method in use | Not drawn | Words on the row, *In use now*, never only a color |
| Adding | *Link a method* on 070 | Missing; the button is taken over |
| *Recover access* | On 070 | Not shown until recovery exists |
| Choice of provider | **Not drawn** | The buttons of *Verify it's you* |
| Confirmation | 012: two rows, *Current account verified* and *Second method pending* | Missing; taken over with true words |
| Removing: question, warning, last method | **Not drawn** | The page *Sign out?* with its protected button; no button on the last method, and the reason in words |
| Success, failure, unknown result | **Not drawn** | Existing banners, `ErrorState` and the pattern *Check request* |
| Loading | **Not drawn** | `LoadingRows` |
| Arabic, right to left | Both languages drawn | Works for reading. New words need approval |
| Small screen, large text | **Not drawn** | The frame scrolls; C42-R05 applies |

No new drawing is needed. If the owner wants one from Astra, the question before removing is the page that gains most.

### Words that must not be taken over

Page 011 says *Verify both identities. Previous offer redemptions must be reconciled before linking.* with the button *Verify both accounts*; the Arabic speaks of owning **both accounts**. That describes joining two accounts, which C4-D07 forbids. Nothing is reconciled either. *Review account* on 012 leads nowhere.

### Proposed words

| Place | English | Arabic |
|---|---|---|
| 011, lead | Add another way to sign in to this account. First we check that it is you. | أضف طريقة أخرى لتسجيل الدخول إلى هذا الحساب. سنتأكد أولًا من هويتك. |
| 012, lead | We confirm each method separately. Accounts are never joined. | نؤكّد كل طريقة على حدة. لا تُدمج الحسابات أبدًا. |
| Another account | This sign-in belongs to another Tornaki account. Nothing was added or changed. | طريقة الدخول هذه تخص حسابًا آخر في Tornaki. لم يُضف أو يتغيّر شيء. |
| Question | Remove Google? | إزالة Google؟ |
| Question, lead | You will no longer sign in to this account with Google, and devices that did are signed out. Your cards and rewards stay. If you sign in with Google again, a new, empty account opens. | لن تتمكن من الدخول إلى هذا الحساب عبر Google، وسيُسجَّل خروج الأجهزة التي استخدمته. تبقى بطاقاتك ومكافآتك. إذا سجّلت الدخول عبر Google مجددًا، يُفتح حساب جديد فارغ. |
| Method in use, in addition | You are using Google now, so this phone is signed out too. | أنت تستخدم Google الآن، لذلك سيُسجَّل خروج هذا الهاتف أيضًا. |
| Last method | This is your only way to sign in. Add another one before you remove it. | هذه طريقتك الوحيدة لتسجيل الدخول. أضف طريقة أخرى قبل إزالتها. |
| Unknown result | We don't know yet whether this was changed. Check your sign-in methods. | لا نعرف بعد إن تم التغيير. تحقق من طرق تسجيل الدخول. |

The Arabic needs a reader before approval, as every text does.

## 7. Real providers

| Level | State |
|---|---|
| Local people (Google, Apple, Facebook) and local WhatsApp codes | Work, in the app and server |
| Automated stand-ins with signed times | In the tests of the server |
| Adapter for the user pool (Cognito) | Written and tested with local keys only |
| Google, Apple, Facebook, WhatsApp themselves | **Not connected.** The app has no provider flow outside the local mode |

**Possible without cost:** all of C4.3 for development, with local people and codes, in both languages, on the emulator.

**Needed before a pilot,** each only when authorized: accounts and registration at every provider; the user pool; callback addresses and deep links back **into the running session**; an installed development build; Android and iPhone devices; official artwork and its terms; WhatsApp sending, which costs money and needs approval. To be observed with them:

- an answer bound to the session and purpose that asked ([C42-R01](README.md#c42-r01));
- the real time of an authentication, silent sign-ins refused, two within a second ([C42-R03](README.md#c42-r03));
- cancelling, and the app ended by Android while the provider's page is open;
- the wrong account chosen at the provider;
- only providers that are really offered counted as usable (C4-D08).

## 8. Plan

A proposal. Two assignments, because the first changes sessions and authorization and deserves its own review.

| | C4.3.1 · Foundations | C4.3.2 · Pages |
|---|---|---|
| Work | The confirmation, `0020`, `current`; C43-F01 and C43-F03 to C43-F07; audit; the app notices a session ended elsewhere (C43-F02) | Six pages and 31 states; words in both languages; identifiers in memory; reconciliation; C43-F11 to C43-F13 |
| Server | New proof module; corrections in `identity.service.ts`, `me.controller.ts`, `rate-limit.ts` | None expected |
| App | `sign-in-flow.ts` only | New flow and pages in `profile/`; the general parts of `deletion/` |
| Packages, native changes | None | None |
| Documents | 0005, data and API, release order | Screens, navigation, matrix, this record |
| Tests | PostgreSQL with real locks for every race; the earlier API on the new database; deletion tests unchanged. **Broader locally:** identity, sessions, proofs, migrations | Flow, components, two Maestro journeys, pictures in both languages and sizes |
| Accepted when | An old sign-in can make exactly one named change; no proof opens another purpose; no session survives its method; full regression on the commit; security review | Every row of the [matrix](matrix.md) has its result; no request is sent twice; full regression on the commit |
| Effort | M | M to L |
| Needs first | C43-D01 to C43-D04, and authorization | C4.3.1 accepted, and the words |

**Deployment, later:** `0020`, then every API instance, the worker, then the app.

**Main risks:** changing the deletion proof while making its parts general; a customer locked out by a removal; a session that ends in the middle of another operation. The first is guarded by the existing tests, the second by the last-method rule and the question, the third by the rules for unanswered operations.

**Not part of C4.3:** account recovery, joining accounts, changing the number, adding WhatsApp, *sign out everywhere*, the website.
