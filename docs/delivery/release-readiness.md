# Paid-pilot readiness

> **Authority.** This is an implementation contract derived from the [business flow](../product/business-flow.md). Where the two differ, the business flow governs business behavior.

| Owner | Evidence to attach | Decision |
|---|---|---|
| Product and merchant pilot lead | Two-shop cashier rehearsal, settlement/void, receipt fallback, POS parking support and training | Enable parking per compatible shop |
| Engineering and QA | Migration rehearsal, supported app versions, tests from [the test strategy](../testing/test-strategy.md), load and real-device results | Confirm stage capacity and rollback |
| Security/operations | Tenant tests, access revocation, encrypted storage and TLS, restore timing, a received page and incident contact. A real `VERIFICATION_CODE_KEYS` value per stage in the secrets manager, and one rehearsed key rotation ([0005](../decisions/0005-identity-sessions-and-phone-verification.md), section 7) | Record residual risks and stage-specific availability |
| Finance | Provider sandbox then authorized live evidence, FX/fees, invoices, tax and rejected-shop refunds. Since phase 02 also: a NetCommerce adapter against the `PaymentGateway` port, the Lebanese tax rate from local advice (`markets.tax_confirmed`), a holiday calendar for the two-business-day target, finance review of the compensation and rejected-shop refund arithmetic as implemented (rules approved as revisions R6 and R7; [billing](../product/billing.md#compensation-revision-r6)), including the proportional funding split raised in the handover, an Odoo (or accountant tool) adapter, and the first real platform administrator bootstrap | Enable automatic renewals (`AUTO_RENEWAL`) only in qualified markets |
| Verification/support | Reviewer checklist, moderation coverage, complaint and refusal handover rehearsal. Since phase 02 also: legal validation of the Lebanese document list and of collecting representative IDs, the S3 evidence adapter, a malware scanner, and the evidence retention sweep ([0011](../decisions/0011-verification-evidence-storage.md)) | Enable public discovery and merchant activation |
| Privacy/product | Consent and export/deletion tests, required policies/representation and eligible storefronts | Enable each market only after local readiness |
| Founder | Actual regional quotes, projected receipts, people and operational assumptions | Approve paid pilot and monitor real costs |

Separate foreground discovery and opted-in campaigns from beta geofencing, wheel and passports. Enable pilots per market/tenant only after validation. Record the first pilot’s verification minutes, return visits, claim completion, failed checkouts, app-install conversion, paid renewal, CAC if available and support workload. Set a review date to compare actuals to the staged cost model.
