import { createHmac, timingSafeEqual } from 'node:crypto';
import { inspect } from 'node:util';
import { ConfigError, fakesAllowed, type AppEnv } from '@tornaki/platform';

/**
 * Server-side keys for WhatsApp verification-code digests (VERIFICATION_CODE_KEYS).
 *
 * A six-digit code has only a million values, so an unkeyed digest stored in the database
 * can be reversed by trying them all. Digests are therefore HMAC-SHA-256 under a secret key
 * that lives only in configuration (a secrets manager outside local and test), never in the
 * database, in Git or in logs.
 *
 * Format: comma-separated `<key id>:<secret>` entries. The first entry is the active key and
 * signs new challenges; later entries only confirm challenges they signed earlier. Rotation:
 * docs/decisions/0005-identity-sessions-and-phone-verification.md (section 7).
 */
export const CODE_KEY_ID = /^[a-z0-9-]{1,32}$/;
export const MIN_SECRET_LENGTH = 32;
/** Prefix that marks a synthetic key. Such keys are refused outside local and test. */
export const SYNTHETIC_KEY_PREFIX = 'synthetic-';

const DIGEST_CONTEXT = 'tornaki/phone-code/v1';
/** Retailer contact-email codes (phase 03): a separate context, so a phone digest never verifies an email code. */
export const CONTACT_EMAIL_CONTEXT = 'tornaki/contact-email-code/v1';

export type CodeKeyProblem = 'empty' | 'malformed' | 'duplicate_id' | 'too_short' | 'synthetic_outside_local';

/**
 * Validate the raw setting. Returns the problems found, described without any secret
 * material, so that configuration errors can be logged safely.
 */
export function codeKeyProblems(raw: string, appEnv: AppEnv): CodeKeyProblem[] {
  const problems = new Set<CodeKeyProblem>();
  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) problems.add('empty');
  const ids = new Set<string>();
  for (const entry of entries) {
    const separator = entry.indexOf(':');
    const id = separator > 0 ? entry.slice(0, separator) : '';
    const secret = separator > 0 ? entry.slice(separator + 1) : '';
    if (!CODE_KEY_ID.test(id) || secret.length === 0 || /\s/.test(secret)) {
      problems.add('malformed');
      continue;
    }
    if (ids.has(id)) problems.add('duplicate_id');
    ids.add(id);
    if (secret.length < MIN_SECRET_LENGTH) problems.add('too_short');
    if (secret.startsWith(SYNTHETIC_KEY_PREFIX) && !fakesAllowed(appEnv)) {
      problems.add('synthetic_outside_local');
    }
  }
  return [...problems];
}

export const CODE_KEY_PROBLEM_TEXT: Record<CodeKeyProblem, string> = {
  empty: 'must list at least one <key id>:<secret> entry',
  malformed: 'every entry must be <key id>:<secret> with a lower-case key ID of up to 32 characters',
  duplicate_id: 'key IDs must be unique',
  too_short: `every secret must be at least ${MIN_SECRET_LENGTH} characters`,
  synthetic_outside_local: 'synthetic keys are allowed only when APP_ENV is local or test',
};

export class VerificationCodeKeyring {
  readonly activeKeyId: string;
  readonly #secrets: ReadonlyMap<string, Buffer>;

  private constructor(entries: [string, Buffer][]) {
    const first = entries[0];
    if (!first) throw new ConfigError('VERIFICATION_CODE_KEYS has no key');
    this.activeKeyId = first[0];
    this.#secrets = new Map(entries);
  }

  /** Parse a setting that configuration validation has already accepted. Fails closed. */
  static parse(raw: string, appEnv: AppEnv): VerificationCodeKeyring {
    const problems = codeKeyProblems(raw, appEnv);
    if (problems.length > 0) {
      throw new ConfigError(
        `VERIFICATION_CODE_KEYS: ${problems.map((problem) => CODE_KEY_PROBLEM_TEXT[problem]).join('; ')}`,
      );
    }
    return new VerificationCodeKeyring(
      raw
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map((entry) => {
          const separator = entry.indexOf(':');
          return [entry.slice(0, separator), Buffer.from(entry.slice(separator + 1), 'utf8')];
        }),
    );
  }

  get keyIds(): string[] {
    return [...this.#secrets.keys()];
  }

  /** Digest a code for a new challenge with the active key. */
  sign(challengeId: string, code: string, context = DIGEST_CONTEXT): { keyId: string; digest: string } {
    return { keyId: this.activeKeyId, digest: this.#digest(this.activeKeyId, challengeId, code, context) };
  }

  /**
   * The digests of one code under every configured key, for codes that are looked up by their digest
   * (reward short codes, phase 05): a code signed by a retiring key is still found.
   */
  digestsFor(challengeId: string, code: string, context: string): { keyId: string; digest: string }[] {
    return this.keyIds.map((keyId) => ({ keyId, digest: this.#digest(keyId, challengeId, code, context) }));
  }

  /**
   * Whether the key that signed a challenge is still configured. A challenge signed by a
   * retired key, or written before keyed digests (null), can never be confirmed.
   */
  canVerify(keyId: string | null): keyId is string {
    return keyId !== null && this.#secrets.has(keyId);
  }

  /** Constant-time comparison of a submitted code against the stored digest. */
  matches(
    keyId: string,
    challengeId: string,
    code: string,
    storedDigest: string,
    context = DIGEST_CONTEXT,
  ): boolean {
    if (!this.#secrets.has(keyId) || !/^[0-9a-f]{64}$/.test(storedDigest)) return false;
    const expected = Buffer.from(storedDigest, 'hex');
    const actual = Buffer.from(this.#digest(keyId, challengeId, code, context), 'hex');
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  #digest(keyId: string, challengeId: string, code: string, context: string): string {
    const secret = this.#secrets.get(keyId);
    if (!secret) throw new Error('unknown verification code key');
    return createHmac('sha256', secret).update(`${context}:${challengeId}:${code}`).digest('hex');
  }

  /** Never serialize or print secret material. */
  toJSON(): { activeKeyId: string; keyIds: string[] } {
    return { activeKeyId: this.activeKeyId, keyIds: this.keyIds };
  }

  toString(): string {
    return `VerificationCodeKeyring(${this.keyIds.join(',')})`;
  }

  [inspect.custom](): string {
    return this.toString();
  }
}
