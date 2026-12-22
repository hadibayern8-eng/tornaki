import type { PageQuery } from '@tornaki/contracts';
import { invalidRequest } from './errors.js';

/**
 * Keyset pages over a list ordered by a stable key and the ID (docs/architecture/data-api.md, "Paged
 * lists"). The cursor is the ID of the last row shown; the query compares with that row's
 * stored values, so no timestamp is rounded on the way through the client. The caller reads one row
 * more than the page to know whether another follows.
 *
 * Phase 05 lists (owner decision 53, P05-18) name their list in the cursor as well: `<list>.<id>`, where
 * `<list>` says which list, view and order the cursor belongs to (for example `shop-complaints-resolved`).
 * A cursor from another list, view or order is refused, as is an anchor outside the reader's scope (the
 * caller looks it up there). Only the anchor's immutable ordering values are used, never its status, so
 * an anchor that changed status after its page was shown still continues the list. A cursor is a
 * position only: it grants no access, and every page is filtered by the reader's own scope.
 */
export function pageOf<T extends { id: string }>(
  rows: readonly T[],
  query: PageQuery,
  list?: string,
): { rows: T[]; nextCursor: string | null } {
  const page = rows.slice(0, query.limit);
  const last = page.at(-1)?.id;
  const nextCursor = rows.length > query.limit && last ? (list ? listCursor(list, last) : last) : null;
  return { rows: page, nextCursor };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The cursor that continues `list` after the row `id`. */
export function listCursor(list: string, id: string): string {
  return `${list}.${id}`;
}

/**
 * The anchor ID of a cursor issued for `list`, or undefined on a first page. Any other cursor (another
 * list, view or order, or no anchor at all) is refused as unknown.
 */
export function cursorAnchor(cursor: string | undefined, list: string): string | undefined {
  if (cursor === undefined) return undefined;
  const dot = cursor.lastIndexOf('.');
  const id = cursor.slice(dot + 1);
  if (dot < 0 || cursor.slice(0, dot) !== list || !UUID.test(id)) throw invalidRequest('Unknown cursor');
  return id;
}
