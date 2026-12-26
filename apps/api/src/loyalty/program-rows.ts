import type { Selectable, Transaction, Kysely } from 'kysely';
import { localDateText, safeInteger, type Database, type ProgramsTable } from '@tornaki/db';
import {
  coverageLimit,
  maxEndDate,
  programPhase,
  programWindow,
  templateOf,
  type EarningRule,
  type ProgramPhase,
  type ProgramTemplateId,
  type ProgramTerms,
} from '@tornaki/domain';

/**
 * Mapping between program rows and domain terms, and the reads shared by the retailer and
 * cashier services. Pure SQL reads; no authorization (the callers decide who may read).
 */
export type Db = Kysely<Database> | Transaction<Database>;
export type ProgramRow = Selectable<ProgramsTable>;

/** The earning rule stored on a program row (the database check guarantees each mechanic's fields). */
export function earningOf(
  row: Pick<
    ProgramRow,
    | 'mechanic'
    | 'threshold'
    | 'stamps_per_item'
    | 'qualifying_item'
    | 'min_spend_minor'
    | 'spend_currency'
    | 'unit_minor'
    | 'points_per_unit'
  >,
): EarningRule {
  if (row.mechanic === 'stamps') {
    return {
      mechanic: 'stamps',
      threshold: row.threshold,
      stampsPerItem: row.stamps_per_item ?? 1,
      ...(row.qualifying_item ? { qualifyingItem: row.qualifying_item } : {}),
    };
  }
  if (row.mechanic === 'visits') {
    return {
      mechanic: 'visits',
      threshold: row.threshold,
      currency: row.spend_currency ?? 'USD',
      minSpendMinor: safeInteger(row.min_spend_minor ?? '0'),
    };
  }
  return {
    mechanic: 'points',
    threshold: row.threshold,
    currency: row.spend_currency ?? 'USD',
    unitMinor: safeInteger(row.unit_minor ?? '0'),
    pointsPerUnit: row.points_per_unit ?? 1,
  };
}

export function termsOf(row: ProgramRow): ProgramTerms {
  return {
    name: row.name,
    description: row.description,
    emblem: row.emblem as ProgramTerms['emblem'],
    earning: earningOf(row),
    reward:
      row.reward_kind === 'item'
        ? { kind: 'item', description: row.reward_description }
        : row.reward_percent !== null
          ? { kind: 'discount', description: row.reward_description, percent: row.reward_percent }
          : {
              kind: 'discount',
              description: row.reward_description,
              amountMinor: Number(row.reward_amount_minor),
              currency: row.reward_currency ?? 'USD',
            },
    sharing: row.sharing,
    returnPolicy: row.return_policy,
    schedule: {
      timeZone: row.time_zone,
      startDate: localDateText(row.start_date),
      endDate: localDateText(row.end_date),
      endCutoff: row.end_cutoff,
    },
  };
}

/** Columns for a draft insert or update, computed from validated terms. */
export function columnsOf(terms: ProgramTerms) {
  const window = programWindow(terms.schedule);
  const earning = terms.earning;
  const reward = terms.reward;
  return {
    name: terms.name.trim(),
    description: terms.description,
    emblem: terms.emblem,
    mechanic: earning.mechanic,
    threshold: earning.threshold,
    stamps_per_item: earning.mechanic === 'stamps' ? earning.stampsPerItem : null,
    qualifying_item: earning.mechanic === 'stamps' ? (earning.qualifyingItem?.trim() ?? null) : null,
    min_spend_minor: earning.mechanic === 'visits' ? earning.minSpendMinor : null,
    spend_currency: earning.mechanic === 'stamps' ? null : earning.currency,
    unit_minor: earning.mechanic === 'points' ? earning.unitMinor : null,
    points_per_unit: earning.mechanic === 'points' ? earning.pointsPerUnit : null,
    reward_kind: reward.kind,
    reward_description: reward.description.trim(),
    reward_percent: reward.kind === 'discount' && 'percent' in reward ? reward.percent : null,
    reward_amount_minor: reward.kind === 'discount' && 'amountMinor' in reward ? reward.amountMinor : null,
    reward_currency: reward.kind === 'discount' && 'amountMinor' in reward ? reward.currency : null,
    sharing: terms.sharing,
    return_policy: terms.returnPolicy,
    time_zone: terms.schedule.timeZone,
    start_date: terms.schedule.startDate,
    end_date: terms.schedule.endDate,
    end_cutoff: terms.schedule.endCutoff,
    starts_at: window.startsAt,
    ends_at: window.endsAt,
  };
}

export const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null);

export async function programShops(db: Db, programId: string): Promise<{ id: string; name: string }[]> {
  return db
    .selectFrom('program_shops as ps')
    .innerJoin('shops as s', 's.id', 'ps.shop_id')
    .select(['s.id', 's.name'])
    .where('ps.program_id', '=', programId)
    .orderBy('s.name')
    .execute();
}

/** Paid coverage for a set of shops: the confirmed paid-through date and any confirmed removals. */
export async function coverageFacts(
  db: Db,
  retailerId: string,
  shopIds: string[],
): Promise<{ paidThrough: Date | null; limit: Date | null; uncoveredShopIds: string[] }> {
  const subscription = await db
    .selectFrom('subscriptions')
    .select(['id', 'paid_through'])
    .where('retailer_id', '=', retailerId)
    .executeTakeFirst();
  if (!subscription) return { paidThrough: null, limit: null, uncoveredShopIds: [...shopIds] };
  const slots =
    shopIds.length === 0
      ? []
      : await db
          .selectFrom('subscription_slots')
          .select(['shop_id', 'status', 'removal_effective_at'])
          .where('subscription_id', '=', subscription.id)
          .where('shop_id', 'in', shopIds)
          .where('status', 'in', ['active', 'removal_scheduled'])
          .execute();
  const covered = new Map(slots.map((slot) => [slot.shop_id as string, slot]));
  const uncoveredShopIds = shopIds.filter((id) => !covered.has(id));
  const removals = slots.map((slot) =>
    slot.status === 'removal_scheduled' ? slot.removal_effective_at : null,
  );
  return {
    paidThrough: subscription.paid_through,
    limit: coverageLimit({ paidThrough: subscription.paid_through, shopRemovals: removals }),
    uncoveredShopIds,
  };
}

export interface ProgramView {
  id: string;
  retailerId: string;
  brand: { id: string; name: string };
  status: 'draft' | 'published';
  phase: ProgramPhase;
  /** The Basic template this program uses (item stamp card, visit card or spend target). */
  template: ProgramTemplateId;
  draftRevision: number;
  currentVersion: number | null;
  terms: ProgramTerms;
  shops: { id: string; name: string }[];
  startsAt: string;
  endsAt: string;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function programView(db: Db, row: ProgramRow, now: Date): Promise<ProgramView> {
  const brand = await db
    .selectFrom('brands')
    .select(['id', 'name'])
    .where('id', '=', row.brand_id)
    .executeTakeFirstOrThrow();
  return {
    id: row.id,
    retailerId: row.retailer_id,
    brand,
    status: row.status,
    phase: programPhase({ status: row.status, startsAt: row.starts_at, endsAt: row.ends_at, now }),
    template: templateOf(row.mechanic),
    draftRevision: row.draft_revision,
    currentVersion: row.current_version,
    terms: termsOf(row),
    shops: await programShops(db, row.id),
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    publishedAt: iso(row.published_at),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** The latest end date the program's schedule allows within paid coverage, for the builder. */
export async function maxEndDateFor(
  db: Db,
  retailerId: string,
  shopIds: string[],
  timeZone: string,
  endCutoff: string,
): Promise<string | null> {
  const coverage = await coverageFacts(db, retailerId, shopIds);
  return maxEndDate(coverage.limit, timeZone, endCutoff);
}
