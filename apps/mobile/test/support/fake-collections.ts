import type { CheckoutCall } from '../../src/checkout-flow';
import type { AttemptView } from '../../src/collection-flow';
import { gate, type Gate } from './controls';
import { NOW } from './fake-sales';

type Failure = 'before' | 'after' | { code: string; status: number };
type Name = 'read' | 'verify' | 'qr' | 'cancel' | 'report';

/** A collection link as the API issues it: `/r/#t=` and a 43-character bearer token. */
const LINK = `http://w/r/#t=tc_${'x'.repeat(43)}`;
const OF: Record<string, Name> = {
  'reward-collections': 'verify',
  qr: 'qr',
  cancel: 'cancel',
  'handover-report': 'report',
};

/**
 * The reward collection API as the recovery tests need it: a key is applied once and replayed after
 * that, a code is spent by the verification it reserves for, and a reward has one open attempt. What was
 * really recorded is kept in `effects`. As in FakeSales, the test decides what is held, never arrives
 * (`before`) or is applied with its answer lost (`after`).
 */
export class FakeCollections {
  codes = new Set(['ABCDEF']);
  attempt: AttemptView | null = null;
  effects: string[] = [];
  requests: { method: string; path: string; key?: string; body?: unknown }[] = [];
  private applied = new Set<string>();
  private failures = new Map<Name, Failure[]>();
  private holds = new Map<Name, ReturnType<typeof gate>>();

  fail(name: Name, failure: Failure) {
    this.failures.set(name, [...(this.failures.get(name) ?? []), failure]);
  }
  hold(name: Name): Gate {
    const held = gate();
    this.holds.set(name, held);
    return held;
  }
  /**
   * Something else moved the attempt: the customer or the clock. What a test does not say follows from the
   * status, as in the API: why it ended, and no QR once it is not shown (owner decision 65C).
   */
  change(patch: Partial<AttemptView>) {
    const next = { ...(this.attempt as AttemptView), ...patch };
    const reasons: Partial<Record<AttemptView['status'], string>> = {
      confirmed: 'customer_confirmed',
      cancelled: 'cancelled',
    };
    this.attempt = {
      ...next,
      endReason: patch.endReason ?? reasons[next.status] ?? null,
      qrExpiresAt: next.status === 'qr_issued' ? next.qrExpiresAt : null,
    };
  }
  sent = (name: Name) =>
    this.requests.filter(({ method, path }) => method === 'POST' && this.nameOf(path) === name);
  keys = (name: Name) => this.sent(name).map(({ key }) => key);

  private nameOf = (path: string) => OF[path.split('/').at(-1) as string] as Name;

  call: CheckoutCall = async <T>(
    method: string,
    path: string,
    headers?: Record<string, string>,
    body?: unknown,
  ) => {
    const key = headers?.['idempotency-key'];
    this.requests.push({ method, path, ...(key ? { key } : {}), body });
    const reading = method === 'GET';
    // A read answers with the attempt as it was when it arrived, however late the answer is.
    const read = this.attempt;
    const name: Name = reading ? 'read' : this.nameOf(path);
    const held = this.holds.get(name);
    if (held) {
      this.holds.delete(name);
      held.arrive();
      await held.opened;
    }
    if (reading) return read as T;
    const failure = this.failures.get(name)?.shift();
    if (failure === 'before') throw { code: 'network' };
    if (typeof failure === 'object') throw failure;
    const replay = this.applied.has(key as string);
    if (!replay) this.apply(name, (body ?? {}) as { code?: string });
    this.applied.add(key as string);
    if (failure === 'after') throw { code: 'network' };
    return {
      ...this.attempt,
      ...(name === 'qr' ? { qr: replay ? null : { url: LINK, expiresAt: this.attempt?.qrExpiresAt } } : {}),
    } as T;
  };

  private apply(name: Name, { code = '' }: { code?: string }) {
    if (name === 'verify') {
      if (!this.codes.delete(code)) throw { code: 'reward_code_invalid', status: 404 };
      if (this.attempt && ['reserved', 'qr_issued'].includes(this.attempt.status))
        throw { code: 'reward_reserved', status: 409 };
      this.attempt = attemptView();
    } else {
      const open = ['reserved', 'qr_issued', 'expired'].includes(this.attempt?.status ?? '');
      if (!open) throw { code: 'collection_closed', status: 409 };
      this.change(
        name === 'qr'
          ? {
              status: 'qr_issued',
              endReason: null,
              qrExpiresAt: new Date(Date.parse(NOW) + 300_000).toISOString(),
            }
          : { status: name === 'cancel' ? 'cancelled' : 'handover_review' },
      );
    }
    this.effects.push(name);
  }
}

export const attemptView = (over: Partial<AttemptView> = {}): AttemptView => ({
  shopId: 's1',
  attemptId: '50000000-0000-4000-8000-000000000001',
  status: 'reserved',
  endReason: null,
  reward: {
    programName: 'Coffee card',
    description: 'Free coffee',
    kind: 'item',
    percent: null,
    amountMinor: null,
    currency: null,
  },
  collectionDeadline: '2027-07-15T19:00:00.000Z',
  canReissue: false,
  activeUntil: new Date(Date.parse(NOW) + 600_000).toISOString(),
  qrExpiresAt: null,
  serverTime: NOW,
  ...over,
});
