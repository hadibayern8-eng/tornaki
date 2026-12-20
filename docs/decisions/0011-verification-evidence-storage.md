# 0011 · Verification evidence storage and uploads

- **Status:** Accepted
- **Date:** December 11, 2026
- **Decider:** Technical lead (implementation phase 02), within the owner's phase 02 authorization
- **Context:** Business verification (revision R2) collects commercial registrations, authority documents, representatives' IDs and shop documents. The business flow requires private S3 storage with short-lived access, type and size restrictions, quarantine of unreviewed uploads, no sensitive documents in logs, and raw-evidence deletion 90 days after case closure (proposed default).

## Decision

1. **Port `EvidenceStore`** (`packages/platform/src/evidence-store.ts`): put, get and delete by opaque server-generated keys (`evidence/<retailer>/<case>/<uuid>`). No filename, name or document number is stored anywhere. The local adapter writes to a folder and is refused outside local and test. The production adapter (private bucket, SSE-KMS, presigned GET of at most five minutes issued only after the same API authorization) is built with the AWS work in phase 07. Until then `EVIDENCE_STORE_MODE=disabled` refuses uploads.
2. **Upload transport:** JSON with base64 content, at most 5 MB decoded. Only the evidence route accepts bodies above 100 KB (an 8 MB parser limit). This keeps the API's JSON-only CSRF defence intact.
3. **Validation:** the declared type must match the file's own signature (PDF, JPEG, PNG only). Empty, oversized, unknown and mismatched files are refused before anything is stored. The owner's assignment and session are rechecked before and after storing. If the second check fails, the stored object is deleted.
4. **Quarantine and scanning:** a new file is `quarantined` and invisible to reviewers until a `MalwareScanner` reports it clean. Infected files are deleted and marked rejected. The local fake flags the EICAR test string. If no scanner is configured, files stay quarantined.
5. **Access:** only the assigned reviewer, during review, and only clean files, with each access audited ([0009](0009-platform-staff-and-privileged-access.md)). Retailers do not download evidence back.

**Phase 04 (owner decision 41, D4).** Outage proof of purchase reuses this store, its type and size checks and its scanner, in a separate table readable only by the shop's manager ([0017](0017-checkout-transactions.md), section 11).

## Alternatives considered

- **Multipart uploads.** They need a second body parser and a CSRF exception for form posts.
- **Presigned direct uploads to S3.** This is the target for production volume. It needs the bucket, and a scan-on-arrival trigger, which phase 07 provides.
- **Storing documents in PostgreSQL.** Backups and retention would mix evidence with operational data, against the separate retention the business flow asks for.

## Evidence

`apps/api/test/retail.int.test.ts` (type mismatch, oversize, infected file, assigned-reviewer-only access, cross-case refusal, audit without content). Results: [status](../delivery/status.md#phase-02-evidence).

## Consequences

Still pending:
- Choosing a real scanner.
- The S3 adapter.
- The 90-day post-closure deletion sweep and its legal confirmation.
- The privacy and legal review of collecting representative IDs.

The sweep waits for the legal confirmation so that nothing is deleted under an unconfirmed schedule.
