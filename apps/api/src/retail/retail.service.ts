import { HttpStatus } from '@nestjs/common';
import type { Kysely, Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import { loadEffectiveEntitlement } from '@tornaki/billing';
import { requiredCodes, verificationPolicy, requirementsFor } from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import type { z } from 'zod';
import type {
  createBrandRequest,
  createShopRequest,
  PosParking,
  registerRetailerRequest,
  updateRetailerRequest,
} from '@tornaki/contracts';
import { writeAudit } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { ApiError, rateLimited, unauthenticated } from '../errors.js';
import { LIMITS, type PostgresRateLimiter } from '../rate-limit.js';

type Trx = Transaction<Database>;

const conflict = (code: string, message: string) => new ApiError(HttpStatus.CONFLICT, code, message);
const notFound = (code: string, message: string) => new ApiError(HttpStatus.NOT_FOUND, code, message);
const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null);

/**
 * Retailer onboarding (business flow: Launch scope; Retailer account and subscription, including
 * revision R2). Every write rechecks the owner's assignment and session inside its own
 * transaction (docs/decisions/0006, point 5); owner writes need MFA.
 */
export class RetailService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authz: AuthorizationService,
    private readonly sessions: SessionService,
    private readonly limiter: PostgresRateLimiter,
  ) {}

  /** Owner write guard: assignment then session, locked in the caller's transaction. */
  async ownerGuard(
    trx: Trx,
    principal: Principal,
    retailerId: string,
    capability: 'retailer.manage' | 'subscription.manage',
  ) {
    const retailer = await this.authz.requireRetailer(principal, retailerId, capability, trx);
    if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
    return retailer;
  }

  /** Public: whether signup, billing and shop activation are supported in a country. */
  async eligibility(countryCode: string) {
    const market = await this.db
      .selectFrom('markets')
      .selectAll()
      .where('country_code', '=', countryCode)
      .executeTakeFirst();
    const policy = market?.verification_policy ? verificationPolicy(market.verification_policy) : null;
    return {
      countryCode,
      signupEnabled: market?.signup_enabled ?? true,
      billingSupported: market?.billing_supported ?? false,
      activationSupported: market?.activation_supported ?? false,
      currency: market?.billing_currency ?? null,
      bankTransferSupported: market?.bank_transfer_supported ?? false,
      taxConfirmed: market?.tax_confirmed ?? false,
      verificationPolicy: policy
        ? {
            id: policy.id,
            legalStatus: policy.legalStatus,
            requirements: policy.requirements.map((requirement) => ({
              code: requirement.code,
              subject: requirement.subject,
              need: requirement.need,
              when: requirement.when ?? null,
            })),
          }
        : null,
    };
  }

  /** The signed-in user registers a retailer and becomes its owner. */
  async register(
    principal: Principal,
    input: z.infer<typeof registerRetailerRequest>,
  ): Promise<{ retailerId: string }> {
    const decision = await this.limiter.consume(LIMITS.retailerRegistration(principal.userId));
    if (!decision.allowed) throw rateLimited(decision.retryAfterSeconds);
    const eligibility = await this.eligibility(input.countryCode);
    if (!eligibility.signupEnabled)
      throw conflict('signup_not_available', 'Signup is not yet open in this country');
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      const retailer = await trx
        .insertInto('retailers')
        .values({
          legal_name: input.legalName,
          trade_name: input.tradeName ?? null,
          country_code: input.countryCode,
          billing_email: input.billingEmail,
          whatsapp_billing_opt_in: input.whatsappBillingOptIn,
          tax_registered: input.taxRegistered ?? null,
          created_by: principal.userId,
          registered_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .insertInto('role_assignments')
        .values({
          user_id: principal.userId,
          role: 'owner',
          retailer_id: retailer.id,
          granted_by: principal.userId,
          granted_at: now,
        })
        .execute();
      // Documents are requested only where activation is supported (business flow, Launch scope).
      if (eligibility.verificationPolicy) {
        await this.openCase(
          trx,
          retailer.id,
          'business',
          eligibility.verificationPolicy.id,
          principal.userId,
          {},
        );
      }
      await writeAudit(trx, this.clock, {
        action: 'retailer.registered',
        actorUserId: principal.userId,
        retailerId: retailer.id,
        details: { countryCode: input.countryCode },
      });
      return { retailerId: retailer.id };
    });
  }

  /** Open a new draft verification case (also used by VerificationService.reopen). */
  async openCase(
    trx: Trx,
    retailerId: string,
    subject: 'business' | 'brand' | 'shop',
    policy: string,
    actorUserId: string,
    ids: { brandId?: string; shopId?: string },
  ): Promise<string> {
    const now = this.clock.now();
    const row = await trx
      .insertInto('verification_cases')
      .values({
        retailer_id: retailerId,
        subject_kind: subject,
        brand_id: ids.brandId ?? null,
        shop_id: ids.shopId ?? null,
        policy,
        status: 'draft',
        created_at: now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await trx
      .insertInto('review_decisions')
      .values({
        retailer_id: retailerId,
        case_id: row.id,
        action: 'created',
        actor_user_id: actorUserId,
        occurred_at: now,
      })
      .execute();
    return row.id;
  }

  async #policyOf(trx: Trx | Kysely<Database>, retailerId: string): Promise<string> {
    const row = await trx
      .selectFrom('retailers as r')
      .leftJoin('markets as m', 'm.country_code', 'r.country_code')
      .select(['m.activation_supported', 'm.verification_policy'])
      .where('r.id', '=', retailerId)
      .executeTakeFirst();
    if (!row?.activation_supported || !row.verification_policy) {
      throw conflict('activation_not_supported', 'Shop activation is not yet available in this country');
    }
    return row.verification_policy;
  }

  async myRetailers(principal: Principal) {
    const rows = await this.db
      .selectFrom('role_assignments as a')
      .innerJoin('retailers as r', 'r.id', 'a.retailer_id')
      .leftJoin('shops as s', (join) =>
        join.onRef('s.id', '=', 'a.shop_id').onRef('s.retailer_id', '=', 'a.retailer_id'),
      )
      .select([
        'a.role',
        'r.id as retailer_id',
        'r.legal_name',
        'r.trade_name',
        's.id as shop_id',
        's.name as shop_name',
      ])
      .where('a.user_id', '=', principal.userId)
      .where('a.status', '=', 'active')
      .orderBy('r.legal_name')
      .execute();
    return {
      retailers: rows.map((row) => ({
        id: row.retailer_id,
        name: row.trade_name ?? row.legal_name,
        role: row.role,
        shop: row.shop_id ? { id: row.shop_id, name: row.shop_name } : null,
      })),
    };
  }

  /** Setup checklist, verification status per subject, and the subscription summary. */
  async overview(principal: Principal, retailerId: string) {
    const retailer = await this.authz.requireRetailer(principal, retailerId, 'retailer.overview.read');
    const profile = await this.db
      .selectFrom('retailers')
      .selectAll()
      .where('id', '=', retailer.id)
      .executeTakeFirstOrThrow();
    const eligibility = await this.eligibility(profile.country_code ?? 'ZZ');
    const brands = await this.db
      .selectFrom('brands')
      .selectAll()
      .where('retailer_id', '=', retailer.id)
      .orderBy('created_at')
      .execute();
    const shops = await this.db
      .selectFrom('shops')
      .selectAll()
      .where('retailer_id', '=', retailer.id)
      .orderBy('created_at')
      .execute();
    const cases = await this.db
      .selectFrom('verification_cases')
      .selectAll()
      .where('retailer_id', '=', retailer.id)
      .orderBy('created_at')
      .execute();
    const evidence = await this.db
      .selectFrom('evidence_objects')
      .select([
        'id',
        'case_id',
        'requirement_code',
        'content_type',
        'byte_size',
        'scan_status',
        'uploaded_at',
      ])
      .where('retailer_id', '=', retailer.id)
      .where('superseded_at', 'is', null)
      .where('deleted_at', 'is', null)
      .orderBy('uploaded_at')
      .execute();
    const sub = await this.db
      .selectFrom('subscriptions as s')
      .innerJoin('plans as p', 'p.id', 's.plan_id')
      .select(['s.status', 's.paid_through', 's.term_months', 'p.code as plan', 'p.status as catalog_status'])
      .where('s.retailer_id', '=', retailer.id)
      .executeTakeFirst();
    const uncertain = await this.db
      .selectFrom('payment_attempts')
      .select('id')
      .where('retailer_id', '=', retailer.id)
      .where('status', '=', 'uncertain')
      .executeTakeFirst();
    const effective = await loadEffectiveEntitlement(this.db, retailer.id, this.clock.now());
    const policy =
      profile.country_code && eligibility.verificationPolicy
        ? verificationPolicy(eligibility.verificationPolicy.id)
        : null;

    const caseView = (row: (typeof cases)[number]) => {
      const facts = {
        taxRegistered: profile.tax_registered ?? false,
        thirdPartyBrand: brands.find((brand) => brand.id === row.brand_id)?.third_party_brand ?? false,
      };
      return {
        id: row.id,
        subject: row.subject_kind,
        brandId: row.brand_id,
        shopId: row.shop_id,
        status: row.status,
        reason: row.decision_reason,
        submittedAt: iso(row.submitted_at),
        decidedAt: iso(row.decided_at),
        required: policy ? requiredCodes(policy, row.subject_kind, facts) : [],
        optional: policy
          ? requirementsFor(policy, row.subject_kind)
              .map((requirement) => requirement.code)
              .filter((code) => !requiredCodes(policy, row.subject_kind, facts).includes(code))
          : [],
        evidence: evidence
          .filter((item) => item.case_id === row.id)
          .map((item) => ({
            id: item.id,
            requirementCode: item.requirement_code,
            contentType: item.content_type,
            byteSize: item.byte_size,
            scanStatus: item.scan_status,
            uploadedAt: iso(item.uploaded_at),
          })),
      };
    };
    const latest = (filter: (row: (typeof cases)[number]) => boolean) => cases.filter(filter).at(-1);
    const businessCase = latest((row) => row.subject_kind === 'business');
    const businessApproved = businessCase?.status === 'approved';
    return {
      retailer: {
        id: profile.id,
        legalName: profile.legal_name,
        tradeName: profile.trade_name,
        countryCode: profile.country_code,
        billingEmail: profile.billing_email,
        whatsappBillingOptIn: profile.whatsapp_billing_opt_in,
        taxRegistered: profile.tax_registered,
      },
      eligibility,
      business: businessCase ? caseView(businessCase) : null,
      brands: brands.map((brand) => {
        const brandCase = latest((row) => row.subject_kind === 'brand' && row.brand_id === brand.id);
        return {
          id: brand.id,
          name: brand.name,
          thirdPartyBrand: brand.third_party_brand,
          verification: brandCase ? caseView(brandCase) : null,
        };
      }),
      shops: shops.map((shop) => {
        const shopCase = latest((row) => row.subject_kind === 'shop' && row.shop_id === shop.id);
        return {
          id: shop.id,
          name: shop.name,
          brandId: shop.brand_id,
          lifecycle: shop.lifecycle_status,
          profileStatus: shop.profile_status,
          profileReason: shop.profile_reason,
          address: shop.address_line,
          city: shop.city,
          floorUnit: shop.floor_unit,
          pin:
            shop.latitude !== null && shop.longitude !== null
              ? { latitude: Number(shop.latitude), longitude: Number(shop.longitude) }
              : null,
          timeZone: shop.time_zone,
          posParking: shop.pos_parking,
          activatedAt: iso(shop.activated_at),
          verification: shopCase ? caseView(shopCase) : null,
        };
      }),
      subscription: sub
        ? {
            status: sub.status,
            plan: sub.plan,
            term: sub.term_months,
            paidThrough: iso(sub.paid_through),
            catalogStatus: sub.catalog_status,
            effectiveState: effective.state,
            benefitsUntil: iso(effective.benefitsUntil),
            entitlements: effective.entitlements,
            paymentPendingConfirmation: uncertain !== undefined || effective.state === 'grace',
          }
        : null,
      checklist: {
        planSelected: sub !== undefined,
        businessSubmitted: businessCase !== undefined && businessCase.status !== 'draft',
        businessApproved,
        brandCreated: brands.length > 0,
        shopCreated: shops.length > 0,
        shopSubmitted: shops.some((shop) => shop.lifecycle_status !== 'draft'),
        shopApproved: shops.some((shop) => shop.lifecycle_status === 'active'),
        // R5: paid once the initial payment is confirmed and a term has started.
        paid: sub?.paid_through !== null && sub?.paid_through !== undefined,
      },
    };
  }

  async updateProfile(
    principal: Principal,
    retailerId: string,
    input: z.infer<typeof updateRetailerRequest>,
  ): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      const retailer = await this.ownerGuard(trx, principal, retailerId, 'retailer.manage');
      // Contact-email lock order: the retailer row, then its challenges (CONTACT_EMAIL_LOCK_ORDER).
      const current = await trx
        .selectFrom('retailers')
        .select('billing_email')
        .where('id', '=', retailer.id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const changes: Record<string, unknown> = {};
      const emailChanged =
        input.billingEmail !== undefined &&
        input.billingEmail.toLowerCase() !== (current.billing_email ?? '').toLowerCase();
      if (input.billingEmail !== undefined) changes.billing_email = input.billingEmail;
      if (emailChanged) {
        // A new contact email must be verified again before any program goes live, even if it was
        // verified once before (business flow: the platform verifies the contact email).
        changes.contact_email_verified_at = null;
        changes.contact_email_verified_address = null;
      }
      if (input.whatsappBillingOptIn !== undefined)
        changes.whatsapp_billing_opt_in = input.whatsappBillingOptIn;
      if (input.taxRegistered !== undefined) changes.tax_registered = input.taxRegistered;
      if (Object.keys(changes).length === 0) return;
      await trx.updateTable('retailers').set(changes).where('id', '=', retailer.id).execute();
      if (emailChanged) {
        // A code sent to the old address can no longer verify anything.
        await trx
          .updateTable('contact_email_challenges')
          .set({ superseded_at: this.clock.now() })
          .where('retailer_id', '=', retailer.id)
          .where('consumed_at', 'is', null)
          .where('superseded_at', 'is', null)
          .execute();
      }
      await writeAudit(trx, this.clock, {
        action: 'retailer.updated',
        actorUserId: principal.userId,
        retailerId: retailer.id,
        details: { fields: Object.keys(changes).join(',') },
      });
    });
  }

  /** A brand is verified once per retailer (business flow). */
  async createBrand(principal: Principal, retailerId: string, input: z.infer<typeof createBrandRequest>) {
    return this.db.transaction().execute(async (trx) => {
      const retailer = await this.ownerGuard(trx, principal, retailerId, 'retailer.manage');
      const policy = await this.#policyOf(trx, retailer.id);
      const brand = await trx
        .insertInto('brands')
        .values({ retailer_id: retailer.id, name: input.name, third_party_brand: input.thirdPartyBrand })
        .returning('id')
        .executeTakeFirstOrThrow();
      const caseId = await this.openCase(trx, retailer.id, 'brand', policy, principal.userId, {
        brandId: brand.id,
      });
      await writeAudit(trx, this.clock, {
        action: 'brand.created',
        actorUserId: principal.userId,
        retailerId: retailer.id,
        details: { brandId: brand.id, thirdPartyBrand: input.thirdPartyBrand },
      });
      return { brandId: brand.id, caseId };
    });
  }

  /**
   * Create a shop in a free paid slot: the included shop, or an additional shop already paid
   * for (business flow: the add-on must be subscribed before the shop can be created).
   */
  async createShop(principal: Principal, retailerId: string, input: z.infer<typeof createShopRequest>) {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const retailer = await this.ownerGuard(trx, principal, retailerId, 'retailer.manage');
      const policy = await this.#policyOf(trx, retailer.id);
      const sub = await trx
        .selectFrom('subscriptions')
        .select(['id', 'status'])
        .where('retailer_id', '=', retailer.id)
        .forUpdate()
        .executeTakeFirst();
      if (!sub) throw conflict('plan_required', 'Choose a plan before adding the first shop');
      const brand = await trx
        .selectFrom('brands')
        .select('id')
        .where('id', '=', input.brandId)
        .where('retailer_id', '=', retailer.id)
        .executeTakeFirst();
      if (!brand) throw notFound('brand_not_found', 'No such brand at this retailer');
      const slot =
        (await trx
          .selectFrom('subscription_slots')
          .select('id')
          .where('subscription_id', '=', sub.id)
          .where('kind', '=', 'included')
          .where('shop_id', 'is', null)
          .where('status', 'in', ['pending_payment', 'active'])
          .forUpdate()
          .executeTakeFirst()) ??
        (await trx
          .selectFrom('subscription_slots')
          .select('id')
          .where('subscription_id', '=', sub.id)
          .where('kind', '=', 'addon')
          .where('shop_id', 'is', null)
          .where('status', '=', 'active')
          .orderBy('created_at')
          .forUpdate()
          .executeTakeFirst());
      if (!slot) throw conflict('shop_slot_required', 'Subscribe to an additional shop before creating it');
      const shop = await trx
        .insertInto('shops')
        .values({
          retailer_id: retailer.id,
          brand_id: brand.id,
          name: input.name,
          time_zone: input.timeZone,
          lifecycle_status: 'draft',
          address_line: input.addressLine,
          city: input.city,
          country_code: input.countryCode,
          latitude: input.latitude,
          longitude: input.longitude,
          floor_unit: input.floorUnit ?? null,
          pos_parking: input.posParking,
          profile_status: 'not_submitted',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .updateTable('subscription_slots')
        .set({ shop_id: shop.id })
        .where('id', '=', slot.id)
        .execute();
      const caseId = await this.openCase(trx, retailer.id, 'shop', policy, principal.userId, {
        shopId: shop.id,
      });
      await writeAudit(trx, this.clock, {
        action: 'shop.created',
        actorUserId: principal.userId,
        retailerId: retailer.id,
        shopId: shop.id,
        details: { slotId: slot.id, at: now.toISOString(), posParking: input.posParking },
      });
      return { shopId: shop.id, caseId, slotId: slot.id };
    });
  }

  /**
   * Whether staff can suspend a bill in this shop's POS (owner decision 42): the owner, with MFA. It
   * decides new sales only; each existing sale keeps the capability it was created with.
   */
  async setPosParking(
    principal: Principal,
    retailerId: string,
    shopId: string,
    posParking: PosParking,
  ): Promise<{ posParking: PosParking }> {
    return this.db.transaction().execute(async (trx) => {
      const retailer = await this.ownerGuard(trx, principal, retailerId, 'retailer.manage');
      const shop = await trx
        .selectFrom('shops')
        .select(['id', 'pos_parking'])
        .where('id', '=', shopId)
        .where('retailer_id', '=', retailer.id)
        .forUpdate()
        .executeTakeFirst();
      if (!shop) throw notFound('shop_not_found', 'No such shop at this retailer');
      if (shop.pos_parking !== posParking) {
        await trx.updateTable('shops').set({ pos_parking: posParking }).where('id', '=', shop.id).execute();
        await writeAudit(trx, this.clock, {
          action: 'shop.pos_parking_changed',
          actorUserId: principal.userId,
          retailerId: retailer.id,
          shopId: shop.id,
          details: { from: shop.pos_parking, to: posParking },
        });
      }
      return { posParking };
    });
  }

  /** After a moderation rejection, the owner corrects the public name and resubmits it. */
  async renameShop(principal: Principal, retailerId: string, shopId: string, name: string): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      const retailer = await this.ownerGuard(trx, principal, retailerId, 'retailer.manage');
      const shop = await trx
        .selectFrom('shops')
        .select(['id', 'profile_status', 'lifecycle_status'])
        .where('id', '=', shopId)
        .where('retailer_id', '=', retailer.id)
        .forUpdate()
        .executeTakeFirst();
      if (!shop) throw notFound('shop_not_found', 'No such shop at this retailer');
      if (shop.profile_status !== 'rejected' && shop.lifecycle_status !== 'draft') {
        throw conflict(
          'shop_name_locked',
          'The public name changes only before submission or after a moderation request',
        );
      }
      await trx
        .updateTable('shops')
        .set({
          name,
          profile_status: shop.profile_status === 'rejected' ? 'pending_moderation' : shop.profile_status,
          profile_reason: null,
        })
        .where('id', '=', shop.id)
        .execute();
    });
  }
}
