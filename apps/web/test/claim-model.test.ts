import { describe, expect, it } from 'vitest';
import {
  PENDING_KEY,
  heldByOther,
  isClaimReceipt,
  isPendingView,
  isScanAnswer,
  qrTokenFromHash,
  readPending,
  type PendingClaim,
  type StorageLike,
} from '../lib/claim-model';
import { ClaimStore } from '../lib/claim-store';

/** The mobile-web claim's private state (docs/decisions/0017): fragment token, stored pending claim, operation keys. */
function memory(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}
const TOKEN = `tq_${'A'.repeat(43)}`;
const PENDING = `tp_${'B'.repeat(43)}`;
const now = new Date('2027-06-01T10:00:00Z');

describe('claim link fragment', () => {
  it('accepts only a well-formed token in #t=…', () => {
    expect(qrTokenFromHash(`#t=${TOKEN}`)).toBe(TOKEN);
    expect(qrTokenFromHash(`#t=${TOKEN}&x=1`)).toBeNull();
    expect(qrTokenFromHash('#t=tq_short')).toBeNull();
    expect(qrTokenFromHash('')).toBeNull();
  });
});

const ENDS = '2027-06-02T10:00:00Z';
const scan = (pendingToken = PENDING, scannedAt = 1) => ({ pendingToken, expiresAt: ENDS, scannedAt });

describe('stored pending claim', () => {
  it('keeps one claim with its deadline, drops expired or malformed entries', async () => {
    const storage = memory();
    const claim = await new ClaimStore(storage, null, () => now).remember(null, scan());
    expect(readPending(storage, now)).toEqual(claim);
    expect(readPending(storage, new Date(ENDS))).toBeNull();
    expect(storage.data.has(PENDING_KEY)).toBe(false);
    storage.setItem(PENDING_KEY, '{"pendingToken":"nope"}');
    expect(readPending(storage, now)).toBeNull();
    storage.setItem(PENDING_KEY, 'not json');
    expect(readPending(storage, now)).toBeNull();
  });

  it('reuses the operation key of a choice across retries, and a new claim starts fresh', async () => {
    const { storage, store, claim, begin } = await started();
    const first = await begin(claim, 'user-a', null);
    const refused = await store.release(first.claim);
    expect((await begin(refused, 'user-a', null)).operation).toEqual(first.operation);
    await store.release(first.claim);
    const exclusive = await begin(refused, 'user-a', ['p2']);
    expect(exclusive.operation.key).not.toBe(first.operation.key);
    const other = await store.remember(exclusive.claim, scan(`tp_${'C'.repeat(43)}`, 2));
    expect(other).toEqual({ ...scan(`tp_${'C'.repeat(43)}`, 2), operations: {} });
    expect(readPending(storage, now)).toEqual(other);
    await store.clear(other);
    expect(readPending(storage, now)).toBeNull();
  });
});

async function started() {
  const storage = memory();
  const store = new ClaimStore(storage, null, () => now);
  let counter = 0;
  const newKey = () => `web-${(counter += 1)}`;
  const claim = await store.remember(null, scan());
  const begin = async (from: PendingClaim, account: string, choice: string[] | null) => {
    const { claim: sent, operation } = await store.begin(from, account, choice, newKey);
    if (!operation) throw new Error('nothing to send');
    return { claim: sent, operation };
  };
  return { storage, store, claim, begin, newKey };
}

describe('a claim whose outcome is unknown (P04-14)', () => {
  it('is stored before it is sent, and is the only one that can be sent, even after a reload', async () => {
    const { storage, store, claim, begin } = await started();
    const sent = await begin(claim, 'user-a', ['p2', 'p1']);
    const reloaded = readPending(storage, now) as PendingClaim;
    expect(reloaded.unresolved).toEqual({ key: 'web-1', programIds: ['p2', 'p1'] });
    expect((await begin(reloaded, 'user-a', ['p3'])).operation).toEqual(sent.operation);
    expect((await begin(reloaded, 'user-a', null)).operation).toEqual(sent.operation);
    // The same purchase reopened by its QR code keeps it.
    const reopened = await store.remember(reloaded, scan());
    expect(reopened.unresolved).toEqual(sent.operation);
  });

  it('is never another account, which starts its own operation once the first is settled', async () => {
    const { storage, store, claim, begin, newKey } = await started();
    const sent = await begin(claim, 'user-a', null);
    expect(heldByOther(sent.claim, 'user-b')).toBe(true);
    expect(heldByOther(sent.claim, null)).toBe(true);
    expect(heldByOther(sent.claim, 'user-a')).toBe(false);
    expect((await store.begin(sent.claim, 'user-b', null, newKey)).operation).toBeNull();
    expect(readPending(storage, now)?.unresolved).toEqual(sent.operation);
    const settled = await store.release(sent.claim);
    expect(heldByOther(settled, 'user-b')).toBe(false);
    expect((await begin(settled, 'user-b', null)).operation.key).toBe('web-2');
    expect(readPending(storage, now)).toMatchObject({ account: 'user-b', operations: { '': 'web-2' } });
  });

  it('is dropped from storage when it has no account or is malformed', async () => {
    const { storage, claim } = await started();
    for (const extra of [
      { unresolved: { key: 'web-1', programIds: null } },
      { account: 'user-a', unresolved: { key: 'web-1' } },
      { account: 'user-a', unresolved: { key: 'web-1', programIds: [1] } },
      { account: 'user-a', unresolved: 'web-1' },
    ]) {
      storage.setItem(PENDING_KEY, JSON.stringify({ ...claim, ...extra }));
      expect(readPending(storage, now)?.unresolved).toBeUndefined();
    }
  });
});

describe('a claim receipt', () => {
  const receipt = {
    transactionId: 's-1',
    reference: 'TK-1',
    shop: { id: 'shop-1', name: 'Shop 1' },
    kind: 'ordinary',
    offer: null,
    credits: [{ programId: 'p1', name: 'Coffee', quantity: 1, status: 'credited' }],
  };
  it('is accepted only when complete', () => {
    expect(isClaimReceipt(receipt)).toBe(true);
    expect(isClaimReceipt({ ...receipt, credits: [] })).toBe(true);
    const offer = { title: 'Coffee', valueMinor: 100, currency: 'USD' };
    expect(isClaimReceipt({ ...receipt, kind: 'promotional', offer })).toBe(true);
    for (const broken of [
      undefined,
      null,
      {},
      'receipt',
      { ...receipt, transactionId: undefined },
      { ...receipt, reference: 7 },
      { ...receipt, shop: null },
      { ...receipt, kind: 'other' },
      { ...receipt, offer: undefined },
      { ...receipt, offer: { title: 'Coffee' } },
      { ...receipt, credits: undefined },
      { ...receipt, credits: [{ programId: 'p1' }] },
      { ...receipt, credits: [null] },
    ])
      expect(isClaimReceipt(broken)).toBe(false);
  });
});

/** A program as the API's `selectionView` stores it, with the fields the page does not read. */
const program = (programId: string, name: string, quantity = 1, threshold: number | null = 10) => ({
  programId,
  name,
  template: 'item_stamp_card',
  threshold,
  emblem: 'cup',
  version: 1,
  quantity,
  inputs: { itemCount: quantity },
});
/** A pending view exactly as `ClaimsService` answers a scan (ordinary purchase, automatic). */
const view = {
  transactionId: '3f1c2d4e-0000-4000-8000-000000000001',
  reference: 'TK-7QGWFMBN',
  shop: { id: 'shop-1', name: 'Harbor Pages · Shop 1', brand: 'Harbor Pages' },
  purchasedAt: '2027-06-01T09:55:00.000Z',
  expiresAt: ENDS,
  status: 'open',
  saleStatus: 'scanned',
  selection: {
    automatic: true,
    options: [{ kind: 'sharing_set', programs: [program('p1', 'Harbor coffee card')] }],
    excluded: [],
  },
  offer: null,
  offerRefusal: null,
  serverTime: '2027-06-01T10:00:00.000Z',
};
const answer = (claim: unknown) => ({ pendingToken: PENDING, claim });
type View = typeof view;
const changed = (change: (copy: View & Record<string, unknown>) => void) => {
  const copy = structuredClone(view) as View & Record<string, unknown>;
  change(copy);
  return answer(copy);
};

describe('a scan’s answer (owner decision 48, P04-22)', () => {
  it('is kept when complete: ordinary, promotional, choices, nothing to earn, reopened and finished', () => {
    const promotional = {
      title: 'First coffee',
      kind: 'capped',
      valueMinor: 500,
      currency: 'USD',
      earnsLoyalty: false,
    };
    const choices = {
      automatic: false,
      options: [
        { kind: 'sharing_set', programs: [program('p1', 'Coffee'), program('p2', 'Visits', 1, null)] },
        { kind: 'exclusive', programs: [program('p3', 'Harbor points', 12, 500)] },
        { kind: 'exclusive', programs: [program('p4', '')] },
      ],
      excluded: [{ programId: 'p5', name: 'Old card', reason: 'program_ended' }],
    };
    for (const valid of [
      answer(view),
      changed((copy) => (copy.offer = promotional as never)),
      changed((copy) => (copy.offer = { ...promotional, currency: 'LBP', valueMinor: 0 } as never)),
      changed((copy) => (copy.selection = choices as never)),
      // No program can earn: a purchase without a loyalty option.
      changed((copy) => (copy.selection = { automatic: false, options: [], excluded: [] })),
      // Optional fields the page never reads may be absent.
      changed((copy) => {
        delete (copy as Record<string, unknown>).offerRefusal;
        delete (copy as Record<string, unknown>).serverTime;
        delete (copy.selection as Record<string, unknown>).excluded;
        delete (copy.shop as Record<string, unknown>).id;
      }),
      // Reopened by the same browser, or already claimed, or past its deadline.
      changed((copy) => Object.assign(copy, { status: 'completed', saleStatus: 'claimed' })),
      changed((copy) => Object.assign(copy, { status: 'completed', saleStatus: 'approved' })),
      changed((copy) => Object.assign(copy, { status: 'expired', saleStatus: 'expired' })),
      changed((copy) => (copy.saleStatus = 'parked')),
    ])
      expect(isScanAnswer(valid)).toBe(true);
  });

  it('is refused when anything the page needs is missing, malformed or out of range', () => {
    const bad = (path: (copy: View & Record<string, unknown>) => void) => changed(path);
    const options = (value: unknown) =>
      bad((copy) => ((copy.selection as { options: unknown }).options = value));
    const first = (change: (programs: Record<string, unknown>[]) => void) =>
      bad((copy) => change(copy.selection.options[0]?.programs as unknown as Record<string, unknown>[]));
    const offer = (value: unknown) => bad((copy) => ((copy as { offer: unknown }).offer = value));
    const valid = { title: 'First coffee', valueMinor: 500, currency: 'USD', earnsLoyalty: true };
    const cases: Record<string, unknown> = {
      // Empty, cut off or not an answer at all.
      undefined,
      null: null,
      empty: {},
      text: 'scanned',
      array: [view],
      'no private token': { claim: view },
      'short token': { ...answer(view), pendingToken: 'tp_short' },
      'no claim': answer(undefined),
      'null claim': answer(null),
      // The original finding: a valid token and deadline, and nothing else.
      'token and expiry only': answer({ expiresAt: ENDS }),
      // Missing or malformed transaction information.
      'no transaction': bad((copy) => delete (copy as Record<string, unknown>).transactionId),
      'empty transaction': bad((copy) => (copy.transactionId = '')),
      'no reference': bad((copy) => delete (copy as Record<string, unknown>).reference),
      'numeric reference': bad((copy) => ((copy as Record<string, unknown>).reference = 7)),
      'no purchase time': bad((copy) => delete (copy as Record<string, unknown>).purchasedAt),
      'bad purchase time': bad((copy) => (copy.purchasedAt = 'yesterday')),
      'bad expiry': bad((copy) => (copy.expiresAt = 'soon')),
      'no expiry': bad((copy) => delete (copy as Record<string, unknown>).expiresAt),
      // Shop.
      'no shop': bad((copy) => delete (copy as Record<string, unknown>).shop),
      'null shop': bad((copy) => ((copy as Record<string, unknown>).shop = null)),
      'shop without name': bad((copy) => delete (copy.shop as Record<string, unknown>).name),
      'shop without brand': bad((copy) => delete (copy.shop as Record<string, unknown>).brand),
      // Statuses.
      'unknown claim status': bad((copy) => (copy.status = 'pending')),
      'no claim status': bad((copy) => delete (copy as Record<string, unknown>).status),
      'unknown sale status': bad((copy) => (copy.saleStatus = 'paid')),
      'no sale status': bad((copy) => delete (copy as Record<string, unknown>).saleStatus),
      // Selection.
      'no selection': bad((copy) => delete (copy as Record<string, unknown>).selection),
      'null selection': bad((copy) => ((copy as Record<string, unknown>).selection = null)),
      'no automatic flag': bad((copy) => delete (copy.selection as Record<string, unknown>).automatic),
      'text automatic flag': bad((copy) => ((copy.selection as Record<string, unknown>).automatic = 'yes')),
      'no options': bad((copy) => delete (copy.selection as Record<string, unknown>).options),
      'options as text': options('x'),
      'options as object': options({ 0: view.selection.options[0] }),
      'null option': options([null]),
      'unknown option kind': options([{ kind: 'bundle', programs: [program('p1', 'Coffee')] }]),
      'option without programs': options([{ kind: 'sharing_set' }]),
      'empty sharing set': options([{ kind: 'sharing_set', programs: [] }]),
      'exclusive with two programs': options([
        { kind: 'exclusive', programs: [program('p1', 'A'), program('p2', 'B')] },
      ]),
      // Nested programs.
      'null program': first((programs) => (programs[0] = null as never)),
      'program without id': first((programs) => delete programs[0]?.programId),
      'empty program id': first((programs) => Object.assign(programs[0] ?? {}, { programId: '' })),
      'program without name': first((programs) => delete programs[0]?.name),
      'numeric program name': first((programs) => Object.assign(programs[0] ?? {}, { name: 3 })),
      'no quantity': first((programs) => delete programs[0]?.quantity),
      'text quantity': first((programs) => Object.assign(programs[0] ?? {}, { quantity: '1' })),
      'zero quantity': first((programs) => Object.assign(programs[0] ?? {}, { quantity: 0 })),
      'fractional quantity': first((programs) => Object.assign(programs[0] ?? {}, { quantity: 1.5 })),
      'infinite quantity': first((programs) => Object.assign(programs[0] ?? {}, { quantity: Infinity })),
      'no threshold': first((programs) => delete programs[0]?.threshold),
      'zero threshold': first((programs) => Object.assign(programs[0] ?? {}, { threshold: 0 })),
      'text threshold': first((programs) => Object.assign(programs[0] ?? {}, { threshold: '10' })),
      // Promotional offer.
      'no offer': bad((copy) => delete (copy as Record<string, unknown>).offer),
      'offer as text': offer('First coffee'),
      'offer without title': offer({ ...valid, title: undefined }),
      'offer without value': offer({ ...valid, valueMinor: undefined }),
      'negative offer value': offer({ ...valid, valueMinor: -1 }),
      'fractional offer value': offer({ ...valid, valueMinor: 1.5 }),
      'text offer value': offer({ ...valid, valueMinor: '500' }),
      'unsafe offer value': offer({ ...valid, valueMinor: 2 ** 53 }),
      'unknown currency': offer({ ...valid, currency: 'EUR' }),
      'no currency': offer({ ...valid, currency: undefined }),
      'no loyalty flag': offer({ ...valid, earnsLoyalty: undefined }),
      'text loyalty flag': offer({ ...valid, earnsLoyalty: 'true' }),
    };
    for (const [name, broken] of Object.entries(cases))
      expect({ name, accepted: isScanAnswer(broken) }).toEqual({ name, accepted: false });
  });

  it('is the same rule for a stored claim read again', () => {
    expect(isPendingView(view)).toBe(true);
    expect(isPendingView({ ...view, selection: undefined })).toBe(false);
    expect(isPendingView(null)).toBe(false);
  });
});
