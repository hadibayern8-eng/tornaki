/**
 * The small checks the answer readers share (`checkout/answers.ts`, `rewards/answers.ts`): what one field
 * of an API answer may hold. They judge a value as it arrived, so each takes `unknown`.
 */
export type Json = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** An instant with its date, time and zone (the API sends `Date.toISOString()`). */
const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

export const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
/** `Date.parse` reads 30 February as 2 March, so the day is checked against its month. */
export function isInstant(value: unknown): value is string {
  const parts = typeof value === 'string' ? INSTANT.exec(value) : null;
  if (!parts || Number.isNaN(Date.parse(parts[0]))) return false;
  const [, year, month, day] = parts.map(Number) as [number, number, number, number];
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}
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
const IPV6_GROUP = /^[0-9a-f]{1,4}$/i;
/** An IPv4 address at the end of an IPv6 one, where it stands for the last two groups. */
const IPV4_TAIL = /:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(?!$)|$)){4}$/;

/** Eight groups, or fewer with one `::` for the missing ones (RFC 4291, section 2.2). No zone. */
function isIpv6(address: string): boolean {
  const sides = address.replace(IPV4_TAIL, ':0:0').split('::');
  const groups = sides.flatMap((side) => (side === '' ? [] : side.split(':')));
  const complete = sides.length === 1 ? groups.length === 8 : sides.length === 2 && groups.length < 8;
  return complete && groups.every((group) => IPV6_GROUP.test(group));
}

function isHost(host: string): boolean {
  if (host.startsWith('[')) return host.endsWith(']') && isIpv6(host.slice(1, -1));
  // A name that ends in a number is an IPv4 address, or nothing.
  return /(^|\.)\d+\.?$/.test(host) ? IPV4.test(host) : HOST_NAME.test(host);
}

/**
 * The bearer token of a link the API builds for a QR (owner decision 65C, MDA-R08): the web base, `route`
 * and `#t=` with the token, and nothing else. `null` for any other text, such as a link without its host,
 * which a phone's camera could not open. The web serves both routes at its root, so nothing stands before
 * them. Only the scheme and the host may be in capitals: the web reads its token from `#t=`, never `#T=`
 * (owner decision 65D). Read without `URL`, whose support differs between the app's engines.
 */
export function linkToken(value: unknown, route: '/c/' | '/r/'): string | null {
  const parts =
    typeof value === 'string'
      ? /^[Hh][Tt][Tt][Pp][Ss]?:\/\/([^/?#]+?)(?::(\d{1,5}))?(\/[^?#]*)#t=(.+)$/.exec(value)
      : null;
  if (!parts) return null;
  const [, host = '', port, path, token = ''] = parts;
  const validPort = port === undefined || (Number(port) >= 1 && Number(port) <= 65_535);
  return isHost(host) && validPort && path === route ? token : null;
}
export const oneOf = (value: unknown, allowed: readonly unknown[]) => allowed.includes(value);
/** Every entry of an array passes `check` (owner decision 54, P05-20: an entry is never assumed). */
export const isListOf = (value: unknown, check: (entry: unknown) => boolean): value is unknown[] =>
  Array.isArray(value) && value.every(check);
/**
 * Whether a text is what `maskPhone` writes for a stored number, and nothing else (owner decision 73A): "+", three
 * digits, one "•" for each digit left out and never fewer than three, the last two digits; or its *** when there was
 * nothing to mask. For whoever shows a mask that came from elsewhere, so that no other text is shown for one.
 */
export function isMaskedPhone(value: unknown): value is string {
  return typeof value === 'string' && /^(?:\+[1-9][0-9]{2}•{3,10}[0-9]{2}|\*{3})$/.test(value);
}
