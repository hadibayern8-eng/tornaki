import { randomUUID } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely } from 'kysely';
import type { Database } from '@tornaki/db';
import type { Clock, EvidenceStore, MalwareScanner } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import { ApiError } from '../errors.js';
import type { ProofStatus } from './outage-model.js';
import { ProofCapacity, within, type Slot } from './proof-capacity.js';

/** Provisional evidence retention (owner decisions 41, D4, and 42): 90 days after the case closes. */
export const OUTAGE_EVIDENCE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
/** A proof the scanner could not judge is tried again at most this often. */
export const SCAN_RETRY_MS = 5 * 60 * 1000;

/** How much proof work one API process does at once, and how long a request waits for it. */
export interface ProofLimits {
  /** Attempts whose external work has not ended yet, in this process and over every request. */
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

/**
 * Proofs of purchase in the private evidence store (docs/decisions/0011, 0017, section 11, 0019 and
 * 0020): an opaque key, quarantined until a clean verdict is committed, a rejected file deleted from
 * storage. One instance per process, so its capacity covers every request. While every place is held by
 * calls that do not end, no proof is processed: they stay in quarantine and requests do not wait.
 */
export class OutageProofs {
  readonly #capacity: ProofCapacity;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly store: EvidenceStore,
    private readonly scanner: MalwareScanner,
    private readonly limits: ProofLimits = PROOF_LIMITS,
  ) {
    this.#capacity = new ProofCapacity(limits.active);
  }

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
      const done = await Promise.all(batch.map(([attempt, slot]) => this.#run(attempt, slot, bytes)));
      if (!done.includes(true)) return;
    }
  }

  /**
   * Take the proofs that are due, up to the free capacity, in one statement: longest untried first,
   * skipping any another request is taking. The attempt time it writes is the attempt's identity: a
   * row accepts a new one only at least five minutes after the last, so no two attempts on a proof
   * share it, and an attempt that was replaced no longer finds its own.
   */
  async #acquire(claimIds: readonly string[]): Promise<[Attempt, Slot][]> {
    const slots = this.#capacity.takeFree();
    if (slots.length === 0) return [];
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
           LIMIT ${slots.length}
             FOR UPDATE SKIP LOCKED)
        UPDATE outage_evidence e SET scan_attempted_at = ${now}
          FROM due WHERE e.id = due.id
        RETURNING e.id, e.retailer_id, e.outage_claim_id, e.object_key, e.scan_status,
                  e.scan_attempted_at`.execute(this.db);
      return rows.map((row) => [row, slots.pop() as Slot]);
    } finally {
      // Whatever no proof needed.
      for (const slot of slots) slot.close();
    }
  }

  /** One attempt; no transaction is open during its external calls. False when it achieved nothing. */
  async #run(attempt: Attempt, slot: Slot, bytes?: Buffer): Promise<boolean> {
    try {
      if (attempt.scan_status === 'quarantined') {
        const verdict = await slot.run(this.limits.callMs, async (signal) => {
          const file = bytes ?? (await this.store.get(attempt.object_key, { signal }));
          // A file that arrives after the attempt was given up is not scanned any more.
          signal.throwIfAborted();
          return this.scanner.scan(file, { signal });
        });
        if (verdict === 'unavailable') return false;
        if (!(await this.#commit(attempt, verdict)) || verdict === 'clean') return true;
      }
      return await this.#deleteRejected(attempt, slot);
    } catch {
      // Not judged: it stays in quarantine, neither readable nor approvable, until the next attempt.
      return false;
    } finally {
      slot.close();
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
  async #deleteRejected(attempt: Attempt, slot: Slot): Promise<boolean> {
    const details = { outageClaimId: attempt.outage_claim_id };
    try {
      await slot.run(this.limits.callMs, (signal) => this.store.delete(attempt.object_key, { signal }));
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
