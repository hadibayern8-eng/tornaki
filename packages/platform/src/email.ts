import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Clock } from './clock.js';
import { ConfigError, fakesAllowed, type AppEnv } from './env.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface SentEmail extends EmailMessage {
  id: string;
  sentAt: string;
}

/** Outbound email port. The real provider (Amazon SES) is added in a later phase. */
export interface EmailSender {
  send(message: EmailMessage): Promise<SentEmail>;
}

function assertLocal(appEnv: AppEnv, adapter: string): void {
  if (!fakesAllowed(appEnv)) {
    throw new ConfigError(`${adapter} is a local fake and cannot run when APP_ENV=${appEnv}`);
  }
}

let sequence = 0;
function nextId(clock: Clock): string {
  sequence += 1;
  return `${clock.now().getTime().toString(36)}-${sequence.toString(36)}`;
}

/** Used where no email provider is configured. Sends nothing and never falls back to a fake. */
export class DisabledEmailSender implements EmailSender {
  async send(): Promise<SentEmail> {
    throw new ConfigError('Email is disabled: no email provider is configured');
  }
}

/** Keeps messages in memory for assertions in tests. */
export class InMemoryMailbox implements EmailSender {
  readonly sent: SentEmail[] = [];

  constructor(
    private readonly clock: Clock,
    appEnv: AppEnv,
  ) {
    assertLocal(appEnv, 'InMemoryMailbox');
  }

  async send(message: EmailMessage): Promise<SentEmail> {
    const sent = { ...message, id: nextId(this.clock), sentAt: this.clock.now().toISOString() };
    this.sent.push(sent);
    return sent;
  }
}

/** Writes each message as a JSON file in a local folder that developers can open. */
export class LocalFileMailbox implements EmailSender {
  constructor(
    private readonly directory: string,
    private readonly clock: Clock,
    appEnv: AppEnv,
  ) {
    assertLocal(appEnv, 'LocalFileMailbox');
  }

  async send(message: EmailMessage): Promise<SentEmail> {
    const sent = { ...message, id: nextId(this.clock), sentAt: this.clock.now().toISOString() };
    await mkdir(this.directory, { recursive: true });
    await writeFile(join(this.directory, `${sent.id}.json`), JSON.stringify(sent, null, 2), 'utf8');
    return sent;
  }
}
