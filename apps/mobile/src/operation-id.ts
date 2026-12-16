/**
 * Operation identities for commands the server deduplicates (the shift start's Idempotency-Key,
 * ST-04, owner decision 37). An identity names one logical action; it is not a secret or a
 * credential: the server binds it to the signed-in user, session and request and rechecks
 * authorization on every replay. It only has to be unique among this session's operations.
 *
 * Uses the platform's `crypto` when the JavaScript engine provides it, without a new dependency;
 * otherwise time, a process counter and Math.random, which is unique enough for that purpose.
 * The result always matches the server's key format: 8 to 128 of A-Z, a-z, 0-9, - and _.
 */
type CryptoLike = { randomUUID?: () => string; getRandomValues?: (array: Uint8Array) => Uint8Array };

let counter = 0;

export function newOperationId(
  crypto: CryptoLike | undefined = (globalThis as { crypto?: CryptoLike }).crypto,
): string {
  if (typeof crypto?.randomUUID === 'function') return `m-${crypto.randomUUID()}`;
  if (typeof crypto?.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return `m-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  }
  counter += 1;
  const random = Math.random().toString(36).slice(2, 12).padEnd(10, '0');
  return `m-${Date.now().toString(36)}-${counter.toString(36)}-${random}`;
}
