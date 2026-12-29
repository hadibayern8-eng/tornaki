# Proposed plan for Stage C4.2

**PROPOSED AND NOT AUTHORIZED.** Work starts only after a separate decision. Back to the [record](README.md).

## Before the start

The owner answers [C42-D01 and C42-D02](owner-decisions.md) and authorizes C4.2. C42-D03 and C42-D04 can be answered in the same decision; then nothing interrupts the work.

## Steps

One assignment, five steps, each complete with its tests.

| # | Step | Result | Needs | Size |
|---|---|---|---|---|
| 1 | **Status first, in the app.** Check of the whole answer (C4-F13); status before any repetition (C4-F11) | Two findings closed without a server change | — | S |
| 2 | **Proof on the server.** Migration `0019`, contracts, codes and provider check, audit, limits | A proof can be given; nothing uses it yet | C42-D01, C42-D03 | M |
| 3 | **The request accepts the proof** and uses it up | C4-F02 solved on the server; the old path unchanged | 2 | S |
| 4 | **The four pages** with the proof in the app, words in both languages | C4-F01, C4-F02, C4-F05 and C4-F12 closed; Astra's layout | 1, 3, C42-D04 | L |
| 5 | **Evidence and documents** | Boards beside Astra, Maestro journeys, updated contracts | 4 | M |

Step 1 comes first because it helps today's customers and holds without the rest.

**Documents changed with it:** [business flow](../../../product/business-flow.md) (R23), [data and API](../../../architecture/data-api.md), [0005](../../../decisions/0005-identity-sessions-and-phone-verification.md) and [0008](../../../decisions/0008-abuse-rate-limits.md), [mobile navigation](../../../architecture/mobile-navigation.md), [screens](../../screens.md), status and handover.

## Not part of it

Processing, deleting or anonymizing; retention periods; taking a request back; tools for administrators; linking and removing methods (C4.3); the website (unless C42-D02 says otherwise); real providers; OPS-DB-01; the sentence for Stage E.

## Afterwards

| | Then |
|---|---|
| C4.2 accepted | The owner decides on C4.3, with its own security review |
| Before a pilot | C42-D05, C42-D06, OPS-DB-01, and everything in [release readiness](../../../delivery/release-readiness.md) |
| Before production | Processing and retention, C4-D13, approved legal texts, account recovery |
