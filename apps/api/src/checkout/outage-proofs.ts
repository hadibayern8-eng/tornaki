import { randomUUID } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely } from 'kysely';
import type { Database } from '@tornaki/db';
import type { Clock, EvidenceStore, MalwareScanner } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import { ApiError } from '../errors.js';
import type { ProofStatus } from './outage-model.js';

/** Provisional evidence retention (owner decisions 41, D4, and 42): 90 days after the case closes. */
export const OUTAGE_EVIDENCE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
/** A proof the scanner could not judge is tried again at most this often. */
export const SCAN_RETRY_MS = 5 * 60 * 1000;

/** How much proof work one API process does at once, and how long a request waits for it. */
export interface ProofLimits {
  /** Attempts in progress in this process, over every request. */
  active: number;
  /** One external step (reading and scanning a file, or deleting it) is given up after this. */
  callMs: number;
  /** A request waits at most this for its proofs; the work goes on without it. */
  waitMs: number;
}
export const PROOF_LIMITS: ProofLimits = { active: 5, callMs: 30_000, waitMs: 2_000 };

/** One attempt on one proof. `scan_attempted_at` identifies it: see `#acquire`. */
interface Attempt {
  id: string;
  retailer_id: string;
  outage_claim_id: string;
  object_key: string;
  scan_status: ProofStatus;
  scan_attempted_at: Date;
}

/** The work's result, or an error once `ms` have passed. The work itself cannot be cancelled. */
async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Proofs of purchase in the private evidence store (docs/decisions/0011, 0017, section 11, and 0019):
 * an opaque key, quarantined until a clean verdict is committed, a rejected file deleted from storage.
 * One instance per process, so its limit on work in progress covers every request.
 */
export class OutageProofs {
  #active = 0;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly store: EvidenceStore,
    private readonly scanner: MalwareScanner,
    private readonly limits: ProofLimits = PROOF_LIMITS,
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
   * Scan the quarantined proofs of these claims and delete the rejected files still in storage, each
   * at most once per five minutes. Waits a bounded time; whatever is slower finishes in the background
   * and is seen by the next read. The caller reads the committed status afterwards. `bytes` is the
   * file itself, for a single claim that was just submitted.
   */
  async process(claimIds: readonly string[], bytes?: Buffer): Promise<void> {
    if (claimIds.length === 0) return;
    // The race keeps handling the work after it gave up waiting, so nothing is left unhandled.
    await within(this.limits.waitMs, this.#drain(claimIds, bytes)).catch(() => undefined);
  }

  /** Batch after batch, until nothing is due or a whole batch failed: the service is down then. */
  async #drain(claimIds: readonly string[], bytes?: Buffer): Promise<void> {
    for (;;) {
      const batch = await this.#acquire(claimIds);
      if (batch.length === 0) return;
      const done = await Promise.all(batch.map((attempt) => this.#run(attempt, bytes)));
      if (!done.includes(true)) return;
    }
  }

  /**
   * Take the proofs that are due, up to the free capacity, in one statement: longest untried first,
   * skipping any another request is taking. The attempt time it writes is the attempt's identity: a
   * row accepts a new one only at least five minutes after the last, so no two attempts on a proof
   * share it, and an attempt that was replaced no longer finds its own.
   */
  async #acquire(claimIds: readonly string[]): Promise<Attempt[]> {
    const free = this.limits.active - this.#active;
    if (free <= 0) return [];
    this.#active += free;
    let taken = 0;
    try {
      const now = this.clock.now();
      const due = new Date(now.getTime() - SCAN_RETRY_MS);
      const { rows } = await sql<Attempt>`
        WITH due AS MATERIALIZED (
          SELECT id FROM outage_evidence
           WHERE outage_claim_id = ANY (${[...claimIds]}::uuid[])
             AND (scan_status = 'quarantined' OR (scan_status = 'rejected' AND deleted_at IS NULL))
             AND (scan_attempted_at IS NULL OR scan_attempted_at <= ${due})
           ORDER BY scan_attempted_at NULLS FIRST, uploaded_at, id
           LIMIT ${free}
             FOR UPDATE SKIP LOCKED)
        UPDATE outage_evidence e SET scan_attempted_at = ${now}
          FROM due WHERE e.id = due.id
        RETURNING e.id, e.retailer_id, e.outage_claim_id, e.object_key, e.scan_status,
                  e.scan_attempted_at`.execute(this.db);
      taken = rows.length;
      return rows;
    } finally {
      this.#active -= free - taken;
    }
  }

  /** One attempt; no transaction is open during its external calls. False when it achieved nothing. */
  async #run(attempt: Attempt, bytes?: Buffer): Promise<boolean> {
    try {
      if (attempt.scan_status === 'quarantined') {
        const scanned = async () => this.scanner.scan(bytes ?? (await this.store.get(attempt.object_key)));
        const verdict = await within(this.limits.callMs, scanned());
        if (verdict === 'unavailable') return false;
        if (!(await this.#commit(attempt, verdict)) || verdict === 'clean') return true;
      }
      return await this.#deleteRejected(attempt);
    } catch {
      // Not judged: it stays in quarantine, neither readable nor approvable, until the next attempt.
      return false;
    } finally {
      this.#active -= 1;
    }
  }

  /** Commit a verdict only while this attempt still owns the proof; false when it was replaced. */
  async #commit(attempt: Attempt, verdict: 'clean' | 'infected'): Promise<boolean> {
    return this.db.transaction().execute(async (trx) => {
      const committed = await trx
        .updateTable('outage_evidence')
        .set({ scan_status: verdict === 'clean' ? 'clean' : 'rejected', scanned_at: this.clock.now() })
        .where('id', '=', attempt.id)
        .where('scan_status', '=', 'quarantined')
        .where('scan_attempted_at', '=', attempt.scan_attempted_at)
        .returning('id')
        .executeTakeFirst();
      if (!committed) return false;
      await writeAudit(trx, this.clock, {
        action: 'outage_evidence.scanned',
        retailerId: attempt.retailer_id,
        details: { outageClaimId: attempt.outage_claim_id, verdict },
      });
      return true;
    });
  }

  /**
   * Delete a file whose rejection is committed. That verdict is final, so this can never touch an
   * accepted proof. `deleted_at` is recorded only once storage confirmed; a failure is audited and
   * tried again at a later read.
   */
  async #deleteRejected(attempt: Attempt): Promise<boolean> {
    const details = { outageClaimId: attempt.outage_claim_id };
    try {
      await within(this.limits.callMs, this.store.delete(attempt.object_key));
    } catch {
      await writeAudit(this.db, this.clock, {
        action: 'outage_evidence.deletion_failed',
        retailerId: attempt.retailer_id,
        details,
      });
      return false;
    }
    await this.db.transaction().execute(async (trx) => {
      const recorded = await trx
        .updateTable('outage_evidence')
        .set({ deleted_at: this.clock.now() })
        .where('id', '=', attempt.id)
        .where('scan_status', '=', 'rejected')
        .where('deleted_at', 'is', null)
        .returning('id')
        .executeTakeFirst();
      if (recorded)
        await writeAudit(trx, this.clock, {
          action: 'outage_evidence.deleted',
          retailerId: attempt.retailer_id,
          details,
        });
    });
    return true;
  }
}
