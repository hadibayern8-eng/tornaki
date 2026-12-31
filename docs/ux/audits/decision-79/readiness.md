# Readiness of Stage C5

What the server already offers, how the app should be built, and in which order. **A proposal; carried out by [decision 80](../decision-80/README.md).** Back to the [record](README.md).

**Result: C5 is work in the mobile app only.** No new address, contract, migration, package, native setting, outside service or infrastructure. It can be built **without spending money**.

## 1. The server

| Capability | State | Where |
|---|---|---|
| Read brands, consent, mutes, wordings, 20 a page | Exists, reusable | `GET /v1/me/marketing` |
| Turn a brand's marketing on or off | Exists, reusable | `POST /v1/me/brands/{id}/marketing-consent` |
| Mute a brand, mute a program | Exists, reusable | `POST /v1/me/brands/{id}/mute`, `POST /v1/me/programs/{id}/mute` |
| Register and forget a phone, its permission and zone | Exists, reusable | `POST /v1/me/devices`, `DELETE /v1/me/devices/{id}` |
| Never twice for one press; present state after a newer change | Exists, reusable | An operation key with each change; `superseded` in the answer |
| Checks of every answer in the app | Exists, reusable | `packages/domain/src/messaging` |
| Consent recorded with wording, version, language, channels, place and time | Exists, reusable | `marketing_consent_events`, append-only |
| Own record only, 30 changes in 10 minutes, audit entry | Exists, reusable | `apps/api/src/preferences` |
| Tables, limits and guards | Exist, reusable | Migrations `0015`, `0017`, `0018` |
| One brand by itself | Does not exist, **not needed**: the page of a brand shows what the list already holds | — |
| Approved wording for real customers | **Missing**: P06-D19, legal approval | Before real customers |
| Consent on a brand page or after the first purchase | Deferred: checkpoint 4 | The database accepts it, the API refuses it |
| Remembering a change in doubt across a restart | Deferred: before production (62, D10) | The app. It may need secure storage on the phone |
| Sending messages, quiet hours, limits | Deferred: checkpoints 5 to 7 | — |

**Nothing is insufficient for C5.**

### When something goes wrong

| Case | What happens | Basis |
|---|---|---|
| The answer is lost | The change is held; everything else is locked | Seen |
| Send again | The same change under the same key. The server had made it; one record in all | Seen |
| Another phone changed it meanwhile | The answer to the retry says so and shows the present state | Tests |
| Another phone changed it, nothing in doubt here | The page shows the old state until a new read: C5-F02 | Seen |
| An old answer arrives late | It never covers a newer one | Tests |
| Sign-out, other customer | The state ends with the session; late answers are dropped | Tests |
| The app closes while saving | The server finishes or not. The app forgets that it asked | Seen |
| Two phones at the same moment | One after the other; the history and the state agree | Tests |

Tests that exist: the API (`phase06-preferences`, `phase06-corrections`), the database (`phase06-consent-schema`), the rules (`consent-devices`), the app (`preferences-devices`, `component/PreferencesScreen`). They ran in the accepted regression and were not repeated.

## 2. Structure in the app

**Principle:** `preferences-flow.ts` stays the only owner of what is known, sent and in doubt. Pages only show and ask. Rules stay in `packages/domain/src/messaging`; no page decides again whether consent is allowed.

| File | Responsibility | Change |
|---|---|---|
| `preferences-flow.ts` (282 lines) | List, wordings, the one open change, retry, check. **New:** which page is open (list, brand, phone) and its Back; whether consent can be given now, wording included | Extended, small. Its operations and keys stay |
| `customer-flow.ts` (1,476 lines) | Knows the place *preferences* and that Profile is above it | **None** |
| New `preferences/PreferencesPages.tsx` | Shows the page the flow names, as `AccountAccessPages.tsx` does for sign-in methods | New |
| New `preferences/BrandListScreen.tsx` | Lead, one row for each brand with its state, *Show more*, the row to the phone's notifications | New |
| New `preferences/BrandScreen.tsx` | Wording, switch, brand mute, program mutes, result and doubt beside them | New |
| New `preferences/DeviceNotificationsScreen.tsx` | What the phone allows, the way to its settings, and a failure of that | New |
| New `preferences/PreferenceMessages.tsx` | Saved, refused, in doubt, checked. One place for all of them | New |
| New `ui/Switch.tsx` | Astra's switch with its word *On* or *Off*, locked and busy states, both directions, the role for screen readers. Knows nothing of consent | New, shared |
| `PreferencesScreen.tsx` (273 lines) | — | Replaced by the above |
| `packages/i18n/src/preferences.ts` | Texts. The website uses many of the same keys | New keys for changed sentences, so that the website stays as it is |
| `ui/` list row, banner, card, states, frame | — | Reused |

**A switch must not run ahead.** It shows what the server confirmed. Pressing it starts the change; it moves when the answer is there. Astra's own rule for the part says the same: *revert if save fails*.

**Risk:** the page is redrawn while protections against double and wrong consent depend on it. So the flow's operations are not rewritten, and its existing tests must pass unchanged.

## 3. Proposed assignment

**One assignment, app only: corrections and redesign together.** The faults sit in the page that is replaced; correcting them first would be done twice. A division into server and app is not needed, because the server has no work.

| Step | Content |
|---|---|
| 1 | In the flow: F01, F02, F04, F05, F06, F08, and the open page. Each with a test that fails before |
| 2 | `ui/Switch.tsx` with its test |
| 3 | List, brand and phone pages, messages; F03, F07 |
| 4 | Words in both languages, pictures, documents |

**Accepted when**

1. Consent can be given only while the current wording in the page's language is on that page; a failed or running read locks it.
2. Turning off and muting never need the wording.
3. Opening Preferences reads again. What is shown after a failed read says that it may be old.
4. Every result, and every doubt, stands on the page where the change was made and is announced.
5. A doubt keeps its change, its key and its lock as today, also after leaving and coming back.
6. *Show more*, the settings and a refused wording say what went wrong and offer a way on.
7. Consent, brand mute and program mute stay three things. No text calls a mute a withdrawal.
8. The four pages are beside Astra in both languages, with the differences the owner approved.
9. 360 × 640 with text size 1.5: the state of the first brand is visible without scrolling, or the reason is recorded.
10. No change to server, contracts, database, packages or native settings; all existing flow, domain and API tests pass unchanged.

**Checks (75B):** the flow's and the page's own tests, new and existing; texts; types and lint; the preference Maestro journeys that exist, adapted, one in each language; pictures in the four usual combinations for the affected states. The full regression runs on GitHub. No local PostgreSQL suite, because the server does not change.

**Not in C5:** consent on a brand page or after a purchase (checkpoint 4), sending (5 to 7), durable recovery, a native build, history, reports, Home (C6 to C8).

**Depends on:** the owner's answers [C5-D01 to C5-D05](owner-decisions.md#a-before-c5-is-authorized) and an authorization.
