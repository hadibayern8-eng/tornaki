import { complaintRequest } from '@tornaki/contracts';
import { describe, expect, it } from 'vitest';
import {
  REPORT_TEXT_LIMIT,
  isSameReport,
  readReport,
  readReportsPage,
  reportTextLength,
  type ReportRecord,
} from '../src/reports/index.js';
import { uuid } from '../../../apps/mobile/test/support/history.js';
import { STANDINGS, report, reportsPage, standing } from '../../../apps/mobile/test/support/reports.js';

/** The checks of the answers about the customer's reports (owner decision 85, C7-F08). */
const read = (...rows: { id: string }[]) => readReportsPage(reportsPage(rows));

describe('one report', () => {
  it.each(Object.keys(STANDINGS))('%s is believed as it is', (name) => {
    expect(readReport(standing(name))).toEqual(standing(name));
  });

  it('an escalation nobody recorded yet, and a rejection whose notice is not delivered yet, are believed', () => {
    const due = { ...(STANDINGS.missed?.escalation as object), recorded: false };
    expect(readReport({ ...standing('missed'), escalation: due })).not.toBeNull();
    expect(readReport({ ...standing('rejected'), escalationAllowedUntil: null })).not.toBeNull();
  });

  it.each<[string, object]>([
    ['no ID', { id: 'c1' }],
    ['an impossible day', { filedAt: '2026-02-30T10:00:00.000Z' }],
    ['no history', { actions: null }],
    ['a broken step', { actions: [{ kind: 'filed', by: 'customer' }] }],
    ['an unknown status', { status: 'pending' }],
    ['an outcome of another status', { outcome: 'upheld' }],
    ['open, and nobody has it', { handledBy: null }],
    ['with the shop, and said not to be escalable', { canEscalate: false }],
    ['open, with its appeal over', { appealEnded: true }],
    ['with support, without why', { handledBy: 'support', canEscalate: false }],
  ])('refused: %s', (_what, over) => expect(readReport(report(90, over))).toBeNull());

  it.each<[string, string, object]>([
    ['with support, and escalable again', 'support', { canEscalate: true }],
    ['decided for good, and escalable', 'final', { canEscalate: true }],
    ['rejected, in time, and not escalable', 'rejected', { canEscalate: false }],
    ['rejected, too late, and escalable', 'rejectedEnded', { canEscalate: true }],
    ['decided, and still with the shop', 'upheld', { handledBy: 'retailer' }],
    ['decided without a reason', 'upheld', { decisionReason: null }],
  ])('refused: %s', (_what, name, over) => expect(readReport({ ...standing(name), ...over })).toBeNull());

  it('a zone this phone does not know leaves the report whole, without one', () => {
    const row = report(90);
    const read = readReport({ ...row, reward: { ...row.reward, timeZone: 'Mars/Olympus' } });
    expect(read).toEqual({ ...row, reward: { ...row.reward, timeZone: null } });
  });

  it('two answers about one report agree in what never changes', () => {
    const one = report(90) as unknown as ReportRecord;
    expect(isSameReport(one, standing('final') as unknown as ReportRecord)).toBe(true);
    for (const over of [
      { id: uuid(1) },
      { reference: 'KQ7MZP2A' },
      { filedAt: '2026-01-01T10:00:00.000Z' },
      { shop: { id: uuid(41), name: 'Hamra' } },
      { reward: { ...one.reward, id: uuid(1) } },
    ])
      expect(isSameReport(one, { ...one, ...over })).toBe(false);
  });
});

describe('a page', () => {
  it('is believed in order, with a cursor of its own last report; none is an empty list', () => {
    const page = readReportsPage(reportsPage([report(1), standing('final', 2)], true));
    expect(page?.records.map(({ id }) => id)).toEqual([uuid(1), uuid(2)]);
    expect(page?.nextCursor).toBe(`complaints.${uuid(2)}`);
    expect(read()).toEqual({ records: [], nextCursor: null });
  });

  it('a report told twice is one; told in two ways, or out of order, the page is refused', () => {
    expect(read(report(1), report(1))?.records).toHaveLength(1);
    expect(read(report(1), report(1, STANDINGS.replied))).toBeNull();
    expect(read(report(2), report(1))).toBeNull();
  });

  it('one damaged row refuses the page', () => {
    expect(read(report(1), report(2, { actions: null }))).toBeNull();
  });

  it.each([
    ['of another list', `notices.${uuid(1)}`],
    ['of another report', `complaints.${uuid(2)}`],
    ['that is none', 7],
  ])('a cursor %s refuses the page', (_what, nextCursor) => {
    expect(readReportsPage({ complaints: [report(1)], nextCursor })).toBeNull();
    expect(readReportsPage({ complaints: [], nextCursor })).toBeNull();
  });

  it.each([null, {}, { complaints: {} }, []])('%j is no page', (value) =>
    expect(readReportsPage(value)).toBeNull(),
  );
});

describe('the longest text is the one the API accepts, counted as the API counts', () => {
  const shopId = uuid(40);
  it.each([
    ['Latin letters', 'a'.repeat(REPORT_TEXT_LIMIT)],
    ['Arabic letters', 'م'.repeat(REPORT_TEXT_LIMIT)],
    ['emoji, which count two', '☕️'.repeat(REPORT_TEXT_LIMIT / 2)],
    ['spaces around it, which do not count', `  ${'a'.repeat(REPORT_TEXT_LIMIT)}\n`],
  ])('%s', (_what, longest) => {
    expect(reportTextLength(longest)).toBe(REPORT_TEXT_LIMIT);
    expect(complaintRequest.safeParse({ shopId, description: longest }).success).toBe(true);
    const over = `${longest.trim()}b`;
    expect(reportTextLength(over)).toBe(REPORT_TEXT_LIMIT + 1);
    expect(complaintRequest.safeParse({ shopId, description: over }).success).toBe(false);
  });
});
