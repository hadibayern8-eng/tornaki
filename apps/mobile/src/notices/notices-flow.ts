import { readNoticesPage } from '@tornaki/domain/notices';
import type { CheckoutCall } from '../checkout-flow';
import { createPagedList } from '../paged-list';
import { createNoticeMark } from './notice-mark';

/**
 * The customer's notices (owner decision 84, Stage C7.1): what happened to their purchases, rewards, reports and
 * account, as the server delivered it. This is the only owner of the list; customer-flow.ts decides when it is in
 * front and what a notice opens. Nothing here depends on marketing choices or on the phone's permission.
 */
export type NoticesFlow = ReturnType<typeof createNoticesFlow>;

export function createNoticesFlow({ call }: { call: CheckoutCall }) {
  /** Whether there are new ones (owner decision 87). Every successful reading of the list tells it. */
  const mark = createNoticeMark({ call });
  const list = createPagedList({
    call,
    path: '/v1/me/notices',
    field: 'notices',
    read: readNoticesPage,
    at: ({ deliveredAt }) => deliveredAt,
    onRefreshed: mark.listRead,
  });
  return {
    ...list,
    mark,
    dispose() {
      list.dispose();
      mark.dispose();
    },
  };
}
