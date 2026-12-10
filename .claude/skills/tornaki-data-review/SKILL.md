---
name: tornaki-data-review
description: Review PostgreSQL migrations and NestJS API changes for Tornaki.
---

Read docs/architecture/data-api.md and docs/architecture/coding.md. Trace the changed endpoint from authorization through SQL and outbox. Check composite tenant relationships, idempotency keys, money precision and concurrency constraints. Apply the migration to an empty and a populated local database with synthetic legacy records. Verify old-reader compatibility, backfill repeatability and preservation of balances. Report actual commands and any untested migration path.
