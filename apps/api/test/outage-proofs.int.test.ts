import { performance } from 'node:perf_hooks';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROOF_LIMITS } from '../src/checkout/outage-proofs.js';
import { waitFor } from '../../../tests/support/integration.js';
import {
  A,
  CEDAR1,
  CUSTOMER_1,
  MANAGER_A,
  code,
  createOutageHarness,
  key,
  outcome,
} from './support/outage-harness.js';

/**
 * Scanning outage proofs on real PostgreSQL and a real evidence folder (owner decision 43, P04-08 and
 * P04-09; docs/decisions/0019): only the attempt that owns a proof decides it or deletes its file, and
 * a slow, failing or absent scanner never makes the manager's queue unusable. Synthetic data only.
 */
const t = createOutageHarness();
const { h, db, pool, c, reset, paidRetailerA, published, sessionFor, outage, submit, approve, otherProcess } =
  t;
const RETRY = 5 * 60_000;
type Verdict = 'clean' | 'infected' | 'unavailable';

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

const manager = () => sessionFor(MANAGER_A);
const evidence = (claimId: string) =>
  db
    .selectFrom('outage_evidence')
    .selectAll()
    .where('outage_claim_id', '=', claimId)
    .executeTakeFirstOrThrow();
const audits = async (action = 'outage_evidence.scanned') =>
  (
    await db.selectFrom('audit_events').select('details').where('action', '=', action).orderBy('id').execute()
  ).map((event) => (event.details as { verdict?: string }).verdict ?? action);
const stored = (objectKey: string) =>
  c.store.get(objectKey).then(
    () => true,
    () => false,
  );

/** A scanner whose answers the test gives, one call at a time. */
function heldScanner() {
  const calls: { answer: (verdict: Verdict) => void; fail: () => void }[] = [];
  const spy = vi.spyOn(c.scanner, 'scan').mockImplementation(
    () =>
      new Promise<never>((resolve, reject) => {
        calls.push({
          answer: (verdict) => resolve(verdict as never),
          fail: () => reject(new Error('interrupted')),
        });
      }),
  );
  const called = (count: number) =>
    waitFor(async () => (calls.length >= count ? true : undefined), {
      what: `${count} scans`,
      intervalMs: 5,
    });
  return { calls, called, spy };
}

/** A claim whose proof has not been judged: the scanner was unavailable at submission. */
async function quarantined() {
  await published();
  await outage();
  const spy = vi.spyOn(c.scanner, 'scan').mockResolvedValue('unavailable' as never);
  const claimId = await submit(CUSTOMER_1, 'P-1', '1');
  spy.mockRestore();
  h.clock.advance(RETRY);
  return claimId;
}
/** Requests return at once; the attempts themselves may take as long as the test likes. */
const PATIENT = { ...PROOF_LIMITS, callMs: 60_000, waitMs: 20 };

describe('P04-08: only the attempt that owns a proof decides it', () => {
  it.each([
    { newer: 'clean', older: 'infected' },
    { newer: 'infected', older: 'clean' },
  ] as const)('newer $newer, then older $older: the newer verdict stands', async ({ newer, older }) => {
    const claimId = await quarantined();
    const scanner = heldScanner();
    const [one, two] = [otherProcess(PATIENT), otherProcess(PATIENT)];
    await one.proofs.process([claimId]);
    await scanner.called(1);
    h.clock.advance(RETRY);
    await two.proofs.process([claimId]);
    await scanner.called(2);
    scanner.calls[1]?.answer(newer);
    const status = newer === 'clean' ? 'clean' : 'rejected';
    await waitFor(async () => ((await evidence(claimId)).scan_status === status ? true : undefined), {
      what: 'the newer verdict',
    });
    if (newer === 'infected')
      await waitFor(async () => ((await evidence(claimId)).deleted_at ? true : undefined), {
        what: 'deletion',
      });
    const committed = await evidence(claimId);
    const deleted = vi.spyOn(c.store, 'delete');
    const stale = one.proofs.process([claimId]);
    scanner.calls[0]?.answer(older);
    await stale;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await evidence(claimId)).toEqual(committed);
    expect(await audits()).toEqual([newer]);
    expect(deleted).not.toHaveBeenCalled();
    expect(await stored(committed.object_key)).toBe(newer === 'clean');
    scanner.spy.mockRestore();
    const page = await c.review.queue(await manager(), CEDAR1, 'pending', { limit: 20 });
    expect(page.claims[0]).toMatchObject({ evidenceStatus: status });
    expect(await outcome(c.review.evidence(await manager(), CEDAR1, claimId))).toBe(
      newer === 'clean' ? 'ok' : 'evidence_unavailable',
    );
  });

  it('an older verdict that arrives while the newer attempt runs commits, audits and deletes nothing', async () => {
    const claimId = await quarantined();
    const scanner = heldScanner();
    const [one, two] = [otherProcess(PATIENT), otherProcess(PATIENT)];
    await one.proofs.process([claimId]);
    await scanner.called(1);
    h.clock.advance(RETRY);
    await two.proofs.process([claimId]);
    await scanner.called(2);
    scanner.calls[0]?.answer('infected');
    await new Promise((resolve) => setTimeout(resolve, 200));
    const during = await evidence(claimId);
    expect([during.scan_status, during.deleted_at, await audits()]).toEqual(['quarantined', null, []]);
    expect(await outcome(approve(claimId, []))).toBe('evidence_not_clean');
    scanner.calls[1]?.answer('clean');
    await waitFor(async () => ((await evidence(claimId)).scan_status === 'clean' ? true : undefined), {
      what: 'the newer verdict',
    });
    expect([await stored(during.object_key), await audits()]).toEqual([true, ['clean']]);
  });

  it('two simultaneous attempts scan the file once', async () => {
    const claimId = await quarantined();
    const spy = vi.spyOn(c.scanner, 'scan');
    const processes = [1, 2, 3, 4].map(() => otherProcess(PROOF_LIMITS).proofs.process([claimId]));
    await Promise.all(processes);
    expect(spy).toHaveBeenCalledTimes(1);
    expect([(await evidence(claimId)).scan_status, await audits()]).toEqual(['clean', ['clean']]);
  });

  it('an unavailable, interrupted, hanging or unreadable scan stays in quarantine and is retried after five minutes', async () => {
    const claimId = await quarantined();
    const { proofs } = otherProcess({ active: 5, callMs: 100, waitMs: 1_000 });
    const spy = vi.spyOn(c.scanner, 'scan');
    let late: (verdict: Verdict) => void = () => undefined;
    const failures = [
      () => spy.mockResolvedValueOnce('unavailable' as never),
      () => spy.mockRejectedValueOnce(new Error('interrupted')),
      () => spy.mockImplementationOnce(() => new Promise((resolve) => (late = resolve as typeof late))),
      () => vi.spyOn(c.store, 'get').mockRejectedValueOnce(new Error('storage offline')),
    ];
    for (const fail of failures) {
      fail();
      await proofs.process([claimId]);
      const calls = spy.mock.calls.length;
      await proofs.process([claimId]);
      expect(spy.mock.calls.length).toBe(calls);
      expect((await evidence(claimId)).scan_status).toBe('quarantined');
      expect(await outcome(c.review.evidence(await manager(), CEDAR1, claimId))).toBe('evidence_unavailable');
      h.clock.advance(RETRY);
    }
    // The scan that was given up answers after all: nobody is waiting for it any more.
    late('infected');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect([(await evidence(claimId)).scan_status, await audits()]).toEqual(['quarantined', []]);
    await proofs.process([claimId]);
    expect([(await evidence(claimId)).scan_status, await audits()]).toEqual(['clean', ['clean']]);
  });

  it('a rejected file storage would not delete is audited, stays unavailable, and is deleted at a later read', async () => {
    const claimId = await quarantined();
    vi.spyOn(c.scanner, 'scan').mockResolvedValue('infected' as never);
    const remove = vi.spyOn(c.store, 'delete').mockRejectedValueOnce(new Error('storage offline'));
    const read = async (view: 'pending' | 'history') =>
      (await c.review.queue(await manager(), CEDAR1, view, { limit: 20 })).claims[0]?.evidenceStatus;
    expect(await read('pending')).toBe('rejected');
    const kept = await evidence(claimId);
    expect([kept.deleted_at, await stored(kept.object_key)]).toEqual([null, true]);
    expect(await outcome(c.review.evidence(await manager(), CEDAR1, claimId))).toBe('evidence_unavailable');
    expect(await code(approve(claimId, []))).toBe('evidence_not_clean');
    expect(await read('pending')).toBe('rejected');
    expect(remove).toHaveBeenCalledTimes(1);
    // The claim is decided meanwhile: its file is still cleaned up, from the history.
    await c.review.decide(await manager(), CEDAR1, claimId, key(), {
      expectedVersion: 1,
      decision: 'reject',
      reason: 'No valid proof',
    });
    h.clock.advance(RETRY);
    expect(await read('history')).toBe('rejected');
    const gone = await evidence(claimId);
    expect([gone.deleted_at, await stored(gone.object_key)]).toEqual([h.clock.now(), false]);
    expect(await audits()).toEqual(['infected']);
    expect(await audits('outage_evidence.deletion_failed')).toHaveLength(1);
    expect(await audits('outage_evidence.deleted')).toHaveLength(1);
  });
});

describe('P04-09: the review queue while the scanner is degraded', () => {
  /** Pending claims with a stored, unscanned proof each, oldest first. */
  async function seedQuarantined(count: number) {
    await published();
    await outage();
    const { rows } = await pool.query<{ id: string; object_key: string }>(
      `WITH claims AS (
         INSERT INTO outage_claims (retailer_id, shop_id, customer_id, outage_id, submit_key, purchased_at, business_date,
                                    receipt_reference, status, submitted_at)
         SELECT $1, $2, $3, (SELECT id FROM service_outages LIMIT 1), 'seed-claim-' || i, $4::timestamptz, '2027-06-01',
                'S-' || i, 'pending', $4::timestamptz + (i / 4 || ' seconds')::interval
         FROM generate_series(1, $5::int) AS i RETURNING id, submitted_at)
       INSERT INTO outage_evidence (retailer_id, outage_claim_id, object_key, content_type, byte_size, sha256, scan_status,
                                    uploaded_by, uploaded_at)
       SELECT $1, id, 'outage/seed/' || id, 'image/png', 4, repeat('a', 64), 'quarantined', $3, submitted_at
       FROM claims RETURNING outage_claim_id AS id, object_key`,
      [A.id, CEDAR1, CUSTOMER_1, h.clock.now(), count],
    );
    await Promise.all(rows.map((row) => c.store.put(row.object_key, Buffer.from('file'))));
    return rows;
  }
  const read = async (limit: number, review = c.review, cursor?: string) =>
    review.queue(await manager(), CEDAR1, 'pending', { limit, ...(cursor ? { cursor } : {}) });
  const measured = async (limit: number) => {
    const principal = await manager();
    const queries = vi.spyOn(pool, 'connect');
    const started = performance.now();
    const page = await c.review.queue(principal, CEDAR1, 'pending', { limit });
    const result = { page, queries: queries.mock.calls.length, ms: performance.now() - started };
    queries.mockRestore();
    return result;
  };

  it('scanner unavailable: pages of 1, 20 and 50 cost the same queries, scans are bounded, and none repeats within five minutes', async () => {
    await seedQuarantined(50);
    const scanner = vi.spyOn(c.scanner, 'scan').mockResolvedValue('unavailable' as never);
    const cost: Record<number, { queries: number; scans: number }> = {};
    for (const limit of [1, 20, 50]) {
      h.clock.advance(RETRY);
      scanner.mockClear();
      const { page, queries, ms } = await measured(limit);
      expect(page.claims).toHaveLength(limit);
      expect(page.claims.every((claim) => claim.evidenceStatus === 'quarantined')).toBe(true);
      cost[limit] = { queries, scans: scanner.mock.calls.length };
      console.info(
        `unavailable, page of ${limit}: ${queries} queries, ${cost[limit].scans} scans, ${ms.toFixed(0)} ms`,
      );
    }
    expect(cost).toEqual({
      1: { queries: cost[1]?.queries, scans: 1 },
      20: { queries: cost[1]?.queries, scans: PROOF_LIMITS.active },
      50: { queries: cost[1]?.queries, scans: PROOF_LIMITS.active },
    });
    // Reading on tries the others, five at a time, and then stops until the interval has passed.
    h.clock.advance(RETRY);
    scanner.mockClear();
    for (let index = 0; index < 13; index += 1) await read(50);
    expect(scanner).toHaveBeenCalledTimes(50);
  });

  it('scanner hanging: the page waits a fixed time, concurrent managers and repeated reads add no scan, paging stays complete', async () => {
    const seeded = await seedQuarantined(50);
    const scanner = heldScanner();
    const { review } = otherProcess({ active: 5, callMs: 60_000, waitMs: 300 });
    const started = performance.now();
    const pages = await Promise.all([1, 2, 3, 4, 5].map(() => read(50, review)));
    const ms = performance.now() - started;
    console.info(`hanging, five managers at once: ${ms.toFixed(0)} ms, ${scanner.calls.length} scans`);
    expect(ms).toBeLessThan(5_000);
    for (const page of pages) expect(page.claims).toHaveLength(50);
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await read(20, review, cursor);
      seen.push(...page.claims.map((claim) => claim.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toHaveLength(50);
    expect(new Set(seen)).toEqual(new Set(seeded.map((row) => row.id)));
    expect(scanner.calls).toHaveLength(5);
    // Interrupted at last: the slots are free again and the next read goes on with other proofs.
    for (const call of scanner.calls) call.fail();
    await waitFor(
      async () => {
        await read(50, review);
        return scanner.calls.length === 10 ? true : undefined;
      },
      { what: 'the next five scans', intervalMs: 50 },
    );
  });

  it('scanner back: one read clears the page, five scans at a time', async () => {
    await seedQuarantined(50);
    let [active, peak] = [0, 0];
    const scanner = vi.spyOn(c.scanner, 'scan').mockImplementation(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active -= 1;
      return 'clean';
    });
    const { review } = otherProcess({ ...PROOF_LIMITS, waitMs: 30_000 });
    const page = await read(50, review);
    expect(page.claims.every((claim) => claim.evidenceStatus === 'clean')).toBe(true);
    expect([scanner.mock.calls.length, peak]).toEqual([50, PROOF_LIMITS.active]);
    // A clean page costs the same whatever its size, and no more scans.
    const [small, large] = [await measured(1), await measured(50)];
    console.info(`clean: page of 1 ${small.queries} queries, page of 50 ${large.queries} queries`);
    expect(large.queries).toBe(small.queries);
    expect(scanner).toHaveBeenCalledTimes(50);
  });

  it('one unreadable proof does not stop the others; clean, rejected and quarantined claims share a page', async () => {
    const seeded = await seedQuarantined(12);
    const [broken, infected] = [seeded[0], seeded[1]] as [(typeof seeded)[0], (typeof seeded)[0]];
    const get = c.store.get.bind(c.store);
    vi.spyOn(c.store, 'get').mockImplementation((objectKey) =>
      objectKey === broken.object_key ? Promise.reject(new Error('unreadable')) : get(objectKey),
    );
    await c.store.put(infected.object_key, Buffer.from('infected'));
    vi.spyOn(c.scanner, 'scan').mockImplementation(
      async (bytes) => (bytes.toString() === 'infected' ? 'infected' : 'clean') as never,
    );
    const { review } = otherProcess({ ...PROOF_LIMITS, waitMs: 30_000 });
    const page = await read(50, review);
    const statuses = new Map(page.claims.map((claim) => [claim.id, claim.evidenceStatus]));
    expect([statuses.get(broken.id), statuses.get(infected.id)]).toEqual(['quarantined', 'rejected']);
    expect([...statuses.values()].filter((status) => status === 'clean')).toHaveLength(10);
    expect(await outcome(c.review.evidence(await manager(), CEDAR1, broken.id))).toBe('evidence_unavailable');
    expect(await outcome(approve(broken.id, []))).toBe('evidence_not_clean');
  });
});
