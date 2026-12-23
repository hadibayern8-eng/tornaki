import { copyFile, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { migrate, seed, SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS } from '../src/index.js';
import { MIGRATIONS_DIR, SEEDS_DIR, dropSchema, testPool } from '../../../tests/support/integration.js';

/**
 * 0013_returns_rewards_complaints (phase 05; owner decision 51; docs/decisions/0021): the upgrade from a
 * populated 0012 database, writes of the previous release on the new schema, the database guards
 * (append-only audit and change records, a collected reward is final, one active hold and one
 * collection per reward, complaint transitions), and DB-01 plans of the phase 05 hot paths on seeded
 * volume.
 */
const pool = testPool(8);
const A = SYNTHETIC_TENANTS.retailerA;
const SHOP1 = A.brands.cedarCup.shops.one.id;
const BRAND = A.brands.cedarCup.id;
const OWNER = SYNTHETIC_PERSONAS['synthetic-owner-a'].userId;
const CASHIER = SYNTHETIC_PERSONAS['synthetic-cashier-a'].userId;
const CUSTOMER = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;

afterAll(async () => {
  await pool.end();
});

const q = (text: string, values: unknown[] = []) => pool.query(text, values);
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error: { constraint?: string; code?: string }) => error.constraint ?? error.code,
  );

async function migrationsBefore(end: string) {
  const dir = await mkdtemp(join(tmpdir(), `tornaki-before-${end}-`));
  for (const name of (await readdir(MIGRATIONS_DIR)).filter((file) => file < end))
    await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
  return dir;
}

/** A published stamp card with one version, as the 0012 release writes it. */
async function publishedProgram(name: string): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const program = await client.query(
      `INSERT INTO programs (retailer_id, brand_id, name, emblem, mechanic, threshold, stamps_per_item, qualifying_item,
         reward_kind, reward_description, sharing, return_policy, time_zone, start_date, end_date, end_cutoff,
         starts_at, ends_at, created_by, created_at, updated_by, updated_at)
       VALUES ($1, $2, $3, 'cup', 'stamps', 2, 1, 'Coffee cup', 'item', 'Free coffee', 'sharing', 'honor_until_deadline',
         'Asia/Beirut', '2027-06-01', '2027-07-15', '22:00', '2027-05-31T21:00:00Z', '2027-07-15T19:00:00Z',
         $4, now(), $4, now()) RETURNING id`,
      [A.id, BRAND, name, OWNER],
    );
    const id = program.rows[0].id as string;
    await client.query(
      'INSERT INTO program_shops (program_id, retailer_id, brand_id, shop_id) VALUES ($1, $2, $3, $4)',
      [id, A.id, BRAND, SHOP1],
    );
    await client.query(
      "UPDATE programs SET status = 'published', current_version = 1, published_at = now(), published_by = $2 WHERE id = $1",
      [id, OWNER],
    );
    await client.query(
      `INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, created_by, created_at)
       SELECT p.id, p.retailer_id, 1, 'publication', program_terms_snapshot(p), ARRAY[$2]::uuid[], p.ends_at, $3, now()
         FROM programs p WHERE p.id = $1`,
      [id, SHOP1, OWNER],
    );
    await client.query('COMMIT');
    return id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** What the 0012 release writes when a purchase completes a program: entry, progress, reward, notice. */
async function earnedReward(programId: string, customer: string = CUSTOMER) {
  const entry = await q(
    `INSERT INTO ledger_entries (retailer_id, program_id, program_version, customer_id, shop_id, entry_kind, quantity,
       source_kind, source_ref, earning_inputs, occurred_at, recorded_at)
     VALUES ($1, $2, 1, $3, $4, 'earn', 2, 'synthetic', $5, '{"itemCount":2}', now(), now()) RETURNING id`,
    [A.id, programId, customer, SHOP1, `seed-${programId.slice(0, 8)}-${customer.slice(-4)}`],
  );
  const entryId = entry.rows[0].id as string;
  await q(
    `INSERT INTO program_progress (program_id, retailer_id, customer_id, balance, entry_count, last_entry_id, completed_at, updated_at)
     VALUES ($1, $2, $3, 2, 1, $4, now(), now())`,
    [programId, A.id, customer, entryId],
  );
  const reward = await q(
    `INSERT INTO program_rewards (program_id, retailer_id, customer_id, program_version, earned_entry_id, earned_at)
     VALUES ($1, $2, $3, 1, $4, now()) RETURNING id`,
    [programId, A.id, customer, entryId],
  );
  const rewardId = reward.rows[0].id as string;
  await q(
    `INSERT INTO customer_notices (customer_id, retailer_id, kind, reward_id, outbox_event_id, delivered_at)
     VALUES ($1, $2, 'reward_ready', $3, gen_random_uuid(), now())`,
    [customer, A.id, rewardId],
  );
  return { entryId, rewardId };
}

describe('0013 on a populated 0012 database', () => {
  it('applies forward-only, keeps every row, reruns as a no-op, and accepts the previous release writes', async () => {
    await dropSchema(pool);
    await migrate(pool, await migrationsBefore('0013'));
    await seed(pool, SEEDS_DIR, 'test');
    const program = await publishedProgram('Upgrade card');
    const { rewardId } = await earnedReward(program);
    await q(`INSERT INTO audit_events (occurred_at, action, details) VALUES (now(), 'sale.claimed', '{}')`);
    const facts = `
      SELECT (SELECT json_agg(e ORDER BY e.id) FROM ledger_entries e) AS entries,
             (SELECT json_agg(g ORDER BY g.program_id) FROM program_progress g) AS progress,
             (SELECT json_agg(to_jsonb(r) - '{paused_at,collected_at,collected_shop_id,collected_attempt_id}'::text[]
                              ORDER BY r.id) FROM program_rewards r) AS rewards,
             (SELECT json_agg(to_jsonb(n) - '{complaint_id,change_id,case_id,deletion_request_id}'::text[] ORDER BY n.id)
                FROM customer_notices n) AS notices,
             (SELECT json_agg(a ORDER BY a.id) FROM audit_events a) AS audit,
             (SELECT json_agg(s ORDER BY s.id) FROM platform_staff_assignments s) AS staff`;
    const before = (await q(facts)).rows;
    // Up to 0013 only: 0014 has its own upgrade test (phase05-corrections-schema.int.test.ts).
    const through0013 = await migrationsBefore('0014');
    expect((await migrate(pool, through0013)).applied).toEqual(['0013_returns_rewards_complaints']);
    expect((await q(facts)).rows).toEqual(before);
    expect((await migrate(pool, through0013)).applied).toEqual([]);
    // The previous release reads `earned` as an available reward, and still writes what it wrote.
    expect((await q('SELECT status FROM program_rewards WHERE id = $1', [rewardId])).rows[0].status).toBe(
      'earned',
    );
    const second = await publishedProgram('Second upgrade card');
    const other = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
    await earnedReward(second, other);
    await q(
      `UPDATE program_rewards SET individual_collect_until = now() + interval '7 days' WHERE program_id = $1`,
      [second],
    );
    // The seed's support agent arrives only with 0013 (the guarded insert).
    await seed(pool, SEEDS_DIR, 'test');
    expect(
      (
        await q(`SELECT role FROM platform_staff_assignments WHERE user_id = $1`, [
          SYNTHETIC_PERSONAS['synthetic-support'].userId,
        ])
      ).rows,
    ).toEqual([{ role: 'support_agent' }]);
  });
});

describe('0013 database guards', () => {
  it('protects audit and change records, collected rewards, deadlines, holds and complaint transitions', async () => {
    const program = await publishedProgram('Guard card');
    const { rewardId } = await earnedReward(program, CUSTOMER);
    expect(await failure(q(`UPDATE audit_events SET action = 'x.y'`))).toBe('audit_events_append_only');
    expect(await failure(q(`DELETE FROM audit_events`))).toBe('audit_events_append_only');
    expect(await failure(q(`TRUNCATE audit_events`))).toBe('audit_events_append_only');
    // A deadline is never shortened or removed.
    await q(`UPDATE program_rewards SET individual_collect_until = '2027-08-01T00:00:00Z' WHERE id = $1`, [
      rewardId,
    ]);
    expect(
      await failure(
        q(`UPDATE program_rewards SET individual_collect_until = '2027-07-01T00:00:00Z' WHERE id = $1`, [
          rewardId,
        ]),
      ),
    ).toBe('program_rewards_deadline_never_shortened');
    expect(
      await failure(
        q(`UPDATE program_rewards SET individual_collect_until = NULL WHERE id = $1`, [rewardId]),
      ),
    ).toBe('program_rewards_deadline_never_shortened');
    // One active hold per reward, one confirmation per reward.
    const attempt = (sql: string) =>
      q(
        `INSERT INTO reward_collection_attempts (retailer_id, reward_id, program_id, shop_id, cashier_id, status, verified_at,
           active_until, operation_key, ended_at, confirmed_at, confirmed_by)
         VALUES ($1, $2, $3, $4, $5, ${sql}) RETURNING id`,
        [A.id, rewardId, program, SHOP1, CASHIER],
      );
    const held = await attempt(
      `'reserved', now(), now() + interval '10 minutes', 'guard-key-0001', NULL, NULL, NULL`,
    );
    expect(
      await failure(
        attempt(`'qr_issued', now(), now() + interval '5 minutes', 'guard-key-0002', NULL, NULL, NULL`),
      ),
    ).toBe('reward_collection_attempts_active_idx');
    await q(
      `UPDATE reward_collection_attempts SET status = 'confirmed', ended_at = now(), confirmed_at = now(), confirmed_by = $2
             WHERE id = $1`,
      [held.rows[0].id, CUSTOMER],
    );
    expect(
      await failure(attempt(`'confirmed', now(), now(), 'guard-key-0003', now(), now(), '${CUSTOMER}'`)),
    ).toBe('reward_collection_attempts_confirmed_idx');
    await q(
      `UPDATE program_rewards SET status = 'collected', collected_at = now(), collected_shop_id = $2, collected_attempt_id = $3 WHERE id = $1`,
      [rewardId, SHOP1, held.rows[0].id],
    );
    expect(
      await failure(
        q(`UPDATE program_rewards SET status = 'earned', collected_at = NULL WHERE id = $1`, [rewardId]),
      ),
    ).toBe('program_rewards_collected_final');
    expect(await failure(q(`DELETE FROM program_rewards WHERE id = $1`, [rewardId]))).toBe(
      'program_rewards_append_only',
    );
    // Change records are append-only.
    const sale = await q(
      `INSERT INTO sales (retailer_id, shop_id, reference, issued_by, create_key, status, purchased_at, business_date, inputs,
         selection, customer_id, claimed_at, closed_at, created_at, updated_at)
       VALUES ($1, $2, 'GUARDSAL', $3, 'guard-sale-key', 'claimed', now(), '2027-06-01', '{}', '{}', $4, now(), now(), now(), now())
       RETURNING id`,
      [A.id, SHOP1, CASHIER, CUSTOMER],
    );
    const change = await q(
      `INSERT INTO purchase_changes (retailer_id, shop_id, purchase_kind, sale_id, customer_id, kind, reason, requested_inputs,
         request_digest, operation_key, recorded_by, recorded_at, pos_reference, pos_business_date)
       VALUES ($1, $2, 'sale', $3, $4, 'return', 'Guard test', '{}', repeat('a', 64), 'guard-change-1', $5, now(), 'RET-1', '2027-06-01')
       RETURNING id`,
      [A.id, SHOP1, sale.rows[0].id, CUSTOMER, OWNER],
    );
    expect(
      await failure(q(`UPDATE purchase_changes SET reason = 'x' WHERE id = $1`, [change.rows[0].id])),
    ).toBe('purchase_changes_append_only');
    expect(await failure(q(`DELETE FROM purchase_changes WHERE id = $1`, [change.rows[0].id]))).toBe(
      'purchase_changes_append_only',
    );
    // The same POS refund twice (same shop, date and no till) is refused by the database too.
    expect(
      await failure(
        q(
          `INSERT INTO purchase_changes (retailer_id, shop_id, purchase_kind, sale_id, customer_id, kind, reason, requested_inputs,
             request_digest, operation_key, recorded_by, recorded_at, pos_reference, pos_business_date)
           VALUES ($1, $2, 'sale', $3, $4, 'return', 'Again', '{}', repeat('b', 64), 'guard-change-2', $5, now(), 'RET-1', '2027-06-01')`,
          [A.id, SHOP1, sale.rows[0].id, CUSTOMER, OWNER],
        ),
      ),
    ).toBe('purchase_changes_pos_reference_idx');
  });
});

describe('DB-01: phase 05 plans on seeded volume', () => {
  it('serves every hot path from an index', async () => {
    const program = await publishedProgram('Volume card');
    // 30,000 synthetic customers' rewards, 30,000 complaints (300 awaiting a first response), 30,000 holds.
    await q(`INSERT INTO users (id, display_name, is_synthetic)
             SELECT ('00000000-0000-4000-9000-' || lpad(to_hex(i), 12, '0'))::uuid, 'Volume ' || i, true
               FROM generate_series(1, 30000) AS i`);
    await q(
      `INSERT INTO ledger_entries (retailer_id, program_id, program_version, customer_id, shop_id, entry_kind, quantity,
               source_kind, source_ref, earning_inputs, occurred_at, recorded_at)
             SELECT $1, $2, 1, ('00000000-0000-4000-9000-' || lpad(to_hex(i), 12, '0'))::uuid, $3, 'earn', 2, 'synthetic',
                    'vol-' || i, '{"itemCount":2}', now() - (i || ' seconds')::interval, now() - (i || ' seconds')::interval
               FROM generate_series(1, 30000) AS i`,
      [A.id, program, SHOP1],
    );
    await q(
      `INSERT INTO program_progress (program_id, retailer_id, customer_id, balance, entry_count, last_entry_id, completed_at, updated_at)
             SELECT program_id, retailer_id, customer_id, 2, 1, id, now(), now() FROM ledger_entries WHERE program_id = $1`,
      [program],
    );
    await q(
      `INSERT INTO program_rewards (program_id, retailer_id, customer_id, program_version, earned_entry_id, earned_at)
             SELECT program_id, retailer_id, customer_id, 1, id, recorded_at FROM ledger_entries WHERE program_id = $1`,
      [program],
    );
    await q(
      `INSERT INTO reward_complaints (retailer_id, shop_id, program_id, reward_id, customer_id, reference, description, status,
               filed_at, first_response_due_at, first_responded_at, operation_key)
             SELECT r.retailer_id, $2, r.program_id, r.id, r.customer_id,
                    lpad(translate(to_hex(row_number() OVER ()), '0123456789abcdef', 'ABCDEFGHJKLMNPQR'), 8, 'S'), 'Volume complaint',
                    'open', now() - interval '2 days', now() - interval '1 day',
                    CASE WHEN row_number() OVER () % 100 = 0 THEN NULL ELSE now() - interval '36 hours' END, 'vol-key-' || r.id
               FROM program_rewards r WHERE r.program_id = $1`,
      [program, SHOP1],
    );
    await q(
      `INSERT INTO reward_collection_attempts (retailer_id, reward_id, program_id, shop_id, cashier_id, status, verified_at,
               active_until, operation_key, ended_at, end_reason)
             SELECT retailer_id, id, program_id, $2, $3, 'expired', now() - interval '1 hour', now() - interval '50 minutes',
                    'vol-att-' || id, now() - interval '50 minutes', 'qr_expired'
               FROM program_rewards WHERE program_id = $1`,
      [program, SHOP1, CASHIER],
    );
    await q('ANALYZE');
    const plan = async (text: string, values: unknown[] = []) => {
      const { rows } = await q(`EXPLAIN (FORMAT TEXT) ${text}`, values);
      return rows.map((row) => row['QUERY PLAN'] as string).join('\n');
    };
    const customer = '00000000-0000-4000-9000-000000000064';
    const reward = (await q('SELECT id FROM program_rewards WHERE customer_id = $1', [customer])).rows[0]
      .id as string;
    const plans: Record<string, string> = {
      'overdue first responses (escalation sweep)': await plan(
        `SELECT id FROM reward_complaints WHERE status = 'open' AND escalated_at IS NULL AND first_responded_at IS NULL
           AND first_response_due_at <= now() ORDER BY first_response_due_at LIMIT 100`,
      ),
      'active hold of a reward (collection lock)': await plan(
        `SELECT id FROM reward_collection_attempts WHERE reward_id = $1 AND status IN ('reserved', 'qr_issued', 'handover_review')`,
        [reward],
      ),
      'lapsed holds (tidy sweep)': await plan(
        `SELECT id FROM reward_collection_attempts WHERE status IN ('reserved', 'qr_issued') AND active_until <= now()
          ORDER BY active_until LIMIT 100`,
      ),
      'shop complaint page': await plan(
        `SELECT id FROM reward_complaints WHERE shop_id = $1 AND status IN ('open', 'rejected') ORDER BY filed_at DESC, id DESC LIMIT 100`,
        [SHOP1],
      ),
      "customer's rewards (wallet)": await plan(
        'SELECT id FROM program_rewards WHERE customer_id = $1 ORDER BY earned_at DESC',
        [customer],
      ),
      "customer's history (ledger)": await plan(
        `SELECT id FROM ledger_entries WHERE customer_id = $1 ORDER BY recorded_at DESC, id DESC LIMIT 20`,
        [customer],
      ),
      'unresolved complaint of a reward': await plan(
        `SELECT id FROM reward_complaints WHERE reward_id = $1 AND status IN ('open', 'rejected')`,
        [reward],
      ),
      'short code lookup': await plan(
        `SELECT id FROM reward_codes WHERE retailer_id = $1 AND code_digest IN ($2, $3) AND superseded_at IS NULL`,
        [A.id, 'a'.repeat(64), 'b'.repeat(64)],
      ),
    };
    console.log(JSON.stringify(plans, null, 2));
    for (const [label, text] of Object.entries(plans)) {
      expect({
        label,
        seqScanOnVolume:
          /Seq Scan on (reward_complaints|reward_collection_attempts|program_rewards|ledger_entries)/.test(
            text,
          ),
      }).toEqual({
        label,
        seqScanOnVolume: false,
      });
    }
  });
});

describe('0014 on a populated 0013 database (owner decision 52)', () => {
  it('ends stale reviews of paused rewards, keeps every other row, reruns as a no-op, and accepts the 0013 release writes', async () => {
    await dropSchema(pool);
    await migrate(pool, await migrationsBefore('0014'));
    await seed(pool, SEEDS_DIR, 'test');
    const program = await publishedProgram('Corrections card');
    const other = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
    const paused = await earnedReward(program, CUSTOMER);
    const open = await earnedReward(program, other);
    // As the 0013 release could leave them: a handover review on a reward a return then paused, and one
    // on an available reward.
    const review = async (rewardId: string, key: string) => {
      const attempt = await q(
        `INSERT INTO reward_collection_attempts (retailer_id, reward_id, program_id, shop_id, cashier_id, status, verified_at,
           active_until, operation_key)
         VALUES ($1, $2, $3, $4, $5, 'handover_review', now(), now() + interval '30 days', $6) RETURNING id`,
        [A.id, rewardId, program, SHOP1, CASHIER, key],
      );
      const opened = await q(
        `INSERT INTO reward_cases (retailer_id, shop_id, reward_id, customer_id, kind, attempt_id, status, opened_at, opened_by)
         SELECT $1, $2, r.id, r.customer_id, 'unconfirmed_handover', $3, 'open', now(), $4 FROM program_rewards r WHERE r.id = $5
         RETURNING id`,
        [A.id, SHOP1, attempt.rows[0].id, CASHIER, rewardId],
      );
      return { attemptId: attempt.rows[0].id as string, caseId: opened.rows[0].id as string };
    };
    const stale = await review(paused.rewardId, 'stale-review-key');
    const live = await review(open.rewardId, 'live-review-key');
    await q(
      `UPDATE program_rewards SET status = 'paused', paused_at = now() - interval '1 hour' WHERE id = $1`,
      [paused.rewardId],
    );
    // A POS refund recorded under 0013: its stored date is the recording date.
    const sale = await q(
      `INSERT INTO sales (retailer_id, shop_id, reference, issued_by, create_key, status, purchased_at, business_date, inputs,
         selection, customer_id, claimed_at, closed_at, created_at, updated_at)
       VALUES ($1, $2, 'UPGRDSAL', $3, 'upgrade-sale-key', 'claimed', now(), '2027-06-01', '{}', '{}', $4, now(), now(), now(), now())
       RETURNING id`,
      [A.id, SHOP1, CASHIER, CUSTOMER],
    );
    await q(
      `INSERT INTO purchase_changes (retailer_id, shop_id, purchase_kind, sale_id, customer_id, kind, reason, requested_inputs,
         request_digest, operation_key, recorded_by, recorded_at, pos_reference, pos_till_id, pos_business_date)
       VALUES ($1, $2, 'sale', $3, $4, 'return', 'Recorded under 0013', '{}', repeat('c', 64), 'upgrade-change-1', $5, now(),
         'RET-9', 'T1', '2027-06-03')`,
      [A.id, SHOP1, sale.rows[0].id, CUSTOMER, OWNER],
    );
    const facts = `
      SELECT (SELECT json_agg(e ORDER BY e.id) FROM ledger_entries e) AS entries,
             (SELECT json_agg(g ORDER BY g.program_id) FROM program_progress g) AS progress,
             (SELECT json_agg(r ORDER BY r.id) FROM program_rewards r) AS rewards,
             (SELECT json_agg(to_jsonb(c) - 'pos_date_basis' ORDER BY c.id) FROM purchase_changes c) AS changes,
             (SELECT json_agg(n ORDER BY n.id) FROM customer_notices n) AS notices,
             (SELECT json_agg(a ORDER BY a.id) FROM reward_collection_attempts a WHERE a.id <> $1) AS attempts,
             (SELECT json_agg(k ORDER BY k.id) FROM reward_cases k WHERE k.id <> $2) AS cases,
             (SELECT json_agg(a ORDER BY a.id) FROM audit_events a) AS audit`;
    const before = (await q(facts, [stale.attemptId, stale.caseId])).rows;
    const pausedAt = (await q('SELECT paused_at FROM program_rewards WHERE id = $1', [paused.rewardId]))
      .rows[0].paused_at as Date;
    // Up to 0014 only: 0015 has its own upgrade test (phase06-foundations-schema.int.test.ts).
    const through0014 = await migrationsBefore('0015');
    expect((await migrate(pool, through0014)).applied).toEqual(['0014_phase05_corrections']);
    expect((await migrate(pool, through0014)).applied).toEqual([]);
    // The stale review ended at the pause, with its reason; its report and case stay.
    expect(
      (
        await q('SELECT status, end_reason, ended_at FROM reward_collection_attempts WHERE id = $1', [
          stale.attemptId,
        ])
      ).rows[0],
    ).toEqual({ status: 'review_closed', end_reason: 'reward_paused', ended_at: pausedAt });
    expect(
      (
        await q('SELECT status, outcome, resolved_at, resolved_by FROM reward_cases WHERE id = $1', [
          stale.caseId,
        ])
      ).rows[0],
    ).toEqual({ status: 'resolved', outcome: 'reward_paused', resolved_at: pausedAt, resolved_by: null });
    // Every other row is unchanged, the live review included; one audit event records the reconciliation.
    const after = (await q(facts, [stale.attemptId, stale.caseId])).rows[0];
    const { audit: auditAfter, ...restAfter } = after;
    const { audit: auditStored, ...restBefore } = before[0];
    const auditBefore = auditStored ?? [];
    expect(restAfter).toEqual(restBefore);
    expect(auditAfter.slice(0, auditBefore.length)).toEqual(auditBefore);
    expect(
      auditAfter.slice(auditBefore.length).map((event: { action: string; details: unknown }) => event.action),
    ).toEqual(['reward.handover_review_ended']);
    expect((await q('SELECT status FROM reward_cases WHERE id = $1', [live.caseId])).rows[0].status).toBe(
      'open',
    );
    // The 0013 refund keeps its date and identity, marked as a recording date (basis NULL).
    expect(
      (
        await q(
          `SELECT pos_business_date::text AS d, pos_date_basis FROM purchase_changes WHERE operation_key = 'upgrade-change-1'`,
        )
      ).rows[0],
    ).toEqual({ d: '2027-06-03', pos_date_basis: null });
    expect(
      await failure(
        q(
          `INSERT INTO purchase_changes (retailer_id, shop_id, purchase_kind, sale_id, customer_id, kind, reason, requested_inputs,
             request_digest, operation_key, recorded_by, recorded_at, pos_reference, pos_till_id, pos_business_date, pos_date_basis)
           VALUES ($1, $2, 'sale', $3, $4, 'return', 'Same refund', '{}', repeat('d', 64), 'upgrade-change-2', $5, now(),
             'RET-9', 'T1', '2027-06-03', 'pos_refund')`,
          [A.id, SHOP1, sale.rows[0].id, CUSTOMER, OWNER],
        ),
      ),
    ).toBe('purchase_changes_pos_reference_idx');
    // The 0013 release still writes what it wrote: a refund without a basis, and a collection confirmed
    // by the customer.
    await q(
      `INSERT INTO purchase_changes (retailer_id, shop_id, purchase_kind, sale_id, customer_id, kind, reason, requested_inputs,
         request_digest, operation_key, recorded_by, recorded_at, pos_reference, pos_business_date)
       VALUES ($1, $2, 'sale', $3, $4, 'return', 'Old release', '{}', repeat('e', 64), 'upgrade-change-3', $5, now(), 'RET-10', '2027-06-04')`,
      [A.id, SHOP1, sale.rows[0].id, CUSTOMER, OWNER],
    );
    await q(
      `UPDATE reward_collection_attempts SET status = 'confirmed', confirmed_by = $2, confirmed_at = now(), ended_at = now(),
         end_reason = 'customer_confirmed' WHERE id = $1`,
      [live.attemptId, other],
    );
    await q(
      `UPDATE program_rewards SET status = 'collected', collected_at = now(), collected_shop_id = $2, collected_attempt_id = $3
        WHERE id = $1`,
      [open.rewardId, SHOP1, live.attemptId],
    );
    // A basis without a reference, and a collection nobody confirmed, are refused.
    expect(
      await failure(
        q(
          `INSERT INTO purchase_changes (retailer_id, shop_id, purchase_kind, sale_id, customer_id, kind, reason, requested_inputs,
             request_digest, operation_key, recorded_by, recorded_at, pos_date_basis)
           VALUES ($1, $2, 'sale', $3, $4, 'return', 'No reference', '{}', repeat('f', 64), 'upgrade-change-4', $5, now(), 'pos_refund')`,
          [A.id, SHOP1, sale.rows[0].id, CUSTOMER, OWNER],
        ),
      ),
    ).toBe('purchase_changes_pos_date_basis_check');
    const third = await earnedReward(await publishedProgram('Third card'), CUSTOMER);
    const unconfirmed = await q(
      `INSERT INTO reward_collection_attempts (retailer_id, reward_id, program_id, shop_id, cashier_id, status, verified_at,
         active_until, operation_key)
       SELECT r.retailer_id, r.id, r.program_id, $2, $3, 'qr_issued', now(), now() + interval '5 minutes', 'unconfirmed-key'
         FROM program_rewards r WHERE r.id = $1 RETURNING id`,
      [third.rewardId, SHOP1, CASHIER],
    );
    expect(
      await failure(
        q(
          `UPDATE program_rewards SET status = 'collected', collected_at = now(), collected_shop_id = $2, collected_attempt_id = $3
            WHERE id = $1`,
          [third.rewardId, SHOP1, unconfirmed.rows[0].id],
        ),
      ),
    ).toBe('program_rewards_customer_confirmation');
    expect(
      await failure(
        q(
          `UPDATE reward_collection_attempts SET status = 'confirmed', confirmed_by = $2, confirmed_at = now(), ended_at = now()
            WHERE id = $1`,
          [unconfirmed.rows[0].id, CASHIER],
        ),
      ),
    ).toBe('reward_collection_customer_only');
    // The new indexes exist.
    const indexes = (
      await q(`SELECT indexname FROM pg_indexes WHERE tablename IN ('reward_cases', 'reward_complaints')`)
    ).rows.map((row: { indexname: string }) => row.indexname);
    for (const name of [
      'reward_cases_shop_resolved_idx',
      'reward_complaints_shop_unresolved_idx',
      'reward_complaints_shop_resolved_idx',
      'reward_complaints_open_idx_filed',
      'reward_complaints_support_resolved_idx',
      'reward_complaints_reward_idx',
    ])
      expect(indexes).toContain(name);
  });
});
