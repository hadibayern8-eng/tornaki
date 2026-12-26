import { describe, expect, it } from 'vitest';
import { linkToken } from '../../../packages/domain/src/answer-checks.js';
import { claimUrl, newQrToken } from '../src/checkout/secrets.js';
import { collectionUrl, newCollectionToken } from '../src/rewards/reward-model.js';

/** Owner decision 65C, MDA-R08: the app's link check accepts every link this API builds. */
describe.each([
  'http://localhost:3001',
  'http://localhost:3001/',
  'http://localhost:4173',
  'http://192.168.1.20:3001',
  'http://10.0.2.2:3001',
  'http://[::1]:3001',
  'https://tornaki.example',
])('links on the web base %s', (base) => {
  it('are read back with their token', () => {
    const [purchase, reward] = [newQrToken(), newCollectionToken()];
    expect(linkToken(claimUrl(base, purchase), '/c/') === purchase).toBe(true);
    expect(linkToken(collectionUrl(base, reward), '/r/') === reward).toBe(true);
    expect(linkToken(claimUrl(base, purchase), '/r/')).toBeNull();
  });
});
