import { isTilesAnswer, type SpendCurrency } from '@tornaki/domain/programs';

/**
 * Cashier program tiles (phase 03; business flow: Cashier checkout, "one tile per active loyalty
 * program at the selected shop"): which shops a staff member may choose, and the tiles as the API sends
 * them. How a tile reads: till/ProgramTile.tsx. The server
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

/** The tiles as the server sent them for this shop, or null when the answer cannot be used. */
export const readTiles = (answer: unknown, shopId: string): TilesResponse | null =>
  isTilesAnswer(answer, shopId) ? (answer as TilesResponse) : null;

export interface AssignmentLike {
  role: 'owner' | 'manager' | 'cashier';
  retailer: { id: string; name: string };
  shop: { id: string; name: string } | null;
}

export interface StaffShop {
  id: string;
  name: string;
  retailer: string;
  role: 'manager' | 'cashier';
}

/** Shops where the person works the till: active cashier or manager assignments, one entry each. */
export function cashierShops(assignments: AssignmentLike[]): StaffShop[] {
  const shops = new Map<string, StaffShop>();
  for (const { role, shop, retailer } of assignments) {
    if (role === 'owner' || !shop) continue;
    // With both at one shop, the manager's is the one that says what may be done there.
    if (shops.get(shop.id)?.role === 'manager') continue;
    shops.set(shop.id, { ...shop, retailer: retailer.name, role });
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
