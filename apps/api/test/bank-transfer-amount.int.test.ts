import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  FakePaymentGateway,
  selectPlan,
  startFirstTerm,
  type BillingDeps,
} from '@tornaki/billing';
import { createDb } from '@tornaki/db';
import { SystemClock } from '@tornaki/platform';
import {
  api,
  freePort,
  resetTestDatabase,
  startNode,
  TEST_CODE_KEYS,
  testDatabaseUrl,
  testPool,
  waitFor,
  type RunningProcess,
} from '../../../tests/support/integration.js';

/**
 * Owner decision 39 (MI-03): the console's bank-transfer amount is now validated in the browser,
 * and the API's own protections stay exactly as they were. Through the built API and real
 * PostgreSQL: only a positive integer number of minor units equal to the invoice total is
 * recorded, exactly; every malformed, mismatched or unauthorized proposal leaves no row; proposer
 * and approver stay two different people. Synthetic retailer and staff only.
 */
const API = 'apps/api/dist/main.js';
const SECRET = 'synthetic-test-only-webhook-secret-mi03';
const OWNER = '00000000-0000-4000-8000-0000000d0001';
const OPERATOR = '00000000-0000-4000-8000-0000000d000c';
const APPROVER = '00000000-0000-4000-8000-0000000d000d';
const pool = testPool();
const db = createDb(testPool(4));

let apiProcess: RunningProcess;
let base: string;
let deps: BillingDeps;
const tokens = new Map<string, string>();

async function as(persona: string): Promise<string> {
  const cached = tokens.get(persona);
  if (cached) return cached;
  const signIn = await api<{ accessToken: string }>(base, 'POST', '/v1/auth/sessions', {
    body: { credential: ['fake', persona].join('-'), client: 'mobile' },
  });
  expect(signIn.status, JSON.stringify(signIn.body)).toBe(201);
  const verified = await api(base, 'POST', '/v1/auth/mfa/verify', {
    token: signIn.body.accessToken,
    body: { code: '000000' },
  });
  expect(verified.status).toBe(200);
  tokens.set(persona, signIn.body.accessToken);
  return signIn.body.accessToken;
}

beforeAll(async () => {
  await resetTestDatabase(pool);
  const gatewayDir = await mkdtemp(join(tmpdir(), 'tornaki-mi03-gw-'));
  const port = await freePort();
  apiProcess = startNode(API, {
    PORT: String(port),
    APP_ENV: 'test',
    AUTH_MODE: 'fake',
    WHATSAPP_MODE: 'disabled',
    MFA_MODE: 'fake',
    VERIFICATION_CODE_KEYS: TEST_CODE_KEYS,
    DATABASE_URL: testDatabaseUrl(),
    PAYMENT_GATEWAY_MODE: 'fake',
    LOCAL_GATEWAY_DIR: gatewayDir,
    PAYMENT_WEBHOOK_SECRET: SECRET,
    EVIDENCE_STORE_MODE: 'local',
    LOCAL_EVIDENCE_DIR: await mkdtemp(join(tmpdir(), 'tornaki-mi03-evidence-')),
    MALWARE_SCAN_MODE: 'fake',
  });
  base = `http://127.0.0.1:${port}`;
  await waitFor(async () => ((await fetch(`${base}/v1/health/ready`)).ok ? true : undefined), {
    what: `API ready. Output:\n${apiProcess.output()}`,
  });
  const clock = new SystemClock();
  deps = {
    db,
    clock,
    gateway: new FakePaymentGateway(gatewayDir, clock, 'test', SECRET),
    settings: { ...DEFAULT_SETTINGS },
  };
});

afterAll(async () => {
  await apiProcess?.stop();
  await db.destroy();
  await pool.end();
});

/** A synthetic retailer whose first shop was approved now: its three-month invoice is open. */
async function openInvoice() {
  const retailer = await db
    .insertInto('retailers')
    .values({
      legal_name: `Synthetic Transfer Payer ${Date.now()}`,
      is_synthetic: true,
      country_code: 'LB',
      billing_email: 'billing@example.invalid',
      created_by: OWNER,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await selectPlan(deps, {
    actorUserId: OWNER,
    retailerId: retailer.id,
    plan: 'basic',
    term: 3,
    renewalMode: 'manual',
  });
  const invoiceId = (await db
    .transaction()
    .execute((trx) => startFirstTerm(trx, deps, retailer.id))) as string;
  return db.selectFrom('invoices').selectAll().where('id', '=', invoiceId).executeTakeFirstOrThrow();
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Beirut' }).format(new Date());

const transfers = (invoiceId: string) =>
  db.selectFrom('bank_transfers').selectAll().where('invoice_id', '=', invoiceId).execute();

describe('bank-transfer proposal amount over the API (owner decision 39, MI-03)', () => {
  it('records only the exact invoice total from a finance proposer, then needs a different approver', async () => {
    const invoice = await openInvoice();
    const operator = await as('synthetic-finance-operator');
    const approver = await as('synthetic-finance-approver');
    const owner = await as('synthetic-owner-a');
    const total = Number(invoice.total_minor);
    expect(Number.isSafeInteger(total) && total > 0).toBe(true);
    const body = (amountMinor: unknown, bankReference = `SYNTH-MI03-${Date.now()}`) => ({
      invoiceReference: invoice.reference,
      amountMinor,
      bankReference,
      valueDate: today(),
    });
    const propose = (token: string, payload: unknown) =>
      api<{ code?: string; transferId?: string }>(base, 'POST', '/v1/platform/finance/bank-transfers', {
        token,
        body: payload,
      });

    // Malformed amounts: refused by the request schema, before any billing work.
    for (const amountMinor of [
      0,
      -1,
      -total,
      12.5,
      total + 0.5,
      '1250',
      String(total),
      '1e3',
      '0x10',
      '',
      null,
      2 ** 53,
      1e21,
    ]) {
      const result = await propose(operator, body(amountMinor));
      expect(result.status, `${JSON.stringify(amountMinor)} → ${JSON.stringify(result.body)}`).toBe(400);
    }
    expect(await transfers(invoice.id)).toEqual([]);

    // A well-formed amount that is not the invoice total is still refused.
    for (const amountMinor of [total - 1, total + 1, total * 100, Math.floor(total / 100)]) {
      const result = await propose(operator, body(amountMinor));
      expect(result.status).toBe(409);
      expect(result.body.code).toBe('amount_mismatch');
    }
    expect(await transfers(invoice.id)).toEqual([]);

    // Only the finance proposer role may propose.
    expect((await propose(owner, body(total))).status).toBe(403);
    expect((await propose(approver, body(total))).status).toBe(403);
    expect(await transfers(invoice.id)).toEqual([]);

    // The exact total is recorded exactly, in the invoice's own currency.
    const reference = `SYNTH-MI03-OK-${Date.now()}`;
    const accepted = await propose(operator, body(total, reference));
    expect([200, 201], JSON.stringify(accepted.body)).toContain(accepted.status);
    const rows = await transfers(invoice.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: accepted.body.transferId,
      bank_reference: reference,
      currency: invoice.currency,
      status: 'proposed',
      proposed_by: OPERATOR,
    });
    expect(Number(rows[0]?.amount_minor)).toBe(total);

    // Dual control is unchanged: the proposer cannot approve; a different approver can.
    const approve = (token: string) =>
      api(base, 'POST', `/v1/platform/finance/bank-transfers/${accepted.body.transferId}/approve`, {
        token,
        body: { approve: true },
      });
    expect((await approve(operator)).status).toBe(403);
    expect((await approve(approver)).status).toBe(204);
    const settled = await db
      .selectFrom('bank_transfers')
      .selectAll()
      .where('id', '=', accepted.body.transferId as string)
      .executeTakeFirstOrThrow();
    expect(settled).toMatchObject({ status: 'approved', approved_by: APPROVER });
    expect(Number(settled.amount_minor)).toBe(total);
    const paid = await db
      .selectFrom('invoices')
      .select('status')
      .where('id', '=', invoice.id)
      .executeTakeFirstOrThrow();
    expect(paid.status).toBe('paid');
  });
});
