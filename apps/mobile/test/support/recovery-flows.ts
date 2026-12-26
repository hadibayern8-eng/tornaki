import {
  createCheckoutFlow,
  type CheckoutCall,
  type CheckoutState,
  type SentCommand,
} from '../../src/checkout-flow';
import { createCollectionFlow } from '../../src/collection-flow';
import { flush } from './controls';
import { FakeCollections } from './fake-collections';
import { FakeSales, NOW, saleId } from './fake-sales';

/**
 * The two cashier flows as the recovery tests drive them (owner decisions 65A and 65B): over a fake server
 * that applies a key once, with every action a control that forgot to be disabled could still call.
 */
const PROGRAMS = [
  { programId: 'p1', input: { kind: 'item_quantity' as const, reuseKey: 'item:Cup' } },
  { programId: 'p2', input: { kind: 'eligible_spend' as const, currency: 'USD' as const } },
];
type Form = Extract<CheckoutState, { kind: 'form' }>;
type Sale = Extract<CheckoutState, { kind: 'sale' }>;

export function checkout(
  api = new FakeSales(),
  options: {
    shopId?: string;
    prefix?: string;
    unresolved?: Map<string, SentCommand>;
    call?: CheckoutCall;
    sleep?: (ms: number) => Promise<void>;
  } = {},
) {
  let id = 0;
  let locale: 'en' | 'ar' = 'en';
  const flow = createCheckoutFlow({
    call: options.call ?? api.call,
    shopId: options.shopId ?? 's1',
    programs: PROGRAMS as never,
    locale: () => locale,
    newId: () => `${options.prefix ?? options.shopId ?? 'op'}-${(id += 1)}`,
    sleep: options.sleep ?? (() => new Promise(() => undefined)),
    now: () => Date.parse(NOW),
    ...(options.unresolved ? { unresolved: options.unresolved } : {}),
  });
  const type = (quantity: string) => flow.setField((fields) => ({ ...fields, programs: { p1: quantity } }));
  return {
    api,
    flow,
    type,
    speak: (next: 'en' | 'ar') => (locale = next),
    form: () => flow.getState() as Form,
    sale: () => flow.getState() as Sale,
    /** Every action that could leave the form, change it or start something else. */
    everyWayOut: async () => {
      flow.back();
      flow.leave();
      flow.done();
      type('7');
      flow.setField((fields) => ({ ...fields, offerId: 'other', receiptReference: 'R-7' }));
      flow.open('p2');
      await Promise.all([
        flow.show(saleId(1)),
        flow.openParked(),
        flow.openReconciliation(),
        flow.reloadList(),
      ]);
      await Promise.all([flow.edit(), flow.regenerate(), flow.voidSale('bill_cancelled'), flow.retry()]);
      flow.pause();
      flow.resumeVisible();
      await flush();
    },
  };
}

export function collection(api = new FakeCollections(), call: CheckoutCall = api.call) {
  let id = 0;
  let time = Date.parse(NOW);
  let timer: { run: () => void; ms: number } | null = null;
  const flow = createCollectionFlow({
    call,
    shopId: 's1',
    newId: () => `key-${(id += 1)}`,
    now: () => time,
    setTimer: (run, ms) => (timer = { run, ms }),
    clearTimer: () => (timer = null),
  });
  const verify = async (code = 'ABCDEF') => {
    flow.open('p1');
    flow.setCode(code);
    await flow.verify();
  };
  return {
    api,
    flow,
    verify,
    timer: () => timer,
    /** Lets the next read run, `ms` later. */
    async tick() {
      const next = timer as { run: () => void; ms: number } | null;
      timer = null;
      time += next?.ms ?? 0;
      next?.run();
      await flush();
    },
    everyWayOut() {
      flow.back();
      flow.close();
      flow.open('p2');
      flow.setCode('ZZZZZZ');
      flow.setForeground(false);
      flow.setForeground(true);
    },
  };
}
