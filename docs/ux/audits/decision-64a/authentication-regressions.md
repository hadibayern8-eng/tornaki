# What happens to a number and a code

The number and the code live in memory only. The server decides every result.

| Situation | Number | Code | Request |
|---|---|---|---|
| Change number, or Back from the code | Stays, for correction | **Cleared** | None |
| New challenge, same or another number | Stays | **Starts empty** | One |
| New request refused, or lost on the way | Stays | Stays empty | One per press |
| While a number is being sent | **Held** | — | Further presses send nothing |
| While a code is being checked | — | **Held** | Further presses send nothing |
| Wrong code | Stays | Stays, can be changed | — |
| Expired challenge | Stays | Stays until the step is left | — |
| Connection lost while checking | Stays | Stays, for another try | — |
| Language switched | Stays | Stays | None |
| Signed in, by any method | **Cleared** | **Cleared** | — |
| Signed out | **Cleared at once** | **Cleared at once** | As before |
| Secure storage refuses to delete the tokens | **Cleared** | **Cleared** | Only *Try again* is offered |
| Session ended by the server | **Cleared** | **Cleared** | As before |
| Input that arrives late, after sign-in or sign-out | Ignored | Ignored | None |

**Bold** marks what decision 64A changed or made certain. Each row has a test in `apps/mobile/test/sign-in-flow.test.ts`.

## What did not change

Secure storage, session restore, token rotation, revocation, replay protection, attempt and time limits, and the server. No file of the server or the database changed, and no existing assertion was changed or removed.

## One case for the owner

**Answered by decision 64B, D2: the number is now cleared** ([record](../decision-64b/README.md#d2--abandoned-phone-number)). As delivered:

Someone types a number, does **not** sign in, goes back to the first screen and hands the phone over. The number is still there when *Mobile number* is opened again, until the app is closed. No session ended, so this is outside MDA-050, and an existing test expects it. Clearing it on Back would be a small change, at the cost of typing it again after a wrong tap.
