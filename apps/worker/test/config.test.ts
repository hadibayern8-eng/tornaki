import { describe, expect, it } from 'vitest';
import { loadWorkerConfig } from '../src/config.js';

const base = { DATABASE_URL: 'postgres://synthetic@localhost/none' };

describe('worker configuration', () => {
  it('uses a smaller default pool than the API', () => {
    expect(loadWorkerConfig({ ...base, APP_ENV: 'local' }).DB_POOL_MAX).toBe(4);
  });

  it('defaults to disabled email', () => {
    expect(loadWorkerConfig({ ...base, APP_ENV: 'production' }).EMAIL_MODE).toBe('disabled');
  });

  it('allows the local mailbox only in local and test', () => {
    expect(loadWorkerConfig({ ...base, APP_ENV: 'local', EMAIL_MODE: 'local' }).EMAIL_MODE).toBe('local');
    expect(() => loadWorkerConfig({ ...base, APP_ENV: 'production', EMAIL_MODE: 'local' })).toThrow(
      /local mailbox is not allowed/,
    );
  });

  it('rejects heartbeat intervals below one second', () => {
    expect(() => loadWorkerConfig({ ...base, APP_ENV: 'local', HEARTBEAT_INTERVAL_MS: '10' })).toThrow(
      /HEARTBEAT_INTERVAL_MS/,
    );
  });
});
