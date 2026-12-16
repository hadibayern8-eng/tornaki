/**
 * Operation identities for commands the server deduplicates (the shift start's Idempotency-Key,
 * ST-04, owner decision 37). An identity names one logical action; it is not a secret or a
 * credential: the server binds it to the signed-in user, session and request and rechecks
 * authorization on every replay.
 *
 * Scope (ST-09, owner decision 38): the server stores it under (user, command, key), with the
 * session and shop only in the request hash. It must therefore be unique among all of this
 * user's operations of the same command, across every session and device, for as long as their
 * records are kept (today they are never deleted). A collision is refused safely, never
 * applied: another session or shop gets `idempotency_key_reused`, the same session and shop a
 * replay that writes nothing (or `shift_superseded`); the app then starts over with a new key.
 *
 * Uses the platform's `crypto` when the JavaScript engine provides it, without a new dependency;
 * otherwise the time in milliseconds, a process counter and about 50 bits of Math.random. Two
 * fallback keys can only collide if made in the same millisecond with the same counter value
 * (in two app processes) and the same random part, which is improbable for a few shift starts a
 * day; Math.random is not a secure source, which a key does not need.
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
