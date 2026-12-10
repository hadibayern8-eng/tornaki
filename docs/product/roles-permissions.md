# Roles and permissions

> **Authority.** This is the one home for role scope. It is derived from the [business flow](business-flow.md), which governs if the two differ: see **Retailer permissions and cashier invitations**, **Cashier checkout**, **Promotional sale settlement**, **Refused reward and support** and **Who can take over a retailer?**. Security controls that enforce these scopes are in [security and privacy](../security/security-privacy.md).

Tenant is the retailer. A brand is retailer-scoped, and a shop is one brand at one physical location. Staff roles are assigned per shop, and every staff request is checked against an active assignment on the server.

| Actor | Allowed scope | Verification |
|---|---|---|
| Customer | Own profile, consents, purchases, wallet, collection and disputes | Test a second user cannot read or mutate the first user’s data |
| Cashier | At an actively assigned shop only: issue authorized purchase and reward-collection QR codes; confirm payment within the authorized shop and checkout workflow; void their own unsettled sales where the checkout rules permit; verify reward short codes | Check active retailer and shop assignment on every request, revoke on offboarding; no managerial, financial or campaign permissions |
| Shop manager | Assigned-shop invitations, drafts, returns/corrections, outage reviews, first dispute response | Require receipt/reason; deny unrelated branches |
| Retailer owner | Retailer-wide subscriptions, publishing and invitations | Require MFA for privileged actions; audit ownership transfer and recovery |
| Platform reviewer/support | Assigned cases and minimum required evidence or complaints | Separate moderation, document review and dispute actions; log evidence access |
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
| Invite cashiers | No | Own shop (phase 02) | Any shop (phase 02) |
| Prepare program drafts, record returns and corrections, review outage claims, first dispute response | No | Yes | No |
| View the shop's staff assignments | No | Own shop | Yes |
| View all retailer assignments, revoke an assignment | No | No | Yes, with MFA |
| Publish programs, change the subscription | No | No | Yes, with MFA (phases 02 and 03) |

The business flow does not say whether a shop manager may revoke a cashier's assignment. Until the owner decides, only the retailer owner can revoke (deny by default). The question is in the [handover](../delivery/handover.md#outstanding-decisions-for-the-owner). The business flow is also silent on whether the owner may act as a cashier without a shop role, so the owner gets no cashier capability by default.
