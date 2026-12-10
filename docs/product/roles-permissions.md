# Roles and permissions

> **Authority.** This is the one home for role scope. It is derived from the [business flow](business-flow.md), which governs if the two differ: see **Retailer permissions and cashier invitations**, **Cashier checkout**, **Promotional sale settlement**, **Refused reward and support** and **Who can take over a retailer?**. Security controls that enforce these scopes are in [security and privacy](../security/security-privacy.md).

Tenant is the retailer. A brand is retailer-scoped, and a shop is one brand at one physical location. Staff roles are assigned per shop, and every staff request is checked against an active assignment on the server.

| Actor | Allowed scope | Verification |
|---|---|---|
| Customer | Own profile, consents, purchases, wallet, collection and disputes | Test a second user cannot read or mutate the first user’s data |
| Cashier | Issue QR, confirm assigned-shop sales and permitted pre-settlement voids | Check active assignment on every request, revoke on offboarding; no campaign publishing or finance |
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

**Open wording point.** The business flow's permissions section says the cashier role is "limited to issuing purchase and reward-collection QR codes". Its checkout sections also let the cashier select **Confirm paid**, **Void** before settlement and enter a reward short code. This matrix follows the more specific checkout rules. The owner's confirmation is tracked in the [import report](../delivery/import-report.md).
