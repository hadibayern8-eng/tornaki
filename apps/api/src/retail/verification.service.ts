import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import { isRequirementCode, requiredCodes, verificationPolicy } from '@tornaki/domain';
import type { Clock, EvidenceStore, MalwareScanner } from '@tornaki/platform';
import type { z } from 'zod';
import type { uploadEvidenceRequest } from '@tornaki/contracts';
import { writeAudit } from '../audit.js';
import type { Principal } from '../auth/session.service.js';
import { ApiError, rateLimited } from '../errors.js';
import { LIMITS, type PostgresRateLimiter } from '../rate-limit.js';
import { decodeEvidence, evidenceKey } from './evidence.js';
import type { RetailService } from './retail.service.js';

type Trx = Transaction<Database>;

const conflict = (code: string, message: string) => new ApiError(HttpStatus.CONFLICT, code, message);
const notFound = (code: string, message: string) => new ApiError(HttpStatus.NOT_FOUND, code, message);

/**
 * Verification evidence and case submission (business flow revision R2; docs/decisions/0010).
 * Split from RetailService in the phase 02 review (finding 6): this owns private evidence
 * storage, malware scanning and the owner's submit and reopen steps; RetailService keeps the
 * retailer, brand and shop records. Every write rechecks the owner inside its transaction.
 */
export class VerificationService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly retail: RetailService,
    private readonly limiter: PostgresRateLimiter,
    private readonly store: EvidenceStore,
    private readonly scanner: MalwareScanner,
  ) {}

  /**
   * Upload one evidence file into a case: stored privately under an opaque key, quarantined,
   * then scanned. Only clean files count for submission or reach a reviewer.
   */
  async uploadEvidence(
    principal: Principal,
    retailerId: string,
    caseId: string,
    input: z.infer<typeof uploadEvidenceRequest>,
  ) {
    const decision = await this.limiter.consume(LIMITS.evidenceUpload(principal.userId));
    if (!decision.allowed) throw rateLimited(decision.retryAfterSeconds);
    const { bytes, sha256 } = decodeEvidence(input.dataBase64, input.contentType);
    // Authorize before any bytes are stored.
    const target = await this.db.transaction().execute(async (trx) => {
      const retailer = await this.retail.ownerGuard(trx, principal, retailerId, 'retailer.manage');
      return this.#openCaseForEdit(trx, retailer.id, caseId, input.requirementCode);
    });
    if (this.store.mode === 'disabled') {
      throw new ApiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'evidence_storage_unavailable',
        'Evidence storage is not configured',
      );
    }
    const key = evidenceKey(target.retailerId, target.caseId);
    await this.store.put(key, bytes, input.contentType);
    const now = this.clock.now();
    // If the recheck fails (revoked owner, signed out, case locked meanwhile), the stored bytes
    // are deleted so no unreferenced private object is left behind.
    const evidence = await this.db
      .transaction()
      .execute(async (trx) => {
        const retailer = await this.retail.ownerGuard(trx, principal, retailerId, 'retailer.manage');
        await this.#openCaseForEdit(trx, retailer.id, caseId, input.requirementCode);
        const row = await trx
          .insertInto('evidence_objects')
          .values({
            retailer_id: retailer.id,
            case_id: caseId,
            requirement_code: input.requirementCode,
            object_key: key,
            content_type: input.contentType,
            byte_size: bytes.length,
            sha256,
            scan_status: 'quarantined',
            uploaded_by: principal.userId,
            uploaded_at: now,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await writeAudit(trx, this.clock, {
          action: 'evidence.uploaded',
          actorUserId: principal.userId,
          retailerId: retailer.id,
          details: {
            caseId,
            evidenceId: row.id,
            requirementCode: input.requirementCode,
            byteSize: bytes.length,
          },
        });
        return row;
      })
      .catch(async (error: unknown) => {
        await this.store.delete(key).catch(() => undefined);
        throw error;
      });
    const scanStatus = await this.scanEvidence(evidence.id, bytes);
    return { evidenceId: evidence.id, scanStatus };
  }

  async #openCaseForEdit(trx: Trx, retailerId: string, caseId: string, requirementCode: string) {
    const found = await trx
      .selectFrom('verification_cases')
      .select(['id', 'retailer_id', 'status', 'subject_kind', 'policy'])
      .where('id', '=', caseId)
      .where('retailer_id', '=', retailerId)
      .forUpdate()
      .executeTakeFirst();
    if (!found) throw notFound('case_not_found', 'No such verification case at this retailer');
    if (found.status !== 'draft' && found.status !== 'info_requested') {
      throw conflict(
        'case_locked',
        'Evidence can be added only before submission or when more information is requested',
      );
    }
    const policy = verificationPolicy(found.policy);
    if (!policy || !isRequirementCode(policy, found.subject_kind, requirementCode)) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'requirement_unknown',
        'This document is not part of this verification',
      );
    }
    return { retailerId: found.retailer_id, caseId: found.id };
  }

  /** Scan a quarantined file. Infected files are deleted from storage; a clean file supersedes older ones. */
  async scanEvidence(evidenceId: string, bytes?: Buffer): Promise<'quarantined' | 'clean' | 'rejected'> {
    const row = await this.db
      .selectFrom('evidence_objects')
      .selectAll()
      .where('id', '=', evidenceId)
      .executeTakeFirstOrThrow();
    if (row.scan_status !== 'quarantined') return row.scan_status;
    const content = bytes ?? (await this.store.get(row.object_key));
    const verdict = await this.scanner.scan(content);
    if (verdict === 'unavailable') return 'quarantined';
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('evidence_objects')
        .set({
          scan_status: verdict === 'clean' ? 'clean' : 'rejected',
          scanned_at: now,
          deleted_at: verdict === 'clean' ? null : now,
        })
        .where('id', '=', row.id)
        .where('scan_status', '=', 'quarantined')
        .execute();
      if (verdict === 'clean') {
        await trx
          .updateTable('evidence_objects')
          .set({ superseded_at: now })
          .where('case_id', '=', row.case_id)
          .where('requirement_code', '=', row.requirement_code)
          .where('id', '<>', row.id)
          .where('superseded_at', 'is', null)
          .execute();
      }
      await writeAudit(trx, this.clock, {
        action: 'evidence.scanned',
        retailerId: row.retailer_id,
        details: { evidenceId: row.id, verdict },
      });
    });
    if (verdict !== 'clean') await this.store.delete(row.object_key);
    return verdict === 'clean' ? 'clean' : 'rejected';
  }

  /** Submit or resubmit a case once every required clean document (and shop field) is present. */
  async submit(principal: Principal, retailerId: string, caseId: string): Promise<{ status: string }> {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const retailer = await this.retail.ownerGuard(trx, principal, retailerId, 'retailer.manage');
      const found = await trx
        .selectFrom('verification_cases')
        .selectAll()
        .where('id', '=', caseId)
        .where('retailer_id', '=', retailer.id)
        .forUpdate()
        .executeTakeFirst();
      if (!found) throw notFound('case_not_found', 'No such verification case at this retailer');
      if (found.status !== 'draft' && found.status !== 'info_requested')
        throw conflict('case_locked', 'This case is not awaiting submission');
      const policy = verificationPolicy(found.policy);
      if (!policy) throw conflict('policy_unknown', 'Unknown verification policy');
      const profile = await trx
        .selectFrom('retailers')
        .select('tax_registered')
        .where('id', '=', retailer.id)
        .executeTakeFirstOrThrow();
      const brand = found.brand_id
        ? await trx
            .selectFrom('brands')
            .select('third_party_brand')
            .where('id', '=', found.brand_id)
            .executeTakeFirst()
        : undefined;
      const required = requiredCodes(policy, found.subject_kind, {
        taxRegistered: profile.tax_registered ?? false,
        thirdPartyBrand: brand?.third_party_brand ?? false,
      });
      const clean = await trx
        .selectFrom('evidence_objects')
        .select('requirement_code')
        .where('case_id', '=', found.id)
        .where('scan_status', '=', 'clean')
        .where('superseded_at', 'is', null)
        .where('deleted_at', 'is', null)
        .execute();
      const missing = required.filter((code) => !clean.some((row) => row.requirement_code === code));
      if (missing.length > 0) {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'evidence_missing',
          `Missing documents: ${missing.join(', ')}`,
        );
      }
      if (found.subject_kind === 'shop' && found.shop_id) {
        const shop = await trx
          .selectFrom('shops')
          .selectAll()
          .where('id', '=', found.shop_id)
          .forUpdate()
          .executeTakeFirstOrThrow();
        if (!shop.address_line || shop.latitude === null) {
          throw new ApiError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'shop_location_missing',
            'Add the address and map pin first',
          );
        }
        await trx
          .updateTable('shops')
          .set({
            lifecycle_status:
              shop.lifecycle_status === 'draft' ? 'pending_verification' : shop.lifecycle_status,
            profile_status:
              shop.profile_status === 'not_submitted' ? 'pending_moderation' : shop.profile_status,
          })
          .where('id', '=', shop.id)
          .execute();
      }
      const resubmission = found.status === 'info_requested';
      await trx
        .updateTable('verification_cases')
        .set((eb) => ({ status: 'pending_review', submitted_at: now, version: eb('version', '+', 1) }))
        .where('id', '=', found.id)
        .execute();
      await trx
        .insertInto('review_decisions')
        .values({
          retailer_id: retailer.id,
          case_id: found.id,
          action: resubmission ? 'resubmitted' : 'submitted',
          actor_user_id: principal.userId,
          occurred_at: now,
        })
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'verification.submitted',
        actorUserId: principal.userId,
        retailerId: retailer.id,
        details: { caseId: found.id, subject: found.subject_kind, resubmission },
      });
      return { status: 'pending_review' };
    });
  }

  /** After a rejected business or brand decision, start a new case for the same subject. */
  async reopen(principal: Principal, retailerId: string, caseId: string): Promise<{ caseId: string }> {
    return this.db.transaction().execute(async (trx) => {
      const retailer = await this.retail.ownerGuard(trx, principal, retailerId, 'retailer.manage');
      const found = await trx
        .selectFrom('verification_cases')
        .selectAll()
        .where('id', '=', caseId)
        .where('retailer_id', '=', retailer.id)
        .forUpdate()
        .executeTakeFirst();
      if (!found) throw notFound('case_not_found', 'No such verification case at this retailer');
      if (found.status !== 'rejected' || found.subject_kind === 'shop') {
        throw conflict('case_not_reopenable', 'Only a rejected business or brand case can be started again');
      }
      const next = await this.retail.openCase(
        trx,
        retailer.id,
        found.subject_kind,
        found.policy,
        principal.userId,
        {
          brandId: found.brand_id ?? undefined,
        },
      );
      return { caseId: next };
    });
  }

  /** Worker-style sweep for uploads left in quarantine (scanner was unavailable). */
  async rescanQuarantined(limit = 20): Promise<number> {
    const { rows } = await sql<{ id: string }>`
      SELECT id FROM evidence_objects WHERE scan_status = 'quarantined' ORDER BY uploaded_at LIMIT ${limit}`.execute(
      this.db,
    );
    for (const row of rows) await this.scanEvidence(row.id);
    return rows.length;
  }
}
