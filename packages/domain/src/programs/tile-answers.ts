import { isInstant, isListOf, isObject, isText, oneOf } from '../answer-checks.js';

const TILE_STATUSES = ['available', 'frozen', 'inactive'] as const;
const SHOP_STATUSES = ['active', 'payment_pending', 'frozen', 'inactive'] as const;

/**
 * GET /v1/shops/{shopId}/program-tiles: whether the answer is the programs of exactly this shop, complete enough
 * to be shown. Anything else replaces nothing on the cashier's screen (owner decision 89, D88-F05).
 */
export function isTilesAnswer(answer: unknown, shopId: string): boolean {
  if (!isObject(answer) || !isObject(answer.shop)) return false;
  if (answer.shop.id !== shopId || !isText(answer.shop.name)) return false;
  if (!oneOf(answer.operationalStatus, SHOP_STATUSES)) return false;
  const seen = new Set<string>();
  return isListOf(answer.tiles, (tile) => {
    if (!isObject(tile) || !isText(tile.programId) || seen.has(tile.programId)) return false;
    seen.add(tile.programId);
    return (
      isText(tile.name) &&
      isObject(tile.earning) &&
      isObject(tile.reward) &&
      isInstant(tile.endsAt) &&
      isText(tile.timeZone) &&
      oneOf(tile.status, TILE_STATUSES)
    );
  });
}
