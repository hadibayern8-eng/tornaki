import type { CheckoutCall, SaleView } from '../../src/checkout-flow';
import { gate, type Gate } from './controls';

export const NOW = '2027-06-01T10:00:00.000Z';

export function saleView(patch: Partial<SaleView> = {}): SaleView {
  return {
    id: 'sale-1',
    reference: 'ABCD2345',
    status: 'issued',
    version: 1,
    purchasedAt: NOW,
    offerStatus: 'none',
    offerRefusal: null,
    offer: null,
    posCanPark: true,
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
    serverTime: NOW,
    ...patch,
  };
}

/** The states of `releasesCashier` in packages/domain/src/checkout/state.ts. */
const releases = (sale: SaleView) =>
  ['claimed', 'settled', 'voided', 'expired', 'parked'].includes(sale.status) ||
  (sale.status === 'scanned' && sale.offerStatus !== 'open');

const AFTER: Record<string, Partial<SaleView>> = {
  qr: { status: 'issued' },
  edit: { status: 'editing' },
  park: { status: 'parked' },
  resume: { status: 'scanned' },
  'finish-without-offer': { offerStatus: 'closed_without_offer' },
  'confirm-paid': { status: 'settled' },
  void: { status: 'voided' },
};

type Failure = 'before' | 'after' | { code: string; status: number };

/**
 * The sales API as the navigation tests need it: every key is applied once and replayed after that, as
 * the server does, and what was really recorded is kept in `effects`. The test decides which request
 * is held at a gate, never reaches the server (`before`) or is applied with its answer lost (`after`).
 */
export class FakeSales {
  sales = new Map<string, SaleView>();
  /** One entry per purchase created or command applied, never per request. */
  effects: string[] = [];
  requests: { method: string; path: string; key?: string; body?: unknown }[] = [];
  private applied = new Map<string, string>();
  private failures = new Map<string, Failure[]>();
  private holds = new Map<string, ReturnType<typeof gate>>();

  add(patch: Partial<SaleView> = {}) {
    const sale = saleView(patch);
    this.sales.set(sale.id, { ...sale, releasesCashier: releases(sale) });
  }
  /** Something else moved the sale: the customer, another device, the clock. */
  change(id: string, patch: Partial<SaleView>) {
    const sale = this.sales.get(id) as SaleView;
    const next = { ...sale, ...patch, version: sale.version + 1 };
    this.sales.set(id, { ...next, releasesCashier: releases(next) });
  }
  /** `name`: `create` or a command. */
  fail(name: string, failure: Failure) {
    this.failures.set(name, [...(this.failures.get(name) ?? []), failure]);
  }
  hold(name: string): Gate {
    const held = gate();
    this.holds.set(name, held);
    return held;
  }
  keys = (name: string) =>
    this.requests
      .filter(({ method, path }) => method === 'POST' && this.nameOf(path) === name)
      .map(({ key }) => key);
  get writes() {
    return this.requests.filter(({ method }) => method === 'POST').length;
  }

  private nameOf = (path: string) =>
    path.endsWith('/sales') ? 'create' : (path.split('/').at(-1) as string);

  call: CheckoutCall = async <T>(
    method: string,
    path: string,
    headers?: Record<string, string>,
    body?: unknown,
  ) => {
    const key = headers?.['idempotency-key'];
    this.requests.push({ method, path, ...(key ? { key } : {}), body });
    if (path.endsWith('/offers')) return { offers: [] } as T;
    // The long poll answers only through a change the test makes and a new read.
    if (path.includes('/status?since=')) return new Promise<T>(() => undefined);
    if (path.includes('scope='))
      return {
        sales: [...this.sales.values()].filter(({ status }) =>
          (path.includes('scope=open') ? ['parked', 'approved'] : ['parked', 'approved', 'scanned']).includes(
            status,
          ),
        ),
        nextCursor: null,
      } as T;
    if (method === 'GET') return { sale: this.sales.get(path.split('/')[3] as string) } as T;

    const name = this.nameOf(path);
    const held = this.holds.get(name);
    if (held) {
      this.holds.delete(name);
      held.arrive();
      await held.opened;
    }
    const failure = this.failures.get(name)?.shift();
    if (failure === 'before') throw { code: 'network' };
    if (typeof failure === 'object') throw failure;
    const replay = this.applied.get(key as string);
    const id = replay ?? this.apply(name, path, body);
    this.applied.set(key as string, id);
    if (failure === 'after') throw { code: 'network' };
    const sale = this.sales.get(id) as SaleView;
    const issues = (name === 'create' || name === 'qr') && !replay;
    return {
      sale,
      qr: issues ? { token: 'tq_x', claimUrl: 'http://w/c/#t=tq_x', deadline: sale.qrDeadline } : null,
    } as T;
  };

  private apply(name: string, path: string, body: unknown): string {
    if (name === 'create') {
      const id = `sale-${this.sales.size + 1}`;
      this.add({ id });
      this.effects.push(`create ${id}`);
      return id;
    }
    const id = path.split('/')[3] as string;
    const sale = this.sales.get(id) as SaleView;
    if ((body as { expectedVersion?: number }).expectedVersion !== undefined)
      if ((body as { expectedVersion: number }).expectedVersion !== sale.version)
        throw { code: 'sale_version_conflict', status: 409, details: { sale } };
    this.change(id, AFTER[name] as Partial<SaleView>);
    this.effects.push(`${name} ${id}`);
    return id;
  }
}
