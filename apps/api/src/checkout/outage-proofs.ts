import { randomUUID } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import type { Kysely } from 'kysely';
import type { Database } from '@tornaki/db';
import type { Clock, EvidenceStore, MalwareScanner } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import { ApiError } from '../errors.js';
import type { ProofStatus } from './outage-model.js';

/** Provisional evidence retention (owner decisions 41, D4, and 42): 90 days after the case closes. */
export const OUTAGE_EVIDENCE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
/** A proof the scanner could not judge is tried again at most this often. */
export const SCAN_RETRY_MS = 5 * 60 * 1000;

/**
 * Proofs of purchase in the private evidence store (docs/decisions/0011 and 0017, section 11): an
 * opaque key, quarantined until scanned, a rejected file deleted from storage.
 */
export class OutageProofs {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly store: EvidenceStore,
    private readonly scanner: MalwareScanner,
  ) {}

  /** Store a new proof under a fresh opaque key, before the transaction that records it. */
  async put(retailerId: string, bytes: Buffer, contentType: string): Promise<string> {
    if (this.store.mode === 'disabled') {
      throw new ApiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'evidence_storage_unavailable',
        'Evidence storage is not configured',
      );
    }
    const objectKey = `outage/${retailerId}/${randomUUID()}`;
    await this.store.put(objectKey, bytes, contentType);
    return objectKey;
  }

  read(objectKey: string): Promise<Buffer> {
    return this.store.get(objectKey);
  }

  /** Drop a stored copy no claim refers to. */
  async discard(objectKey: string): Promise<void> {
    await this.store.delete(objectKey).catch(() => undefined);
  }

  /**
   * Scan a quarantined proof. The attempt is claimed on the row first, so concurrent readers scan a
   * file once, and a file the scanner could not judge is not handed over again for five minutes.
   * A failed attempt leaves the proof in quarantine, where it can be neither read nor approved.
   */
  async scan(claimId: string, bytes?: Buffer): Promise<ProofStatus | null> {
    const now = this.clock.now();
    const row = await this.db
      .updateTable('outage_evidence')
      .set({ scan_attempted_at: now })
      .where('outage_claim_id', '=', claimId)
      .where('scan_status', '=', 'quarantined')
      .where((eb) =>
        eb.or([
          eb('scan_attempted_at', 'is', null),
          eb('scan_attempted_at', '<=', new Date(now.getTime() - SCAN_RETRY_MS)),
        ]),
      )
      .returning(['id', 'retailer_id', 'object_key'])
      .executeTakeFirst();
    if (!row) {
      const current = await this.db
        .selectFrom('outage_evidence')
        .select('scan_status')
        .where('outage_claim_id', '=', claimId)
        .executeTakeFirst();
      return current?.scan_status ?? null;
    }
    let verdict: Awaited<ReturnType<MalwareScanner['scan']>>;
    try {
      verdict = await this.scanner.scan(bytes ?? (await this.store.get(row.object_key)));
    } catch {
      return 'quarantined';
    }
    if (verdict === 'unavailable') return 'quarantined';
    const status: ProofStatus = verdict === 'clean' ? 'clean' : 'rejected';
    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('outage_evidence')
        .set({ scan_status: status, scanned_at: now, deleted_at: status === 'clean' ? null : now })
        .where('id', '=', row.id)
        .where('scan_status', '=', 'quarantined')
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'outage_evidence.scanned',
        retailerId: row.retailer_id,
        details: { outageClaimId: claimId, verdict },
      });
    });
    if (status === 'rejected') await this.store.delete(row.object_key);
    return status;
  }
}
