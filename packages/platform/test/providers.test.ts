import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BreakerOpenError,
  CircuitBreaker,
  ConfigError,
  DisabledVerificationSender,
  FakeClock,
  FakeVerificationSender,
} from '../src/index.js';

const message = (e164: string) => ({
  e164,
  code: '123456',
  locale: 'en' as const,
  purpose: 'sign_in' as const,
});

describe('circuit breaker', () => {
  const failing = async () => {
    throw new Error('synthetic failure');
  };

  it('opens after the threshold, fails fast, then lets one probe through', async () => {
    const clock = new FakeClock();
    const breaker = new CircuitBreaker({ name: 'test', clock, failureThreshold: 3, openMs: 30_000 });
    for (let i = 0; i < 3; i += 1) await expect(breaker.run(failing)).rejects.toThrow('synthetic failure');
    expect(breaker.state).toBe('open');

    let calls = 0;
    await expect(breaker.run(async () => (calls += 1))).rejects.toBeInstanceOf(BreakerOpenError);
    expect(calls).toBe(0);

    clock.advance(30_000);
    expect(breaker.state).toBe('half_open');
    await expect(breaker.run(failing)).rejects.toThrow('synthetic failure');
    expect(breaker.state).toBe('open');

    clock.advance(30_000);
    expect(await breaker.run(async () => 'ok')).toBe('ok');
    expect(breaker.state).toBe('closed');
  });

  it('counts failing results, and a success resets the count', async () => {
    const clock = new FakeClock();
    const breaker = new CircuitBreaker({ name: 'test', clock, failureThreshold: 2, openMs: 1_000 });
    const timeout = async () => ({ status: 'timeout' });
    const isFailure = (result: { status: string }) => result.status === 'timeout';
    await breaker.run(timeout, isFailure);
    await breaker.run(async () => ({ status: 'sent' }), isFailure);
    await breaker.run(timeout, isFailure);
    expect(breaker.state).toBe('closed');
    await breaker.run(timeout, isFailure);
    expect(breaker.state).toBe('open');
  });

  it('allows only one probe at a time while half open', async () => {
    const clock = new FakeClock();
    const breaker = new CircuitBreaker({ name: 'test', clock, failureThreshold: 1, openMs: 1_000 });
    await expect(breaker.run(failing)).rejects.toThrow();
    clock.advance(1_000);
    let release: () => void = () => undefined;
    const probe = breaker.run(() => new Promise<string>((resolve) => (release = () => resolve('ok'))));
    await expect(breaker.run(async () => 'second')).rejects.toBeInstanceOf(BreakerOpenError);
    release();
    expect(await probe).toBe('ok');
  });
});

describe('WhatsApp verification fake', () => {
  it('delivers only to the synthetic block and records the code in the sink folder', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'tornaki-codes-'));
    const sender = new FakeVerificationSender(new FakeClock(), 'test', directory);
    expect(await sender.send(message('+12025550101'))).toEqual({ status: 'sent' });
    expect(await sender.send(message('+9613123456'))).toEqual({ status: 'rejected' });
    expect(sender.delivered.map((item) => item.e164)).toEqual(['+12025550101']);
    const files = await readdir(directory);
    expect(files).toHaveLength(1);
    expect(JSON.parse(await readFile(join(directory, files[0] ?? ''), 'utf8'))).toMatchObject({
      code: '123456',
    });
  });

  it('simulates each provider failure mode on its reserved number', async () => {
    const sender = new FakeVerificationSender(new FakeClock(), 'local');
    expect(await sender.send(message('+12025550190'))).toEqual({ status: 'quota_exhausted' });
    expect(await sender.send(message('+12025550191'))).toEqual({ status: 'timeout' });
    expect(await sender.send(message('+12025550192'))).toEqual({ status: 'rejected' });
    expect(sender.delivered).toHaveLength(0);
    // Timeout after the provider acted: the code was delivered although the call timed out.
    expect(await sender.send(message('+12025550193'))).toEqual({ status: 'timeout' });
    expect(sender.delivered).toHaveLength(1);
  });

  it('refuses to run outside local and test; disabled sends nothing', async () => {
    expect(() => new FakeVerificationSender(new FakeClock(), 'production')).toThrow(ConfigError);
    expect(await new DisabledVerificationSender().send()).toEqual({ status: 'provider_error' });
  });
});
