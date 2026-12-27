/**
 * The cursor of a list read page by page (docs/architecture/data-api.md, "Paged lists"): `<list>.<id>`,
 * the list with its view and order, and the UUID of a record as the database writes it. The API and the
 * app read it here, so that what the app keeps is what the API accepts (owner decision 66B, C1-05).
 */
export interface ListCursor {
  list: string;
  id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The parts of a cursor, or null when it is none: no separator, no list or no whole UUID. */
export function readListCursor(cursor: string): ListCursor | null {
  const dot = cursor.lastIndexOf('.');
  const id = cursor.slice(dot + 1);
  return dot > 0 && UUID.test(id) ? { list: cursor.slice(0, dot), id } : null;
}
