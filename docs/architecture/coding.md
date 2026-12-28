# Coding and contribution contract

> **Authority.** This is an implementation contract derived from the [business flow](../product/business-flow.md). Where the two differ, the business flow governs business behavior.

Use strict TypeScript, typed requests/responses, runtime validation at external boundaries, and explicit domain error codes. Avoid logging entire requests. Add a formatting, lint and type-check command in the root. Pick supported dependency versions during phase 00; pin package manager and lockfile. Document how to run the web, API, worker and mobile build independently.

Store monetary amounts as integer minor units with currency metadata. Use a decimal or rational representation for proration, round once under the recorded currency policy, and test annual discount and zero-decimal currencies. Store instants in UTC plus IANA zone for business dates. Inject clock, identifier source and provider clients for deterministic tests. Parse durations and end dates once at the API boundary.

Each write validates actor and shop, entitlement, expected entity state, and idempotency. Commit ledger entries, derived progress, reward and outbox in one database transaction when they arise from one purchase. Keep network calls outside that transaction. Use stable event identifiers, bounded retries, dead-letter state and reconciliation. Return the recorded result for the same idempotency key and payload; reject conflicting reuse. The checkout-specific transaction contents, retry responses and required constraints are in [data and API](data-api.md#checkout-transactions). Use version checks or row locks plus unique constraints for races. Parameterize queries. Paginate by stable cursor and indexed columns.

Migration sequence: add compatible schema → deploy compatible readers/writers → backfill resumably → verify counts/invariants → retire obsolete columns in a later release. Check old clients against the new API. Every PR includes the user path, tenant boundary, failed/retried path, tests run and migration/rollback implications. Design decisions affecting several modules go into a dated ADR in [docs/decisions](../decisions/README.md) with alternatives and evidence.

## Idempotent operations

An operation key (`Idempotency-Key`) names one logical action. The client creates it once per action and sends it unchanged on every retry of that action, including transport resends and the retry after a token refresh. It never creates the key inside a low-level transport function, and creates a new one for each new deliberate action. Keys are scoped to the actor and command (`idempotency_records`), bound to whatever else the action depends on through the request hash, and never stored with tokens or credentials. A key must therefore be unique among all of that actor's operations of that command, across every session and device, for as long as its record is kept, not only within one session (ST-09). Generate it from a random UUID or random bytes; a key is an identifier, not a credential, and a collision must be refused, never applied.

On the server, **claim first**: insert the record (`ON CONFLICT DO NOTHING`) in the same transaction as the effects and before them, after the authorization locks and before the session lock. A concurrent duplicate then waits on the primary key until the first transaction ends, and a rollback removes the claim with the effects. Do not check, run the effects and insert last: two concurrent requests can both run their effects before one loses the insert. Replays repeat the current authorization and session checks. The shift start is the reference implementation ([data and API: shift start](data-api.md#shift-start-st-04)).

**Lock what you will update in the mode the update needs.** Do not take a row `FOR SHARE` and update it later in the same transaction: two such transactions with different keys both get the shared lock and deadlock when each upgrades (ST-07). Lock it `FOR NO KEY UPDATE` (or `FOR UPDATE` when a key column changes) at the point the shared lock would have been, so the second one queues there. Keep shared locks for rows only read. Remember that inserting a row with a foreign key share-locks the referenced row (`FOR KEY SHARE`), so a claim is itself a lock on the actor's user row; code that holds a session and then waits on that user row deadlocks with it ([0006](../decisions/0006-tenant-isolation.md)).

**One action at a time in the client.** A control that starts a keyed action is guarded synchronously, not only by a React state update, and disabled while the action is out; a result changes only its own action's state (the web shift start, `apps/web/lib/shift-start.ts`). That guards one screen; the server's locks guard the rest.

**Checkout commands** use `claimOperation` (`apps/api/src/checkout/operations.ts`) through `beginSaleCommand`, in the lock order of [0017](../decisions/0017-checkout-transactions.md), section 4. Where a late retry could still create something (a sale, an outage claim), the key is also kept on the created row under a unique constraint, so deleting the replay record is safe.

**Unknown outcomes on mobile.** React Native's `fetch` has no timeout, and a few stuck requests block every later one to the same host. Give each request a deadline that aborts it, treat a passed deadline as an unknown outcome, read the committed state, then resend the same key (`apps/mobile/src/checkout-flow.ts`). Any definite answer, including a refusal, ends the uncertainty.

**Purchase entry** on the cashier app and the outage review goes through `buildPurchaseInputs` (`@tornaki/domain/checkout`), which applies the integer and money parsers below.

`withIdempotency` in `packages/billing/src/idempotency.ts` runs the command before inserting its record, and its insert is not in the command's transaction. It alone does not prevent duplicate concurrent effects. Its two billing callers rely on their own guards as well (a committed quote returns its invoice; one open attempt per invoice; [0010](../decisions/0010-billing-engine-and-payment-gateway.md) item 9). Use claim-first for new commands. Changing the billing helper needs its own assignment.

## Monetary input

Typed amounts are read by one parser, `parseMoneyInput(input, currency, locale)` in `packages/domain/src/programs/spend.ts` (`parseSpend` is the same returning `number | null`). It applies owner decision 22, and this grammar was set by owner decision 32 (December 15, 2026). The API still receives and validates integer minor units only, so nothing here changes an API contract.

**What decides the meaning.** The field's locale and currency, passed explicitly by the caller. Punctuation never selects a locale. The parser checks syntax only. Minimums, maximums, positivity and other business rules stay with the field's own validation (`termsProblems`, the API), and are unchanged.

| Locale | Decimal | Grouping | Currency precision |
|---|---|---|---|
| `en` (en-US display) | `.` | `,` | USD: 0 to 2 decimals; LBP: none |
| `ar` (ar-LB-u-nu-latn display: `4,50 US$`, `450.000 ل.ل.`) | `,` | `.` | same |
| any locale | `٫` (U+066B) | `٬` (U+066C) | same |

The separators come from one table, `MONEY_INPUT_SEPARATORS`; another locale is one more row and its catalog text.

**Accepted.**
- Digits 0–9, Arabic-Indic ٠–٩ or Extended Arabic-Indic ۰–۹, normalized to 0–9. One digit set per amount.
- Optional grouping in the whole part only: a first group of 1 to 3 digits, not starting with 0, then groups of exactly 3.
- At most one decimal separator, followed by 1 to `CURRENCY_MINOR_DIGITS` digits. Missing minor digits are zero (`4.5` = 450).
- Leading zeros in an ungrouped whole part (`007` = 700) and zero itself (`0`, `0.00`).
- Spaces before and after the amount.

**Refused** (`malformed` unless noted):
- grouping not in threes (`4,50` in English, `4.50` in Arabic, `1,23,456`, `1,`, `,123`, `0,450`);
- repeated or mixed separators (`1.2.3`, `1.234,56` in English, `1,234.56` in Arabic), Arabic and ASCII separators in one amount, and mixed digit sets (`1٢3`);
- a separator with nothing after or before it (`4.`, `.5`);
- signs (`-5`, `+5`, `−5`, `(5)`), currency symbols and codes (`$5`, `5 US$`, `USD 5`, `ل.ل.`), so a pasted display string is refused rather than read;
- any inner space, including no-break and narrow no-break spaces; tabs, `_`, `'`, letters, bidirectional marks and isolates;
- scientific and special notation (`1e3`, `0x10`, `Infinity`, `NaN`);
- empty or blank text: `empty`, distinct from zero;
- too many decimals for the currency, or any decimal for LBP (`4.505`, `450.000` in English, `450,000` in Arabic): `precision`;
- more than 2^53 − 1 minor units: `too_large`. Text over 40 characters is `malformed`.

**Conversion.** The whole and fraction digit strings become `BigInt(whole) × 10^digits + BigInt(fraction padded to digits)`. No floating point is involved, so `0.29` gives 29, not 28.99…. The result is checked against `Number.MAX_SAFE_INTEGER`.

**One meaning across languages.** A group is three digits, and no supported currency has three decimals. So any text that both locales accept means the same amount in both, and a language switch can only keep an amount or make it invalid. A generated test pins this; adding a currency with three decimals would break it.

**Editable text and display.**
- `moneyInputText(minor, currency, locale)` writes a stored amount in the field's own grammar (`5.00`, `5,00`, `450000`) to prefill an input; it reads back exactly.
- `formatSpend` and `formatMinor` are display only, and application code never parses their output.
- In Arabic text, displayed amounts are isolated with U+2066 … U+2069.

**Callers.** The web program builder (`apps/web/components/dashboard/programs/`) reads the Visit card minimum, the Spend Target unit and the fixed reward amount:
- under the locale the form was created in (`FormState.amountLocale`);
- each in its own currency (`currencyOf`, owner decision 33): the minimum and unit in the program's spend currency (`earningCurrency`), the fixed reward in the reward's own currency (`rewardCurrency`, stored as `Reward.currency`). That currency gives the field its prefill, label, example, precision, preview and request. An edit opens with each stored currency and sends it back unchanged. Only the person's choice changes a currency: a stamp card's reward, or a stored reward in another currency than the spend, has its own **Discount currency** field; a spend program's reward in the spend currency follows the **Spend currency** choice (`rewardFollowsSpend`). Typed text is never converted or rescaled; under a new currency it is read again or refused;
- shows the localized reason beside the field and marks it invalid, so the browser blocks the submission;
- keeps the typed text;
- builds no request body for a refused amount: never zero, a default or another reading.

The dashboard's language link reloads the page, so a form never outlives its locale. Evidence: [status](../delivery/status.md#monetary-input-parsing-and-validation--december-15-2026).

**One currency for spend programs (business-flow revision R15, enforced under owner decision 35).** A Visit Card's or Spend Target's fixed reward uses its spend currency; a Stamp Card's fixed reward may use either supported currency; item and percentage rewards carry none. The one implementation is `rewardCurrencyMismatch` (`packages/domain/src/programs/terms.ts`). It compares currency codes only and never converts. `termsProblems` applies it as `reward_currency_mismatch`, and the builder applies it as `rewardCurrencyConflict` (`model.ts`).

- **New spend programs:** the reward follows the spend currency (`rewardFollowsSpend`), with the hint "A fixed discount uses the program's spend currency." A mismatch cannot be built.
- **A mixed draft stored before R15:** it opens with its stored currencies and exact amounts, and is never substituted (MI-02 stays corrected). The **Discount currency** field explains the conflict and is marked invalid (`setCustomValidity`), so the browser blocks the save; the submit handler refuses it again. The detail page explains it and disables **Publish**. The person corrects it by choosing a currency; the typed text is then read in that currency, as labelled and previewed, and they enter the amount they mean.
- **History:** `termsProblems` validates authoring only (create, update, publication). Version snapshots are read with `earningRuleOf` and `snapshotProblems`, which never apply R15, so a program published before the rule stays valid history. Owner decision 36 makes this the policy: such a program keeps its published terms and its customers' entitlements; nothing converts, closes or re-terms it.

## Integer input

Typed whole numbers, such as counts, thresholds, percentages and amounts already in minor units, are read by one parser: `parseIntegerInput(input, { min, max })` in `packages/domain/src/integer-input.ts`. It is exported from `@tornaki/domain/programs` and `@tornaki/domain/billing`. It applies owner decision 22, and this grammar was set by owner decision 39 (December 16, 2026). Money typed in major units is not read by it: that stays [`parseMoneyInput`](#monetary-input), unchanged. The API still receives and validates JSON integers only, so nothing here changes an API contract.

**Accepted.**
- Digits 0–9, Arabic-Indic ٠–٩ or Extended Arabic-Indic ۰–۹, one set per value, normalized to 0–9 after the whole text is checked.
- Leading zeros (`007` = 7) and spaces before and after the value.
- A value from the field's `min` to `max` inclusive. Bounds are the caller's business limits, safe integers with `0 <= min <= max`.

**Refused**, never stripped, truncated or read as a valid prefix:
- `malformed`: signs (`-5`, `+5`, `−5`), decimals (`4.5`, `4.0`, `٤٫٥`), exponents (`1e3`), base prefixes (`0x10`, `0b11`, `0o17`), grouping (`1,000`, `1.000`, `1٬000`, `1_000`), inner spaces of any kind, currency symbols and letters (`$5`, `Infinity`), bidirectional marks, mixed digit sets (`1٢3`, `١۲`), unsupported numerals (Devanagari, full-width, mathematical, superscript) and text over 32 characters;
- `empty`: blank text, distinct from zero;
- `too_small` and `too_large`: outside the field's bounds, compared exactly with BigInt before any conversion; nothing beyond 2^53 − 1 is ever produced.

**Callers.**
- **Program builder** (`apps/web/components/dashboard/programs/model.ts`, MI-04). Its fields are the stamp, visit and points threshold (1 to `PROGRAM_LIMITS.thresholdMax`, 1,000,000), stamps per qualifying item (1 to `stampsPerItemMax`, 10), points per earning unit (1 to `pointsPerUnitMax`, 1,000) and the percentage discount (1 to `rewardPercentMax`, 100). The bounds come from `PROGRAM_LIMITS`, which `termsProblems` also uses. Only the fields of the chosen template and reward are checked (`activeIntegerFields`), so a hidden field never blocks a save. A refused value is explained beside its field, in English or Arabic with the field's limits, and marked invalid (`setCustomValidity`, `aria-invalid`, `aria-describedby`), so the browser blocks the save. `requestOf` returns no body and the preview is hidden. The typed text is kept while editing, and a valid value is rewritten in Western digits when the person leaves the field (`normalizedIntegerText`). The server's validation is unchanged.
- **Bank-transfer proposal** (platform console, `apps/web/components/dashboard/finance-model.ts`, MI-03). The amount is a positive whole number of the invoice currency's **minor units**, from 1 to 2^53 − 1. It is sent exactly as typed: never multiplied, rounded or converted, and its currency is the invoice's. The label and hint say so, with the example "USD 12.50 is 1250". The form neither looks up the invoice nor assumes its currency. A refused amount is explained ("Enter the amount.", digits only, greater than zero, too large) and marked invalid; the submit handler checks again, and no request is sent. The invoice reference, bank reference and value date are sent exactly as entered and are never digit-normalized. Their labels are localized words ("Invoice reference", "Bank reference", "Value date"; owner decision 40, MI-06); their field identifiers and request names are unchanged. The server still requires a positive integer equal to the invoice total, and every other billing rule is unchanged ([billing: bank transfer](../product/billing.md)).

Evidence: [status](../delivery/status.md#numeric-input-validation-closure-mi-03-and-mi-04--december-16-2026).

## Coordinate input

A shop's map pin is typed in signed decimal degrees and read by one parser: `parseCoordinateInput(input, 'latitude' | 'longitude')` in `packages/domain/src/coordinate-input.ts`, exported as `@tornaki/domain/coordinates`. The grammar was set under owner decision 40 (December 16, 2026, MI-05). It is neither money nor a count, so `parseMoneyInput` and `parseIntegerInput` are not used and are unchanged. The API still receives JSON numbers and checks the same bounds (`createShopRequest`), so no API contract changed.

**Accepted.**
- An optional leading `-` (south, west), one or more digits, then optionally one decimal separator followed by 1 to 6 digits.
- Digits 0–9, Arabic-Indic ٠–٩ or Extended Arabic-Indic ۰–۹, one set per value, normalized to 0–9 after the whole text is checked.
- The decimal separator `.` or the Arabic decimal separator `٫` (U+066B), in either language. A coordinate has no grouping, so neither can mean anything else.
- Zero, including `-0` (read as 0), and the pair 0, 0. Zero is a real place; only a blank field is refused.
- Spaces before and after; leading zeros.
- Latitude −90 to 90 and longitude −180 to 180, inclusive, compared exactly on the decimal digits (BigInt micro-degrees) before any conversion.

**Refused**, never stripped or guessed:
- `empty`: blank text, distinct from zero, so a missing coordinate can never be sent as 0;
- `malformed`: `+` or any other sign, a sign not in front, exponents (`1e1`), `Infinity`, `NaN`, base prefixes (`0x10`, `0b11`, `0o17`), commas and grouping (`33,89`, `1,000`, `٬`), a bare or repeated separator (`-`, `.5`, `33.`, `33..5`), inner spaces of any kind, letters, units and symbols, bidirectional marks, mixed or unsupported numerals, and text over 32 characters;
- `precision`: more than 6 decimal places. `shops.latitude` and `shops.longitude` are `numeric(9, 6)` (migration 0004), so the form never sends more than the database stores and nothing typed is rounded there. The API is unchanged: a client sending more decimals is still rounded by PostgreSQL, as before;
- `out_of_range`: outside the axis's bounds.

**Conversion.** The validated text, rewritten in Western digits with `.`, is converted with `Number()`. That text matches only `-?[0-9]+(\.[0-9]{1,6})?`, so no permissive reading is possible. The result is never −0.

**Caller.** The dashboard's **Add a shop** form (`apps/web/components/dashboard/shops.tsx`, model `shop-model.ts`):
- Each coordinate is a left-to-right text field with the ordinary keyboard (`inputMode="text"`), because the mobile decimal pads have no minus sign.
- A hint gives the range, an example and the format in English and Arabic; the Arabic text isolates the negative bounds.
- A refused value is explained beside its field and marked invalid (`setCustomValidity`, `aria-invalid`, `aria-describedby`), so the browser blocks the submission. A blank field is explained once a submission was attempted.
- The submit handler checks again: `shopRequestOf` returns no body for a refused coordinate, and nothing is sent.
- A valid value is rewritten in Western digits with `.` when the person leaves the field.
- Every other shop field, the time zone, the country, ownership, MFA, plan, slot and verification rules are unchanged. No map, geocoding or country boundary check is involved.

Evidence: [status](../delivery/status.md#shop-coordinates-and-finance-labels-mi-05-and-mi-06--december-16-2026).

## Language of the app

Owner decision 70. The behaviour is in [mobile navigation](mobile-navigation.md#sign-in) and [0005](../decisions/0005-identity-sessions-and-phone-verification.md).

- `apps/mobile/src/language.ts` alone decides the language: the kept choice, then the phone's first language if supported, then English. Screens receive `locale`; they never read the phone's language themselves.
- The shown language and the **reportable** language are two values. Only a choice, or the phone's language when nothing was chosen for certain, may be sent to the server. A choice counts only once the phone has kept it: a write that failed is tried again, and until it succeeds nothing is reported (decision 71). On Android a resolved `setItemAsync` is no proof; a value read back in the same process is none either. Leave `language` out otherwise; never send a default.
- A failed read never deletes or replaces what is stored, and never holds the first page without a limit.
- Settings of the phone (`device-settings.ts`) stay apart from the session: signing out ends the session, not the settings. Never store a phone number, a code or a verification challenge there.
- State holds message keys or outcomes, never translated text, so a page changes language without a new request.
- Country names come from `@tornaki/i18n/country-names`, already in each language's order: the app's JavaScript engine has no `Intl.DisplayNames`. A test fails when the phone metadata gains a country without a name (decision 71A).
- Layout uses `start` and `end`. Phone numbers, codes and country codes are drawn from left to right in both languages.
