# 0007 · Runtime provider failure handling and circuit breakers

- **Status:** Accepted
- **Date:** December 10, 2026
- **Decider:** Technical lead (implementation phase 01), within the owner's phase 01 authorization
- **Context:** The required degraded behavior for each provider is approved in [integrations: provider failure behavior](../architecture/integrations.md#provider-failure-behavior). The business flow does not say whether to add a runtime circuit breaker, and [0001](0001-technology-baseline.md#unresolved) left that for phase 01, where WhatsApp verification and Cognito first appear. The circuit breaker discussed here is separate from the ECS deployment circuit breaker, which is a Scale-stage release mechanism.

## Decision

Add a small **per-process circuit breaker** (`packages/platform/src/breaker.ts`, no dependency) in front of the providers phase 01 calls. Every call also keeps its own bounded timeout.

| Provider call | Counts as a failure | Threshold and open period | While open |
|---|---|---|---|
| WhatsApp verification send | Timeout and provider error. Not quota exhaustion or a rejected recipient: those are definite answers. | 5 consecutive failures; open 30 seconds; then one probe | No call. The challenge is closed and the API answers `verification_unavailable` with retry-after 60 seconds. Already-verified users are unaffected, and social sign-in continues. |
| Cognito JWKS fetch (3-second timeout) | Any fetch or parse error | 5 consecutive failures; open 30 seconds; then one probe | Known keys keep verifying tokens. Without cached keys, new sign-ins get `identity_provider_unavailable` (503, retry-after 30 seconds). Existing platform sessions continue. |

- **Per process, not shared.** At Launch there is one API process. At Growth each server opens its own breaker, which is acceptable: a breaker protects request latency and the provider, and needs no cross-host agreement.
- **Half-open allows exactly one probe.** Concurrent calls fail fast until the probe resolves.
- **A provider failure never triggers a release rollback** ([deployment and recovery](../operations/deployment-and-recovery.md#release-rollback-and-runtime-provider-failures)).
- Later providers adopt the same breaker with their own failure classification, recorded in this table when they arrive: gateway calls in phase 02, push and email delivery from the outbox.

## Alternatives considered

- **No breaker, timeouts only.** During a WhatsApp outage every sign-in attempt would wait for the full timeout and keep loading the failing provider.
- **A library** such as `opossum`. The required behavior (consecutive failures, an open period, one probe) is about 80 lines with full test coverage. A dependency would add options this project does not use.
- **A shared breaker in PostgreSQL.** It adds a database write to every provider call, to coordinate something that does not need coordinating at Launch or Growth.

## Evidence

- `packages/platform/test/providers.test.ts`: states, thresholds, the single half-open probe.
- `apps/api/test/jwt.test.ts`: the JWKS breaker, cached keys used while the provider is down.
- `apps/api/test/services.int.test.ts`: the WhatsApp breaker opens after 5 timeouts, fails fast without calling the provider, and recovers after 30 seconds on the fake clock.
- `apps/api/test/identity.int.test.ts`: quota, timeout, timeout-after-send and rejection through the API.

Results: [status](../delivery/status.md#phase-01-evidence). Real WhatsApp and Cognito behavior stays pending until observed.

## Consequences

The thresholds are technical defaults. Change them by superseding this record, after measuring real provider latency and error rates in the proof of concept.
