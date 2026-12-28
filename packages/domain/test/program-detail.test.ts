import { describe, expect, it } from 'vitest';
import {
  continuesWholeWallet,
  isPastProgram,
  isProgramDetail,
  isRewardDetail,
  isRewardSummary,
  isShopsPage,
  isWalletPage,
  isWalletProgram,
} from '../src/rewards/index.js';
import { goesRound } from '../src/list-cursor.js';

/** The loyalty card answers an app may show (owner decision 66). */
const program = {
  id: 'p1',
  name: 'Coffee card',
  brand: 'Cedar Cup',
  balance: 7,
  threshold: 10,
  status: 'active',
  completed: false,
  endsAt: '2026-12-31T20:00:00.000Z',
  timeZone: 'Asia/Beirut',
  returnPolicy: 'honor_until_deadline',
  reward: 'Free coffee',
  earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1 },
};
const detail = {
  program,
  reward: null,
  description: '',
  rewardTerms: { kind: 'item', description: 'Free coffee', percent: null, amountMinor: null, currency: null },
  sharing: 'sharing',
  startsAt: '2026-11-30T22:00:00.000Z',
  extendedFrom: null,
  earningOpen: true,
  shopCount: 1,
  shops: [{ id: 's1', name: 'Hamra' }],
  nextCursor: null,
  serverTime: '2026-12-10T10:00:00.000Z',
};
const reward = {
  id: 'r1',
  programId: 'p1',
  programName: 'Coffee card',
  description: 'Free coffee',
  kind: 'item',
  percent: null,
  amountMinor: null,
  currency: null,
  state: 'available',
  earnedAt: '2026-12-09T10:00:00.000Z',
  deadline: '2026-12-31T20:00:00.000Z',
  individualDeadline: null,
  extendedUntil: null,
  timeZone: 'Asia/Beirut',
  collectedAt: null,
  handoverPending: false,
  handover: null,
  complaint: null,
};
const page = { programs: [program], rewards: [reward], nextCursor: null, serverTime: detail.serverTime };
const FIRST = { view: 'current', after: null } as const;
/** The place of a record in a list, as the API names it. */
const AT = '00000000-0000-4000-8000-0000000000a1';
const EARLIER = '00000000-0000-4000-8000-0000000000a0';

describe('a card', () => {
  it('may be below nothing after a return, or without the rule older answers lacked', () => {
    expect(isWalletProgram(program)).toBe(true);
    expect(isWalletProgram({ ...program, balance: -1 })).toBe(true);
    expect(isWalletProgram({ ...program, earning: undefined })).toBe(true);
  });

  it.each([
    ['name', ''],
    ['brand', null],
    ['balance', 1.5],
    ['balance', '7'],
    ['threshold', 0],
    ['status', 'frozen'],
    ['completed', 1],
    ['endsAt', '2026-12-31'],
    ['earning', null],
    ['earning', { mechanic: 'wheel', threshold: 10 }],
    ['earning', { mechanic: 'points', threshold: 10, currency: 'EUR', unitMinor: 1, pointsPerUnit: 1 }],
  ])('is refused with %s = %j', (field, value) => {
    expect(isWalletProgram({ ...program, [field]: value })).toBe(false);
  });
});

describe('a program’s page', () => {
  it('is accepted whole, for the program asked about', () => {
    expect(isProgramDetail(detail, 'p1')).toBe(true);
    expect(isProgramDetail(detail, 'p2')).toBe(false);
    expect(isProgramDetail(null, 'p1')).toBe(false);
  });

  it.each([
    ['reward', undefined],
    ['reward', { id: 'r1', programId: 'p2', state: 'available', deadline: program.endsAt }],
    ['rewardTerms', { kind: 'discount', description: 'Off', percent: null, amountMinor: null }],
    ['rewardTerms', { kind: 'discount', description: 'Off', percent: null, amountMinor: 5, currency: 'EUR' }],
    ['description', null],
    ['sharing', 'both'],
    ['startsAt', null],
    ['extendedFrom', 'earlier'],
    ['earningOpen', undefined],
    ['shopCount', -1],
    ['shops', [{ id: 's1', name: '' }]],
    ['nextCursor', undefined],
    ['program', { ...program, earning: undefined }],
    ['program', { ...program, returnPolicy: 'none' }],
  ])('is refused with %s = %j', (field, value) => {
    expect(isProgramDetail({ ...detail, [field]: value }, 'p1')).toBe(false);
  });

  it('a page of shops is a list of named shops and a cursor', () => {
    expect(isShopsPage({ shops: [], nextCursor: null })).toBe(true);
    expect(isShopsPage({ shops: null, nextCursor: null })).toBe(false);
    expect(isShopsPage({ shops: [] })).toBe(false);
  });
});

/** Owner decision 66A, C1-03: what each field of a card may hold, and what a whole answer may say. */
describe('a card, field by field', () => {
  it.each([
    ['timeZone', 'Bad/Zone'],
    ['timeZone', 'Beirut'],
    ['timeZone', null],
    ['threshold', 999],
    ['threshold', 1_000_001],
    ['balance', Number.NaN],
    ['balance', 2 ** 53],
    ['name', '   '],
    ['reward', undefined],
    ['emblem', { name: 'cup' }],
    ['endsAt', '2026-02-31T99:00:00.000Z'],
    ['endsAt', '2027-02-30T20:00:00.000Z'],
    ['endsAt', '2027-02-29T20:00:00.000Z'],
    ['endsAt', '2027-04-31T20:00:00+02:00'],
    ['endsAt', '2027-00-10T20:00:00.000Z'],
    ['mechanic', 'visits'],
    ['earning', { mechanic: 'stamps', threshold: 9, stampsPerItem: 1 }],
    ['earning', { mechanic: 'stamps', threshold: 10, stampsPerItem: 11 }],
    ['earning', { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 7 }],
    ['earning', { mechanic: 'visits', threshold: 10, currency: 'USD' }],
    ['earning', { mechanic: 'visits', threshold: 10, currency: 'USD', minSpendMinor: 0 }],
    ['earning', { mechanic: 'points', threshold: 10, currency: 'USD', unitMinor: 1.5, pointsPerUnit: 1 }],
  ])('is refused with %s = %j', (field, value) => {
    expect(isWalletProgram({ ...program, [field]: value })).toBe(false);
  });

  it.each([
    ['no progress yet', { balance: 0 }],
    ['the last day of a leap February', { endsAt: '2028-02-29T20:00:00.000Z' }],
    ['more than the target', { balance: 250 }],
    ['a correction below nothing', { balance: -3 }],
    ['the largest target', { threshold: 1_000_000, earning: undefined }],
    ['a rule from before qualifying items', { earning: { ...program.earning } }],
    ['a zone without a region', { timeZone: 'UTC' }],
    ['an emblem nobody drew', { emblem: 'constructor' }],
    ['a field this version does not know', { colour: 'plum' }],
  ])('stays usable with %s', (_, over) => {
    expect(isWalletProgram({ ...program, ...over })).toBe(true);
  });
});

describe('a reward', () => {
  const percent = { kind: 'discount', percent: 50 };
  const amount = { kind: 'discount', amountMinor: 1050, currency: 'USD' };
  const collected = { state: 'collected', collectedAt: detail.serverTime };
  const later = '2027-01-07T20:00:00.000Z';

  it.each([
    ['as earned', {}],
    ['paused', { state: 'paused' }],
    ['collected', collected],
    ['expired', { state: 'expired' }],
    ['a percentage', percent],
    ['an amount', amount],
    ['an amount in pounds', { ...amount, currency: 'LBP', amountMinor: 100_000_000 }],
    ['a longer pickup', { deadline: later, individualDeadline: later, extendedUntil: later }],
    ['a pickup window inside the program', { individualDeadline: '2026-12-15T20:00:00.000Z' }],
    ['a handover question', { handover: { reviewId: 'v1', reportedAt: later, shop: null } }],
    ['a complaint', { complaint: { id: 'c1', status: 'rejected', reference: 'KQ7MZP2A' } }],
  ])('is accepted: %s', (_, over) => {
    expect(isRewardSummary({ ...reward, ...over })).toBe(true);
  });

  it.each([
    ['id', undefined],
    ['programId', null],
    ['programName', ''],
    ['description', ' '],
    ['kind', 'gift'],
    ['state', 'waiting'],
    ['deadline', undefined],
    ['deadline', '2026-12-31'],
    ['earnedAt', null],
    ['individualDeadline', undefined],
    ['extendedUntil', '2027-01-07T20:00:00.000Z'],
    ['timeZone', 'Bad/Zone'],
    ['collectedAt', undefined],
    ['collectedAt', detail.serverTime],
    ['percent', 50],
    ['currency', 'USD'],
    ['handover', undefined],
    ['handover', { reportedAt: detail.serverTime, shop: null }],
    ['handover', { reviewId: 'v1', reportedAt: 'today', shop: null }],
    ['complaint', { id: 'c1', status: 'lost', reference: 'KQ7MZP2A' }],
  ])('is refused with %s = %j', (field, value) => {
    expect(isRewardSummary({ ...reward, [field]: value })).toBe(false);
  });

  it.each([
    ['collected at no known time', { state: 'collected' }],
    ['a discount of nothing', { kind: 'discount' }],
    ['no percentage at all', { ...percent, percent: 0 }],
    ['more than everything', { ...percent, percent: 101 }],
    ['a percentage and an amount', { ...percent, ...amount }],
    ['an amount without its currency', { ...amount, currency: null }],
    ['another currency', { ...amount, currency: 'EUR' }],
    ['part of a cent', { ...amount, amountMinor: 10.5 }],
    ['more than a discount may be', { ...amount, amountMinor: 100_000_001 }],
  ])('is refused: %s', (_, over) => {
    expect(isRewardSummary({ ...reward, ...over })).toBe(false);
  });

  it('its own page is about that reward, with its shops and reviews', () => {
    const { serverTime } = detail;
    const own = { ...reward, collectedShop: null, shops: detail.shops, cases: [], serverTime };
    const review = { id: 'x1', kind: 'post_collection_return', status: 'open', outcome: null, reason: null };
    expect(isRewardDetail(own, 'r1')).toBe(true);
    expect(isRewardDetail({ ...own, cases: [review] }, 'r1')).toBe(true);
    expect(isRewardDetail(own, 'r2')).toBe(false);
    for (const bad of [
      { shops: null },
      { cases: [{}] },
      { collectedShop: 4 },
      { timeZone: 'Bad/Zone' },
      // Decision 68B: a pickup code is timed by it.
      { serverTime: undefined },
      { serverTime: 'soon' },
    ])
      expect(isRewardDetail({ ...own, ...bad }, 'r1')).toBe(false);
  });

  // Owner decision 68: what its page says of the program. Each fact is there and whole, or not there.
  describe('with the facts of its program', () => {
    const { brand, balance, threshold, earning, returnPolicy } = program;
    const facts = { brand, balance, threshold, earning, returnPolicy };
    const { shops, serverTime } = detail;
    const own = { ...reward, ...facts, collectedShop: null, shops, cases: [], serverTime };

    it.each<[string, object]>([
      ['all of them', {}],
      ['none, from an older API', Object.fromEntries(Object.keys(facts).map((name) => [name, undefined]))],
      ...Object.keys(facts)
        .filter((name) => name !== 'threshold')
        .map((name): [string, object] => [`all but the ${name}`, { [name]: undefined }]),
      ['progress below nothing', { balance: -1 }],
      ['progress above the target', { balance: 12 }],
      ['paused by the policy that pauses', { state: 'paused', returnPolicy: 'pause_until_requalified' }],
      ['paused, by a policy not told', { state: 'paused', returnPolicy: undefined }],
      ['available below the target under it', { balance: 8, returnPolicy: 'pause_until_requalified' }],
    ])('is accepted: %s', (_, over) => {
      expect(isRewardDetail({ ...own, ...over }, 'r1')).toBe(true);
    });

    it.each([
      ['a nameless brand', { brand: ' ' }],
      ['no brand, said so', { brand: null }],
      ['part of a stamp', { balance: 7.5 }],
      ['progress in words', { balance: '7' }],
      ['no target', { threshold: 0 }],
      ['a rule with another target', { threshold: 8 }],
      ['a rule without the target', { threshold: undefined }],
      ['half a rule', { earning: { mechanic: 'stamps', threshold: 10 } }],
      ['an unknown policy', { returnPolicy: 'keep' }],
      ['paused although it is honored', { state: 'paused' }],
    ])('is refused: %s', (_, over) => {
      expect(isRewardDetail({ ...own, ...over }, 'r1')).toBe(false);
    });
  });
});

describe('a page of the wallet', () => {
  const other = { ...program, id: 'p2', name: 'Tea card' };
  it.each([
    ['whole', {}],
    ['empty', { programs: [], rewards: [] }],
    ['with a next page', { nextCursor: `wallet-current.${AT}` }],
    ['with the cursor of before the views', { nextCursor: `wallet.${AT}` }],
    ['with the same card twice', { programs: [program, { ...program }] }],
  ])('is accepted: %s', (_, over) => {
    expect(isWalletPage({ ...page, ...over }, FIRST)).toBe(true);
  });

  it.each([
    ['nothing', null],
    ['a list', [page]],
    ['no programs', { ...page, programs: undefined }],
    ['no rewards', { ...page, rewards: undefined }],
    ['a reward without its deadline', { ...page, rewards: [{ ...reward, deadline: undefined }] }],
    ['a reward in no real zone', { ...page, rewards: [{ ...reward, timeZone: 'Bad/Zone' }] }],
    ['a reward of a program not there', { ...page, rewards: [{ ...reward, programId: 'p9' }] }],
    ['a reward in another zone', { ...page, rewards: [{ ...reward, timeZone: 'Europe/Paris' }] }],
    ['a pickup before the end', { ...page, rewards: [{ ...reward, deadline: '2026-12-30T20:00:00.000Z' }] }],
    ['one card saying two things', { ...page, programs: [program, { ...program, balance: 8 }] }],
    ['two rewards of one program', { ...page, rewards: [reward, { ...reward, id: 'r2' }] }],
    [
      'one reward of two programs',
      { ...page, programs: [program, other], rewards: [reward, { ...reward, programId: 'p2' }] },
    ],
    ['no server time', { ...page, serverTime: undefined }],
    ['a broken server time', { ...page, serverTime: 'now' }],
    ['no word on the next page', { ...page, nextCursor: undefined }],
    ['a number as cursor', { ...page, nextCursor: 2 }],
    ['an empty cursor', { ...page, nextCursor: '' }],
    ['the cursor of the past programs', { ...page, nextCursor: `wallet-past.${AT}` }],
    ['the cursor of another list', { ...page, nextCursor: `program-shops.${AT}` }],
    ['a cursor without its place', { ...page, nextCursor: 'wallet-current.' }],
    ['a cursor without its separator', { ...page, nextCursor: 'wallet-currentX' }],
    ['a cursor without its separator, before a real place', { ...page, nextCursor: `wallet-current${AT}` }],
    ['a place that is no UUID', { ...page, nextCursor: 'wallet-current.bad' }],
    ['a place in capitals', { ...page, nextCursor: `wallet-current.${AT.toUpperCase()}` }],
    ['a place with something after it', { ...page, nextCursor: `wallet-current.${AT} ` }],
    ['a place alone', { ...page, nextCursor: AT }],
    ['a next page after nothing', { ...page, programs: [], rewards: [], nextCursor: `wallet-current.${AT}` }],
  ])('is refused with %s', (_, value) => {
    expect(isWalletPage(value, FIRST)).toBe(false);
  });

  it('brings something new when it promises another one', () => {
    const next = { ...page, nextCursor: `wallet-current.${AT}` };
    const asked = { view: 'current', after: `wallet-current.${EARLIER}` } as const;
    expect(isWalletPage(next, { ...asked, shown: new Set(['p0']) })).toBe(true);
    expect(isWalletPage(next, { ...asked, shown: new Set(['p0', 'p1']) })).toBe(false);
    // The last page may repeat what is shown: nothing follows it.
    expect(isWalletPage(page, { ...asked, shown: new Set(['p1']) })).toBe(true);
    const shops = { shops: detail.shops, nextCursor: `program-shops.${AT}` };
    expect(isShopsPage(shops, null, new Set(['s0']))).toBe(true);
    expect(isShopsPage(shops, null, new Set(['s1']))).toBe(false);
  });

  it.each(['current', 'past'] as const)('stays in the list it started in: %s', (view) => {
    const whole = `wallet.${EARLIER}`;
    const own = `wallet-${view}.${EARLIER}`;
    const says = (list: string) => ({ ...page, nextCursor: `${list}.${AT}` });
    expect(isWalletPage(says('wallet'), { view, after: null })).toBe(true);
    expect(isWalletPage(says('wallet'), { view, after: whole })).toBe(true);
    expect(isWalletPage(says(`wallet-${view}`), { view, after: whole })).toBe(false);
    expect(isWalletPage(says(`wallet-${view}`), { view, after: own })).toBe(true);
    expect(isWalletPage(says('wallet'), { view, after: own })).toBe(false);
    expect([null, own, whole].map(continuesWholeWallet)).toEqual([false, false, true]);
  });

  it('never leads back to itself', () => {
    const again = { ...page, nextCursor: `wallet-past.${AT}` };
    expect(isWalletPage(again, { view: 'past', after: `wallet-past.${EARLIER}` })).toBe(true);
    expect(isWalletPage(again, { view: 'past', after: `wallet-past.${AT}` })).toBe(false);
  });
});

/** Owner decision 66C, C1-07: what the app asks of an answer before it is checked. */
describe('a page that goes round', () => {
  const read = { cursors: new Set(['A', 'B']), records: new Set(['1', '2']) };
  it.each<[string, unknown, unknown, boolean]>([
    ['the last page, whatever it repeats', null, [{ id: '1' }], false],
    ['a new place and a new record', 'C', [{ id: '1' }, { id: '3' }], false],
    ['an earlier place, even with a new record', 'A', [{ id: '3' }], true],
    ['the place it was read from', 'B', [{ id: '3' }], true],
    ['a new place, and only records read before', 'C', [{ id: '2' }, { id: '1' }], true],
    ['a new place, and nothing', 'C', [], true],
    // Answers that are unusable for another reason.
    ['no list', 'C', undefined, false],
    ['no records', 'C', [null, 7], false],
    ['no cursor', undefined, [{ id: '1' }], false],
  ])('%s', (_, next, rows, round) => {
    expect(goesRound(next, rows, read)).toBe(round);
  });
});

describe('a program’s page against itself', () => {
  const discount = { kind: 'discount', percent: 50 };
  it.each([
    ['with its reward', { reward }],
    ['extended', { extendedFrom: '2026-12-20T20:00:00.000Z' }],
    ['with more shops to read', { shopCount: 21, nextCursor: `program-shops.${AT}` }],
    [
      'published when a reward could be in another currency',
      {
        program: {
          ...program,
          earning: { mechanic: 'visits', threshold: 10, currency: 'USD', minSpendMinor: 5 },
        },
        rewardTerms: { ...detail.rewardTerms, kind: 'discount', amountMinor: 100_000, currency: 'LBP' },
      },
    ],
  ])('is accepted %s', (_, over) => {
    expect(isProgramDetail({ ...detail, ...over }, 'p1')).toBe(true);
  });

  it.each([
    ['in no real zone', { program: { ...program, timeZone: 'Bad/Zone' } }],
    ['with a target its rule does not have', { program: { ...program, threshold: 999 } }],
    ['with a reward without its deadline', { reward: { ...reward, deadline: undefined } }],
    ['with another reward than published', { reward: { ...reward, ...discount } }],
    ['with a term worth nothing', { rewardTerms: { ...detail.rewardTerms, ...discount, percent: 0 } }],
    ['starting after its end', { startsAt: '2027-01-01T20:00:00.000Z' }],
    ['extended backwards', { extendedFrom: '2027-01-01T20:00:00.000Z' }],
    ['counting shops nobody can see', { shopCount: 5 }],
    ['counting fewer shops than it names', { shopCount: 0 }],
    ['with more to read and nothing more', { nextCursor: `program-shops.${AT}` }],
    ['with one shop under two names', { shops: [...detail.shops, { id: 's1', name: 'Jbeil' }] }],
    ['without the server’s time', { serverTime: undefined }],
  ])('is refused %s', (_, over) => {
    expect(isProgramDetail({ ...detail, ...over }, 'p1')).toBe(false);
  });
});

it.each([
  ['active', null, false],
  ['ended', null, true],
  ['active', { state: 'available', handover: null }, false],
  ['active', { state: 'collected', handover: null }, true],
  ['ended', { state: 'collected', handover: null }, true],
  // The program ended, but this reward has its own, later deadline.
  ['ended', { state: 'available', handover: null }, false],
  ['ended', { state: 'paused', handover: null }, false],
  ['ended', { state: 'expired', handover: null }, true],
  ['ended', { state: 'expired', handover: { reviewId: 'v1' } }, false],
] as const)('a program %s with %j is past: %s', (status, earned, past) => {
  expect(isPastProgram(status, earned)).toBe(past);
});
