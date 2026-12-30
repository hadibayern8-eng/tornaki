import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import type { CheckoutCall } from '../src/checkout-flow';
import { createCustomerFlow } from '../src/customer-flow';
import { createVerificationFlow } from '../src/deletion/verification-flow';
import { createTransport } from '../src/transport';

/**
 * Confirming with a provider for a deletion request, by the app's own flows and transport against the built API on real
 * PostgreSQL (owner decision 75C, C4.2-01): one confirmation stays one, also when its answer is lost. The rules are in
 * apps/api/test/deletion-proof.int.test.ts, every other answer in deletion-verification.test.ts. Synthetic people only.
 */
const pool = testPool();
let running: RunningProcess;
let base: string;

beforeAll(async () => {
  await resetTestDatabase(pool);
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  running = startNode('apps/api/dist/main.js', {
    PORT: String(port),
    APP_ENV: 'test',
    AUTH_MODE: 'fake',
    MFA_MODE: 'fake',
    VERIFICATION_CODE_KEYS: TEST_CODE_KEYS,
    TRUST_PROXY_HOPS: '1',
    DATABASE_URL: testDatabaseUrl(),
  });
  await waitFor(async () => ((await fetch(`${base}/v1/health/ready`)).ok ? true : undefined), {
    what: `API ready. Output:\n${running.output()}`,
  });
});
afterAll(async () => {
  await running?.stop();
  await pool.end();
});

describe('one confirmation at a provider', () => {
  it('its answer lost, it is presented again with the same end; used or ended, only a new one counts', async () => {
    const signedIn = await api<{ sessionId: string; accessToken: string }>(
      base,
      'POST',
      '/v1/auth/sessions',
      {
        body: { credential: ['fake', 'synthetic-customer-1'].join('-'), client: 'mobile' },
      },
    );
    const { sessionId, accessToken } = signedIn.body;
    const earlier = (columns: string[]) =>
      pool.query(
        `UPDATE sessions SET ${columns.map((name) => `${name} = ${name} - interval '11 minutes'`).join(', ')} WHERE id = $1`,
        [sessionId],
      );
    await earlier(['authenticated_at']);
    const given = async () =>
      (await pool.query(`SELECT 1 FROM audit_events WHERE action = 'privacy.deletion_proof_given'`)).rowCount;

    const { call: send } = createTransport(base);
    const presented: unknown[] = [];
    let losing = false;
    const call = (async (method, path, headers, body, signal) => {
      if (path.endsWith('/proof')) presented.push(body);
      const answer = await send(method, path, body, accessToken, headers, signal);
      if (losing) throw { code: 'network' };
      return answer;
    }) as CheckoutCall;
    const customer = createCustomerFlow({ call });
    const proof = createVerificationFlow({
      call,
      status: { shown: () => customer.getState().deletion, read: customer.checkDeletion },
    });
    const status = () => {
      const { deletion } = customer.getState();
      if (deletion.status !== 'ready') throw new Error(JSON.stringify(deletion));
      return deletion.value;
    };
    const confirm = async () => {
      const person = proof.getState().people.find(({ id }) => id === 'synthetic-customer-1');
      if (!person) throw new Error(JSON.stringify(proof.getState()));
      await proof.confirmAs(person);
    };

    customer.selectTab('deletion');
    await customer.checkDeletion();
    proof.begin();
    await proof.choose('google', 'en');

    // The server accepts it, and the app hears neither that nor the status.
    losing = true;
    await confirm();
    expect(proof.getState()).toMatchObject({ page: 'verify', error: { code: 'network' } });
    losing = false;
    const { rows } = await pool.query<{ until: Date }>(
      `SELECT deletion_proved_at + interval '10 minutes' AS until FROM sessions WHERE id = $1`,
      [sessionId],
    );
    await confirm();
    expect(proof.getState()).toMatchObject({ page: 'submit', error: null });
    expect(status().verification?.provedUntil).toBe(rows[0]?.until.toISOString());
    expect(presented[1]).toEqual(presented[0]);
    expect(await given()).toBe(1);

    // Ten minutes later it has ended, and nothing brings it back.
    await earlier(['deletion_proved_at', 'deletion_proof_latest']);
    await customer.checkDeletion();
    expect(status().verification?.provedUntil).toBeNull();
    const prove = (body: unknown) =>
      api(base, 'POST', '/v1/me/deletion-request/proof', { token: accessToken, body });
    expect(await prove(presented[0])).toMatchObject({ status: 403, body: { code: 'stale_credential' } });

    // The customer confirms anew, and one request is recorded with it.
    await proof.choose('google', 'en');
    await confirm();
    expect(proof.getState()).toMatchObject({ page: 'submit', error: null });
    expect(await given()).toBe(2);
    await customer.requestDeletion();
    expect(status().request).toMatchObject({ status: 'received', channel: 'app' });
    expect(status().verification?.provedUntil).toBeNull();
    expect(await prove(presented[2])).toMatchObject({ status: 403, body: { code: 'stale_credential' } });
    expect((await pool.query('SELECT 1 FROM deletion_requests')).rowCount).toBe(1);
  });
});
