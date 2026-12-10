import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeClock, SystemClock } from '../src/clock.js';
import { DisabledEmailSender, InMemoryMailbox, LocalFileMailbox } from '../src/email.js';
import { ConfigError, fakesAllowed } from '../src/env.js';

describe('FakeClock', () => {
  it('moves only when told to', () => {
    const clock = new FakeClock('2026-06-15T10:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2026-06-15T10:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2026-06-15T10:00:00.000Z');
    clock.advance(5 * 60_000);
    expect(clock.now().toISOString()).toBe('2026-06-15T10:05:00.000Z');
    clock.set('2026-07-01T00:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2026-07-01T00:00:00.000Z');
  });

  it('rejects invalid times and negative durations', () => {
    expect(() => new FakeClock('not a date')).toThrow();
    expect(() => new FakeClock().advance(-1)).toThrow();
  });

  it('returns copies that callers cannot mutate', () => {
    const clock = new FakeClock('2026-01-01T00:00:00.000Z');
    clock.now().setFullYear(2000);
    expect(clock.now().getUTCFullYear()).toBe(2026);
  });

  it('SystemClock reads real time', () => {
    const before = Date.now();
    const now = new SystemClock().now().getTime();
    expect(now).toBeGreaterThanOrEqual(before);
  });
});

describe('fakes guard', () => {
  it('allows fakes only in local and test', () => {
    expect(fakesAllowed('local')).toBe(true);
    expect(fakesAllowed('test')).toBe(true);
    expect(fakesAllowed('staging')).toBe(false);
    expect(fakesAllowed('production')).toBe(false);
  });
});

describe('local email', () => {
  const message = { to: 'owner@example.test', subject: 'Synthetic', text: 'Hello' };

  it('keeps messages in memory with the injected time', async () => {
    const mailbox = new InMemoryMailbox(new FakeClock('2026-03-01T12:00:00.000Z'), 'test');
    await mailbox.send(message);
    expect(mailbox.sent).toHaveLength(1);
    expect(mailbox.sent[0]).toMatchObject({ ...message, sentAt: '2026-03-01T12:00:00.000Z' });
  });

  it('writes each message to a local folder', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tornaki-mailbox-'));
    try {
      const sent = await new LocalFileMailbox(dir, new FakeClock(), 'local').send(message);
      const files = await readdir(dir);
      expect(files).toEqual([`${sent.id}.json`]);
      expect(JSON.parse(await readFile(join(dir, `${sent.id}.json`), 'utf8'))).toMatchObject(message);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses to construct a local mailbox in staging or production', () => {
    expect(() => new InMemoryMailbox(new FakeClock(), 'production')).toThrow(ConfigError);
    expect(() => new LocalFileMailbox('x', new FakeClock(), 'staging')).toThrow(ConfigError);
  });

  it('sends nothing when email is disabled', async () => {
    await expect(new DisabledEmailSender().send()).rejects.toThrow(/disabled/);
  });
});
