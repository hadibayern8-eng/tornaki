import { describe, expect, it } from 'vitest';
import type { PreferenceCommand } from '@tornaki/domain/messaging';
import { createPreferencesFlow } from '../src/preferences-flow';
import { brandId, brandName, preferencesServer, programId, wordingId } from './support/preferences-server';

/**
 * The faults C5-F01 to C5-F08 of decision 79 in the flow, corrected by decision 80. What the pages show of them is in
 * component/preferences.test.tsx. Each answer is held or lost by a gate the test opens itself. Synthetic data only.
 */
const grant = (wording = wordingId('en')): PreferenceCommand => ({
  kind: 'consent',
  brandId: brandId(1),
  brandName: brandName(1),
  granted: true,
  wordingId: wording,
});
const withdraw: PreferenceCommand = {
  kind: 'consent',
  brandId: brandId(1),
  brandName: brandName(1),
  granted: false,
};
const muteBrand: PreferenceCommand = {
  kind: 'brandMute',
  brandId: brandId(1),
  brandName: brandName(1),
  muted: true,
};
const muteProgram: PreferenceCommand = {
  kind: 'programMute',
  brandId: brandId(1),
  programId: programId(1),
  programName: 'Program 1',
  muted: true,
};

function setup(brands = 1) {
  const server = preferencesServer(brands);
  return { server, flow: createPreferencesFlow({ call: server.call }) };
}

describe('C5-F01: consent only to a wording that was just read', () => {
  it('sends nothing after a failed read, during a read, and before the first one', async () => {
    const { server, flow } = setup();
    await flow.send(grant());
    expect(server.posts).toHaveLength(0);
    await flow.load();
    server.failRead();
    await flow.refresh();
    expect(flow.getState().status).toBe('failed');
    await flow.send(grant());
    expect(server.posts).toHaveLength(0);
    const held = server.holdRead();
    const reading = flow.refresh();
    await flow.send(grant());
    expect(server.posts).toHaveLength(0);
    held.release();
    await reading;
    await flow.send(grant());
    expect(server.posts.map(({ body }) => body)).toEqual([
      { granted: true, wordingId: wordingId('en'), surface: 'settings' },
    ]);
  });

  it('refuses a wording that the current read no longer has, also when an older answer brings it back', async () => {
    const { server, flow } = setup();
    const late = server.holdRead();
    const first = flow.load();
    await late.reached;
    server.version = 2;
    await flow.load();
    late.release();
    await first;
    await flow.send(grant(wordingId('en', 1)));
    expect(server.posts).toHaveLength(0);
    await flow.send(grant(wordingId('en', 2)));
    expect(server.posts).toHaveLength(1);
  });

  it('never needs a wording to withdraw or to mute', async () => {
    for (const command of [withdraw, muteBrand, muteProgram]) {
      const { server, flow } = setup();
      server.brand(1).consented = true;
      await flow.load();
      server.failRead();
      await flow.refresh();
      await flow.send(command);
      expect(server.posts).toHaveLength(1);
      expect(flow.getState()).toMatchObject({ pending: null, notice: { kind: 'success' } });
    }
  });
});

describe('C5-F04 and C5-F05: brands already loaded', () => {
  it('a failed page is said, keeps the brands and its place, and is read again on request', async () => {
    const { server, flow } = setup(45);
    await flow.load();
    server.failRead();
    await flow.more();
    expect(flow.getState()).toMatchObject({
      status: 'ready',
      loadingMore: false,
      moreError: { code: 'network' },
    });
    expect(flow.getState().brands).toHaveLength(20);
    await flow.more();
    await flow.more();
    expect(flow.getState()).toMatchObject({ moreError: null, nextCursor: null });
    const ids = flow.getState().brands.map((brand) => brand.brandId);
    expect(ids).toEqual(server.brands.map((brand) => brand.brandId));
    expect(new Set(ids).size).toBe(45);
  });

  it('stay after a return from the background, with their newest state', async () => {
    const { server, flow } = setup(45);
    await flow.load();
    await flow.more();
    expect(flow.getState().brands).toHaveLength(40);
    server.brand(34).consented = true;
    const before = server.reads.length;
    await flow.refresh();
    expect(flow.getState().brands).toHaveLength(40);
    expect(flow.getState().brands[33]?.consented).toBe(true);
    // One request, and never brands that nobody asked for.
    expect(server.reads.length - before).toBe(1);
    await flow.more();
    expect(flow.getState().brands).toHaveLength(45);
  });
});

describe('C5-F06: a wording the server refused', () => {
  for (const code of ['wording_unknown', 'wording_not_approved'])
    it(`${code}: is not sent again; the current one is, after a new press`, async () => {
      const { server, flow } = setup();
      await flow.load();
      server.refuse = { code, status: 422 };
      await flow.send(grant());
      expect(flow.getState()).toMatchObject({ pending: null, notice: { kind: 'error', error: { code } } });
      server.refuse = null;
      await flow.send(grant());
      expect(server.posts).toHaveLength(1);
      // Read again, and the server still offers the refused one: it stays unusable.
      await flow.load();
      await flow.send(grant());
      expect(server.posts).toHaveLength(1);
      server.version = 2;
      await flow.load();
      expect(flow.getState().notice).toBeNull();
      expect(server.posts).toHaveLength(1);
      await flow.send(grant(wordingId('en', 2)));
      expect(server.posts).toHaveLength(2);
    });
});

describe('C5-F08: an old result beside a new error', () => {
  it('ends when a later read fails', async () => {
    const { server, flow } = setup();
    await flow.load();
    await flow.send(muteBrand);
    expect(flow.getState().notice).toMatchObject({ kind: 'success' });
    server.failRead();
    await flow.refresh();
    expect(flow.getState()).toMatchObject({ status: 'failed', notice: null });
  });
});
