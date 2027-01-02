import { releasesCashier } from '@tornaki/domain/checkout';
import type { PurchaseInputs } from '@tornaki/domain/programs';
import type { CheckoutCall, SaleView } from '../../src/checkout-flow';
import { gate, type Gate } from './controls';

export const NOW = '2027-06-01T10:00:00.000Z';

/** The IDs and tokens the API issues have a fixed form, and the app refuses any other. */
export const saleId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** The `n`th purchase QR, as the answer that issues it carries it. */
export function purchaseQr(n = 1, deadline = '2027-06-01T10:05:00.000Z') {
  const token = `tq_${String(n).padStart(43, 'x')}`;
  return { token, claimUrl: `http://web/c/#t=${token}`, deadline };
}

/** When the QR of every sale here ends, unless a test says otherwise. */
const DEADLINE = '2027-06-01T10:05:00.000Z';
export const OFFER = {
  id: 'o1',
  title: 'First coffee',
  valueMinor: 500,
  currency: 'USD' as const,
  earnsLoyalty: true,
};
/** The statuses that only a sale with an offer reaches, and what has become of the offer then. */
const OFFER_IN: Partial<Record<SaleView['status'], SaleView['offerStatus']>> = {
  parked: 'open',
  approved: 'approved',
  settled: 'settled',
};

/**
 * A sale as the API sends it. What a test does not say follows from what it does, as in `cashierViews`: the
 * offer, the QR's end and whether the cashier is released (owner decision 65C).
 */
export function saleView(patch: Partial<SaleView> = {}): SaleView {
  const status = patch.status ?? 'issued';
  const offerStatus = patch.offerStatus ?? OFFER_IN[status] ?? 'none';
  const reconciledByOutage = patch.reconciledByOutage === true;
  return {
    id: saleId(1),
    reference: 'ABCD2345',
    shopId: 's1',
    version: 1,
    purchasedAt: NOW,
    offerRefusal: null,
    posCanPark: true,
    parkExpiresAt: null,
    pendingClaimExpiresAt: null,
    receiptRequired: false,
    receiptReference: null,
    tillId: null,
    inputs: { programs: [{ programId: 'p1', itemCount: 2 }] },
    credits: [],
    voidReason: null,
    serverTime: NOW,
    offer: offerStatus === 'none' ? null : OFFER,
    qrDeadline: status === 'issued' ? DEADLINE : null,
    releasesCashier: releasesCashier({ status, offerStatus, reconciledByOutage }),
    ...patch,
    status,
    offerStatus,
  };
}

/** The same sale one version later: a command, the customer or a sweep moved it. */
export function moved(sale: SaleView, patch: Partial<SaleView>): SaleView {
  const status = patch.status ?? sale.status;
  const held = sale.offerStatus === 'open' || sale.offerStatus === 'approved';
  const left = status === 'voided' && held ? 'released' : sale.offerStatus;
  // Derived again from the new state.
  const { offer: _offer, qrDeadline: _deadline, releasesCashier: _releases, ...kept } = sale;
  return saleView({
    ...kept,
    offerStatus: OFFER_IN[status] ?? left,
    ...patch,
    version: sale.version + 1,
  });
}

const AFTER: Record<string, Partial<SaleView>> = {
  qr: { status: 'issued' },
  edit: { status: 'editing' },
  park: { status: 'parked' },
  resume: { status: 'scanned' },
  'finish-without-offer': { offerStatus: 'closed_without_offer' },
  'confirm-paid': { status: 'settled' },
  void: { status: 'voided' },
};

/** The server's answer for programs that share: one stamp an item, one point a dollar, one visit. */
export function previewOf(inputs: PurchaseInputs) {
  const { currency, transactionSpendMinor, programs = [] } = inputs;
  const credited = programs.map(({ programId, itemCount, eligibleSpendMinor }) => ({
    programId,
    name: `Program ${programId}`,
    version: 1,
    ...(itemCount === undefined
      ? {
          template: 'spend_target',
          quantity: Math.floor((eligibleSpendMinor ?? 0) / 100),
          inputs: { spendMinor: eligibleSpendMinor, currency },
        }
      : { template: 'item_stamp_card', quantity: itemCount, inputs: { itemCount } }),
  }));
  const visit = {
    programId: 'visits',
    name: 'Visits',
    version: 1,
    template: 'visit_card',
    quantity: 1,
    inputs: { transactionSpendMinor, currency },
  };
  return {
    automatic: true,
    options: [
      {
        kind: 'sharing_set',
        programs: transactionSpendMinor === undefined ? credited : [...credited, visit],
      },
    ],
    excluded: [],
    evaluatedAt: NOW,
  };
}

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
  /** What the purchase review asked, apart from `requests`: asking changes nothing. */
  previews: PurchaseInputs[] = [];
  /** Answers the next questions of the review instead of the usual answer. */
  preview: ((inputs: PurchaseInputs) => unknown) | null = null;
  /** What every new purchase carries besides what follows from its request. */
  created: Partial<SaleView> = {};
  /** How many long polls still answer. */
  polls = 0;
  private applied = new Map<string, string>();
  private failures = new Map<string, Failure[]>();
  private holds = new Map<string, ReturnType<typeof gate>>();

  add(patch: Partial<SaleView> = {}) {
    const sale = saleView(patch);
    this.sales.set(sale.id, sale);
  }
  /** Something else moved the sale: the customer, another device, the clock. */
  change(id: string, patch: Partial<SaleView>) {
    this.sales.set(id, moved(this.sales.get(id) as SaleView, patch));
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
    if (path.endsWith('/program-selection')) {
      this.previews.push(body as PurchaseInputs);
      return (await (this.preview ?? previewOf)(body as PurchaseInputs)) as T;
    }
    const key = headers?.['idempotency-key'];
    this.requests.push({ method, path, ...(key ? { key } : {}), body });
    if (path.endsWith('/offers')) return { offers: [] } as T;
    // The long poll waits for ever, unless the test lets some answer with the sale as it is.
    if (path.includes('/status?since=')) {
      if (this.polls === 0) return new Promise<T>(() => undefined);
      this.polls -= 1;
    }
    if (path.includes('scope='))
      return {
        sales: [...this.sales.values()].filter(
          ({ status, shopId }) =>
            shopId === path.split('/')[3] &&
            (path.includes('scope=open')
              ? ['parked', 'approved']
              : ['parked', 'approved', 'scanned']
            ).includes(status),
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
    return {
      sale,
      ...(name === 'create' || name === 'qr' ? { qr: replay ? null : purchaseQr() } : {}),
      replayed: replay !== undefined,
    } as T;
  };

  private apply(name: string, path: string, body: unknown): string {
    if (name === 'create') {
      const id = saleId(this.sales.size + 1);
      const offered = (body as { offerId?: string } | undefined)?.offerId !== undefined;
      this.add({
        id,
        shopId: path.split('/')[3] as string,
        ...(offered ? { offerStatus: 'open' } : {}),
        ...this.created,
      });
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
