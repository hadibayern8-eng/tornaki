import { createHash } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import type { Kysely, Transaction } from 'kysely';
import type { OpeningHoursRequest } from '@tornaki/contracts';
import type { Database } from '@tornaki/db';
import { canonicalWeek, canonicalWeekText, openingHoursProblems, type OpeningPeriod } from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { claimOperation, completeOperation } from '../checkout/operations.js';
import { ApiError, unauthenticated } from '../errors.js';

type Db = Kysely<Database> | Transaction<Database>;

const shopNotFound = () =>
  new ApiError(HttpStatus.NOT_FOUND, 'shop_not_found', 'No such shop at this retailer');

/** The revision of a week: the first 16 hex digits of the SHA-256 of its canonical text. */
export function weekRevision(periods: readonly OpeningPeriod[]): string {
  return createHash('sha256').update(canonicalWeekText(periods)).digest('hex').slice(0, 16);
}

export interface OpeningHoursView {
  shopId: string;
  timeZone: string;
  configured: boolean;
  revision: string;
  periods: OpeningPeriod[];
}

/**
 * Shop opening hours (owner decision 59, D15; docs/decisions/0022, section 3.1; data-api.md,
 * `shop_opening_hours`). The owner reads them; the owner with MFA replaces the whole week in one command:
 * the owner assignment (locked), the operation claim, the session, the shop row `FOR NO KEY UPDATE` (which
 * serializes writers without blocking purchases that reference the shop), the revision check, the
 * validation, the week and one audit event, committed together. A stale revision changes nothing. Hours are
 * in the shop's zone (`shops.time_zone`); a shop without hours is "not configured" and rules that need
 * opening hours treat it as never open. Checkout, earning, wallet and collection never read them.
 */
export class OpeningHoursService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authz: AuthorizationService,
    private readonly sessions: SessionService,
  ) {}

  async #view(db: Db, shop: { id: string; time_zone: string }): Promise<OpeningHoursView> {
    const rows = await db
      .selectFrom('shop_opening_hours')
      .select(['weekday', 'opens_at', 'closes_at'])
      .where('shop_id', '=', shop.id)
      .orderBy('weekday')
      .orderBy('opens_at')
      .execute();
    const periods = rows.map((row) => ({
      weekday: row.weekday,
      opensAt: row.opens_at.slice(0, 5),
      closesAt: row.closes_at.slice(0, 5),
    }));
    return {
      shopId: shop.id,
      timeZone: shop.time_zone,
      configured: periods.length > 0,
      revision: weekRevision(periods),
      periods,
    };
  }

  async read(principal: Principal, retailerId: string, shopId: string): Promise<OpeningHoursView> {
    const retailer = await this.authz.requireRetailer(principal, retailerId, 'retailer.overview.read');
    const shop = await this.db
      .selectFrom('shops')
      .select(['id', 'time_zone'])
      .where('id', '=', shopId)
      .where('retailer_id', '=', retailer.id)
      .executeTakeFirst();
    if (!shop) throw shopNotFound();
    return this.#view(this.db, shop);
  }

  async replace(
    principal: Principal,
    retailerId: string,
    shopId: string,
    operationKey: string,
    input: OpeningHoursRequest,
  ): Promise<OpeningHoursView> {
    return this.db.transaction().execute(async (trx) => {
      const retailer = await this.authz.requireRetailer(principal, retailerId, 'retailer.manage', trx);
      const claimed = await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'retail.opening_hours_replace',
        key: operationKey,
        request: { retailerId: retailer.id, shopId, body: input },
        record: { shopId },
        now: this.clock.now(),
      });
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      const shop = await trx
        .selectFrom('shops')
        .select(['id', 'time_zone'])
        .where('id', '=', shopId)
        .where('retailer_id', '=', retailer.id)
        .forNoKeyUpdate()
        .executeTakeFirst();
      if (!shop) throw shopNotFound();
      // A replay answers with the week as it is now (its own effect, or what replaced it since).
      if (claimed.kind === 'replay') return this.#view(trx, shop);

      const current = await this.#view(trx, shop);
      if (current.revision !== input.expectedRevision)
        throw new ApiError(
          HttpStatus.CONFLICT,
          'opening_hours_stale',
          'These opening hours changed since you opened them',
          {
            details: { currentRevision: current.revision },
          },
        );
      const problems = openingHoursProblems(input.periods);
      if (problems.length > 0)
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'opening_hours_invalid',
          'Some opening periods are not valid',
          {
            details: { problems },
          },
        );
      const week = canonicalWeek(input.periods);
      if (canonicalWeekText(week) === canonicalWeekText(current.periods)) return current;
      const now = this.clock.now();
      await trx.deleteFrom('shop_opening_hours').where('shop_id', '=', shop.id).execute();
      if (week.length > 0)
        await trx
          .insertInto('shop_opening_hours')
          .values(
            week.map((period) => ({
              retailer_id: retailer.id,
              shop_id: shop.id,
              weekday: period.weekday,
              opens_at: period.opensAt,
              closes_at: period.closesAt,
              created_at: now,
              created_by: principal.userId,
            })),
          )
          .execute();
      const replaced = await this.#view(trx, shop);
      await writeAudit(trx, this.clock, {
        action: 'shop.opening_hours_replaced',
        actorUserId: principal.userId,
        retailerId: retailer.id,
        shopId: shop.id,
        details: { periods: week.length, fromRevision: current.revision, toRevision: replaced.revision },
      });
      await completeOperation(trx, {
        actorUserId: principal.userId,
        command: 'retail.opening_hours_replace',
        key: operationKey,
        record: { shopId: shop.id, revision: replaced.revision },
      });
      return replaced;
    });
  }
}
