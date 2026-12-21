import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYNTHETIC_TENANTS } from '@tornaki/db';
import { loadWorkerConfig } from '../src/config.js';
import {
  resetTestDatabase,
  startNode,
  testDatabaseUrl,
  testPool,
  waitFor,
} from '../../../tests/support/integration.js';

/**
 * The built worker's billing loop: an accounting event committed by a settlement is posted to
 * the local accounting sink exactly once, and a retailer notice is emailed to the billing
 * contact while WhatsApp is skipped for a retailer who did not opt in.
 */
const pool = testPool();
const A = SYNTHETIC_TENANTS.retailerA.id;

beforeAll(async () => {
  await resetTestDatabase(pool);
});

afterAll(async () => {
  await pool.end();
});

describe('billing worker', () => {
  it('refuses fake billing providers outside local and test', () => {
    expect(() =>
      loadWorkerConfig({ APP_ENV: 'production', DATABASE_URL: 'postgres://x', ACCOUNTING_MODE: 'fake' }),
    ).toThrow(/ACCOUNTING_MODE/);
    expect(() =>
      loadWorkerConfig({ APP_ENV: 'test', DATABASE_URL: 'postgres://x', PAYMENT_GATEWAY_MODE: 'fake' }),
    ).toThrow(/PAYMENT_WEBHOOK_SECRET/);
  });

  it('posts accounting once and delivers notices from the outbox', async () => {
    await pool.query(
      "UPDATE retailers SET billing_email = 'billing@a.example.invalid', country_code = 'LB' WHERE id = $1",
      [A],
    );
    const event = await pool.query(
      `INSERT INTO accounting_events (retailer_id, kind, source_id, amount_minor, currency, payload, status, created_at)
       VALUES ($1, 'invoice_settled', gen_random_uuid(), 10000, 'USD', '{}', 'pending', now()) RETURNING id`,
      [A],
    );
    const id = event.rows[0].id as string;
    const accounting = await pool.query<{ id: string }>(
      `INSERT INTO outbox (topic, payload) VALUES ('accounting.post', $1), ('accounting.post', $1) RETURNING id`,
      [JSON.stringify({ accountingEventId: id })],
    );
    const notice = await pool.query(
      `INSERT INTO retailer_notices (retailer_id, kind, details, created_at) VALUES ($1, 'payment_confirmed', '{}', now()) RETURNING id`,
      [A],
    );
    const notification = await pool.query<{ id: string }>(
      `INSERT INTO outbox (topic, payload) VALUES ('notification.retailer', $1) RETURNING id`,
      [JSON.stringify({ noticeId: notice.rows[0].id, retailerId: A, kind: 'payment_confirmed' })],
    );
    const seeded = [...accounting.rows, ...notification.rows].map((row) => row.id);
    expect(seeded).toHaveLength(3);

    const accountingDir = await mkdtemp(join(tmpdir(), 'tornaki-worker-odoo-'));
    const mailbox = await mkdtemp(join(tmpdir(), 'tornaki-worker-mail-'));
    const worker = startNode('apps/worker/dist/main.js', {
      APP_ENV: 'test',
      DATABASE_URL: testDatabaseUrl(),
      WORKER_ID: 'worker-billing-test',
      HEARTBEAT_INTERVAL_MS: '1000',
      BILLING_INTERVAL_MS: '1000',
      EMAIL_MODE: 'local',
      LOCAL_MAILBOX_DIR: mailbox,
      ACCOUNTING_MODE: 'fake',
      LOCAL_ACCOUNTING_DIR: accountingDir,
    });
    try {
      await waitFor(
        async () => {
          const { rows } = await pool.query('SELECT status FROM accounting_events WHERE id = $1', [id]);
          return rows[0]?.status === 'posted' ? true : undefined;
        },
        { what: `accounting posted. Output:\n${worker.output()}` },
      );
      await waitFor(async () => ((await readdir(mailbox)).length > 0 ? true : undefined), {
        what: 'notice emailed',
      });
      // The worker marks an event published only after delivering it, in a statement of its own: the
      // posted event and the email can be seen before the marks (owner decision 45, P04-15).
      const isPublished = async () => {
        const { rows } = await pool.query<{ id: string }>(
          'SELECT id FROM outbox WHERE id = ANY ($1::bigint[]) AND published_at IS NOT NULL AND dead_at IS NULL',
          [seeded],
        );
        return rows.length === seeded.length ? true : undefined;
      };
      await waitFor(isPublished, { what: `the seeded events published. Output:\n${worker.output()}` });
      expect(await readdir(accountingDir)).toEqual([`${id}.json`]);
      expect(await readdir(mailbox)).toHaveLength(1);
      const deliveries = await pool.query(
        'SELECT channel, status, detail FROM notification_deliveries ORDER BY channel',
      );
      expect(deliveries.rows).toEqual([
        { channel: 'email', status: 'sent', detail: null },
        { channel: 'whatsapp', status: 'skipped', detail: 'not_opted_in' },
      ]);
      const published = await pool.query(
        'SELECT count(*)::int AS n FROM outbox WHERE published_at IS NOT NULL',
      );
      expect(published.rows[0].n).toBe(3);
    } finally {
      await worker.stop();
    }
  });
});
