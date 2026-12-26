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
export const oneOf = (value: unknown, allowed: readonly unknown[]) => allowed.includes(value);
/** Every entry of an array passes `check` (owner decision 54, P05-20: an entry is never assumed). */
export const isListOf = (value: unknown, check: (entry: unknown) => boolean): value is unknown[] =>
  Array.isArray(value) && value.every(check);
