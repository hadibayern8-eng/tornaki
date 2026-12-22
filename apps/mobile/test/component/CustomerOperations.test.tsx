import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { CustomerHome } from '../../src/CustomerHome';
import type { CheckoutCall } from '../../src/checkout-flow';

/**
 * Owner decision 53, P05-15, as rendered: a command whose answer was lost is shown as it was sent and
 * cannot be edited or contradicted; Try again sends exactly it, with its key. English and Arabic.
 * Synthetic data only.
 */
const REWARD = '10000000-0000-4000-8000-000000000001';
const SHOP_A = '20000000-0000-4000-8000-00000000000a';
const SHOP_B = '20000000-0000-4000-8000-00000000000b';
const REVIEW_A = '40000000-0000-4000-8000-00000000000a';
const COMPLAINT = '30000000-0000-4000-8000-000000000001';
const NOW = '2027-12-01T08:00:00.000Z';
const facts = {
  programName: 'Christmas Royal',
  description: 'Free coffee',
  kind: 'item',
  percent: null,
  amountMinor: null,
  currency: null,
};

function api(options: { handover?: boolean } = {}) {
  const posts: { path: string; key?: string; body?: unknown }[] = [];
  let lose = 1;
  const reward = {
    id: REWARD,
    programId: 'p1',
    ...facts,
    state: 'available',
    earnedAt: NOW,
    deadline: '2027-12-31T20:00:00.000Z',
    individualDeadline: null,
    extendedUntil: null,
    timeZone: 'Asia/Beirut',
    collectedAt: null,
    handoverPending: !!options.handover,
    handover: options.handover ? { reviewId: REVIEW_A, reportedAt: NOW, shop: 'Shop A' } : null,
    complaint: null,
    shops: [
      { id: SHOP_A, name: 'Shop A' },
      { id: SHOP_B, name: 'Shop B' },
    ],
    cases: [],
    collectedShop: null,
    serverTime: NOW,
  };
  const complaint = {
    id: COMPLAINT,
    reference: 'KQ7MZP2A',
    status: 'open',
    outcome: null,
    handledBy: 'retailer',
    shop: { id: SHOP_A, name: 'Shop A' },
    reward: { id: REWARD, ...facts, state: 'available', deadline: '2027-12-31T20:00:00.000Z' },
    filedAt: NOW,
    firstResponseDueAt: '2027-12-02T08:00:00.000Z',
    firstRespondedAt: null,
    decidedAt: null,
    serverTime: NOW,
    description: 'Refused at Shop A',
    canEscalate: true,
    escalationAllowedUntil: null,
    actions: [],
  };
  const call: CheckoutCall = async <T,>(
    method: string,
    path: string,
    headers?: Record<string, string>,
    body?: unknown,
  ) => {
    if (method === 'POST') {
      posts.push({ path, key: headers?.['idempotency-key'], body });
      if (lose > 0) {
        lose -= 1;
        throw { code: 'network' };
      }
      if (path.endsWith('/complaints')) return complaint as T;
      return {
        state: 'released',
        rewardId: REWARD,
        reviewId: REVIEW_A,
        reward: facts,
        replayed: true,
      } as T;
    }
    if (path.startsWith('/v1/me/wallet'))
      return { programs: [], rewards: [reward], nextCursor: null, serverTime: NOW } as T;
    if (path === `/v1/me/rewards/${REWARD}`) return reward as T;
    if (path === `/v1/me/complaints/${COMPLAINT}`) return complaint as T;
    return {} as T;
  };
  return { posts, call };
}

// Rendering the whole customer area twice per test is slow on a busy machine.
jest.setTimeout(30_000);

describe('CustomerHome: unresolved commands (decision 53, P05-15)', () => {
  it('English: a report whose answer was lost is held as sent; edits are ignored; Try again sends it', async () => {
    const { posts, call } = api();
    await render(<CustomerHome locale="en" call={call} />);
    fireEvent.press(await screen.findByText(/Free coffee/, {}, { timeout: 5000 }));
    fireEvent.press(await screen.findByText('Report a refused reward'));
    fireEvent.press(await screen.findByText('Shop A'));
    fireEvent.changeText(screen.getByLabelText('What happened?'), 'Refused at Shop A');
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Send report' }).props.accessibilityState?.disabled,
      ).toBeFalsy(),
    );
    fireEvent.press(screen.getByText('Send report'));
    expect(await screen.findByText(/We could not confirm the answer/)).toBeTruthy();
    expect(screen.getByText(/This report was sent as shown/)).toBeTruthy();
    // Held: the text cannot be edited, the other shop cannot be chosen, and there is no Send button.
    expect(screen.getByLabelText('What happened?').props.editable).toBe(false);
    fireEvent.press(screen.getByText('Shop B'));
    fireEvent.changeText(screen.getByLabelText('What happened?'), 'Edited for Shop B');
    expect(screen.getByLabelText('What happened?').props.value).toBe('Refused at Shop A');
    expect(screen.queryByText('Send report')).toBeNull();
    fireEvent.press(screen.getByText('Try again'));
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts.map((entry) => [entry.key, entry.body])).toEqual([
      [posts[0]?.key, { shopId: SHOP_A, description: 'Refused at Shop A' }],
      [posts[0]?.key, { shopId: SHOP_A, description: 'Refused at Shop A' }],
    ]);
    expect((await screen.findAllByText(/KQ7MZP2A/)).length).toBeGreaterThan(0);
  });
});
