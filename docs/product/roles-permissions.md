# Roles and permissions

> **Authority.** This is the one home for role scope. It is derived from the [business flow](business-flow.md), which governs if the two differ: see **Retailer permissions and cashier invitations**, **Cashier checkout**, **Promotional sale settlement**, **Refused reward and support** and **Who can take over a retailer?**. Security controls that enforce these scopes are in [security and privacy](../security/security-privacy.md).

Tenant is the retailer. A brand is retailer-scoped, and a shop is one brand at one physical location. Staff roles are assigned per shop, and every staff request is checked against an active assignment on the server.

| Actor | Allowed scope | Verification |
|---|---|---|
| Customer | Own profile, consents, purchases, wallet, collection and disputes | Test a second user cannot read or mutate the first user’s data |
| Cashier | At an actively assigned shop only: issue authorized purchase and reward-collection QR codes; confirm payment within the authorized shop and checkout workflow; void their own unsettled sales where the checkout rules permit; verify reward short codes | Check active retailer and shop assignment on every request, revoke on offboarding; no managerial, financial or campaign permissions |
| Shop manager | Assigned-shop invitations, drafts, returns/corrections, outage reviews (with the shop's potentially related purchases, information only, revision R20), first dispute response; revoking cashier assignments at the assigned shop (revision R4) | Require receipt/reason; deny unrelated branches |
| Retailer owner | Retailer-wide subscriptions, publishing and invitations | Require MFA for privileged actions; audit ownership transfer and recovery |
| Platform reviewer/support | Assigned cases and minimum required evidence or complaints | Separate moderation, document review and dispute actions; log evidence access |
| Tornaki support agent (approved, **not implemented**, revision R19) | Investigate contested receipts and gather evidence; no decision on ownership | Assigned cases only; log evidence access |
| Tornaki Support Supervisor (approved, **not implemented**, revision R19) | Final decision on who owns a contested receipt. A separate role: platform administrators do not hold it by being administrators | Recorded reason and auditable history for every decision; unproven ownership stays unresolved and uncredited |
| Finance/operations | Reconciliation or operational diagnostics within assigned role | Separate merchant billing from loyalty sales; emergency elevation time-limited and audited |

## Rules from the business flow that set these scopes

- Only the retailer account owner approves and completes paid subscription changes and publishes programs. Managers prepare drafts.
- The owner invites cashiers to any of the retailer's shops. A shop manager invites cashiers to their assigned shop only.
- A cashier works at one or more assigned shops of one retailer and selects the shop at the start of a shift. Every QR belongs to that shop.
- Before settlement, the issuing cashier or a same-shop manager may void. After settlement, only a manager records a return.
- Active staff of the operating retailer are excluded from its capped offers, and the issuing cashier cannot claim their own QR.
- Revoking a cashier's assignment invalidates access for that shop on every device. History stays under the original cashier ID.
- Ownership transfer needs owner MFA, acceptance by the verified successor and an audit record, or support verification of the legal representative.

**Cashier scope: resolved.** The owner approved the cashier permissions on December 10, 2026 (business-flow revision R1 in [baseline](baseline.md#approved-revisions)). The permissions section now matches the checkout sections: QR issue, Confirm paid, voiding the cashier's own unsettled sale, and reward short-code verification, all within an active assignment.

## Capabilities as implemented

Phase 01 implements these scopes as named capabilities in `packages/domain/src/permissions.ts`. The server resolves the actor's active assignments from the database on every request and never accepts a role, retailer or shop scope from the client. Capabilities for features that later phases build (checkout, programs, returns) are defined now so that those phases reuse one policy.

| Capability | Cashier (assigned shop) | Shop manager (assigned shop) | Retailer owner (any shop of the retailer) |
|---|---|---|---|
| Start a shift at the shop | Yes | Yes | No shop role implied |
| Issue purchase or collection QR | Yes | Yes | No |
| Confirm payment | Yes | Yes | No |
| Void an unsettled sale | Own sales only | Any sale at the shop | No |
| Verify a reward short code | Yes | Yes | No |
| Invite cashiers | No | Own shop | Any shop, with MFA |
| Invite managers | No | No | Any shop, with MFA |
| Revoke a cashier's assignment at the shop | No | Own shop, with a reason (revision R4) | Any shop, with MFA |
| Prepare program drafts (phase 03) | No | For own shops only; every participating shop must be in scope | Any shop, with MFA |
| Record returns and corrections, review outage claims, first dispute response | No | Yes: purchases of the shop where they were made only (owner decision 51, D2) | No |
| Resolve reward review cases; respond to, uphold or reject refusal complaints while the shop owns them (phase 05) | No | Own shop | No |
| Read the shop's purchase history, return lookups, cases and complaints (phase 05; every read audited, never the customer's name or phone, D12) | No | Own shop | No |
| Verify a reward code, issue and reissue its collection QR, cancel, report an unconfirmed handover (phase 05; never record collection, D7; owner decision 52, D4: no cashier, manager, retailer owner, support employee or administrator can mark a reward collected, and the database refuses it) | Yes, at a participating shop of the program, also during a freeze | Yes | No |
| See the program tiles and the selection preview at the selected shop (phase 03) | Assigned shop | Own shop | No (not a cashier) |
| Read the shift-close reconciliation list (phase 04) | No | Own shop | No |
| Set whether the shop's POS can suspend a bill (owner decision 42) | No | No | Yes, with MFA |
| View the shop's staff assignments | No | Own shop | Yes |
| View all retailer assignments, revoke a manager's or cashier's assignment | No | No | Yes, with MFA |
| Read the retailer overview and subscription | No | No | Yes (read-only, no MFA) |
| Manage brands, shops and verification evidence | No | No | Yes, with MFA |
| Publish, correct and extend programs; change the subscription; pay | No | No | Yes, with MFA |
| Verify the retailer's contact email (phase 03) | No | No | Yes, with MFA |
| Draft campaigns and promotional offers (revision R25, owner decision 57; **approved, not implemented**, phase 06 checkpoint 7) | No | For own shops only; every chosen shop must be in scope, rechecked on each save | Any shop of the retailer |
| Schedule, publish or cancel campaigns; publish or withdraw offers (R25; **approved, not implemented**) | No | No | Yes, with MFA; every chosen shop revalidated at that moment |
| Set a shop's weekly opening hours (phase 06 checkpoint 2; **proposed** as part of managing shops) | No | No | Yes, with MFA |
| Read merchant reports (phase 06 checkpoint 9; **owner decision pending**, with P06-D10) | No | Proposed: own shops | Proposed: all shops |

**Campaign roles: resolved by owner decision 57 (D6, revision R25).** Platform moderators review campaign and offer content where approved rules require it: the brand's first offer, and campaign copy as P06-D13 decides. A review never grants publishing authority, and moderators gain no retailer capability. Customers manage only their own marketing consent, brand and program mutes and devices ([notifications](notifications.md#eligibility-matrix-decision-57)).

**Shop-manager revocation: resolved.** The owner approved it on December 11, 2026 (owner decision 7, business-flow revision R4). A manager revokes only cashier assignments, only at a shop where the manager is actively assigned, always with a reason, and the revocation is audited. A manager never revokes another manager or the owner, and never acts at another shop or retailer. Revocation applies to every device at the next protected request. A protected write already running either commits before the revocation or is denied (row locks, [0006](../decisions/0006-tenant-isolation.md)). History keeps the original cashier, and other assignments stay active. The business flow is silent on whether the owner may act as a cashier without a shop role, so the owner gets no cashier capability by default.

## Platform staff (phase 02)

Defined in `packages/domain/src/platform-permissions.ts` and [0009](../decisions/0009-platform-staff-and-privileged-access.md). Every capability needs an MFA-verified session. No retailer role grants any of them, and staff never act on a retailer where they hold a retailer role.

| Role | Capabilities |
|---|---|
| Verification reviewer | Read the queue; claim a case; read evidence of a case assigned to them (clean files, audited); approve, request information, or reject with a reason |
| Moderator | Read and decide public shop profiles; no evidence access |
| Finance operator | Read reconciliation; propose resolutions, refunds (including adopting a system-suggested refund), adjustments, bank-transfer matches and compensation (the amount is fixed by revision R6) |
| Finance approver | Read reconciliation; approve or decline proposals made by someone else |
| Support agent (phase 05, owner decision 51, D13) | Read the escalated reward-complaint queue and cases (masked phone only, audited); add investigation and pickup notes; uphold or reject with a reason. No finance, verification, moderation, staff or outage-receipt powers. The Support Supervisor (revision R19) stays deferred |
| Platform administrator | Grant and revoke staff roles (never their own, never both finance roles to one person). Approved, **not implemented** (revision R16): declare a platform outage and its restoration, each confirmed by a second, different administrator. Approved, **not implemented** (revision R26, owner decision 58; phase 06 checkpoint 2): read and change feature flags through the explicit capabilities `platform.flags.read` and `platform.flags.manage` ([below](#feature-flag-administration-decision-58)) |

**Finance flow (review finding 4).** The system only *suggests* a refund or compensation; a suggestion is never a proposal. A named finance operator proposes, and a different finance approver approves or declines. Both roles are rechecked inside the transaction that acts, so a role revoked a moment earlier stops the action. The database refuses a dual-control record that is approved or granted without two different named people ([billing](billing.md#financial-invariants), invariant 13). A cash-only refund with no upgrade credit follows the approved rule automatically and needs neither.

### Feature-flag administration (decision 58)

Approved by owner decision 58 (D6, business-flow revision R26); **implemented** in phase 06 checkpoint 2 (owner decision 59, D14): `platform.flags.read` and `platform.flags.manage` in `packages/domain/src/platform-permissions.ts`, held by `platform_admin` only; the console's **Feature flags** tab; tests FLG-01 to FLG-05. The design is [0022, section 3.4](../decisions/0022-discovery-campaigns-and-reporting.md#34-feature-flags-and-their-administration-p06-05).

| Actor | Feature flags |
|---|---|
| Active platform administrator, with an MFA-verified session | Reads (`platform.flags.read`) and changes (`platform.flags.manage`), each change with a mandatory reason, an expected version and an idempotency key; rechecked inside the changing transaction |
| Customer, cashier, shop manager, retailer owner | None. No retailer role yields a platform capability |
| Moderator, verification reviewer, support agent, Support Supervisor (deferred) | None |
| Finance operator or approver | None, unless separately granted the platform administrator role |
| A platform administrator whose role is revoked or inactive, or whose session lacks MFA | None; the attempt is refused and audited |

The capability is granted through the platform role map and checked by name on the server. It is never inferred from a role name or from `platform.staff.manage`. A flag can only narrow what consent, mutes, OS permissions, subscriptions, plan entitlements, tenant isolation, financial and privacy controls, owner restrictions and release blockers already allow. It can never make available a feature that has not been separately authorized.

## Customers (phase 05)

A signed-in customer reads only their own wallet, rewards, history, notices and complaints; shows their own reward's short code; confirms a collection only for their own reward (another account gets the same answer as an unknown code, and the cashier who handed it over cannot confirm it); answers the handover report shown to them, naming that review (owner decision 52, P05-07); is the only person who can confirm receipt of their reward (D4); files, follows and escalates their own complaints; and requests account deletion when recently authenticated or after confirming with a linked sign-in method ([0005, section 9](../decisions/0005-identity-sessions-and-phone-verification.md)). That confirmation permits nothing else. Every rule is enforced by the API ([0021](../decisions/0021-returns-rewards-complaints.md)).

### Shop opening hours (decision 59)

Implemented in phase 06 checkpoint 2 (owner decision 59, D15). The retailer owner reads a shop's weekly hours (`retailer.overview.read`) and replaces them with MFA (`retailer.manage`), for shops of the owner's own retailer only; a shop of another retailer answers `shop_not_found` under the owner's retailer and `forbidden` under the other. Managers, cashiers, customers and platform staff have no access. The command rechecks the owner assignment and session inside its transaction and writes one audit event, `shop.opening_hours_replaced`.
