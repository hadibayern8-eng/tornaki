import { formatSpend, type SpendCurrency } from '@tornaki/domain/programs';
import { t, type Locale } from '@tornaki/i18n';

/**
 * Cashier program tiles (phase 03; business flow: Cashier checkout, "one tile per active loyalty
 * program at the selected shop"). Pure view logic, shared by the screen and its tests: which
 * shops a staff member may choose, and how each tile reads in English and Arabic. The server
 * decides availability (assignment, program dates, effective entitlement); this only renders it.
 */
export type TileStatus = 'available' | 'frozen' | 'inactive';

export interface Tile {
  programId: string;
  version: number | null;
  name: string;
  emblem: string;
  earning:
    | { mechanic: 'stamps'; threshold: number; stampsPerItem: number }
    | {
        mechanic: 'points';
        threshold: number;
        currency: SpendCurrency;
        unitMinor: number;
        pointsPerUnit: number;
      };
  reward:
    | { kind: 'item'; description: string }
    | { kind: 'discount'; description: string; percent: number }
    | { kind: 'discount'; description: string; amountMinor: number; currency: SpendCurrency };
  sharing: 'sharing' | 'exclusive';
  endsAt: string;
  timeZone: string;
  status: TileStatus;
}

export interface TilesResponse {
  shop: { id: string; name: string };
  operationalStatus: 'active' | 'payment_pending' | 'frozen' | 'inactive';
  tiles: Tile[];
}

export interface AssignmentLike {
  role: 'owner' | 'manager' | 'cashier';
  retailer: { id: string; name: string };
  shop: { id: string; name: string } | null;
}

/** Shops where the person works the till: active cashier or manager assignments, one entry each. */
export function cashierShops(
  assignments: AssignmentLike[],
): { id: string; name: string; retailer: string }[] {
  const shops = new Map<string, { id: string; name: string; retailer: string }>();
  for (const assignment of assignments) {
    if (assignment.role === 'owner' || !assignment.shop) continue;
    shops.set(assignment.shop.id, { ...assignment.shop, retailer: assignment.retailer.name });
  }
  return [...shops.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const EMBLEM_GLYPH: Record<string, string> = {
  cup: '☕',
  bag: '🛍',
  gift: '🎁',
  star: '★',
  heart: '♥',
  leaf: '❦',
  scissors: '✂',
  book: '📖',
};

export interface TileView {
  key: string;
  glyph: string;
  title: string;
  earning: string;
  reward: string;
  exclusive: string | null;
  endsAt: string;
  status: string;
  tone: 'success' | 'error' | 'muted';
  /** A tile a cashier can act on in phase 04; frozen and inactive tiles are shown but disabled. */
  enabled: boolean;
}

export function tileView(tile: Tile, locale: Locale): TileView {
  const earning =
    tile.earning.mechanic === 'stamps'
      ? t(locale, 'tiles.earn.stamps', {
          perItem: tile.earning.stampsPerItem,
          threshold: tile.earning.threshold,
        })
      : t(locale, 'tiles.earn.points', {
          points: tile.earning.pointsPerUnit,
          unit: formatSpend(tile.earning.unitMinor, tile.earning.currency, locale),
          threshold: tile.earning.threshold,
        });
  const reward =
    tile.reward.kind === 'item'
      ? tile.reward.description
      : 'percent' in tile.reward
        ? `${tile.reward.description} (${tile.reward.percent}%)`
        : `${tile.reward.description} (${formatSpend(tile.reward.amountMinor, tile.reward.currency, locale)})`;
  const ends = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: tile.timeZone,
  }).format(new Date(tile.endsAt));
  return {
    key: tile.programId,
    glyph: EMBLEM_GLYPH[tile.emblem] ?? '★',
    title: tile.name,
    earning,
    reward: t(locale, 'tiles.reward', { reward }),
    exclusive: tile.sharing === 'exclusive' ? t(locale, 'tiles.exclusive') : null,
    endsAt: t(locale, 'tiles.endsAt', { date: ends }),
    status: t(locale, `tiles.status.${tile.status}`),
    tone: tile.status === 'available' ? 'success' : tile.status === 'frozen' ? 'error' : 'muted',
    enabled: tile.status === 'available',
  };
}
