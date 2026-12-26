/**
 * The small checks the answer readers share (`checkout/answers.ts`, `rewards/answers.ts`): what one field
 * of an API answer may hold. They judge a value as it arrived, so each takes `unknown`.
 */
export type Json = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** An instant with its date, time and zone (the API sends `Date.toISOString()`). */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

export const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
export const isInstant = (value: unknown): value is string =>
  typeof value === 'string' && INSTANT.test(value) && !Number.isNaN(Date.parse(value));
export const isNullableInstant = (value: unknown) => value === null || isInstant(value);
export const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
export const isNullableText = (value: unknown) => value === null || isText(value);
export const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
export const isNullableCount = (value: unknown) => value === null || isCount(value);
/** The value is the one expected; nothing is asked when nothing is expected. */
export const same = (value: unknown, expected: string | undefined) =>
  expected === undefined || value === expected;
/** A host name: labels of letters, digits, `-` and `_`, in any script (`localhost`, a domain, a test host). */
const HOST_NAME = /^[\w\-\u00a1-\uffff]+(\.[\w\-\u00a1-\uffff]+)*\.?$/;
const IPV4 = /^((25[0-5]|2[0-4]\d|1?\d?\d)(\.(?!$)|$)){4}$/;
const IPV6 = /^\[(?=[^\]]*:[^\]]*:)[0-9a-f:.]+\]$/i;

function isHost(host: string): boolean {
  if (host.startsWith('[')) return IPV6.test(host);
  // A name that ends in a number is an IPv4 address, or nothing.
  return /(^|\.)\d+\.?$/.test(host) ? IPV4.test(host) : HOST_NAME.test(host);
}

/**
 * The bearer token of a link the API builds for a QR (owner decision 65C, MDA-R08): the web base, `route`
 * and `#t=` with the token, and nothing else. `null` for any other text, such as a link without its host,
 * which a phone's camera could not open. The web serves both routes at its root, so nothing stands before
 * them. Read without `URL`, whose support differs between the app's engines.
 */
export function linkToken(value: unknown, route: '/c/' | '/r/'): string | null {
  const parts =
    typeof value === 'string' ? /^https?:\/\/([^/?#]+?)(?::(\d{1,5}))?(\/[^?#]*)#t=(.+)$/i.exec(value) : null;
  if (!parts) return null;
  const [, host = '', port, path, token = ''] = parts;
  const validPort = port === undefined || (Number(port) >= 1 && Number(port) <= 65_535);
  return isHost(host) && validPort && path === route ? token : null;
}
export const oneOf = (value: unknown, allowed: readonly unknown[]) => allowed.includes(value);
/** Every entry of an array passes `check` (owner decision 54, P05-20: an entry is never assumed). */
export const isListOf = (value: unknown, check: (entry: unknown) => boolean): value is unknown[] =>
  Array.isArray(value) && value.every(check);
