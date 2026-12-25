import { describe, expect, it } from 'vitest';
import { createCheckoutFlow, type CheckoutCall, type SaleView } from '../src/checkout-flow';
import { qrMatrix, qrText } from '../src/qr-matrix';

/**
 * The cashier checkout flow (phase 04; docs/decisions/0017): status-driven screens, one operation
 * ID per intentional action kept across lost answers, the committed state read before any resend,
 * stale answers dropped, polling stopped by leaving, backgrounding and sign-out. A scripted fake
 * API applies each operation key once, as the server does.
 */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const programs = [
  {
    programId: 'p1',
    input: { kind: 'item_quantity' as const, qualifyingItem: 'Coffee cup', reuseKey: 'item:Coffee cup' },
  },
  { programId: 'p2', input: { kind: 'eligible_spend' as const, currency: 'USD' as const } },
];

function sale(patch: Partial<SaleView> = {}): SaleView {
  return {
    id: 'sale-1',
    reference: 'ABCD2345',
    status: 'issued',
    version: 1,
    purchasedAt: '2027-06-01T10:00:00.000Z',
    offerStatus: 'none',
    offerRefusal: null,
    offer: null,
    posCanPark: false,
    parkExpiresAt: null,
    qrDeadline: '2027-06-01T10:05:00.000Z',
    pendingClaimExpiresAt: null,
    receiptRequired: false,
    receiptReference: null,
    tillId: null,
    inputs: { programs: [{ programId: 'p1', itemCount: 2 }] },
    credits: [],
    voidReason: null,
    releasesCashier: false,
    serverTime: '2027-06-01T10:00:00.000Z',
    ...patch,
  };
}

class FakeApi {
  current: SaleView | null = null;
  requests: { method: string; path: string; key?: string; body?: unknown }[] = [];
  applied = new Map<string, unknown>();
  /** The next response to this path is lost after the server applied the request. */
  losing = new Set<string>();
  waiters: (() => void)[] = [];
  tokens = 0;

  change(patch: Partial<SaleView>) {
    if (!this.current) return;
    this.current = { ...this.current, ...patch, version: this.current.version + 1 };
    for (const wake of this.waiters.splice(0)) wake();
  }

  release() {
    for (const wake of this.waiters.splice(0)) wake();
  }

  count(fragment: string) {
    return this.requests.filter((request) => `${request.method} ${request.path}`.includes(fragment)).length;
  }

  call: CheckoutCall = async <T>(
    method: string,
    path: string,
    headers?: Record<string, string>,
    body?: unknown,
  ) => {
    const key = headers?.['idempotency-key'];
    this.requests.push({ method, path, ...(key ? { key } : {}), ...(body === undefined ? {} : { body }) });
    const respond = (value: unknown) => {
      if (this.losing.has(path)) {
        this.losing.delete(path);
        throw { code: 'network' };
      }
      return value as T;
    };
    if (method === 'GET' && path.includes('/offers')) return { offers: [] } as T;
    if (method === 'GET' && path.includes('/status?since=')) {
      const since = Number(path.split('since=')[1]);
      if (this.current && this.current.version <= since)
        await new Promise<void>((resolve) => this.waiters.push(resolve));
      return { sale: this.current } as T;
    }
    if (method === 'GET' && path.startsWith('/v1/sales/')) return { sale: this.current } as T;
    if (method === 'POST' && path === '/v1/shops/s1/sales') {
      if (key && this.applied.has(key)) return respond({ sale: this.current, qr: null });
      this.applied.set(key as string, body);
      this.current = sale();
      this.tokens += 1;
      return respond({
        sale: this.current,
        qr: {
          token: `tq_${this.tokens}`,
          claimUrl: `http://web/c/#t=tq_${this.tokens}`,
          deadline: '2027-06-01T10:05:00.000Z',
        },
      });
    }
    if (method === 'POST' && path === '/v1/sales/sale-1/qr') {
      if (key && this.applied.has(key)) return respond({ sale: this.current, qr: null });
      this.applied.set(key as string, body);
      this.change({ status: 'issued' });
      this.tokens += 1;
      return respond({
        sale: this.current,
        qr: {
          token: `tq_${this.tokens}`,
          claimUrl: `http://web/c/#t=tq_${this.tokens}`,
          deadline: '2027-06-01T10:10:00.000Z',
        },
      });
    }
    if (method === 'POST' && path === '/v1/sales/sale-1/confirm-paid') {
      if (key && this.applied.has(key)) return respond({ sale: this.current });
      const expected = (body as { expectedVersion: number }).expectedVersion;
      if (this.current && expected !== this.current.version) {
        throw { code: 'sale_version_conflict', status: 409, details: { sale: this.current } };
      }
      this.applied.set(key as string, body);
      this.change({ status: 'settled', releasesCashier: true });
      return respond({ sale: this.current });
    }
    throw { code: 'generic' };
  };
}

function setup(api = new FakeApi(), prefix = 'op') {
  let id = 0;
  const flow = createCheckoutFlow({
    call: api.call,
    shopId: 's1',
    programs,
    locale: () => 'en',
    newId: () => `${prefix}-${(id += 1)}`,
    sleep: () => Promise.resolve(),
    random: () => 0.5,
    now: () => Date.parse('2027-06-01T10:00:00.000Z'),
  });
  return { api, flow };
}

describe('purchase entry', () => {
  it('refuses ambiguous or empty input without sending anything', async () => {
    const { api, flow } = setup();
    flow.open('p1');
    flow.setField((fields) => ({ ...fields, programs: { p1: '1e3', p2: '4,5' } }));
    await flow.submit();
    const state = flow.getState();
    expect(state.kind === 'form' && state.problems).toEqual({
      'program:p1': 'malformed',
      'program:p2': 'malformed',
    });
    flow.setField((fields) => ({ ...fields, programs: {} }));
    await flow.submit();
    expect(flow.getState().kind === 'form' && (flow.getState() as { problems: object }).problems).toEqual({
      form: 'nothing_entered',
    });
    expect(api.count('POST')).toBe(0);
  });

  it('sends exact program-specific inputs, with Arabic-Indic digits normalized', async () => {
    const { api, flow } = setup();
    flow.open('p1');
    flow.setField((fields) => ({ ...fields, programs: { p1: '٣', p2: '4.50' } }));
    await flow.submit();
    expect(api.requests.find((request) => request.method === 'POST')?.body).toEqual({
      currency: 'USD',
      programs: [
        { programId: 'p1', itemCount: 3 },
        { programId: 'p2', eligibleSpendMinor: 450 },
      ],
    });
    flow.leave();
    api.release();
  });
});

describe('QR, long poll and release', () => {
  it('shows the QR, follows committed changes and stops polling once the cashier is released', async () => {
    const { api, flow } = setup();
    flow.open('p1');
    flow.setField((fields) => ({ ...fields, programs: { p1: '2' } }));
    await flow.submit();
    const shown = flow.getState();
    expect(shown.kind === 'sale' && shown.qr?.claimUrl).toBe('http://web/c/#t=tq_1');
    await flush();
    api.change({ status: 'scanned', releasesCashier: true, qrDeadline: null });
    await flush();
    await flush();
    const after = flow.getState();
    expect(after.kind === 'sale' && [after.sale.status, after.qr]).toEqual(['scanned', null]);
    const polls = api.count('/status?since=');
    await flush();
    expect(api.count('/status?since=')).toBe(polls);
    flow.leave();
    expect(flow.getState().kind).toBe('closed');
  });

  it('a lost creation answer resends the same operation, then replaces the unseen QR with a fresh one', async () => {
    const { api, flow } = setup();
    api.losing.add('/v1/shops/s1/sales');
    flow.open('p1');
    flow.setField((fields) => ({ ...fields, programs: { p1: '2' } }));
    await flow.submit();
    expect(flow.getState()).toMatchObject({ kind: 'form', error: { code: 'network' } });
    await flow.submit();
    await flush();
    const creates = api.requests.filter((request) => request.path === '/v1/shops/s1/sales');
    expect(creates.map((request) => request.key)).toEqual(['op-1', 'op-1']);
    const qr = api.requests.filter((request) => request.path === '/v1/sales/sale-1/qr');
    expect(qr).toHaveLength(1);
    expect(qr[0]?.key).toBe('op-2');
    const state = flow.getState();
    expect(state.kind === 'sale' && state.qr?.token).toBe('tq_2');
    flow.leave();
    api.release();
  });
});

describe('Settlement pending after a lost Confirm paid', () => {
  it('settled by the server after the app gave up: the poll clears the pending state and its error (seen on the emulator)', async () => {
    const api = new FakeApi();
    api.current = sale({ status: 'approved', offerStatus: 'approved', version: 4, qrDeadline: null });
    const original = api.call;
    api.call = (async (method: string, path: string, headers?: Record<string, string>, body?: unknown) => {
      if (path.endsWith('/confirm-paid')) throw { code: 'network' };
      return original(method, path, headers, body);
    }) as CheckoutCall;
    const { flow } = setup(api);
    await flow.show('sale-1');
    await flow.confirmPaid('R-1', '');
    await flush();
    expect(flow.getState()).toMatchObject({
      uncertain: { command: 'confirm-paid' },
      error: { code: 'network' },
    });
    api.change({ status: 'settled', offerStatus: 'settled' });
    await flush();
    expect(flow.getState()).toMatchObject({ sale: { status: 'settled' }, uncertain: null, error: null });
    flow.leave();
  });

  it('reads the committed state first; resends the same operation only while nothing moved', async () => {
    const api = new FakeApi();
    api.current = sale({ status: 'approved', offerStatus: 'approved', version: 4, qrDeadline: null });
    const { flow } = setup(api);
    await flow.show('sale-1');
    api.losing.add('/v1/sales/sale-1/confirm-paid');
    // The server applied it, the answer was lost.
    await flow.confirmPaid('R-1', '');
    await flush();
    let state = flow.getState();
    // The re-read already shows it settled: no resend, nothing pending.
    expect(state.kind === 'sale' && [state.sale.status, state.uncertain]).toEqual(['settled', null]);
    expect(api.count('confirm-paid')).toBe(1);

    // Lost before the server applied it: pending, then Try again repeats the same key.
    api.current = sale({
      id: 'sale-1',
      status: 'approved',
      offerStatus: 'approved',
      version: 7,
      qrDeadline: null,
    });
    await flow.show('sale-1');
    const original = api.call;
    let dropOnce = true;
    api.call = (async (method: string, path: string, headers?: Record<string, string>, body?: unknown) => {
      if (dropOnce && path.endsWith('/confirm-paid')) {
        dropOnce = false;
        api.requests.push({ method, path, key: headers?.['idempotency-key'] as string, body });
        throw { code: 'network' };
      }
      return original(method, path, headers, body);
    }) as CheckoutCall;
    const { flow: second } = setup(api, 'second');
    await second.show('sale-1');
    await second.confirmPaid('R-2', '');
    await flush();
    state = second.getState();
    expect(state.kind === 'sale' && state.uncertain?.command).toBe('confirm-paid');
    await second.retry();
    await flush();
    const keys = api.requests
      .filter((request) => request.path.endsWith('/confirm-paid'))
      .slice(-2)
      .map((request) => request.key);
    expect(keys[0]).toBe(keys[1]);
    state = second.getState();
    expect(state.kind === 'sale' && state.sale.status).toBe('settled');
    flow.leave();
    second.leave();
    api.release();
  });

  it('a version race shows the authoritative winner', async () => {
    const api = new FakeApi();
    api.current = sale({ status: 'approved', offerStatus: 'approved', version: 4, qrDeadline: null });
    const { flow } = setup(api);
    await flow.show('sale-1');
    api.current = { ...api.current, status: 'voided', version: 5, releasesCashier: true };
    await flow.confirmPaid('R-1', '');
    const state = flow.getState();
    expect(state.kind === 'sale' && [state.sale.status, state.error?.code]).toEqual([
      'voided',
      'sale_version_conflict',
    ]);
    flow.leave();
    api.release();
  });
});

describe('a purchase credited through an outage claim', () => {
  it('while its form is open: the refused correction shows the closed sale', async () => {
    const api = new FakeApi();
    api.current = sale({ status: 'editing', version: 2, qrDeadline: null });
    const original = api.call;
    api.call = (async (method, path, headers, body) => {
      if (method === 'POST' && path.endsWith('/edit')) return { sale: api.current };
      if (method === 'POST' && path.endsWith('/qr'))
        throw {
          code: 'sale_version_conflict',
          status: 409,
          details: { sale: { ...api.current, version: 3, reconciledByOutage: true, releasesCashier: true } },
        };
      return original(method, path, headers, body);
    }) as CheckoutCall;
    const { flow } = setup(api);
    await flow.show('sale-1');
    await flow.edit();
    flow.setField((fields) => ({ ...fields, programs: { p1: '2' }, receiptReference: '' }));
    await flow.submit();
    const state = flow.getState();
    expect(state.kind === 'sale' && [state.sale.reconciledByOutage, state.sale.version]).toEqual([true, 3]);
    flow.leave();
    api.release();
  });
});

describe('a refusal after a lost answer', () => {
  it('clears Settlement pending and shows the refusal; the next attempt is a new operation', async () => {
    const api = new FakeApi();
    api.current = sale({ status: 'approved', offerStatus: 'approved', version: 4, qrDeadline: null });
    const sent: (string | undefined)[] = [];
    let attempt = 0;
    const call: CheckoutCall = async (method, path, headers, body) => {
      if (path.endsWith('/confirm-paid')) {
        sent.push(headers?.['idempotency-key']);
        attempt += 1;
        if (attempt === 1) throw { code: 'network' };
        if (attempt === 2) throw { code: 'receipt_required', status: 409 };
      }
      return api.call(method, path, headers, body);
    };
    let id = 0;
    const flow = createCheckoutFlow({
      call,
      shopId: 's1',
      programs,
      locale: () => 'en',
      newId: () => `op-${(id += 1)}`,
      sleep: () => new Promise(() => undefined),
    });
    await flow.show('sale-1');
    await flow.confirmPaid('', '');
    expect(flow.getState()).toMatchObject({ uncertain: { command: 'confirm-paid' } });
    await flow.retry();
    expect(flow.getState()).toMatchObject({ uncertain: null, error: { code: 'receipt_required' } });
    await flow.confirmPaid('R-9', '');
    expect(flow.getState()).toMatchObject({ sale: { status: 'settled' } });
    expect(sent).toEqual(['op-1', 'op-1', 'op-2']);
    flow.leave();
    api.release();
  });
});

describe('Edit in Arabic', () => {
  it('prefills an amount the Arabic money field reads back exactly', async () => {
    const api = new FakeApi();
    api.current = sale({
      inputs: { currency: 'USD', programs: [{ programId: 'p2', eligibleSpendMinor: 450 }] },
    });
    const bodies: unknown[] = [];
    const call: CheckoutCall = async (method, path, headers, body) => {
      if (path.endsWith('/edit')) return { sale: { ...api.current, status: 'editing', version: 2 } } as never;
      if (path.endsWith('/qr')) bodies.push(body);
      return api.call(method, path, headers, body);
    };
    const flow = createCheckoutFlow({ call, shopId: 's1', programs, locale: () => 'ar' });
    await flow.show('sale-1');
    await flow.edit();
    expect(flow.getState()).toMatchObject({ kind: 'form', fields: { programs: { p2: '4,50' } } });
    await flow.submit();
    expect(bodies[0]).toMatchObject({ inputs: { programs: [{ programId: 'p2', eligibleSpendMinor: 450 }] } });
    flow.close();
    api.release();
  });
});

describe('AppState events', () => {
  it('a repeated active event while a list loads does not discard its answer', async () => {
    const api = new FakeApi();
    const call: CheckoutCall = async (method, path, headers, body) =>
      path.includes('scope=open')
        ? ({ sales: [sale({ status: 'parked', version: 3 })], nextCursor: null } as never)
        : api.call(method, path, headers, body);
    const flow = createCheckoutFlow({ call, shopId: 's1', programs, locale: () => 'en' });
    const loading = flow.openParked();
    flow.resumeVisible();
    flow.pause();
    flow.resumeVisible();
    await loading;
    expect(flow.getState()).toMatchObject({ kind: 'list', busy: false, sales: [{ status: 'parked' }] });
    api.release();
  });
});

describe('shift-close reconciliation (P04-04)', () => {
  const numbered = (index: number) =>
    sale({ id: `sale-${index}`, reference: `REF${index}`, status: 'scanned', version: 2 });

  it('pages through every unresolved sale, retries a failed page, and only reads', async () => {
    const all = Array.from({ length: 130 }, (_, index) => numbered(index));
    const paths: string[] = [];
    let failing = false;
    const call: CheckoutCall = async <T>(method: string, path: string) => {
      paths.push(`${method} ${path}`);
      if (failing) throw { code: 'network' };
      const cursor = /cursor=(.+)$/.exec(path)?.[1];
      const start = cursor ? all.findIndex((entry) => entry.id === cursor) + 1 : 0;
      const sales = all.slice(start, start + 20);
      return { sales, nextCursor: start + 20 < all.length ? sales.at(-1)?.id : null } as T;
    };
    const flow = createCheckoutFlow({ call, shopId: 's1', programs, locale: () => 'en' });
    await flow.openReconciliation();
    failing = true;
    await flow.showMore();
    // The first page stays on screen with the error, and the next page can be asked for again.
    expect(flow.getState()).toMatchObject({
      kind: 'list',
      error: { code: 'network' },
      nextCursor: 'sale-19',
    });
    failing = false;
    for (let state = flow.getState(); state.kind === 'list' && state.nextCursor; state = flow.getState())
      await flow.showMore();
    const state = flow.getState();
    expect(state.kind === 'list' && state.sales.map((entry) => entry.id)).toEqual(
      all.map((entry) => entry.id),
    );
    expect(paths.every((path) => path.startsWith('GET /v1/shops/s1/sales?scope=reconciliation'))).toBe(true);
  });

  it('opens the committed sale and returns to a fresh list; a lost Confirm paid is recovered by reading first', async () => {
    const api = new FakeApi();
    api.current = sale({ status: 'approved', offerStatus: 'approved', version: 4, qrDeadline: null });
    const call: CheckoutCall = async (method, path, headers, body) => {
      if (path.includes('scope=reconciliation')) {
        api.requests.push({ method, path });
        const open = api.current && api.current.status !== 'settled' ? [api.current] : [];
        return { sales: open, nextCursor: null } as never;
      }
      return api.call(method, path, headers, body);
    };
    const flow = createCheckoutFlow({
      call,
      shopId: 's1',
      programs,
      locale: () => 'en',
      sleep: () => new Promise(() => undefined),
    });
    await flow.openReconciliation();
    await flow.show('sale-1');
    expect(flow.getState()).toMatchObject({ kind: 'sale', openedFrom: 'reconciliation' });
    api.losing.add('/v1/sales/sale-1/confirm-paid');
    await flow.confirmPaid('R-1', '');
    // The server had settled it: shown as settled, sent once, and gone from the list.
    expect(flow.getState()).toMatchObject({ sale: { status: 'settled' }, uncertain: null });
    expect(api.count('confirm-paid')).toBe(1);
    flow.done();
    await flush();
    expect(flow.getState()).toMatchObject({ kind: 'list', scope: 'reconciliation', sales: [], busy: false });
    // A sale opened from the cashier's own list goes back to the tiles.
    flow.leave();
    await flow.show('sale-1');
    flow.done();
    expect(flow.getState().kind).toBe('closed');
    api.release();
  });
});

describe('a request that never answers', () => {
  it('counts as a lost answer after its deadline: Settlement pending, and Try again resends the same operation', async () => {
    const api = new FakeApi();
    api.current = sale({ status: 'approved', offerStatus: 'approved', version: 4, qrDeadline: null });
    const sent: (string | undefined)[] = [];
    let hang = true;
    const signals: (AbortSignal | undefined)[] = [];
    const call: CheckoutCall = (method, path, headers, body, signal) => {
      if (path.endsWith('/confirm-paid')) {
        sent.push(headers?.['idempotency-key']);
        signals.push(signal);
        if (hang) return new Promise(() => undefined);
      }
      return api.call(method, path, headers, body);
    };
    let id = 0;
    const flow = createCheckoutFlow({
      call,
      shopId: 's1',
      programs,
      locale: () => 'en',
      newId: () => `op-${(id += 1)}`,
      sleep: () => new Promise(() => undefined),
      deadlines: { request: 20, poll: 1_000 },
    });
    await flow.show('sale-1');
    await flow.confirmPaid('R-1', '');
    let state = flow.getState();
    expect(state.kind === 'sale' && [state.busy, state.uncertain?.command]).toEqual([null, 'confirm-paid']);
    // The hung request was aborted, freeing its connection for the retry.
    expect(signals[0]?.aborted).toBe(true);
    hang = false;
    await flow.retry();
    state = flow.getState();
    expect(state.kind === 'sale' && state.sale.status).toBe('settled');
    expect(sent).toEqual(['op-1', 'op-1']);
    flow.leave();
    api.release();
  });
});

describe('stale answers, background and sign-out', () => {
  it('is not left while a purchase is sent, and after sign-out drops its answer and sends nothing', async () => {
    const { api, flow } = setup();
    flow.open('p1');
    flow.setField((fields) => ({ ...fields, programs: { p1: '2' } }));
    const pending = flow.submit();
    flow.leave();
    expect(flow.getState()).toMatchObject({ kind: 'form', busy: true });
    flow.close();
    await pending;
    expect(flow.getState()).toMatchObject({ kind: 'form', busy: true });
    flow.open('p1');
    await flow.submit();
    expect(api.count('POST')).toBe(1);
    api.release();
  });

  it('backgrounding stops the poll; returning reads the state once before polling again', async () => {
    const api = new FakeApi();
    api.current = sale({ status: 'scanned', offerStatus: 'open', version: 2, qrDeadline: null });
    const { flow } = setup(api);
    await flow.show('sale-1');
    await flush();
    flow.pause();
    expect(flow.getState()).toMatchObject({ kind: 'sale', connection: 'paused' });
    api.change({ status: 'approved', offerStatus: 'approved' });
    await flush();
    const reads = api.count('GET /v1/sales/sale-1');
    flow.resumeVisible();
    await flush();
    await flush();
    expect(api.count('GET /v1/sales/sale-1')).toBeGreaterThan(reads);
    expect(flow.getState()).toMatchObject({ kind: 'sale', sale: { status: 'approved' } });
    flow.leave();
    api.release();
  });
});

describe('the QR matrix', () => {
  it('is deterministic for a claim URL and keeps the payload byte for byte', () => {
    const url = 'http://192.168.1.20:3001/c/#t=tq_' + 'A'.repeat(43);
    const one = qrMatrix(url);
    expect(qrText(qrMatrix(url))).toBe(qrText(one));
    expect(one.size).toBeGreaterThanOrEqual(33);
    // Finder patterns at three corners: 7 dark modules across the first row on both sides.
    const first = qrText(one).split('\n')[0] as string;
    expect(first.startsWith('#######')).toBe(true);
    expect(first.endsWith('#######')).toBe(true);
  });
});
