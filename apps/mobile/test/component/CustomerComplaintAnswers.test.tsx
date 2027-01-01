import { describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { CustomerHome } from '../../src/CustomerHome';
import type { CheckoutCall } from '../../src/checkout-flow';
import { BACK_REPEAT_MS } from '../../src/ui/back';
import { customerComplaintView } from '../support/complaint-view';
import { walletOf } from '../support/cards';

/**
 * Owner decision 54, P05-20 A, as rendered: an escalation answered with a complaint whose history is
 * missing (the answer that made the complaint screen throw on `actions.map`) is no answer. The screen
 * keeps rendering the last whole complaint and offers Try again, which resends the same request with
 * its key; the escalation is stored once. English and Arabic. Synthetic data only.
 */
const REWARD = '10000000-0000-4000-8000-000000000001';
const SHOP = '20000000-0000-4000-8000-00000000000a';
const COMPLAINT = '30000000-0000-4000-8000-000000000001';
const NOW = '2027-12-01T08:00:00.000Z';

function api(damaged: (view: Record<string, unknown>) => unknown) {
  const posts: { path: string; key?: string }[] = [];
  const escalations = new Set<string>();
  let damageNext = true;
  const view = () =>
    customerComplaintView({
      id: COMPLAINT,
      rewardId: REWARD,
      shopId: SHOP,
      filedAt: NOW,
      at: NOW,
      escalated: escalations.size > 0,
    }) as unknown as Record<string, unknown>;
  const reward = {
    id: REWARD,
    programId: 'p1',
    programName: 'Christmas Royal',
    description: 'Free coffee',
    kind: 'item',
    percent: null,
    amountMinor: null,
    currency: null,
    state: 'available',
    earnedAt: NOW,
    deadline: '2027-12-31T20:00:00.000Z',
    individualDeadline: null,
    extendedUntil: null,
    timeZone: 'Asia/Beirut',
    collectedAt: null,
    handoverPending: false,
    handover: null,
    complaint: { id: COMPLAINT, status: 'open', reference: 'KQ7MZP2A' },
    shops: [{ id: SHOP, name: 'Shop A' }],
    cases: [],
    collectedShop: null,
    serverTime: NOW,
  };
  const call: CheckoutCall = async <T,>(method: string, path: string, headers?: Record<string, string>) => {
    if (method === 'POST') {
      const key = headers?.['idempotency-key'] as string;
      posts.push({ path, key });
      // The server records the escalation once per key, then answers; the first answer is damaged.
      escalations.add(key);
      if (damageNext) {
        damageNext = false;
        return damaged(view()) as T;
      }
      return view() as T;
    }
    if (path.startsWith('/v1/me/wallet')) return walletOf([reward]) as T;
    if (path === `/v1/me/rewards/${REWARD}`) return reward as T;
    if (path === `/v1/me/complaints/${COMPLAINT}`) return view() as T;
    return {} as T;
  };
  return { posts, escalations, call };
}

jest.setTimeout(30_000);

const LOCALES = [
  {
    locale: 'en' as const,
    report: 'Report KQ7MZP2A',
    escalate: 'Escalate to support',
    confirm: 'Yes, escalate',
    uncertain: /We could not confirm the answer/,
    retry: 'Try again',
    escalated: 'You escalated it to Tornaki support',
    support: 'Support review',
  },
  {
    locale: 'ar' as const,
    report: /KQ7MZP2A/,
    escalate: 'التصعيد إلى الدعم',
    confirm: 'نعم، صعّد البلاغ',
    uncertain: /تعذّر تأكيد الإجابة/,
    retry: 'حاول مجددًا',
    escalated: 'صعّدته إلى دعم Tornaki',
    support: 'مراجعة الدعم',
  },
];

const DAMAGED: [string, (view: Record<string, unknown>) => unknown][] = [
  ['without its actions', ({ actions: _actions, ...rest }) => rest],
  ['with null actions', (view) => ({ ...view, actions: null })],
];

describe('CustomerHome: an incomplete escalation answer (decision 54, P05-20 A)', () => {
  for (const words of LOCALES)
    for (const [what, damage] of DAMAGED)
      it(`${words.locale}: ${what} renders safely, is held, and Try again resolves it once`, async () => {
        const { posts, escalations, call } = api(damage);
        await render(<CustomerHome locale={words.locale} call={call} />);
        fireEvent.press(await screen.findByText(/Free coffee/, {}, { timeout: 5000 }));
        const report = await screen.findAllByText(words.report);
        fireEvent.press(report[report.length - 1] as never);
        await fireEvent.press(await screen.findByText(words.escalate));
        // The question is asked first; its button waits until the press that opened it is over.
        await screen.findByText(words.confirm);
        expect(posts).toEqual([]);
        await act(async () => new Promise((resolve) => setTimeout(resolve, BACK_REPEAT_MS + 20)));
        await fireEvent.press(screen.getByText(words.confirm));
        // No exception: the screen shows the uncertain notice over the last whole complaint.
        expect(await screen.findByText(words.uncertain)).toBeTruthy();
        expect(screen.getAllByText(/KQ7MZP2A/).length).toBeGreaterThan(0);
        expect(screen.queryByText(words.escalated)).toBeNull();
        fireEvent.press(screen.getByText(words.retry));
        expect(await screen.findByText(words.escalated)).toBeTruthy();
        expect(screen.getByText(words.support)).toBeTruthy();
        await waitFor(() => expect(screen.queryByText(words.uncertain)).toBeNull());
        expect(posts.map((entry) => entry.key)).toEqual([posts[0]?.key, posts[0]?.key]);
        expect(escalations.size).toBe(1);
      });
});
