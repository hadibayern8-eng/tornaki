import { describe, expect, it } from 'vitest';
import {
  emptyFlagForm,
  explain,
  flagChangeBody,
  flagFormProblems,
  flagRequest,
  isFlagChangeAnswer,
  rollbackForm,
  type FlagView,
} from '../components/dashboard/flags-model';
import {
  draftOf,
  emptyWeek,
  isOpeningHoursView,
  normalizedTime,
  overnight,
  periodsOf,
  problemsByPeriod,
  sameWeek,
} from '../components/dashboard/opening-hours-model';

/** The console's flag form and the shop form's opening hours (owner decision 59, D14 and D15). */
const RETAILER = '00000000-0000-4000-8000-00000000a001';
const flag = (overrides: Partial<FlagView> = {}): FlagView => ({
  key: 'proximity.fake_adapter',
  feature: 'Fake adapter',
  gate: 'available',
  gateReason: 'local_and_test_only',
  environments: ['local', 'test'],
  activatable: true,
  rows: [],
  ...overrides,
});

describe('feature-flag form', () => {
  it('needs a 10 to 500 character reason, a changed state, a valid scope and the confirmation', () => {
    expect(flagFormProblems(flag(), emptyFlagForm())).toEqual(['reason_short', 'unconfirmed']);
    expect(flagFormProblems(flag(), { ...emptyFlagForm(), state: 'inherit' })).toEqual([
      'unchanged',
      'reason_short',
      'unconfirmed',
    ]);
    const form = {
      ...emptyFlagForm(),
      state: 'on' as const,
      reason: '  Pilot of the fake adapter  ',
      confirmed: true,
    };
    expect(flagFormProblems(flag(), form)).toEqual([]);
    expect(flagFormProblems(flag(), { ...form, reason: 'x'.repeat(501) })).toEqual(['reason_long']);
    expect(flagFormProblems(flag(), { ...form, scopeKind: 'retailer', scopeRef: 'not-a-uuid' })).toEqual([
      'scope_ref',
    ]);
    expect(flagFormProblems(flag({ activatable: false, gate: 'blocked' }), form)).toEqual([
      'not_activatable',
    ]);
  });

  it('sends the stored version of the chosen scope (0 when absent) and the trimmed reason', () => {
    const withRow = flag({
      rows: [
        {
          scopeKind: 'retailer',
          scopeRef: RETAILER,
          scopeLabel: 'Retailer A',
          state: 'off',
          version: 3,
          updatedAt: '',
        },
      ],
    });
    const form = {
      scopeKind: 'retailer' as const,
      scopeRef: ` ${RETAILER} `,
      state: 'on' as const,
      reason: ' Enable for retailer A ',
      confirmed: true,
    };
    expect(flagChangeBody(withRow, form)).toEqual({
      path: `/v1/platform/flags/proximity.fake_adapter/scopes/retailer/${RETAILER}`,
      body: { state: 'on', expectedVersion: 3, reason: 'Enable for retailer A' },
    });
    expect(
      flagChangeBody(flag(), { ...form, scopeKind: 'market', scopeRef: 'LB' }).body.expectedVersion,
    ).toBe(0);
  });

  it('explains the effective state with the server resolver, and a rollback cites the change it reverts', () => {
    const rows = [
      {
        scopeKind: 'global' as const,
        scopeRef: 'global',
        scopeLabel: null,
        state: 'on' as const,
        version: 1,
        updatedAt: '',
      },
      {
        scopeKind: 'market' as const,
        scopeRef: 'LB',
        scopeLabel: null,
        state: 'off' as const,
        version: 1,
        updatedAt: '',
      },
    ];
    expect(explain(flag({ rows }), 'test', { market: 'LB', plan: '', retailerId: '' })).toMatchObject({
      enabled: false,
      decidedBy: { scopeKind: 'market' },
    });
    expect(explain(flag({ rows }), 'test', { market: 'AE', plan: '', retailerId: '' })).toMatchObject({
      enabled: true,
      decidedBy: { scopeKind: 'global' },
    });
    expect(
      explain(flag({ rows, key: 'proximity.background_alerts', gate: 'blocked' }), 'test', {
        market: '',
        plan: '',
        retailerId: '',
      }),
    ).toEqual({ enabled: false, reason: 'blocked' });
    expect(explain(flag({ rows }), 'production', { market: '', plan: '', retailerId: '' })).toEqual({
      enabled: false,
      reason: 'not_in_environment',
    });
    expect(
      rollbackForm(
        { scopeKind: 'market', scopeRef: 'LB', previousState: 'inherit' },
        'Rollback of version 2: ',
      ),
    ).toEqual({
      scopeKind: 'market',
      scopeRef: 'LB',
      state: 'inherit',
      reason: 'Rollback of version 2: ',
      confirmed: false,
    });
  });
});

/** Owner decision 60, D3 (P06-07): only the complete record of the exact change sent closes it. */
describe('feature-flag change answers', () => {
  const ACTOR = '00000000-0000-4000-8000-00000000ad01';
  const withRow = flag({
    rows: [
      { scopeKind: 'market', scopeRef: 'LB', scopeLabel: null, state: 'off', version: 3, updatedAt: '' },
    ],
  });
  const sent = flagRequest(withRow, {
    scopeKind: 'market',
    scopeRef: 'LB',
    state: 'on',
    reason: ' Pilot in Lebanon only ',
    confirmed: true,
  });
  const answer = () => ({
    flag: {
      key: 'proximity.fake_adapter',
      scopeKind: 'market',
      scopeRef: 'LB',
      scopeLabel: null,
      state: 'on',
      version: 4,
      updatedAt: '2026-12-23T10:00:00.000Z',
    },
    change: {
      id: '00000000-0000-4000-8000-00000000c001',
      key: 'proximity.fake_adapter',
      scopeKind: 'market',
      scopeRef: 'LB',
      previousState: 'off',
      newState: 'on',
      previousVersion: 3,
      newVersion: 4,
      actor: { id: ACTOR, displayName: 'Synthetic Platform Admin' },
      reason: 'Pilot in Lebanon only',
      occurredAt: '2026-12-23T10:00:00.000Z',
      correlationId: 'corr-1',
    },
  });

  it('keeps the whole request: flag, scope, path and the body with the expected version', () => {
    expect(sent).toEqual({
      key: 'proximity.fake_adapter',
      scopeKind: 'market',
      scopeRef: 'LB',
      path: '/v1/platform/flags/proximity.fake_adapter/scopes/market/LB',
      body: { state: 'on', expectedVersion: 3, reason: 'Pilot in Lebanon only' },
    });
  });

  it('accepts the record of this change only', () => {
    expect(isFlagChangeAnswer(answer(), sent, ACTOR)).toBe(true);
  });

  type Answer = ReturnType<typeof answer>;
  const variants: [string, (value: Answer) => unknown][] = [
    ['an empty body (the session client reads it as {})', () => ({})],
    ['no body', () => null],
    ['an array', () => []],
    ['the flag only', (value) => ({ flag: value.flag })],
    ['the change only', (value) => ({ change: value.change })],
    [
      'the right version but another flag',
      (value) => ({ ...value, flag: { ...value.flag, key: 'discovery.foreground' } }),
    ],
    [
      'another flag in the change',
      (value) => ({ ...value, change: { ...value.change, key: 'discovery.foreground' } }),
    ],
    ['another scope kind', (value) => ({ ...value, flag: { ...value.flag, scopeKind: 'global' } })],
    ['another scope target', (value) => ({ ...value, flag: { ...value.flag, scopeRef: 'AE' } })],
    ['another target in the change', (value) => ({ ...value, change: { ...value.change, scopeRef: 'AE' } })],
    ['another resulting state', (value) => ({ ...value, flag: { ...value.flag, state: 'off' } })],
    [
      'another state in the change',
      (value) => ({ ...value, change: { ...value.change, newState: 'inherit' } }),
    ],
    ['a later version', (value) => ({ ...value, flag: { ...value.flag, version: 5 } })],
    ['the version as text', (value) => ({ ...value, flag: { ...value.flag, version: '4' } })],
    ['another base version', (value) => ({ ...value, change: { ...value.change, previousVersion: 2 } })],
    [
      'another new version in the change',
      (value) => ({ ...value, change: { ...value.change, newVersion: 5 } }),
    ],
    ['another reason', (value) => ({ ...value, change: { ...value.change, reason: 'Someone else' } })],
    [
      'another actor',
      (value) => ({ ...value, change: { ...value.change, actor: { id: 'someone', displayName: null } } }),
    ],
    ['no actor', (value) => ({ ...value, change: { ...value.change, actor: null } })],
    ['no change ID', (value) => ({ ...value, change: { ...value.change, id: '' } })],
    ['an unchanged state', (value) => ({ ...value, change: { ...value.change, previousState: 'on' } })],
    [
      'an unknown earlier state',
      (value) => ({ ...value, change: { ...value.change, previousState: 'maybe' } }),
    ],
    ['no time', (value) => ({ ...value, change: { ...value.change, occurredAt: undefined } })],
  ];
  it.each(variants)('refuses %s', (_name, change) => {
    expect(isFlagChangeAnswer(change(answer()), sent, ACTOR)).toBe(false);
  });
});

describe('opening-hours form', () => {
  it('reads Arabic-Indic digits and short hours, and marks overnight periods', () => {
    expect(normalizedTime('٠٩:٣٠')).toBe('09:30');
    expect(normalizedTime(' 9:00 ')).toBe('09:00');
    expect(normalizedTime('18.00')).toBe('18:00');
    expect(normalizedTime('24:00')).toBe('24:00');
    expect(overnight({ opensAt: '18:00', closesAt: '02:00' })).toBe(true);
    expect(overnight({ opensAt: '09:00', closesAt: '24:00' })).toBe(false);
    expect(overnight({ opensAt: '09:00', closesAt: '18:00' })).toBe(false);
  });

  it('turns the week into ordered periods and maps each problem back to its day and row', () => {
    const week = emptyWeek();
    week[1] = [
      { opensAt: '09:00', closesAt: '13:00' },
      { opensAt: '12:00', closesAt: '18:00' },
    ];
    week[5] = [{ opensAt: '18:00', closesAt: '02:00' }];
    week[6] = [{ opensAt: '01:00', closesAt: '05:00' }];
    week[7] = [{ opensAt: '09:00', closesAt: '09:00' }];
    expect(periodsOf(week).periods).toEqual([
      { weekday: 1, opensAt: '09:00', closesAt: '13:00' },
      { weekday: 1, opensAt: '12:00', closesAt: '18:00' },
      { weekday: 5, opensAt: '18:00', closesAt: '02:00' },
      { weekday: 6, opensAt: '01:00', closesAt: '05:00' },
      { weekday: 7, opensAt: '09:00', closesAt: '09:00' },
    ]);
    expect(Object.fromEntries(problemsByPeriod(week))).toEqual({
      '1:1': ['overlap'],
      '6:0': ['overlap'],
      '7:0': ['equal_times'],
    });
    expect(
      problemsByPeriod(draftOf({ periods: [{ weekday: 2, opensAt: '09:00', closesAt: '13:00' }] })).size,
    ).toBe(0);
  });

  it('applies the approved interpretations: equal times refused, a whole day is 00:00 to 24:00 (decision 60, D6, D7)', () => {
    const week = emptyWeek();
    week[1] = [{ opensAt: '09:00', closesAt: '09:00' }];
    week[2] = [{ opensAt: '00:00', closesAt: '00:00' }];
    week[3] = [{ opensAt: '00:00', closesAt: '24:00' }];
    week[4] = [{ opensAt: '24:00', closesAt: '06:00' }];
    week[5] = [{ opensAt: '٠٠:٠٠', closesAt: '٢٤:٠٠' }];
    expect(Object.fromEntries(problemsByPeriod(week))).toEqual({
      '1:0': ['equal_times'],
      '2:0': ['equal_times'],
      '4:0': ['invalid_opens_at'],
    });
    expect(overnight({ opensAt: '00:00', closesAt: '24:00' })).toBe(false);
  });
});

/** Owner decision 60, D4 (P06-08): only a complete view of the same shop is shown or ends a save. */
describe('opening-hours answers', () => {
  const SHOP = '00000000-0000-4000-8000-00000000c001';
  const view = () => ({
    shopId: SHOP,
    timeZone: 'Asia/Beirut',
    configured: true,
    revision: '0123456789abcdef',
    periods: [
      { weekday: 1, opensAt: '09:00', closesAt: '18:00' },
      { weekday: 3, opensAt: '00:00', closesAt: '24:00' },
    ],
  });
  it('accepts a complete view of this shop, also an empty week', () => {
    expect(isOpeningHoursView(view(), SHOP)).toBe(true);
    expect(isOpeningHoursView({ ...view(), configured: false, periods: [] }, SHOP)).toBe(true);
  });
  type View = ReturnType<typeof view>;
  const variants: [string, (value: View) => unknown][] = [
    ['an empty body', () => ({})],
    ['no body', () => null],
    ['another shop', (value) => ({ ...value, shopId: '00000000-0000-4000-8000-00000000c002' })],
    ['no zone', (value) => ({ ...value, timeZone: '' })],
    ['a malformed revision', (value) => ({ ...value, revision: 'abc' })],
    ['no periods', (value) => ({ ...value, periods: undefined })],
    ['configured with no periods', (value) => ({ ...value, periods: [] })],
    ['not configured with periods', (value) => ({ ...value, configured: false })],
    [
      'a period of equal times',
      (value) => ({ ...value, periods: [{ weekday: 1, opensAt: '09:00', closesAt: '09:00' }] }),
    ],
    ['a period cut off', (value) => ({ ...value, periods: [{ weekday: 1, opensAt: '09:00' }] })],
    [
      'a period with an extra field',
      (value) => ({ ...value, periods: [{ ...value.periods[0], shop: 'x' }] }),
    ],
    [
      'overlapping periods',
      (value) => ({
        ...value,
        periods: [value.periods[0], { weekday: 1, opensAt: '10:00', closesAt: '11:00' }],
      }),
    ],
  ];
  it.each(variants)('refuses %s', (_name, change) => {
    expect(isOpeningHoursView(change(view()), SHOP)).toBe(false);
  });
  it('compares weeks whatever their order', () => {
    const periods = view().periods;
    expect(sameWeek(periods, [...periods].reverse())).toBe(true);
    expect(sameWeek(periods, periods.slice(1))).toBe(false);
  });
});
