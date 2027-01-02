# Tornaki documentation index

Tornaki is an international retail loyalty platform launching first in Lebanon. It has a public landing page, a retailer web portal, a customer and cashier mobile app for iOS and Android, and a backend on AWS.

Start every task here. Then read the [current status](delivery/status.md), the [handover](delivery/handover.md), and the documents below that apply to the task.

**Order of authority.** The [business flow](product/business-flow.md) governs business behavior. The contracts below govern implementation within it. A phase brief scopes one change. If a contract conflicts with the business flow, follow the business flow and fix the contract in the same change.

## Product

| Topic | Authoritative file | What belongs there |
|---|---|---|
| Business rules | [product/business-flow.md](product/business-flow.md) | The approved business flow: every product rule, price, plan feature, exception and open question; edit it only for an owner-approved change. |
| Baseline provenance | [product/baseline.md](product/baseline.md) | Which business-flow revision is in force, its hash, and how to replace it. |
| Subscriptions and billing | [product/billing.md](product/billing.md) | How plans, terms, proration, upgrades, freezes, refunds and accounting are implemented. |
| Roles and permissions | [product/roles-permissions.md](product/roles-permissions.md) | The one matrix of what each actor may do and how each scope is verified. |
| Checkout, rewards and returns | [product/checkout-rules.md](product/checkout-rules.md) | QR issuance, claims, capped offers, parking, settlement, voids, returns, collection, refusals and outage claims. |
| Notifications and consent | [product/notifications.md](product/notifications.md) | Marketing consent, nearby and inactivity reminders, daily caps, quiet hours and delivery measurement. |
| Proposals awaiting the owner | [product/proposals/](product/proposals/uncertain-renewal-payment.md) | Proposed rules for gaps in the business flow. Nothing here governs until the owner moves it into the business flow. No proposal is open: [uncertain renewal payment](product/proposals/uncertain-renewal-payment.md) was superseded by revision R3 on December 11, 2026. |

## Architecture

| Topic | Authoritative file | What belongs there |
|---|---|---|
| System design | [architecture/overview.md](architecture/overview.md) | Runtime boundaries, tenancy model, repository layout and the staged deployment topology. |
| Data model and API | [architecture/data-api.md](architecture/data-api.md) | Core tables, keys and invariants, API command families, error responses and OpenAPI rules. |
| Integrations | [architecture/integrations.md](architecture/integrations.md) | Each external provider, its local substitute and the evidence needed before going live. |
| Coding conventions | [architecture/coding.md](architecture/coding.md) | Types, money and time handling, transactions, idempotency, migrations and pull-request contents. |

## UX

| Topic | Authoritative file | What belongs there |
|---|---|---|
| Screens and states | [ux/screens.md](ux/screens.md) | Required screens per role, interaction states, Arabic and English, and the handoff rules between them. Phase 03 states: [ux/phase-03-states.md](ux/phase-03-states.md). |
| Colors | [ux/colors.md](ux/colors.md) | The single source of truth for color tokens and their use on web and mobile; use it for the shared design tokens. |
| Interaction patterns | [ux/ui-patterns.md](ux/ui-patterns.md) | Which UI patterns to use, where, and at what priority; product rules still come from the business flow. |
| Brand identity | [brand/README.md](brand/README.md), [brand/guidelines.md](brand/guidelines.md) | The approved Logo A ("The Return", owner decision 17): where the canonical artwork, archive exports and prepared runtime files are, which to choose, and how to use the logo. Colors still come from [colors](ux/colors.md). |
| Mobile design references | [ux/mobile/README.md](ux/mobile/README.md) | The index of Astra's mobile design work and the approved mobile design decisions (owner decisions 17 to 20: Logo A, hybrid direction, navigation, typography). The **final design candidate** is archived unchanged in [ux/mobile/final-design/](ux/mobile/final-design/), and **[revision 01](ux/mobile/revisions/01/README.md)** holds Claude's technical corrections as replacement and added files, assembled into one reviewable package by `assemble.ps1`. **Accepted with revision 01 as the implementation design reference** (owner decisions 27 and 63, D8); the app does not follow it yet ([audit](ux/audits/decision-63/README.md)). The original [independent technical review](ux/mobile/final-review.md) and [import manifest](ux/mobile/import-manifest.csv) sit beside them. The historical Stage A and B concepts and [review notes](ux/mobile/review-notes.md) are kept as delivered. Requirements still come from the business flow and [screens](ux/screens.md). |
| Mobile design audit (decision 63) | [ux/audits/decision-63/README.md](ux/audits/decision-63/README.md) | How far the app follows the approved mobile designs: inventories, traceability, findings, side-by-side comparisons, a proposed correction plan, and the [visual acceptance standard](ux/audits/decision-63/visual-acceptance-standard.md) every future interface change must meet (decision 63, D19). |
| Mobile design foundations (decision 64) | [ux/audits/decision-64/README.md](ux/audits/decision-64/README.md) | The app's shared tokens and components, the fonts, the sign-in pilot with emulator comparisons, the remaining differences, and the corrections to the decision 63 audit. |
| Sign-in corrections (decision 64A) | [ux/audits/decision-64a/README.md](ux/audits/decision-64a/README.md) | The six corrected findings MDA-049 to MDA-054, their tests and emulator comparisons, and the visual deviations the owner approved. |
| Final sign-in corrections (decision 64B) | [ux/audits/decision-64b/README.md](ux/audits/decision-64b/README.md) | MDA-055 (messages hidden above the keyboard), the abandoned phone number, their evidence, and two more approved differences from Astra. |
| Mobile navigation and recovery corrections (decision 65A) | [ux/audits/decision-65a/README.md](ux/audits/decision-65a/README.md) | An unanswered purchase or reward command can no longer be left, edited or repeated as a new one; *Discard changes?* before typed input is lost; evidence and limits. |
| Usable answers (decision 65B) | [ux/audits/decision-65b/README.md](ux/audits/decision-65b/README.md) | A successful answer that cannot be used no longer ends a purchase, payment or reward command: every answer that is checked, the evidence, the limits. |
| Consistent answers (decision 65C) | [ux/audits/decision-65c/README.md](ux/audits/decision-65c/README.md) | An answer of another shop, one that contradicts itself, or a QR link that is not a complete web address is refused: identities, state rules, accepted links, evidence, limits. |
| QR links, last corrections (decision 65D) | [ux/audits/decision-65d/README.md](ux/audits/decision-65d/README.md) | The fragment is exactly `#t=` and an IPv6 host is a real one: accepted addresses, evidence with the website's own pages, limits. |
| Mobile application structure (decision 65) | [ux/audits/decision-65/README.md](ux/audits/decision-65/README.md) | Stage B: every screen owns its page, Back works everywhere, a temporary bottom bar; seven findings, their evidence and what still differs from Astra. |
| Wallet and program details (decision 66) | [ux/audits/decision-66/README.md](ux/audits/decision-66/README.md) | Stage B accepted; Stage C1: the wallet, loyalty cards, past programs and program details after Astra, with side-by-side boards in both languages, what still differs, and the read-only API additions. |
| Wallet corrections (decision 66A) | [ux/audits/decision-66a/README.md](ux/audits/decision-66a/README.md) | One truth about each card, answers checked whole, a warning that is seen, and the missing pictures. |
| Wallet corrections, second pass (decision 66B) | [ux/audits/decision-66b/README.md](ux/audits/decision-66b/README.md) | A reward stays with its program, a failed page can be read again, and the time zone reads correctly in Arabic. Accepted by decision 66C. |
| Wallet corrections, third pass (decision 66C) | [ux/audits/decision-66c/README.md](ux/audits/decision-66c/README.md) | A known reward keeps its program even after answers without it, and pages that go in a circle end. |
| Wallet accepted, rewards and codes assessed (decision 67) | [ux/audits/decision-67/README.md](ux/audits/decision-67/README.md) | Stage C1 formally accepted; an unreliable checkout test corrected; what Stage C2 (rewards and codes) needs: screens, data, recovery, structure, tests, and the decisions for the owner. |
| Rewards and pickup codes (decision 68) | [ux/audits/decision-68/README.md](ux/audits/decision-68/README.md) | Decision 67 accepted; Stage C2: the reward ticket in all its states, pickup codes that survive a failed refresh, notices that open their reward, with boards beside Astra in both languages. Accepted by decision 69. |
| Pickup-code corrections (decision 68A) | [ux/audits/decision-68a/README.md](ux/audits/decision-68a/README.md) | How long a code may be shown when the phone's clock changes or it sleeps; what the page says while a replacement has no answer; the owner's approval of the visual differences. Accepted by decision 69. |
| Pickup code after the background (decision 68B) | [ux/audits/decision-68b/README.md](ux/audits/decision-68b/README.md) | A code is shown after a return only once the server was asked again; failed checks, late answers, evidence, limits; Android's saved picture becomes a requirement before the pilot. Accepted by decision 69. |
| Rewards accepted, sign-in and language assessed (decision 69) | [ux/audits/decision-69/README.md](ux/audits/decision-69/README.md) | Stage C2 formally closed. What Stage C3 (sign-in and language) needs: every Astra state beside the app, how the language works and should work, structure, tests, and the decisions for the owner. Accepted by decision 70. |
| Sign-in, welcome and language (decision 70) | [ux/audits/decision-70/README.md](ux/audits/decision-70/README.md) | Stage C3: the start, the first-use welcome, the language of the phone, countries, another code and a lost answer, with boards beside Astra in both languages. The functional baseline of decision 71. Accepted by decision 72. |
| Sign-in after revision 02 (decision 71) | [ux/audits/decision-71/README.md](ux/audits/decision-71/README.md) | The language fault C3-R01 corrected, the sign-in and code pages redrawn, the artwork and its licenses, traceability, Maestro journeys, boards beside revision 02, and what the owner must decide. Continued by decision 71A, accepted by decision 72. |
| Countries and a session that Android really keeps (decision 71A) | [ux/audits/decision-71a/README.md](ux/audits/decision-71a/README.md) | A searchable list of every country, the outline of the number field, and what happens when Android's storage refuses a write: each risk with its test before and after, limits, pictures, and what the owner must decide. Accepted by decisions 71B and 72. |
| Honest recovery pages (decision 71B) | [ux/audits/decision-71b/README.md](ux/audits/decision-71b/README.md) | What the app says when a sign-in, a session or a sign-out could not be finished on the phone, what a shared calling code shows, the `node-forge` advisories and the unreliable queue test. Accepted by decision 71C. |
| The flag beside a shared number (decision 71C) | [ux/audits/decision-71c/README.md](ux/audits/decision-71c/README.md) | Default, chosen and inferred countries in the number field, what each shows beside a number that several countries share, the destination in every case, pictures, limits. Accepted by decision 72. |
| Sign-in accepted, profile and account assessed (decision 72) | [ux/audits/decision-72/README.md](ux/audits/decision-72/README.md) | Stage C3 formally closed. What Stage C4 (profile, account, deletion) needs: every Astra state beside the app, what the server can do already, structure and plan, and the [decisions for the owner](ux/audits/decision-72/owner-decisions.md). Accepted by decision 73. |
| Profile and account access (decision 73) | [ux/audits/decision-73/README.md](ux/audits/decision-73/README.md) | Stage C4.1: Profile and its pages, sign-in methods for reading, the language and the question before signing out, with boards beside Astra, the approved [policies of C4](ux/audits/decision-73/policies.md), and what C4.2 and C4.3 still have to do. Accepted by decision 74. |
| Two corrections to Profile (decision 73A) | [ux/audits/decision-73a/README.md](ux/audits/decision-73a/README.md) | Which masked numbers and which answers *Account access* takes, presses that begin before a button answers, the visual differences the owner approved, timing on the Android emulator, pictures, limits. Accepted by decision 74. |
| Profile accepted, deletion request assessed (decision 74) | [ux/audits/decision-74/README.md](ux/audits/decision-74/README.md) | Stage C4.1 formally closed. What Stage C4.2 (proof of identity and the deletion pages) needs: every state beside Astra, how requests work today, the [proposed architecture](ux/audits/decision-74/architecture.md) and the [decisions for the owner](ux/audits/decision-74/owner-decisions.md). Proposals only, nothing authorized. Accepted by decision 75. |
| Account deletion request (decision 75) | [ux/audits/decision-75/README.md](ux/audits/decision-75/README.md) | Stage C4.2: the four pages, the proof of identity behind them, each finding before and after, the 24 states, boards beside Astra, what differs, and what a pilot still needs. Accepted by decision 76. |
| Deletion request accepted, sign-in methods assessed (decision 76) | [ux/audits/decision-76/README.md](ux/audits/decision-76/README.md) | Stage C4.2 formally closed, with the eight visual differences decided. What Stage C4.3 (adding and removing sign-in methods) needs: the [faults and the proposed architecture](ux/audits/decision-76/readiness.md), the [matrix](ux/audits/decision-76/matrix.md) and the [decisions for the owner](ux/audits/decision-76/owner-decisions.md). Assessment only. Accepted by decision 77. |
| Changing sign-in methods, the server's part (decision 77) | [ux/audits/decision-77/README.md](ux/audits/decision-77/README.md) | Stage C4.3.1: the owner's decisions, each finding before and after, what stays open and what the pages of C4.3.2 need. No page. With the three corrections of [decision 77A](ux/audits/decision-77/README.md#5-decision-77a-three-findings-checked-and-corrected) and the final pass of [decision 77B](ux/audits/decision-77/README.md#6-decision-77b-equal-times-and-waits-checked-and-corrected). Accepted by decision 78. |
| Changing sign-in methods in the app (decision 78) | [ux/audits/decision-78/README.md](ux/audits/decision-78/README.md) | Stage C4.3.1 closed. Stage C4.3.2: the pages that add and remove sign-in methods, the [matrix](ux/audits/decision-78/matrix.md) of 37 journeys and 31 states, the [words](ux/audits/decision-78/words.md) in both languages, the differences from Astra and the owner's decision on each, pictures, limits. With the three corrections of [decision 78A](ux/audits/decision-78/README.md#8-decision-78a-three-findings-checked-and-corrected), the one of [decision 78B](ux/audits/decision-78/README.md#9-decision-78b-confirming-again-while-a-change-is-in-doubt) and the [coverage of the whole Stage C4](ux/audits/decision-78/coverage.md). Accepted and closed for development by decision 79. |
| Stage C4 closed, customer preferences assessed (decision 79) | [ux/audits/decision-79/README.md](ux/audits/decision-79/README.md) | Stage C4 accepted. Stage C5, messages from shops: the [matrix](ux/audits/decision-79/matrix.md) of 30 states and 12 journeys, the [findings](ux/audits/decision-79/findings.md), what the [server offers and how to build it](ux/audits/decision-79/readiness.md), and the [questions for the owner](ux/audits/decision-79/owner-decisions.md). Assessed only; implemented by decision 80. |
| Messages from shops redrawn, Stage C5 (decision 80) | [ux/audits/decision-80/README.md](ux/audits/decision-80/README.md) | Decision 79A accepted. The app's pages for messages from shops: the [corrections](ux/audits/decision-80/findings.md) of C5-F01 to F08, the [coverage](ux/audits/decision-80/coverage.md) of 30 states and 12 journeys, the [words](ux/audits/decision-80/words.md) in both languages, the [differences from Astra](ux/audits/decision-80/astra.md), pictures, tests, limits. [Decision 80A](ux/audits/decision-80/decision-80a.md): the corrections of C5-01 to C5-04, the approved texts and differences, how many brands are read again. Accepted and closed for development by decision 81. |
| Stage C5 closed, history assessed (decision 81) | [ux/audits/decision-81/README.md](ux/audits/decision-81/README.md) | Stage C5 accepted. Stage C6, history with purchases, returns and corrections: the [matrix](ux/audits/decision-81/matrix.md) of 34 states and 13 journeys, the [records and their data](ux/audits/decision-81/transaction-data.md), the [findings](ux/audits/decision-81/findings.md), what the [server needs and how to build it](ux/audits/decision-81/readiness.md), and the [questions for the owner](ux/audits/decision-81/owner-decisions.md). Assessed only. |
| History built (decision 82) | [ux/audits/decision-82/README.md](ux/audits/decision-82/README.md) | Stage C6, implemented, corrected by [82A](ux/audits/decision-82/decision-82a.md), [82B](ux/audits/decision-82/decision-82b.md) and [82C](ux/audits/decision-82/decision-82c.md), accepted and closed by decision 83: receipts, returns, corrections and original terms; the [corrections](ux/audits/decision-82/findings.md), [records and data](ux/audits/decision-82/data.md), [coverage](ux/audits/decision-82/coverage.md), [texts](ux/audits/decision-82/words.md) and [differences from Astra](ux/audits/decision-82/astra.md), approved for development. |
| Stage C6 closed, reports and notices assessed (decision 83) | [ux/audits/decision-83/README.md](ux/audits/decision-83/README.md) | Stage C6 accepted. Stage C7, reports and notices: the [matrix](ux/audits/decision-83/matrix.md) of 62 states and 19 journeys, the [kinds of notice and their data](ux/audits/decision-83/data.md), the [findings](ux/audits/decision-83/findings.md), what is [needed and in which order](ux/audits/decision-83/readiness.md), and the [questions for the owner](ux/audits/decision-83/owner-decisions.md). Nothing built. |
| Notices in the app (decision 84, Stage C7.1) | [ux/audits/decision-84/README.md](ux/audits/decision-84/README.md) | Every notice says what was recorded and opens its record: [findings](ux/audits/decision-84/findings.md), [structure and server](ux/audits/decision-84/architecture.md), [matrix](ux/audits/decision-84/matrix.md), [words](ux/audits/decision-84/words.md) and [look](ux/audits/decision-84/look.md) approved by [decision 84A](ux/audits/decision-84/decision-84a.md), which corrects two findings. Accepted for development by decision 85. |
| Reports in the app (decision 85, Stage C7.2) | [ux/audits/decision-85/README.md](ux/audits/decision-85/README.md) | A refused pickup reported, followed and escalated: [findings](ux/audits/decision-85/findings.md), [matrix](ux/audits/decision-85/matrix.md), [words](ux/audits/decision-85/words.md), [look](ux/audits/decision-85/look.md), [corrections of decision 85A](ux/audits/decision-85/decision-85a.md). Accepted for development by decision 86. |
| Stage C7 closed, Customer Home assessed (decision 86) | [ux/audits/decision-86/README.md](ux/audits/decision-86/README.md) | Stage C7 accepted for development; the correction of C7.2-04. Stage C8, Customer Home: the [matrix](ux/audits/decision-86/matrix.md) of 24 states and 18 journeys, [what Home may say](ux/audits/decision-86/data.md), the [mark for new notices, loading and order of work](ux/audits/decision-86/readiness.md), the [findings](ux/audits/decision-86/findings.md), and the [questions for the owner](ux/audits/decision-86/owner-decisions.md). Nothing of Home was built there. |
| Customer Home (decision 87, Stage C8) | [ux/audits/decision-87/README.md](ux/audits/decision-87/README.md) | The first page of the app, and the mark for new notices: what was built and measured, the [matrix](ux/audits/decision-87/matrix.md), the approved [words](ux/audits/decision-87/words.md) and [look](ux/audits/decision-87/look.md), the corrections of decision 87A, and [Stage C together](ux/audits/decision-87/stage-c.md). Accepted for development by decision 88. |
| Stage C closed, Stage D assessed (decision 88) | [ux/audits/decision-88/README.md](ux/audits/decision-88/README.md) | Stage C accepted for development only. Stage D, the till for cashiers and managers: the [matrix](ux/audits/decision-88/matrix.md) of 68 screens, 142 states and 31 journeys, the [findings](ux/audits/decision-88/findings.md), the [readiness](ux/audits/decision-88/readiness.md) with OD-05 and OD-06, the [questions for the owner](ux/audits/decision-88/owner-decisions.md) and the [order of work](ux/audits/decision-88/plan.md). Nothing of Stage D was built. |
| The till, from the shop to the purchase QR (decision 89, Stage D1) | [ux/audits/decision-89/README.md](ux/audits/decision-89/README.md) | What was built and corrected, what protects a sale, tests and limits; the [matrix](ux/audits/decision-89/matrix.md), the new [words](ux/audits/decision-89/words.md) and the differences in [look](ux/audits/decision-89/look.md), both for approval. Implemented, not accepted. |
| Mobile navigation | [architecture/mobile-navigation.md](architecture/mobile-navigation.md) | Where Back leads from every screen of the app, who owns that state, when a screen is held, and how later destinations join. |
| Landing page design | [landing/design.md](landing/design.md) | The approved (owner decision 6) editorial direction, hero copy, sections as implemented, deliberate deviations from the [concept image](landing/landing-concept.png), and screenshots. Behavior comes from the business flow, screens from [screens](ux/screens.md), and colors from [colors](ux/colors.md). |

## Security

| Topic | Authoritative file | What belongs there |
|---|---|---|
| Security and privacy | [security/security-privacy.md](security/security-privacy.md) | Trust boundaries, identity, data handling, secrets, deletion, retention and tenant isolation controls. |

## Testing

| Topic | Authoritative file | What belongs there |
|---|---|---|
| Test strategy and acceptance | [testing/test-strategy.md](testing/test-strategy.md) | Local testing policy, proportional evidence, test levels, named acceptance scenarios (AUTH-01, QR-01 and others), what CI runs for which change, and load targets. |

## Operations

| Topic | Authoritative file | What belongs there |
|---|---|---|
| Local development | [operations/local-development.md](operations/local-development.md) | Commands to boot, reset, lint, test and build; environment variables; local fakes and their guards; the Android emulator, Maestro and the manual iOS simulator workflow; [rules for processes and cleanup](operations/local-development.md#processes-and-cleanup). |
| Deployment, monitoring and recovery | [operations/deployment-and-recovery.md](operations/deployment-and-recovery.md) | Environments per stage, release process, monitoring signals, the incident runbook order and recovery drills. |

## Delivery

**Phase naming.** *Phase 0* is documentation and planning. *Implementation phase 00* is local foundation and CI. Implementation phases 01 to 08 follow the roadmap below.

| Topic | Authoritative file | What belongs there |
|---|---|---|
| Current status | [delivery/status.md](delivery/status.md) | What is approved, implemented and verified per phase, with evidence. |
| Handover | [delivery/handover.md](delivery/handover.md) | The one current handover: active phase, last verified milestone, outstanding decisions, blockers and the next task. |
| Phase briefs | [delivery/phases/](delivery/phases/00-foundation.md) | One brief per implementation phase (00 to 08) with entry conditions and acceptance. |
| Release readiness | [delivery/release-readiness.md](delivery/release-readiness.md) | Paid-pilot evidence, owners and go/no-go decisions. |
| Loyalty templates | [delivery/loyalty-templates.md](delivery/loyalty-templates.md) | How far each of the 11 catalog templates is implemented, its dependencies, open business decisions and proposed scheduling. The rules stay in the business flow. |
| Phase 04 readiness | [delivery/phase-04-readiness.md](delivery/phase-04-readiness.md) | The pre-phase 04 readiness review (decision 40): entry evidence, dependency map, phase 04 decisions, testing readiness and the categorized outstanding-requirements register. |
| Phase 05 readiness | [delivery/phase-05-readiness.md](delivery/phase-05-readiness.md) | The phase 05 readiness review (decision 50): the entry condition, requirements traceability, proposed architecture, concurrency matrix, testing plan and the owner decision register. Kept as the record; phase 05 was authorized by decision 51 and closed by decision 56. |
| Phase 06 readiness | [delivery/phase-06-readiness.md](delivery/phase-06-readiness.md) | The phase 06 readiness review (decision 56): entry conditions, rules review and conflicts, proposed architecture, geolocation assessment, delivery and concurrency matrix, testing, costs and the owner decision register (P06-D01 to P06-D22, with P06-D23 and P06-D24 in its decision 57 addendum). Kept as the record. Phase 06 was authorized by decision 57 as nine checkpoints; its design, [ADR 0022](decisions/0022-discovery-campaigns-and-reporting.md), is accepted (decision 59), checkpoint 1 is closed; checkpoint 2 is accepted and closed (decision 61); checkpoint 3 (consent, preferences and devices) is accepted and closed (decision 63); P06-D05 and P06-D15 are answered; checkpoint 4 and later are on hold. |
| Import report | [delivery/import-report.md](delivery/import-report.md) | Where each supplied source went, duplicates, conflicts and coverage gaps from the documentation import. |

## Decisions

| Topic | Authoritative file | What belongs there |
|---|---|---|
| Decision records | [decisions/README.md](decisions/README.md) | How to record a technical decision, and the index of records. |
| Technology register | [decisions/0001-technology-baseline.md](decisions/0001-technology-baseline.md) | Each technology classified as approved for launch, stage-gated, deferred, optional or unresolved. |

## Claude Code skills

Project skills live in [`.claude/skills/`](../.claude/skills/). They contain procedures only and read the documents above for rules.

| Skill | Use |
|---|---|
| `/tornaki-phase NN` | Implement one numbered phase end to end. |
| `/tornaki-data-review` | Review migrations and API changes. |
| `/tornaki-checkout-qa` | Exercise QR settlement, inventory and credit under retries. |
| `/tornaki-security-review` | Review authorization, privacy and tenant isolation changes. |
| `/tornaki-ux-review` | Walk a role's task in English and Arabic. |
| `/tornaki-handover` | Close a session with reproducible evidence. |
