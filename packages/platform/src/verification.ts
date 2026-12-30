import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Clock } from './clock.js';
import { ConfigError, fakesAllowed, type AppEnv } from './env.js';

/**
 * Port for sending a WhatsApp authentication code (Meta WhatsApp Cloud API in production,
 * not built yet). Outcomes follow the provider failure behavior in
 * docs/architecture/integrations.md#provider-failure-behavior.
 */
export interface VerificationCodeMessage {
  e164: string;
  code: string;
  locale: 'en' | 'ar';
  purpose: 'sign_in' | 'verify' | 'deletion_request' | 'identity_change';
}

export type VerificationSendOutcome =
  | { status: 'sent' }
  /** The provider refused this recipient (for example the number has no WhatsApp). */
  | { status: 'rejected' }
  /** Tier or quota headroom is exhausted. Nothing was sent. */
  | { status: 'quota_exhausted' }
  /** No answer in time. The provider may or may not have delivered the code. */
  | { status: 'timeout' }
  /** The provider returned an error. Nothing was sent. */
  | { status: 'provider_error' };

export interface VerificationCodeSender {
  readonly mode: 'fake' | 'disabled';
  send(message: VerificationCodeMessage): Promise<VerificationSendOutcome>;
}

/** No provider configured: sends nothing and never falls back to the fake. */
export class DisabledVerificationSender implements VerificationCodeSender {
  readonly mode = 'disabled' as const;

  async send(): Promise<VerificationSendOutcome> {
    return { status: 'provider_error' };
  }
}

/** The block of fictional numbers the local fake delivers to (+1 202 555 0100–0199). */
export const FAKE_WHATSAPP_NUMBERS = /^\+120255501[0-9]{2}$/;

/** Numbers that make the fake simulate each provider failure mode. */
export const FAKE_WHATSAPP_FAILURES: Readonly<
  Record<string, VerificationSendOutcome['status'] | 'timeout_after_send'>
> = {
  '+12025550190': 'quota_exhausted',
  '+12025550191': 'timeout',
  '+12025550192': 'rejected',
  '+12025550193': 'timeout_after_send',
};

export interface DeliveredCode extends VerificationCodeMessage {
  deliveredAt: string;
}

/**
 * Local code sink, scoped to synthetic numbers. It "delivers" by keeping the message in
 * memory and, when a folder is given, writing it as JSON so that developers and tests can
 * read the code. Any number outside the synthetic block is rejected, so a real number
 * typed into a local build is never even recorded.
 */
export class FakeVerificationSender implements VerificationCodeSender {
  readonly mode = 'fake' as const;
  readonly delivered: DeliveredCode[] = [];

  constructor(
    private readonly clock: Clock,
    appEnv: AppEnv,
    private readonly directory?: string,
  ) {
    if (!fakesAllowed(appEnv)) {
      throw new ConfigError(`FakeVerificationSender cannot run when APP_ENV=${appEnv}`);
    }
  }

  async send(message: VerificationCodeMessage): Promise<VerificationSendOutcome> {
    if (!FAKE_WHATSAPP_NUMBERS.test(message.e164)) return { status: 'rejected' };
    const failure = FAKE_WHATSAPP_FAILURES[message.e164];
    if (failure === 'quota_exhausted' || failure === 'rejected' || failure === 'timeout') {
      return { status: failure };
    }
    await this.#deliver(message);
    return failure === 'timeout_after_send' ? { status: 'timeout' } : { status: 'sent' };
  }

  async #deliver(message: VerificationCodeMessage): Promise<void> {
    const delivered = { ...message, deliveredAt: this.clock.now().toISOString() };
    this.delivered.push(delivered);
    if (this.directory) {
      await mkdir(this.directory, { recursive: true });
      const name = `${message.e164.slice(1)}-${Date.now()}-${this.delivered.length}.json`;
      await writeFile(join(this.directory, name), JSON.stringify(delivered), 'utf8');
    }
  }
}
