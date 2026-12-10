---
name: tornaki-security-review
description: Review changed Tornaki authorization, privacy and tenant isolation controls.
---

Read docs/security/security-privacy.md and docs/product/roles-permissions.md, and identify the changed role, data and shop boundary. Review server-side assignment checks, privileged operations, redaction and private-document access. Use existing synthetic tests for two retailers and a revoked cashier. Report concrete code locations, impact, remediation and verification. Keep tests scoped to local fixtures.
