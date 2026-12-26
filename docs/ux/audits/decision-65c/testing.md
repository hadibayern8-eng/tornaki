# Testing

Two kinds of evidence, never mixed. **Simulated:** the app's flows, screens and real transport over a stand-in server; what is counted is what the stand-in recorded. **PostgreSQL:** the app's flows against the real API and PostgreSQL 17 in a temporary container; what is counted is rows. In both, the server answers correctly and the answer is changed on its way. Synthetic data only; no token or key is recorded here.

## Before the correction

The new tests against the answer checks of `fa09528`:

| Tests | Failed before | Now |
|---|---|---|
| [response-integrity.test.ts](../../../../apps/mobile/test/response-integrity.test.ts), simulated | 68 of 516 | 0 of 516 |
| [transaction-recovery.test.tsx](../../../../apps/mobile/test/component/transaction-recovery.test.tsx), rendered, simulated | 11 of 48 | 0 of 48 |
| [response-consistency.int.test.ts](../../../../apps/mobile/test/response-consistency.int.test.ts), PostgreSQL | 11 of 11 | 0 of 11 |

| Reproduced | Before | Open command lost? | Could be left? | Wrong facts shown? |
|---|---|---|---|---|
| Sale opened, `shopId` of another shop | Opened | — | — | **Yes**, the other shop's sale number |
| Payment answered for another shop | *Settled* | **Yes** | **Yes** | **Yes** |
| Reward poll for another shop, *confirmed*, after a lost QR answer | *Confirmed* | **Yes** | **Yes**, Back closed it | **Yes** |
| Creation answered `issued` with a release | Purchase shown | No | **Yes**, Back closed it | No |
| Purchase link without its host | Given to the QR | The key was let go | No | An unusable QR |
| Reward link that is only a fragment | Given to the QR | The key was let go | No | An unusable QR |

Now, in all six: the answer counts as none, the operation and the last valid state stay, no way out opens, and a later valid answer finishes it.

## PostgreSQL

| Case | Requests, keys | Rows afterwards |
|---|---|---|
| Payment: two answers and two rereads for another shop, then *Try again* | 3, 1 | 1 sale, *settled*, one version later; 1 credit entry; 1 offer use, 1 offer fewer; no void |
| Creation: another shop's sale, a contradictory release, or one of six bad links (8 runs), then a contradictory reread | 2, 1 | 1 sale, *claimed*; 1 credit entry; 0 offer uses |
| Reward: a QR link that is only a path or a fragment, then two polls for another shop, *confirmed* (2 runs) | The lost QR request twice with 1 key, then one fresh QR | 1 attempt, *confirmed*; 1 reward collected; no cancellation |

No second purchase, credit, offer use, reservation or collection.

**The checks refuse nothing real.** With a temporary probe in the API, removed afterwards, 985 sale and attempt views were read by the new checks while 262 integration tests of checkout, outage, rewards, returns and the worker ran. All were accepted but 260, which are 130 rows that one paging test inserts by hand, read twice: they have no `programs` in their inputs. The API always writes them, and decision 65B already required them.

## Matrices

| Matrix | Where |
|---|---|
| Shop and sale, right, wrong and missing; shop and attempt | `checkout-answers.test.ts`, `rewards-answers.test.ts` |
| Every status × every offer outcome × outage claim × release: 280 combinations | `checkout-answers.test.ts` |
| Every state the commands, claim, clock and outage can reach, compared with that table | `checkout.test.ts` |
| Each command: what it writes; the version before, two later, another sale, another shop, another state | `checkout-answers.test.ts` |
| QR links: 14 web addresses that pass and 44 values that do not, for both kinds | [qr-links.test.ts](../../../../packages/domain/test/qr-links.test.ts) |
| Links from the API's own functions | [qr-links.test.ts](../../../../apps/api/test/qr-links.test.ts) |
| Every command, poll, reread, list, opened sale and refusal; a change of shop with a late answer | `response-integrity.test.ts` |
| Header Back, phone Back, *Back to programs*, *Done*, *Try again*, locked fields, no unusable QR drawn, English and Arabic for reward polls | `transaction-recovery.test.tsx` |

## Whole runs

| Check | Result |
|---|---|
| Unit, whole repository (the website shares the domain package) | 2,906 passed, 75 files |
| Component, whole suite | 180 passed, 12 suites |
| Integration, the app's folder | 89 passed, 6 files |
| Type check, lint, format, server, website and app builds | Clean |

## Changed in existing tests

Expectations were kept. Some fixtures described sales the server cannot send, such as *settled* without an offer, *confirmed* without its reason, or a QR with another deadline than its sale. They now derive these as the server does. The steps of 65B's reward case moved to a shared helper so that both files run them.

## Not checked, and known warnings

- **Emulator:** not run. No screen, text or layout changed, and the held screens are those checked under decisions 65A and 65B. The rendered tests cover the new causes.
- iPhone, physical phones, a real camera, real providers.
- The end of the app during an operation: not built.
- Jest still warns that a worker did not exit by itself, and the `parse5` advisory stays open. Both are tracked separately (D6).
