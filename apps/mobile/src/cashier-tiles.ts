import { formatSpend, type SpendCurrency } from '@tornaki/domain/programs';
import { isolateLtr, t, type Locale } from '@tornaki/i18n';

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
  /** The Basic template (item stamp card, visit card or spend target). */
  template?: 'item_stamp_card' | 'visit_card' | 'spend_target';
  /**
   * What the cashier enters for this program (phase 04 purchase form; `EarningInputSpec` in
   * @tornaki/domain). `scope: 'transaction'` values are entered once for the whole purchase;
   * `scope: 'program'` values belong to this program's own `programs[]` entry. Programs with the
   * same non-null `reuseKey` take the same value, so it can be offered again instead of re-asked.
   */
  input?:
    | {
        kind: 'item_quantity';
        scope: 'program';
        fields: string[];
        qualifyingItem: string | null;
        reuseKey: string | null;
      }
    | {
        kind: 'transaction_spend';
        scope: 'transaction';
        fields: string[];
        currency: SpendCurrency;
        minSpendMinor: number;
        minimumInclusive: true;
        reuseKey: string;
      }
    | {
        kind: 'eligible_spend';
        scope: 'program';
        fields: string[];
        currency: SpendCurrency;
        unitMinor: number;
        reuseKey: null;
      };
  earning:
    | { mechanic: 'stamps'; threshold: number; stampsPerItem: number; qualifyingItem?: string }
    | { mechanic: 'visits'; threshold: number; currency: SpendCurrency; minSpendMinor: number }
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

/**
 * The one time zone of the shop's programs, or null when they have none in common. A collection deadline is then
 * shown with its zone in words: the server's answer about a reward does not name one (D88-F04).
 */
export function commonZone(tiles: readonly Tile[]): string | null {
  const zones = new Set(tiles.map((tile) => tile.timeZone));
  return zones.size === 1 ? ([...zones][0] as string) : null;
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
  /** What to enter at checkout, when the server described it. */
  input: string | null;
  reward: string;
  exclusive: string | null;
  endsAt: string;
  status: string;
  tone: 'success' | 'error' | 'muted';
  /** A tile a cashier can act on in phase 04; frozen and inactive tiles are shown but disabled. */
  enabled: boolean;
}

export function tileView(tile: Tile, locale: Locale): TileView {
  // Inside Arabic text an amount is an isolated left-to-right run (owner decision 22): without
  // the isolate, the formatter's leading RLM reorders "1 US$" to read "$US 1".
  const money = (minor: number, currency: SpendCurrency) =>
    locale === 'ar' ? isolateLtr(formatSpend(minor, currency, locale)) : formatSpend(minor, currency, locale);
  const rule = tile.earning;
  const earning =
    rule.mechanic === 'stamps'
      ? rule.qualifyingItem
        ? t(locale, 'tiles.earn.stampsItem', {
            perItem: rule.stampsPerItem,
            item: rule.qualifyingItem,
            threshold: rule.threshold,
          })
        : t(locale, 'tiles.earn.stamps', { perItem: rule.stampsPerItem, threshold: rule.threshold })
      : rule.mechanic === 'visits'
        ? t(locale, 'tiles.earn.visits', {
            min: money(rule.minSpendMinor, rule.currency),
            threshold: rule.threshold,
          })
        : t(locale, 'tiles.earn.points', {
            points: rule.pointsPerUnit,
            unit: money(rule.unitMinor, rule.currency),
            threshold: rule.threshold,
          });
  const input = !tile.input
    ? null
    : tile.input.kind === 'item_quantity'
      ? t(locale, 'tiles.input.item_quantity', {
          item: tile.input.qualifyingItem ?? t(locale, 'tiles.input.anyItem'),
        })
      : t(locale, `tiles.input.${tile.input.kind}`, { currency: tile.input.currency });
  const reward =
    tile.reward.kind === 'item'
      ? tile.reward.description
      : 'percent' in tile.reward
        ? `${tile.reward.description} (${tile.reward.percent}%)`
        : `${tile.reward.description} (${money(tile.reward.amountMinor, tile.reward.currency)})`;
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
    input,
    reward: t(locale, 'tiles.reward', { reward }),
    exclusive: tile.sharing === 'exclusive' ? t(locale, 'tiles.exclusive') : null,
    endsAt: t(locale, 'tiles.endsAt', { date: ends }),
    status: t(locale, `tiles.status.${tile.status}`),
    tone: tile.status === 'available' ? 'success' : tile.status === 'frozen' ? 'error' : 'muted',
    enabled: tile.status === 'available',
  };
}
