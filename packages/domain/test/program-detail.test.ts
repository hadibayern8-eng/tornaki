import { describe, expect, it } from 'vitest';
import { isProgramDetail, isShopsPage, isWalletProgram } from '../src/rewards/index.js';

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
};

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
