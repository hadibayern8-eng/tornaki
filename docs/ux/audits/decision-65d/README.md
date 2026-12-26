# Decision 65D · Two QR links that only looked right

The independent review confirmed MDA-061 and MDA-062 of [decision 65C](../decision-65c/README.md) as corrected. In its QR link check (MDA-R08) it found two links that were still accepted. Both are corrected here, and nothing else is changed.

**State: accepted by the owner with Stage B at `88b9f80` ([decision 66](../decision-66/README.md#acceptance-of-stage-b)).** What is not covered by the acceptance: [open limits](../decision-66/README.md#what-the-acceptance-does-not-cover). The text below is as delivered.

## The corrections

Both are in [answer-checks.ts](../../../../packages/domain/src/answer-checks.ts), which purchase and reward QRs share. The API, its link builders and the website are unchanged.

| | Fragment in capitals | Malformed IPv6 address |
|---|---|---|
| **Link** | `https://…/c/#T=tq_…` | `http://[:::]/c/#t=tq_…` |
| **Before** | The app drew the QR. The website reads only `#t=`, so the customer saw no purchase or reward | The app drew a QR that no camera can open |
| **Cause** | One flag made the whole link pattern ignore capitals | Any digits, dots and two colons between brackets passed |
| **Now** | Only the scheme and the host may be in capitals. The route and `#t=` are exact | The address is parsed |

A refused link is an unknown outcome, as in [decision 65B](../decision-65b/README.md#how-an-answer-is-judged): no QR is drawn, the operation and its key stay, the screen is held, and a later valid answer finishes it.

## Which IPv6 addresses are accepted

| Accepted, in brackets, with or without a port from 1 to 65535 | Refused |
|---|---|
| Eight groups of one to four hexadecimal digits: `[2001:db8:0:0:8:800:200c:417a]` | More or fewer groups; a longer group; another character |
| One `::` for one or more missing groups: `[::1]`, `[fe80::1]`, `[::]` | `:::`, a second `::`, a `::` beside eight groups, a single colon at either end |
| An IPv4 address as the last two groups: `[::ffff:192.168.1.20]` | An IPv4 address elsewhere, alone, incomplete, above 255 or with a leading zero |
| | A zone (`%25eth0`), which web addresses do not allow; a missing or extra bracket |

The check does not use `URL`, whose support differs between the app's engines, and adds no dependency.

## Evidence

The new tests ran first on the unchanged code of `23bf901`.

| Tests | Failed before | Now |
|---|---|---|
| Links of both kinds, [qr-links.test.ts](../../../../packages/domain/test/qr-links.test.ts); flows, [response-integrity.test.ts](../../../../apps/mobile/test/response-integrity.test.ts); links from the API's own functions, [qr-links.test.ts](../../../../apps/api/test/qr-links.test.ts) | 52 of 770 | 0 of 770 |
| Rendered screens, [transaction-recovery.test.tsx](../../../../apps/mobile/test/component/transaction-recovery.test.tsx) | 4 of 52 | 0 of 52 |
| The website's own pages in Chromium, [qr-links.spec.ts](../../../../apps/web/e2e/qr-links.spec.ts) | 4 of 20 | 0 of 20 |

- **Website.** The browser test opens each link on the built website and compares what the claim and collection pages read with the app's check. The API is a stand-in there. It runs in CI with the other browser journeys.
- **IPv6.** Every address in the tables is also judged by Node's `URL`. A one-time comparison of 2,000,000 random addresses, 117,460 of them valid, found no difference.
- The answer readers' tests and the website's `claim-model.test.ts` pass with these: 1,034 unit tests in 6 files. Type check, lint and format are clean.

Not run locally, because nothing they cover changed: the other suites, PostgreSQL and the emulator. CI runs the first two.

## Limits

- **Which website a link names stays unchecked**, and so does `https` ([65C](../decision-65c/README.md#limits)). A trusted web address is a later decision.
- **Reported, not changed:** a plain IPv4 address with `08` or `09` as a number (`192.168.1.08`), or an `xn--` name that decodes to nothing, passes the check although a browser refuses it. The API builds neither unless its own web address is set so.
- Physical phones, a real camera and iPhone were not checked.
- [Recovery across a restart](../../../architecture/mobile-navigation.md#recovery-across-a-restart) stays **mandatory before a real retailer pilot** and is not built. The other blockers are in [release readiness](../../../delivery/release-readiness.md).
