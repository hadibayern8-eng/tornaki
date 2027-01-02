import { describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { CustomerHome } from '../../src/CustomerHome';
import type { CheckoutCall } from '../../src/checkout-flow';
import { walletOf } from '../support/cards';
import { uuid } from '../support/history';
import { notice as noticeOf, noticesPage } from '../support/notices';

/**
 * The customer area as rendered (React Native Testing Library; owner decision 52): the notices' Try
 * again reads the notices again (P05-09), older notices are reached with Show more (P05-08), a pickup
 * notice shows the reward's effective deadline in the program's zone (P05-10), and a reward shows an
 * extension only when one exists. Synthetic data only.
 */
const notice = (n: number) =>
  // December 31, 22:00 in Beirut: the program's end, later than the 7-day window.
  noticeOf(n, { kind: 'pickup_available', pickupUntil: '2027-12-31T20:00:00.000Z' });

function api() {
  const sent: string[] = [];
  let noticesFail = true;
  const call: CheckoutCall = async <T,>(method: string, path: string) => {
    sent.push(`${method} ${path}`);
    if (path.startsWith('/v1/me/wallet'))
      return walletOf([
        {
          id: 'r1',
          programId: 'p1',
          programName: 'Christmas Royal',
          description: 'Free coffee',
          kind: 'item',
          percent: null,
          amountMinor: null,
          currency: null,
          state: 'available',
          earnedAt: '2027-11-15T08:00:00.000Z',
          deadline: '2027-12-31T20:00:00.000Z',
          individualDeadline: '2027-12-08T08:00:00.000Z',
          extendedUntil: null,
          timeZone: 'Asia/Beirut',
          collectedAt: null,
          handoverPending: false,
          handover: null,
          complaint: null,
        },
      ]) as T;
    if (path.startsWith('/v1/me/notices')) {
      // The notices' own first page; Home's request for the newest notice is another read (decision 87).
      if (noticesFail && path.includes('limit=20')) {
        noticesFail = false;
        throw { code: 'network' };
      }
      const later = path.includes('cursor=');
      return (
        later
          ? noticesPage([notice(21)])
          : noticesPage(
              Array.from({ length: 20 }, (_, i) => notice(i + 1)),
              true,
            )
      ) as T;
    }
    if (path === '/v1/me/rewards/r1')
      return {
        id: 'r1',
        programId: 'p1',
        programName: 'Christmas Royal',
        description: 'Free coffee',
        kind: 'item',
        percent: null,
        amountMinor: null,
        currency: null,
        state: 'available',
        earnedAt: '2027-11-15T08:00:00.000Z',
        deadline: '2027-12-31T20:00:00.000Z',
        individualDeadline: '2027-12-08T08:00:00.000Z',
        extendedUntil: null,
        timeZone: 'Asia/Beirut',
        collectedAt: null,
        handoverPending: false,
        handover: null,
        complaint: null,
        shops: [{ id: 's1', name: 'Cedar Cup · Shop 1' }],
        cases: [],
        collectedShop: null,
        serverTime: '2027-12-01T08:00:00.000Z',
      } as T;
    return {} as T;
  };
  return { sent, call };
}

describe('CustomerHome (decision 52)', () => {
  it('notices: Try again reads them again; Show more reaches older ones; the pickup date is the effective deadline', async () => {
    const { sent, call } = api();
    await render(<CustomerHome locale="en" call={call} />);
    fireEvent.press(await screen.findByRole('button', { name: 'Notices' }));
    fireEvent.press(await screen.findByText('Try again'));
    const shown = await screen.findAllByText(/Your reward’s pickup deadline: 31 Dec 2027, 22:00\./);
    expect(shown).toHaveLength(20);
    fireEvent.press(screen.getByText('Show more'));
    expect(await screen.findByText('That is everything.')).toBeTruthy();
    // Rows are drawn as they come near: the list is scrolled to its end.
    const end = screen.getByText('That is everything.');
    await fireEvent(end, 'contentSizeChange', 400, 2100);
    await fireEvent.scroll(end, {
      nativeEvent: {
        contentOffset: { x: 0, y: 1500 },
        contentSize: { width: 400, height: 2100 },
        layoutMeasurement: { width: 400, height: 600 },
      },
    });
    await waitFor(() =>
      expect(screen.getAllByText(/pickup deadline: 31 Dec 2027/).length).toBeGreaterThan(20),
    );
    expect(sent.filter((entry) => entry.startsWith('GET /v1/me/notices'))).toEqual([
      // Home's own, for the mark on its bell (decision 87).
      'GET /v1/me/notices?limit=1',
      'GET /v1/me/notices?limit=20',
      'GET /v1/me/notices?limit=20',
      `GET /v1/me/notices?limit=20&cursor=notices.${uuid(20)}`,
    ]);
  });

  it('a reward whose individual window ends before the program shows the program deadline and no extension', async () => {
    const { call } = api();
    await render(<CustomerHome locale="en" call={call} />);
    fireEvent.press(await screen.findByText('Free coffee'));
    expect(await screen.findByText(/^Collect by 31 Dec 2027, 22:00/)).toBeTruthy();
    expect(screen.queryByText(/extra time to collect/)).toBeNull();
    expect(screen.queryByRole('header', { name: 'Pickup only' })).toBeNull();
  });
});
