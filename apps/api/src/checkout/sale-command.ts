import type { Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import { commandOutcome, type SaleCommand, type ShopCapability } from '@tornaki/domain';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { forbidden, unauthenticated } from '../errors.js';
import { claimOperation, type CheckoutCommand } from './operations.js';
import {
  cashierView,
  lockSale,
  parkingLapsed,
  saleScope,
  stateConflict,
  type SaleRow,
} from './sale-model.js';

type Trx = Transaction<Database>;

const REFUSALS: Record<string, [string, string]> = {
  sale_final: ['sale_final', 'This sale is already final'],
  sale_reconciled_by_outage: [
    'sale_reconciled_by_outage',
    'This purchase was already credited through an outage claim',
  ],
  sale_state_conflict: ['sale_state_conflict', 'This sale is no longer in a state that allows this'],
  parking_unavailable: [
    'parking_unavailable',
    "This shop's POS cannot suspend the bill: wait, or finish without the offer",
  ],
  offer_not_open: ['offer_not_open', 'There is no open offer on this sale'],
  not_promotional: ['parking_unavailable', 'Only a sale waiting for an offer approval can be parked'],
};

/**
 * The shared prologue of a cashier or manager command on an existing sale, in the documented lock
 * order (docs/decisions/0017): authorize at the sale's shop with the assignment locked FOR SHARE,
 * claim the operation, lock the session FOR SHARE, lock the sale FOR UPDATE. A replay stops here
 * with the live sale (authorization and session already rechecked); a new operation continues
 * only from the version the actor saw, otherwise 409 with the current committed state.
 */
export async function beginSaleCommand(
  deps: { authz: AuthorizationService; sessions: SessionService },
  trx: Trx,
  input: {
    principal: Principal;
    saleId: string;
    capability: ShopCapability | ((issuedBy: string) => ShopCapability);
    command: CheckoutCommand;
    key: string;
    body: { expectedVersion: number } & Record<string, unknown>;
    now: Date;
  },
): Promise<{ sale: SaleRow; replay: boolean }> {
  const { principal, saleId, now } = input;
  const scope = await saleScope(trx, saleId);
  const head = await trx
    .selectFrom('sales')
    .select('issued_by')
    .where('id', '=', saleId)
    .executeTakeFirstOrThrow();
  const capability =
    typeof input.capability === 'function' ? input.capability(head.issued_by) : input.capability;
  const access = await deps.authz.requireShop(principal, scope.shopId, capability, trx);
  if (access.retailer.id !== scope.retailerId) throw forbidden();
  const claim = await claimOperation(trx, {
    actorUserId: principal.userId,
    command: input.command,
    key: input.key,
    request: { saleId, body: input.body },
    record: { saleId },
    now,
  });
  if (!(await deps.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
  const sale = await lockSale(trx, saleId, scope.retailerId);
  if (claim.kind === 'replay') return { sale, replay: true };
  if (sale.version !== input.body.expectedVersion) {
    throw stateConflict('sale_version_conflict', 'This sale changed meanwhile; here is its current state', {
      ...(await cashierView(trx, sale, now)),
    });
  }
  return { sale, replay: false };
}

/** The next status for a command, or 409 with the current committed state. */
export async function requireOutcome(trx: Trx, sale: SaleRow, command: SaleCommand, now: Date) {
  // Server time decides, not the sweep: a lapsed parked attempt can no longer be resumed or finished.
  if (parkingLapsed(sale, now) && command !== 'void') {
    throw stateConflict('sale_state_conflict', 'The parking time of this sale has ended', {
      ...(await cashierView(trx, sale, now)),
    });
  }
  const outcome = commandOutcome(
    {
      status: sale.status,
      offerStatus: sale.offer_status,
      posCanPark: sale.pos_can_park,
      reconciledByOutage: sale.outage_claim_id !== null,
    },
    command,
  );
  if (!outcome.ok) {
    const [code, message] = REFUSALS[outcome.reason] ?? ['sale_state_conflict', 'Not allowed now'];
    throw stateConflict(code, message, { ...(await cashierView(trx, sale, now)) });
  }
  return outcome.next;
}
