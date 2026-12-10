# Product baseline provenance

This file records which business-flow revision Tornaki builds against and how to replace it.

| Field | Value |
|---|---|
| Authoritative document | [business-flow.md](business-flow.md) |
| Original filename | `Loyalty_Business_Flow_2026-12-10 (4).md` (in `product/` of `Loyalty_Claude_Code_Implementation_Pack.zip`) |
| Owner's reference | `Loyalty_business_flow_2026-12-10(4).md`: same date and revision number; no other revision was supplied |
| Edition date | December 10, 2026, revision (4) |
| SHA-256 of the original bytes | `6a5562ec2ee4bd8e44c481a71643b9a15ed33f256c2fdcecbb6eed78678ecf36` (checked on import and matches the pack's record) |
| Imported | December 10, 2026; only the title and import note were added |

The dated (4) edition includes explicit POS **Confirm paid**, outage receipt recovery, stage-specific regional recovery and low-volume operating coverage. Its historical appendix preserves alternatives.

## Approved revisions

The imported original keeps its provenance and hash above. Owner-approved changes to business rules are recorded here, separately from the original. The wording before each revision is in Git history.

| Revision | Date and approver | Section changed | Change |
|---|---|---|---|
| R1 | December 10, 2026, project owner | **Retailer permissions and cashier invitations** | The cashier role sentence now lists the approved cashier actions, within active retailer and shop assignments enforced server-side: issue authorized purchase and reward-collection QR codes; confirm payment within the authorized shop and checkout workflow; void the cashier's own unsettled sales where permitted; verify reward short codes within the authorized scope. No managerial, financial or campaign permissions. Same-shop manager permissions and the detailed checkout rules are unchanged. This resolves conflict C4 in the [import report](../delivery/import-report.md#conflicts-and-resolutions). |

Owner decisions of the same date that did not change the business flow: the color palette in [colors.md](../ux/colors.md) is approved without value changes (C3), and launch languages are English and Arabic with full right-to-left support, with French deferred (C2). The business flow already named English and Arabic.

## Which parts govern

The sections from the top through **Verification before paid launch** govern business behavior. Everything under **Earlier business-flow wording and review record** is historical, including the Lightsail comparison it contains. Items the active text labels *recommended*, *provisional*, *candidate* or *pilot* keep that status. They do not become launch commitments by being implemented.

## Revising the baseline

When the owner approves a change to a business rule:

1. Edit [business-flow.md](business-flow.md) in place in the same change that relies on it. Git history holds the earlier wording. Do not add files named FINAL, v2, latest or similar.
2. Update the table above with the date and a one-line summary of the change in the commit message.
3. Review the derived contracts, tests and phase acceptance criteria that depend on the changed rule (see [docs/README.md](../README.md)) and update them in the same change.

Record engineering decisions separately from changes to product rules, in [docs/decisions/](../decisions/README.md).
