---
name: tornaki-checkout-qa
description: Validate Tornaki cashier QR settlement, inventory and loyalty credit under retries.
---

Read docs/product/checkout-rules.md and docs/testing/test-strategy.md. Exercise a synthetic last-slot offer from two clients and a lost acknowledgement after Confirm paid. Verify POS receipt, sale state, usable ledger credit and inventory together. Exercise void before settlement, manager return after settlement and a duplicate outage receipt. Compare customer and cashier output to committed state. Report observed results per scenario, distinguishing local simulations from device tests.
