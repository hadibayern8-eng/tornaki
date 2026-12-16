import { CHECKOUT_LIMITS } from '@tornaki/domain';
import type { Principal, SessionService } from '../auth/session.service.js';
import { unauthenticated } from '../errors.js';
import type { CashierSaleView } from './sale-model.js';
import type { SalesService } from './sales.service.js';
import type { SaleStatusListener } from './status-listener.js';

/**
 * GET /v1/sales/{id}/status?since=version: the cashier's long poll (docs/decisions/0017). Order:
 * authorize and read; if the committed version already passed `since`, answer at once. Otherwise
 * subscribe first, then re-read the committed version (closing the race between the read and the
 * subscription), then wait at most 25 seconds for a wake-up, a reconnect or the client going away.
 * Every answer is a fresh authorized read of committed state, after rechecking the session: a
 * revoked assignment or an ended session stops the poll with 403 or 401, and a timeout returns the
 * same version.
 */
export class SaleStatusService {
  constructor(
    private readonly sales: SalesService,
    private readonly listener: SaleStatusListener,
    private readonly sessions: SessionService,
    private readonly timeoutMs: number = CHECKOUT_LIMITS.longPollMs,
  ) {}

  async #read(principal: Principal, saleId: string): Promise<CashierSaleView> {
    if (!(await this.sessions.stillActive(principal.sessionId))) throw unauthenticated();
    return this.sales.read(principal, saleId);
  }

  async poll(
    principal: Principal,
    saleId: string,
    since: number,
    signal?: AbortSignal,
  ): Promise<CashierSaleView> {
    const first = await this.#read(principal, saleId);
    if (first.version > since) return first;
    const subscription = this.listener.subscribe(saleId, this.timeoutMs, signal);
    // Too many open polls in this process: answer now; the client polls again after its backoff.
    if (!subscription) return first;
    try {
      const version = await this.sales.version(saleId);
      if (version !== null && version > since) return this.#read(principal, saleId);
      await subscription.wait;
    } finally {
      subscription.cancel();
    }
    return this.#read(principal, saleId);
  }
}
