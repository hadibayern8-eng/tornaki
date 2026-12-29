import { sql, type Kysely } from 'kysely';
import type { Database } from '@tornaki/db';

/**
 * Synthetic volume for the phase 05 queues and wallet (owner decision 52, P05-08 and P05-12), written
 * set-based in SQL as the 0013 schema test does: synthetic customers and programs, earn entries,
 * progress, rewards, complaints in every operational state, review cases and notices. Synthetic data
 * only; never real customers. `tag` keeps the generated identifiers of separate calls apart.
 */
export interface ProgramSeed {
  retailerId: string;
  brandId: string;
  shopIds: string[];
  ownerId: string;
  name: string;
  /** Program end, defaults to the harness programs' end (July 15, 2027, 22:00 Beirut). */
  endsAt?: string;
}

/** One published stamp card, as publication leaves it: shops, version 1 with its terms snapshot. */
export async function seedProgram(db: Kysely<Database>, seed: ProgramSeed): Promise<string> {
  // One transaction: publication is checked against its version snapshot at commit.
  return db.transaction().execute((trx) => publishInside(trx, seed));
}

async function publishInside(db: Kysely<Database>, seed: ProgramSeed): Promise<string> {
  const endsAt = seed.endsAt ?? '2027-07-15T19:00:00Z';
  const { rows } = await sql<{ id: string }>`
    INSERT INTO programs (retailer_id, brand_id, name, emblem, mechanic, threshold, stamps_per_item, qualifying_item,
      reward_kind, reward_description, sharing, return_policy, time_zone, start_date, end_date, end_cutoff,
      starts_at, ends_at, created_by, created_at, updated_by, updated_at)
    VALUES (${seed.retailerId}, ${seed.brandId}, ${seed.name}, 'cup', 'stamps', 2, 1, 'Coffee cup', 'item',
      'Free coffee', 'sharing', 'pause_until_requalified', 'Asia/Beirut', '2027-05-01',
      (${endsAt}::timestamptz AT TIME ZONE 'Asia/Beirut')::date, '22:00', '2027-04-30T21:00:00Z', ${endsAt},
      ${seed.ownerId}, now(), ${seed.ownerId}, now())
    RETURNING id`.execute(db);
  const id = rows[0]?.id as string;
  for (const shopId of seed.shopIds)
    await sql`INSERT INTO program_shops (program_id, retailer_id, brand_id, shop_id)
              VALUES (${id}, ${seed.retailerId}, ${seed.brandId}, ${shopId})`.execute(db);
  await sql`UPDATE programs SET status = 'published', current_version = 1, published_at = now(), published_by = ${seed.ownerId}
            WHERE id = ${id}`.execute(db);
  await sql`INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, created_by, created_at)
            SELECT p.id, p.retailer_id, 1, 'publication', program_terms_snapshot(p), ${seed.shopIds}::uuid[], p.ends_at,
                   ${seed.ownerId}, now()
              FROM programs p WHERE p.id = ${id}`.execute(db);
  return id;
}

const customerId = (tag: number, i: number) =>
  `00000000-0000-4000-${(0x9000 + tag).toString(16)}-${i.toString(16).padStart(12, '0')}`;

/**
 * `count` synthetic customers who each completed `programId` (balance 2 of 2) and earned its reward
 * at the program's shops in turn. Returns their user IDs in order.
 */
export async function seedRewards(
  db: Kysely<Database>,
  input: { tag: number; programId: string; retailerId: string; shopIds: string[]; count: number },
): Promise<string[]> {
  const prefix = `00000000-0000-4000-${(0x9000 + input.tag).toString(16)}-`;
  await sql`INSERT INTO users (id, display_name, is_synthetic)
            SELECT (${prefix} || lpad(to_hex(i), 12, '0'))::uuid, 'Volume ' || ${input.tag} || '-' || i, true
              FROM generate_series(1, ${input.count}::int) AS i
            ON CONFLICT (id) DO NOTHING`.execute(db);
  await sql`INSERT INTO ledger_entries (retailer_id, program_id, program_version, customer_id, shop_id, entry_kind, quantity,
              source_kind, source_ref, earning_inputs, occurred_at, recorded_at)
            SELECT ${input.retailerId}, ${input.programId}, 1, (${prefix} || lpad(to_hex(i), 12, '0'))::uuid,
                   (${input.shopIds}::uuid[])[1 + i % ${input.shopIds.length}], 'earn', 2, 'synthetic',
                   'vol-' || ${input.programId} || '-' || i, '{"itemCount":2}', now() - interval '3 days', now() - interval '3 days'
              FROM generate_series(1, ${input.count}::int) AS i`.execute(db);
  await sql`INSERT INTO program_progress (program_id, retailer_id, customer_id, balance, entry_count, last_entry_id, completed_at, updated_at)
            SELECT program_id, retailer_id, customer_id, 2, 1, id, recorded_at, recorded_at
              FROM ledger_entries WHERE program_id = ${input.programId} AND source_ref LIKE 'vol-%'`.execute(
    db,
  );
  await sql`INSERT INTO program_rewards (program_id, retailer_id, customer_id, program_version, earned_entry_id, earned_at)
            SELECT program_id, retailer_id, customer_id, 1, id, recorded_at
              FROM ledger_entries WHERE program_id = ${input.programId} AND source_ref LIKE 'vol-%'`.execute(
    db,
  );
  return Array.from({ length: input.count }, (_, i) => customerId(input.tag, i + 1));
}

/** The operational states seeded in turn, and the manager view each belongs to (P05-08). */
export const COMPLAINT_STATES = [
  'actionable_responded',
  'actionable_new',
  'support_escalated',
  'support_overdue',
  'rejected_appealable',
  'rejected_appeal_ended',
  'upheld',
  'closed_by_support',
] as const;
export type ComplaintState = (typeof COMPLAINT_STATES)[number];
export const VIEW_OF: Record<ComplaintState, string> = {
  actionable_responded: 'actionable',
  actionable_new: 'actionable',
  support_escalated: 'support',
  support_overdue: 'support',
  rejected_appealable: 'rejected',
  rejected_appeal_ended: 'appeal_ended',
  upheld: 'resolved',
  closed_by_support: 'resolved',
};

/**
 * One complaint per reward of `programId`, in the states of `COMPLAINT_STATES` in turn **within each
 * shop**, so every shop holds every state in equal measure (within one). Groups of `sameTime` complaints
 * share one filing instant (identical timestamps, the ID breaks the tie). Filed in the hour before `now`,
 * so open ones are inside their 24 hours unless seeded overdue.
 *
 * Order and state follow the customer IDs, which `seedRewards` generates in sequence (the same sequence
 * that chose each reward's shop), never the random reward IDs: assigning states by `ORDER BY r.id` made
 * the split of each state between shops random, and a view of one shop could hold too few records for
 * the paged tests (owner decision 59, P05-18 fixture correction).
 */
export async function seedComplaints(
  db: Kysely<Database>,
  input: {
    tag: number;
    programId: string;
    managerId: string;
    supportId: string;
    now: Date;
    sameTime?: number;
  },
) {
  const states = sql.join(COMPLAINT_STATES.map((state) => sql.lit(state)));
  await sql`
    WITH base AS (
      SELECT r.*, e.shop_id AS shop,
             row_number() OVER (ORDER BY r.customer_id, r.id) AS n,
             (ARRAY[${states}])[1 + ((row_number() OVER (PARTITION BY e.shop_id ORDER BY r.customer_id, r.id)) - 1)
                                    % ${COMPLAINT_STATES.length}] AS state
        FROM program_rewards r
        JOIN ledger_entries e ON e.id = r.earned_entry_id
       WHERE r.program_id = ${input.programId}
    ), timed AS (
      SELECT b.*, ${input.now}::timestamptz - interval '1 hour' - (((b.n - 1) / ${input.sameTime ?? 5}) || ' seconds')::interval AS filed
        FROM base b
    )
    INSERT INTO reward_complaints (retailer_id, shop_id, program_id, reward_id, customer_id, reference, description, status,
      filed_at, first_response_due_at, first_responded_at, escalated_at, escalation_cause, escalation_due_at,
      decided_at, decided_by, decided_by_role, decision_reason, escalation_allowed_until, operation_key)
    SELECT retailer_id, shop, program_id, id, customer_id,
           lpad(translate(to_hex(n + ${input.tag} * 1000000), '0123456789abcdef', 'ABCDEFGHJKLMNPQR'), 8, 'S'),
           'Volume complaint ' || n,
           CASE WHEN state LIKE 'actionable%' OR state LIKE 'support%' THEN 'open'
                WHEN state LIKE 'rejected%' THEN 'rejected'
                WHEN state = 'upheld' THEN 'upheld' ELSE 'closed' END,
           filed,
           CASE WHEN state = 'support_overdue' THEN filed + interval '1 second' ELSE filed + interval '24 hours' END,
           CASE WHEN state IN ('actionable_responded', 'rejected_appealable', 'rejected_appeal_ended', 'upheld')
                THEN filed + interval '1 minute' END,
           CASE WHEN state IN ('support_escalated', 'closed_by_support') THEN filed + interval '2 minutes' END,
           CASE WHEN state IN ('support_escalated', 'closed_by_support') THEN 'customer' END,
           CASE WHEN state IN ('support_escalated', 'closed_by_support') THEN filed + interval '2 minutes' END,
           CASE WHEN state IN ('rejected_appealable', 'rejected_appeal_ended', 'upheld', 'closed_by_support')
                THEN filed + interval '3 minutes' END,
           CASE WHEN state IN ('rejected_appealable', 'rejected_appeal_ended', 'upheld') THEN ${input.managerId}::uuid
                WHEN state = 'closed_by_support' THEN ${input.supportId}::uuid END,
           CASE WHEN state IN ('rejected_appealable', 'rejected_appeal_ended', 'upheld') THEN 'manager'
                WHEN state = 'closed_by_support' THEN 'support' END,
           CASE WHEN state IN ('rejected_appealable', 'rejected_appeal_ended', 'upheld', 'closed_by_support')
                THEN 'Volume decision' END,
           CASE WHEN state = 'rejected_appealable' THEN ${input.now}::timestamptz + interval '5 days'
                WHEN state = 'rejected_appeal_ended' THEN filed + interval '4 minutes' END,
           'vol-key-' || id
      FROM timed`.execute(db);
}

/**
 * An unconfirmed-handover review case per reward of `programId`, resolved or open in turn **within each shop**,
 * so every shop holds both in equal measure (within one). In the order of the customer IDs, as in
 * `seedComplaints`: by the random reward IDs one shop could hold too few of one (owner decision 71B, Q71A-01).
 */
export async function seedCases(
  db: Kysely<Database>,
  input: { programId: string; cashierId: string; now: Date; sameTime?: number },
) {
  await sql`
    WITH base AS (
      SELECT r.*, row_number() OVER (PARTITION BY e.shop_id ORDER BY r.customer_id, r.id) AS n, e.shop_id AS shop
        FROM program_rewards r
        JOIN ledger_entries e ON e.id = r.earned_entry_id
       WHERE r.program_id = ${input.programId}
    )
    INSERT INTO reward_collection_attempts (retailer_id, reward_id, program_id, shop_id, cashier_id, status, verified_at,
      active_until, operation_key, ended_at, end_reason)
    SELECT retailer_id, id, program_id, shop, ${input.cashierId}::uuid,
           CASE WHEN n % 2 = 0 THEN 'handover_review' ELSE 'review_closed' END,
           ${input.now}::timestamptz - interval '2 hours', ${input.now}::timestamptz + interval '10 days',
           'vol-att-' || id,
           CASE WHEN n % 2 = 0 THEN NULL ELSE ${input.now}::timestamptz - interval '30 minutes' END,
           CASE WHEN n % 2 = 0 THEN NULL ELSE 'customer_denied' END
      FROM base`.execute(db);
  await sql`
    WITH base AS (
      SELECT a.*, row_number() OVER (ORDER BY a.id) AS n
        FROM reward_collection_attempts a WHERE a.program_id = ${input.programId} AND a.operation_key LIKE 'vol-att-%'
    )
    INSERT INTO reward_cases (retailer_id, shop_id, reward_id, customer_id, kind, attempt_id, status, opened_at, opened_by,
      outcome, resolved_at)
    SELECT b.retailer_id, b.shop_id, b.reward_id, r.customer_id, 'unconfirmed_handover', b.id,
           CASE WHEN b.status = 'handover_review' THEN 'open' ELSE 'resolved' END,
           ${input.now}::timestamptz - interval '1 hour' - (((b.n - 1) / ${input.sameTime ?? 5}) || ' seconds')::interval,
           ${input.cashierId}::uuid,
           CASE WHEN b.status = 'handover_review' THEN NULL ELSE 'customer_denied' END,
           CASE WHEN b.status = 'handover_review' THEN NULL ELSE ${input.now}::timestamptz - interval '30 minutes' END
      FROM base b JOIN program_rewards r ON r.id = b.reward_id`.execute(db);
}

/**
 * History volume (owner decision 53, P05-14): `count` final purchases of one customer at one shop, as a
 * claim leaves them (sale claimed and closed, its QR scanned, its pending claim completed, the claim).
 * Purchase `i` is made `i` seconds before `at`, in groups of `sameTime` sharing one instant (identical
 * timestamps; the ID breaks the tie). `tag` keeps separate calls apart. Returns the sale IDs.
 */
export async function seedPurchases(
  db: Kysely<Database>,
  input: {
    tag: number;
    retailerId: string;
    shopId: string;
    customerId: string;
    cashierId: string;
    count: number;
    at: Date;
    sameTime?: number;
    /** Between instants (a PostgreSQL interval), one second by default. */
    step?: string;
  },
): Promise<string[]> {
  if (input.count === 0) return [];
  const { rows } = await sql<{ id: string }>`
    WITH n AS (
      SELECT i, ${input.at}::timestamptz - ((i - 1) / ${input.sameTime ?? 1}) * ${input.step ?? '1 second'}::interval AS t,
             substr(md5(${input.tag} || '-' || i), 1, 8) AS h
        FROM generate_series(1, ${input.count}::int) AS i
    ), s AS (
      INSERT INTO sales (retailer_id, shop_id, reference, issued_by, create_key, status, purchased_at, business_date,
        inputs, selection, customer_id, claimed_at, closed_at, created_at, updated_at)
      SELECT ${input.retailerId}, ${input.shopId},
             translate(upper(h), '01ABCDEF', 'QRSTUVWX'),
             ${input.cashierId}, 'vol-sale-' || ${input.tag} || '-' || i, 'claimed', t, (t AT TIME ZONE 'Asia/Beirut')::date,
             '{}'::jsonb, '{}'::jsonb, ${input.customerId}, t, t, t, t
        FROM n
      RETURNING id, retailer_id, created_at
    ), q AS (
      INSERT INTO qr_tokens (retailer_id, sale_id, token_digest, issued_at, first_scan_deadline, scanned_at)
      SELECT retailer_id, id, encode(sha256(id::text::bytea), 'hex'), created_at, created_at + interval '5 minutes', created_at
        FROM s
      RETURNING id, retailer_id, sale_id, token_digest, issued_at
    ), p AS (
      INSERT INTO pending_claims (retailer_id, sale_id, qr_token_id, token_digest, status, created_at, expires_at,
        completed_at, customer_id)
      SELECT retailer_id, sale_id, id, token_digest, 'completed', issued_at, issued_at + interval '1 hour', issued_at,
             ${input.customerId}
        FROM q
      RETURNING id, retailer_id, sale_id, qr_token_id, created_at
    )
    INSERT INTO claims (retailer_id, sale_id, pending_claim_id, qr_token_id, customer_id, kind, selection_kind, receipt,
      created_at)
    SELECT retailer_id, sale_id, id, qr_token_id, ${input.customerId}, 'ordinary', 'none', '{}'::jsonb, created_at FROM p
    RETURNING sale_id AS id`.execute(db);
  return rows.map((row) => row.id);
}

/** `count` approved outage purchases of one customer at one shop, decided like `seedPurchases`' times. */
export async function seedOutagePurchases(
  db: Kysely<Database>,
  input: {
    tag: number;
    retailerId: string;
    shopId: string;
    customerId: string;
    managerId: string;
    count: number;
    at: Date;
    sameTime?: number;
  },
): Promise<string[]> {
  if (input.count === 0) return [];
  const { rows } = await sql<{ id: string }>`
    WITH o AS (
      INSERT INTO service_outages (started_at, restored_at, note, is_synthetic, created_at)
      VALUES (${input.at}::timestamptz - interval '2 days', ${input.at}::timestamptz - interval '1 day',
              'Synthetic history outage', true, ${input.at}::timestamptz - interval '1 day')
      RETURNING id
    ), n AS (
      SELECT i, ${input.at}::timestamptz - (((i - 1) / ${input.sameTime ?? 1}) || ' seconds')::interval AS t
        FROM generate_series(1, ${input.count}::int) AS i
    )
    INSERT INTO outage_claims (retailer_id, shop_id, customer_id, outage_id, submit_key, purchased_at, business_date,
      receipt_reference, status, submitted_at, inputs, credited, decided_at, decided_by, closed_at)
    SELECT ${input.retailerId}, ${input.shopId}, ${input.customerId}, o.id, 'vol-out-' || ${input.tag} || '-' || i,
           t - interval '2 days', ((t - interval '2 days') AT TIME ZONE 'Asia/Beirut')::date,
           'VOL' || ${input.tag} || '-' || i, 'approved', t - interval '1 day', '{}'::jsonb, '[]'::jsonb, t,
           ${input.managerId}, t
      FROM n, o
    RETURNING id`.execute(db);
  return rows.map((row) => row.id);
}

/** A return recorded on each of `saleIds`, `seconds` after `at` each, in groups sharing one instant. */
export async function seedReturns(
  db: Kysely<Database>,
  input: { saleIds: string[]; managerId: string; at: Date; sameTime?: number },
): Promise<string[]> {
  if (input.saleIds.length === 0) return [];
  const { rows } = await sql<{ id: string }>`
    WITH n AS (
      SELECT s.*, x.i FROM unnest(${input.saleIds}::uuid[]) WITH ORDINALITY AS x(id, i) JOIN sales s ON s.id = x.id
    )
    INSERT INTO purchase_changes (retailer_id, shop_id, purchase_kind, sale_id, customer_id, kind, reason,
      requested_inputs, request_digest, operation_key, recorded_by, recorded_at)
    SELECT retailer_id, shop_id, 'sale', id, customer_id, 'return', 'Volume return', '{}'::jsonb,
           encode(sha256(('vol-chg-' || id)::bytea), 'hex'), 'vol-chg-' || id, ${input.managerId},
           ${input.at}::timestamptz - (((i - 1) / ${input.sameTime ?? 1}) || ' seconds')::interval
      FROM n
    RETURNING id`.execute(db);
  return rows.map((row) => row.id);
}

/**
 * Each earned reward of `programId` collected at the shop where it was earned, through an attempt its
 * customer confirmed (the 0014 guards hold). Confirmed in groups of `sameTime` sharing one instant,
 * `seconds` before `at`. Returns the attempt IDs.
 */
export async function seedCollections(
  db: Kysely<Database>,
  input: { programId: string; cashierId: string; at: Date; sameTime?: number },
): Promise<string[]> {
  const { rows } = await sql<{ id: string }>`
    WITH base AS (
      SELECT r.*, row_number() OVER (ORDER BY r.id) AS n,
             (SELECT shop_id FROM ledger_entries e WHERE e.id = r.earned_entry_id) AS shop
        FROM program_rewards r WHERE r.program_id = ${input.programId} AND r.status = 'earned'
    ), timed AS (
      SELECT b.*, ${input.at}::timestamptz - (((b.n - 1) / ${input.sameTime ?? 1}) || ' seconds')::interval AS t FROM base b
    )
    INSERT INTO reward_collection_attempts (retailer_id, reward_id, program_id, shop_id, cashier_id, status, verified_at,
      active_until, ended_at, end_reason, confirmed_by, confirmed_at, operation_key)
    SELECT retailer_id, id, program_id, shop, ${input.cashierId}::uuid, 'confirmed', t - interval '1 minute', t,
           t, 'customer_confirmed', customer_id, t, 'vol-col-' || id
      FROM timed
    RETURNING id`.execute(db);
  await sql`
    UPDATE program_rewards r
       SET status = 'collected', collected_at = a.confirmed_at, collected_shop_id = a.shop_id, collected_attempt_id = a.id
      FROM reward_collection_attempts a
     WHERE a.reward_id = r.id AND a.status = 'confirmed' AND a.operation_key LIKE 'vol-col-%'
       AND r.program_id = ${input.programId} AND r.status = 'earned'`.execute(db);
  return rows.map((row) => row.id);
}

/** `count` transactional notices for one customer's reward, in groups sharing one delivery instant. */
export async function seedNotices(
  db: Kysely<Database>,
  input: {
    customerId: string;
    rewardId: string;
    retailerId: string;
    count: number;
    now: Date;
    sameTime?: number;
  },
) {
  await sql`
    INSERT INTO customer_notices (customer_id, retailer_id, kind, reward_id, outbox_event_id, delivered_at)
    SELECT ${input.customerId}::uuid, ${input.retailerId}::uuid,
           (ARRAY['reward_paused', 'reward_resumed', 'return_recorded', 'pickup_available'])[1 + i % 4],
           ${input.rewardId}::uuid, gen_random_uuid(),
           ${input.now}::timestamptz - ((i / ${input.sameTime ?? 5}) || ' seconds')::interval
      FROM generate_series(1, ${input.count}::int) AS i`.execute(db);
}

/** What a reward of `seedCustomerRewards` is, in turn; the first, second and fourth can still be collected. */
export const REWARD_STATES = ['available', 'paused', 'ended', 'honored'] as const;

/**
 * `count` rewards of ONE customer, each from a program of its own (a program gives a customer one reward), in the
 * states of `REWARD_STATES` in turn: available; paused; of a program that has ended; of a program that has ended,
 * with the customer's own later deadline (owner decision 75, C4.2-R03).
 */
export async function seedCustomerRewards(
  db: Kysely<Database>,
  input: {
    tag: string;
    customerId: string;
    retailerId: string;
    brandId: string;
    shopId: string;
    ownerId: string;
    count: number;
    now: Date;
  },
) {
  const name = `Volume ${input.tag} `;
  const later = '2027-07-15T19:00:00Z';
  await db.transaction().execute(async (trx) => {
    await sql`
      INSERT INTO programs (retailer_id, brand_id, name, emblem, mechanic, threshold, stamps_per_item, qualifying_item,
        reward_kind, reward_description, sharing, return_policy, time_zone, start_date, end_date, end_cutoff,
        starts_at, ends_at, created_by, created_at, updated_by, updated_at)
      SELECT ${input.retailerId}, ${input.brandId}, ${name} || lpad(i::text, 5, '0'), 'cup', 'stamps', 2, 1, 'Coffee cup',
             'item', 'Free coffee', 'sharing', 'pause_until_requalified', 'Asia/Beirut', '2027-05-01',
             (e.ends AT TIME ZONE 'Asia/Beirut')::date, '22:00', '2027-04-30T21:00:00Z', e.ends,
             ${input.ownerId}, now(), ${input.ownerId}, now()
        FROM generate_series(0, ${input.count}::int - 1) AS i
        CROSS JOIN LATERAL (SELECT CASE WHEN i % 4 >= 2 THEN ${input.now}::timestamptz - interval '1 hour'
                                        ELSE ${later}::timestamptz END AS ends) e`.execute(trx);
    const seeded = sql`p.retailer_id = ${input.retailerId} AND p.name LIKE ${`${name}%`}`;
    await sql`INSERT INTO program_shops (program_id, retailer_id, brand_id, shop_id)
              SELECT p.id, p.retailer_id, p.brand_id, ${input.shopId} FROM programs p WHERE ${seeded}`.execute(
      trx,
    );
    await sql`UPDATE programs p SET status = 'published', current_version = 1, published_at = now(), published_by = ${input.ownerId}
              WHERE ${seeded}`.execute(trx);
    await sql`INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, created_by, created_at)
              SELECT p.id, p.retailer_id, 1, 'publication', program_terms_snapshot(p), ARRAY[${input.shopId}]::uuid[], p.ends_at,
                     ${input.ownerId}, now() FROM programs p WHERE ${seeded}`.execute(trx);
    const source = `vol-${input.tag}`;
    await sql`INSERT INTO ledger_entries (retailer_id, program_id, program_version, customer_id, shop_id, entry_kind, quantity,
                source_kind, source_ref, earning_inputs, occurred_at, recorded_at)
              SELECT p.retailer_id, p.id, 1, ${input.customerId}, ${input.shopId}, 'earn', 2, 'synthetic',
                     ${source} || '-' || p.id, '{"itemCount":2}', now() - interval '3 days', now() - interval '3 days'
                FROM programs p WHERE ${seeded}`.execute(trx);
    await sql`INSERT INTO program_progress (program_id, retailer_id, customer_id, balance, entry_count, last_entry_id, completed_at, updated_at)
              SELECT program_id, retailer_id, customer_id, 2, 1, id, recorded_at, recorded_at
                FROM ledger_entries WHERE source_ref LIKE ${`${source}-%`}`.execute(trx);
    await sql`INSERT INTO program_rewards (program_id, retailer_id, customer_id, program_version, earned_entry_id, earned_at,
                status, paused_at, individual_collect_until)
              SELECT l.program_id, l.retailer_id, l.customer_id, 1, l.id, l.recorded_at,
                     CASE WHEN n % 4 = 1 THEN 'paused' ELSE 'earned' END,
                     CASE WHEN n % 4 = 1 THEN now() END,
                     CASE WHEN n % 4 = 3 THEN ${input.now}::timestamptz + interval '7 days' END
                FROM ledger_entries l
                JOIN programs p ON p.id = l.program_id
                CROSS JOIN LATERAL (SELECT right(p.name, 5)::int AS n) x
               WHERE l.source_ref LIKE ${`${source}-%`}`.execute(trx);
  });
}
