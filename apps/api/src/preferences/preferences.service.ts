import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { MarketingConsentRequest, MuteRequest, PageQuery } from '@tornaki/contracts';
import type { Database } from '@tornaki/db';
import {
  MARKETING_CHANNELS,
  consentChange,
  wordingUsable,
  type AppEnvironment,
  type BrandPreferenceView,
  type MarketingWordingView,
  type ProgramPreferenceView,
} from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import { claimOperation, completeOperation } from '../checkout/operations.js';
import { ApiError, invalidRequest, rateLimited, unauthenticated } from '../errors.js';
import { cursorAnchor, pageOf } from '../pagination.js';
import { LIMITS, type PostgresRateLimiter } from '../rate-limit.js';
import { bumpEligibility, lockCustomerMessaging } from './anchor.js';

type Trx = Transaction<Database>;
type Reader = Kysely<Database> | Trx;

const BRANDS_LIST = 'marketing-brands';

const brandNotFound = () => new ApiError(HttpStatus.NOT_FOUND, 'brand_not_found', 'No such brand');
const programNotFound = () => new ApiError(HttpStatus.NOT_FOUND, 'program_not_found', 'No such program');

/**
 * A customer's marketing consent and mutes (owner decision 61, D7 to D10; docs/decisions/0022, sections 5,
 * 6.3 and 13). Every command is the customer's own explicit desired state for one brand or program, in one
 * transaction: the operation claim, the session, the customer's anchor, the rows, the audit event and the
 * operation record. Consent changes append one event and update the current state together, or neither.
 * Withdrawing and muting depend only on the customer's own relationship with the brand, never on whether it
 * still trades or on any wording; only giving consent has conditions (owner decision 62, P06-09).
 * Nothing here is visible to a retailer; retailers will only ever see suppressed counts (checkpoint 7).
 */
export class PreferencesService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly sessions: SessionService,
    private readonly limiter: PostgresRateLimiter,
    private readonly environment: AppEnvironment,
  ) {}

  /**
   * A brand this customer may act on. `visible` (required to give consent): it has an active shop or a
   * published program. `known` (enough to withdraw or mute): visible, or the customer already has a
   * preference, a program mute or a membership there. Anything else is unknown to them, whether or not it
   * exists, so a closed brand is never revealed to somebody without a relationship.
   */
  async #brand(reader: Reader, brandId: string, scope: { visible: true } | { knownTo: string }) {
    return reader
      .selectFrom('brands as b')
      .select(['b.id', 'b.retailer_id', 'b.name'])
      .where('b.id', '=', brandId)
      .where((eb) =>
        eb.or([
          ...('knownTo' in scope
            ? [
                eb.exists(
                  eb
                    .selectFrom('marketing_preferences as mp')
                    .select('mp.brand_id')
                    .whereRef('mp.brand_id', '=', 'b.id')
                    .where('mp.customer_id', '=', scope.knownTo),
                ),
                eb.exists(
                  eb
                    .selectFrom('program_mutes as pm')
                    .select('pm.brand_id')
                    .whereRef('pm.brand_id', '=', 'b.id')
                    .where('pm.customer_id', '=', scope.knownTo),
                ),
                eb.exists(
                  eb
                    .selectFrom('program_progress as g')
                    .innerJoin('programs as gp', 'gp.id', 'g.program_id')
                    .select('g.program_id')
                    .whereRef('gp.brand_id', '=', 'b.id')
                    .where('g.customer_id', '=', scope.knownTo),
                ),
              ]
            : []),
          eb.exists(
            eb
              .selectFrom('shops as s')
              .select('s.id')
              .whereRef('s.brand_id', '=', 'b.id')
              .where('s.lifecycle_status', '=', 'active'),
          ),
          eb.exists(
            eb
              .selectFrom('programs as p')
              .select('p.id')
              .whereRef('p.brand_id', '=', 'b.id')
              .where('p.status', '=', 'published'),
          ),
        ]),
      )
      .executeTakeFirst();
  }

  /** The wordings that may be shown and recorded here: the newest usable version per language. */
  async #wordings(reader: Reader): Promise<MarketingWordingView[]> {
    const rows = await reader
      .selectFrom('consent_wordings')
      .select(['id', 'language', 'version', 'body', 'legal_status'])
      .where('wording_key', '=', 'brand_marketing')
      .orderBy('language')
      .orderBy('version', 'desc')
      .execute();
    const chosen = new Map<string, MarketingWordingView>();
    for (const row of rows)
      if (!chosen.has(row.language) && wordingUsable(row.legal_status, this.environment))
        chosen.set(row.language, {
          id: row.id,
          language: row.language,
          version: row.version,
          body: row.body,
          legalStatus: row.legal_status,
        });
    return [...chosen.values()];
  }

  #brandView(
    brand: { id: string; name: string },
    preference: {
      consented: boolean;
      consented_at: Date | null;
      brand_muted: boolean;
    } | null,
  ): BrandPreferenceView {
    return {
      brandId: brand.id,
      brandName: brand.name,
      consented: preference?.consented ?? false,
      consentedAt: preference?.consented ? (preference.consented_at?.toISOString() ?? null) : null,
      brandMuted: preference?.brand_muted ?? false,
    };
  }

  /**
   * GET /v1/me/marketing: the brands the customer has a relationship with (a program membership, a
   * preference or a program mute), newest brand first, one page, with the customer's programs of each brand
   * and the wording to show. Queries (measured, phase06-corrections.int.test.ts): 3 for the first page, 4 for
   * a later one (its cursor is checked against this customer's list first), 2 for an empty list; the same
   * whatever the number of brands or programs. A brand's programs are not paged: all of the customer's own.
   */
  async marketing(principal: Principal, page: PageQuery & { cursor?: string }) {
    const customer = principal.userId;
    const anchorId = cursorAnchor(page.cursor, BRANDS_LIST);
    const mine = this.db
      .selectFrom('program_progress as g')
      .innerJoin('programs as p', 'p.id', 'g.program_id')
      .select('p.brand_id')
      .where('g.customer_id', '=', customer)
      .union((eb) =>
        eb.selectFrom('marketing_preferences').select('brand_id').where('customer_id', '=', customer),
      )
      .union((eb) => eb.selectFrom('program_mutes').select('brand_id').where('customer_id', '=', customer));
    let anchor: { created_at: Date; id: string } | undefined;
    if (anchorId) {
      anchor = await this.db
        .selectFrom('brands')
        .select(['created_at', 'id'])
        .where('id', '=', anchorId)
        .where('id', 'in', mine)
        .executeTakeFirst();
      if (!anchor) throw invalidRequest('Unknown cursor');
    }
    const rows = await this.db
      .selectFrom('brands as b')
      .leftJoin('marketing_preferences as mp', (join) =>
        join.onRef('mp.brand_id', '=', 'b.id').on('mp.customer_id', '=', customer),
      )
      .select(['b.id', 'b.name', 'b.created_at', 'mp.consented', 'mp.consented_at', 'mp.brand_muted'])
      .where('b.id', 'in', mine)
      .$if(anchor !== undefined, (qb) =>
        qb.where(sql<boolean>`(b.created_at, b.id) < (${anchor?.created_at}, ${anchor?.id}::uuid)`),
      )
      .orderBy('b.created_at', 'desc')
      .orderBy('b.id', 'desc')
      .limit(page.limit + 1)
      .execute();
    const shown = pageOf(rows, page, BRANDS_LIST);
    const brandIds = shown.rows.map((row) => row.id);
    const programs = brandIds.length
      ? await this.db
          .selectFrom('programs as p')
          .leftJoin('program_mutes as m', (join) =>
            join.onRef('m.program_id', '=', 'p.id').on('m.customer_id', '=', customer),
          )
          .select(['p.id', 'p.brand_id', 'p.name', 'm.muted'])
          .where('p.brand_id', 'in', brandIds)
          .where((eb) =>
            eb.or([
              eb('m.customer_id', 'is not', null),
              eb.exists(
                eb
                  .selectFrom('program_progress as g')
                  .select('g.program_id')
                  .whereRef('g.program_id', '=', 'p.id')
                  .where('g.customer_id', '=', customer),
              ),
            ]),
          )
          .orderBy('p.created_at')
          .orderBy('p.id')
          .execute()
      : [];
    const wordings = await this.#wordings(this.db);
    return {
      brands: shown.rows.map((row) => ({
        ...this.#brandView(
          row,
          row.consented === null
            ? null
            : {
                consented: row.consented,
                consented_at: row.consented_at,
                brand_muted: row.brand_muted ?? false,
              },
        ),
        programs: programs
          .filter((program) => program.brand_id === row.id)
          .map((program): ProgramPreferenceView => ({
            programId: program.id,
            brandId: program.brand_id,
            name: program.name,
            muted: program.muted ?? false,
          })),
      })),
      wordings,
      consentAvailable: wordings.length > 0,
      channels: [...MARKETING_CHANNELS],
      nextCursor: shown.nextCursor,
    };
  }

  async #limit(principal: Principal): Promise<void> {
    const decision = await this.limiter.consume(LIMITS.preferenceChange(principal.userId));
    if (!decision.allowed) throw rateLimited(decision.retryAfterSeconds);
  }

  /** The command prefix: the claim, then the session (0022, section 6.3), then the customer's anchor. */
  async #prefix(
    trx: Trx,
    principal: Principal,
    command: 'preferences.marketing_consent' | 'preferences.brand_mute' | 'preferences.program_mute',
    key: string,
    request: unknown,
  ) {
    const claimed = await claimOperation(trx, {
      actorUserId: principal.userId,
      command,
      key,
      request,
      record: {},
      now: this.clock.now(),
    });
    if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
    return claimed;
  }

  /**
   * POST /v1/me/brands/{brandId}/marketing-consent: the customer's explicit consent to one brand's marketing
   * through the approved channels (D7, D9), or its withdrawal. Never implied by anything else (D8).
   *
   * Evidence: a grant records the current wording the customer was shown. A withdrawal shows none; its event
   * carries the wording and language of the grant it ends, which says which consent ended and nothing more.
   */
  async consent(principal: Principal, brandId: string, key: string, input: MarketingConsentRequest) {
    await this.#limit(principal);
    return this.db.transaction().execute(async (trx) => {
      const claimed = await this.#prefix(trx, principal, 'preferences.marketing_consent', key, {
        brandId,
        body: input,
      });
      // First of all, whatever became of the brand since: the committed command, with the current state.
      if (claimed.kind === 'replay')
        return this.#replay(
          trx,
          principal.userId,
          brandId,
          claimed.body,
          (now) => now.consented === input.granted,
        );
      const brand = await this.#brand(
        trx,
        brandId,
        input.granted ? { visible: true } : { knownTo: principal.userId },
      );
      if (!brand) throw brandNotFound();
      const shown = input.granted ? await this.#grantWording(trx, input.wordingId) : null;

      await lockCustomerMessaging(trx, principal.userId, this.clock.now());
      const now = this.clock.now(); // after the locks
      const preference = await trx
        .selectFrom('marketing_preferences')
        .select(['consented', 'consented_at', 'brand_muted'])
        .where('customer_id', '=', principal.userId)
        .where('brand_id', '=', brand.id)
        .forUpdate()
        .executeTakeFirst();
      const change = consentChange(preference ?? null, input.granted);
      let eventId: string | null = null;
      if (change !== 'unchanged') {
        const last = await trx
          .selectFrom('marketing_consent_events')
          .select(['sequence', 'wording_id', 'language'])
          .where('customer_id', '=', principal.userId)
          .where('brand_id', '=', brand.id)
          .orderBy('sequence', 'desc')
          .limit(1)
          .executeTakeFirst();
        // Consent is on only after a grant, so a withdrawal always follows the grant that it ends.
        const wording = shown ?? (last && { id: last.wording_id, language: last.language });
        if (!wording) throw new Error('A consent without its granting event cannot be withdrawn');
        const event = await trx
          .insertInto('marketing_consent_events')
          .values({
            customer_id: principal.userId,
            retailer_id: brand.retailer_id,
            brand_id: brand.id,
            sequence: Number(last?.sequence ?? 0) + 1,
            action: change === 'grant' ? 'granted' : 'withdrawn',
            wording_id: wording.id,
            language: wording.language,
            capture_channel: principal.clientKind === 'mobile' ? 'app' : 'web',
            surface: input.surface,
            delivery_channels: [...MARKETING_CHANNELS],
            occurred_at: now,
            operation_key: key,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        eventId = event.id;
        const values = {
          consented: change === 'grant',
          consent_event_id: event.id,
          consented_at: change === 'grant' ? now : null,
          updated_at: now,
        };
        if (preference)
          await trx
            .updateTable('marketing_preferences')
            .set(values)
            .where('customer_id', '=', principal.userId)
            .where('brand_id', '=', brand.id)
            .execute();
        else
          await trx
            .insertInto('marketing_preferences')
            .values({
              customer_id: principal.userId,
              retailer_id: brand.retailer_id,
              brand_id: brand.id,
              created_at: now,
              ...values,
            })
            .execute();
        await writeAudit(trx, this.clock, {
          action: change === 'grant' ? 'marketing_consent.granted' : 'marketing_consent.withdrawn',
          actorUserId: principal.userId,
          subjectUserId: principal.userId,
          details: {
            brandId: brand.id,
            eventId: event.id,
            wordingId: wording.id,
            language: wording.language,
            surface: input.surface,
            channel: principal.clientKind === 'mobile' ? 'app' : 'web',
          },
        });
        await bumpEligibility(trx, principal.userId, now);
      }
      return this.#complete(trx, principal, 'preferences.marketing_consent', key, brand, eventId);
    });
  }

  /** POST /v1/me/brands/{brandId}/mute: mute or unmute; consent is never touched. */
  async brandMute(principal: Principal, brandId: string, key: string, input: MuteRequest) {
    await this.#limit(principal);
    return this.db.transaction().execute(async (trx) => {
      const claimed = await this.#prefix(trx, principal, 'preferences.brand_mute', key, {
        brandId,
        body: input,
      });
      if (claimed.kind === 'replay')
        return this.#replay(
          trx,
          principal.userId,
          brandId,
          claimed.body,
          (now) => now.brandMuted === input.muted,
        );
      const brand = await this.#brand(trx, brandId, { knownTo: principal.userId });
      if (!brand) throw brandNotFound();
      await lockCustomerMessaging(trx, principal.userId, this.clock.now());
      const now = this.clock.now();
      const preference = await trx
        .selectFrom('marketing_preferences')
        .select('brand_muted')
        .where('customer_id', '=', principal.userId)
        .where('brand_id', '=', brand.id)
        .forUpdate()
        .executeTakeFirst();
      const changed = (preference?.brand_muted ?? false) !== input.muted;
      if (changed) {
        const values = {
          brand_muted: input.muted,
          brand_muted_at: input.muted ? now : null,
          updated_at: now,
        };
        if (preference)
          await trx
            .updateTable('marketing_preferences')
            .set(values)
            .where('customer_id', '=', principal.userId)
            .where('brand_id', '=', brand.id)
            .execute();
        else
          await trx
            .insertInto('marketing_preferences')
            .values({
              customer_id: principal.userId,
              retailer_id: brand.retailer_id,
              brand_id: brand.id,
              created_at: now,
              ...values,
            })
            .execute();
        await writeAudit(trx, this.clock, {
          action: input.muted ? 'marketing_preference.brand_muted' : 'marketing_preference.brand_unmuted',
          actorUserId: principal.userId,
          subjectUserId: principal.userId,
          details: { brandId: brand.id },
        });
        await bumpEligibility(trx, principal.userId, now);
      }
      return this.#complete(trx, principal, 'preferences.brand_mute', key, brand, null, changed);
    });
  }

  /**
   * POST /v1/me/programs/{programId}/mute: one program only; the brand's other programs and the consent are
   * unchanged. A draft or unknown program is `program_not_found`, the same answer for both. A published
   * program never leaves that status, so one that has ended can still be muted and unmuted.
   */
  async programMute(principal: Principal, programId: string, key: string, input: MuteRequest) {
    await this.#limit(principal);
    return this.db.transaction().execute(async (trx) => {
      const claimed = await this.#prefix(trx, principal, 'preferences.program_mute', key, {
        programId,
        body: input,
      });
      const program = await trx
        .selectFrom('programs')
        .select(['id', 'retailer_id', 'brand_id', 'name'])
        .where('id', '=', programId)
        .where('status', '=', 'published')
        .executeTakeFirst();
      if (!program) throw programNotFound();
      const view = async (changed: boolean) => {
        const row = await trx
          .selectFrom('program_mutes')
          .select('muted')
          .where('customer_id', '=', principal.userId)
          .where('program_id', '=', program.id)
          .executeTakeFirst();
        return {
          program: {
            programId: program.id,
            brandId: program.brand_id,
            name: program.name,
            muted: row?.muted ?? false,
          } satisfies ProgramPreferenceView,
          changed,
          superseded: (row?.muted ?? false) !== input.muted,
        };
      };
      // As #replay: what the command did, with the current state.
      if (claimed.kind === 'replay') return view(claimed.body.changed === true);
      await lockCustomerMessaging(trx, principal.userId, this.clock.now());
      const now = this.clock.now();
      const existing = await trx
        .selectFrom('program_mutes')
        .select('muted')
        .where('customer_id', '=', principal.userId)
        .where('program_id', '=', program.id)
        .forUpdate()
        .executeTakeFirst();
      const changed = (existing?.muted ?? false) !== input.muted;
      if (changed) {
        if (existing)
          await trx
            .updateTable('program_mutes')
            .set({ muted: input.muted, changed_at: now })
            .where('customer_id', '=', principal.userId)
            .where('program_id', '=', program.id)
            .execute();
        else
          await trx
            .insertInto('program_mutes')
            .values({
              customer_id: principal.userId,
              retailer_id: program.retailer_id,
              brand_id: program.brand_id,
              program_id: program.id,
              muted: input.muted,
              created_at: now,
              changed_at: now,
            })
            .execute();
        await writeAudit(trx, this.clock, {
          action: input.muted ? 'marketing_preference.program_muted' : 'marketing_preference.program_unmuted',
          actorUserId: principal.userId,
          subjectUserId: principal.userId,
          details: { programId: program.id, brandId: program.brand_id },
        });
        await bumpEligibility(trx, principal.userId, now);
      }
      await completeOperation(trx, {
        actorUserId: principal.userId,
        command: 'preferences.program_mute',
        key,
        record: { programId: program.id, muted: input.muted, changed },
      });
      return view(changed);
    });
  }

  /** The current state after a brand command, recorded (identifiers and states only) for its replays. */
  async #complete(
    trx: Trx,
    principal: Principal,
    command: 'preferences.marketing_consent' | 'preferences.brand_mute',
    key: string,
    brand: { id: string; name: string },
    eventId: string | null,
    changed = eventId !== null,
  ) {
    const preference = await trx
      .selectFrom('marketing_preferences')
      .select(['consented', 'consented_at', 'brand_muted'])
      .where('customer_id', '=', principal.userId)
      .where('brand_id', '=', brand.id)
      .executeTakeFirst();
    const view = this.#brandView(brand, preference ?? null);
    await completeOperation(trx, {
      actorUserId: principal.userId,
      command,
      key,
      record: {
        brandId: brand.id,
        consented: view.consented,
        consentedAt: view.consentedAt,
        brandMuted: view.brandMuted,
        changed,
        eventId,
      },
    });
    return { brand: view, changed, eventId, superseded: false };
  }

  /** The current wording a grant names, or the refusal. */
  async #grantWording(trx: Trx, wordingId: string): Promise<{ id: string; language: 'en' | 'ar' }> {
    const wording = await trx
      .selectFrom('consent_wordings')
      .select(['id', 'language', 'legal_status'])
      .where('id', '=', wordingId)
      .executeTakeFirst();
    if (!wording)
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'wording_unknown',
        'This consent wording is unknown',
      );
    const current = (await this.#wordings(trx)).find((usable) => usable.language === wording.language);
    if (!wordingUsable(wording.legal_status, this.environment) || current?.id !== wording.id)
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'wording_not_approved',
        'This consent wording cannot be used here. Read the current wording and try again.',
      );
    return { id: wording.id, language: wording.language };
  }

  /**
   * A replay (owner decision 62, P06-11): `changed` and `eventId` say what the original command did, as it
   * recorded it; `brand` is the state now, and `superseded` says that a newer change replaced what this
   * command asked for. Nothing is applied again. The caller's own committed command names the brand, so it is
   * read whether or not it still trades.
   */
  async #replay(
    trx: Trx,
    customerId: string,
    brandId: string,
    recorded: Record<string, unknown>,
    asRequested: (now: BrandPreferenceView) => boolean,
  ) {
    const row = await trx
      .selectFrom('brands as b')
      .leftJoin('marketing_preferences as mp', (join) =>
        join.onRef('mp.brand_id', '=', 'b.id').on('mp.customer_id', '=', customerId),
      )
      .select(['b.id', 'b.name', 'mp.consented', 'mp.consented_at', 'mp.brand_muted'])
      .where('b.id', '=', brandId)
      .executeTakeFirst();
    if (!row) throw brandNotFound();
    const brand = this.#brandView(row, {
      consented: row.consented ?? false,
      consented_at: row.consented_at,
      brand_muted: row.brand_muted ?? false,
    });
    return {
      brand,
      changed: recorded.changed === true,
      eventId: typeof recorded.eventId === 'string' ? recorded.eventId : null,
      superseded: !asRequested(brand),
    };
  }
}
