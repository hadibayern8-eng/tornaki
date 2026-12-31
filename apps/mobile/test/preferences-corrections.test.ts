import { describe, expect, it } from 'vitest';
import type { PreferenceCommand } from '@tornaki/domain/messaging';
import type { Locale } from '@tornaki/i18n';
import { consentWording, createPreferencesFlow } from '../src/preferences-flow';
import { brandId, brandName, preferencesServer, programId, wordingId } from './support/preferences-server';

/**
 * The faults C5-F01 to C5-F08 of decision 79 in the flow, corrected by decision 80. What the pages show of them is in
 * component/preferences.test.tsx. Each answer is held or lost by a gate the test opens itself. Synthetic data only.
 * Below them C5-01 to C5-04 of decision 80A.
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

/** The flow with its pages on the screen in `language`. */
function setup(brands = 1, language: Locale = 'en') {
  const server = preferencesServer(brands);
  const flow = createPreferencesFlow({ call: server.call });
  flow.present(language);
  return { server, flow };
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

const wordingsSent = (server: ReturnType<typeof preferencesServer>) =>
  server.posts.filter(({ body }) => body.granted === true).map(({ body }) => body.wordingId);

describe('80A, C5-01: every read brings its wording with it', () => {
  /** A mute that was saved and whose answer was lost, so that Check is offered. */
  async function inDoubt(brands = 1) {
    const page = setup(brands);
    await page.flow.load();
    page.server.loseAnswer();
    await page.flow.send(muteBrand);
    expect(page.flow.getState().pending?.status).toBe('unknown');
    return page;
  }

  it('a newer version found by Check replaces the old one; only a new press agrees to it', async () => {
    const { server, flow } = await inDoubt();
    server.version = 2;
    const reads = server.reads.length;
    await flow.check();
    expect(flow.getState()).toMatchObject({ pending: null, notice: { key: 'prefs.checked.applied' } });
    expect(server.reads).toHaveLength(reads + 1);
    await flow.send(grant(wordingId('en', 1)));
    expect(wordingsSent(server)).toEqual([]);
    expect(consentWording(flow.getState(), 'en')).toMatchObject({
      status: 'current',
      wording: { id: wordingId('en', 2) },
    });
    await flow.send(grant(wordingId('en', 2)));
    expect(server.posts.at(-1)?.body).toEqual({
      granted: true,
      wordingId: wordingId('en', 2),
      surface: 'settings',
    });
    expect(server.reads).toHaveLength(reads + 1);
  });

  for (const [name, withdrawn] of [
    ['no wording may be used any more', { wordings: false }],
    ['this language has none any more', { languages: ['ar' as const] }],
  ] as const)
    it(`${name}: Check ends consent; withdrawing and muting go on`, async () => {
      const { server, flow } = await inDoubt();
      Object.assign(server, withdrawn);
      await flow.check();
      expect(consentWording(flow.getState(), 'en').status).toBe('unavailable');
      await flow.send(grant());
      expect(wordingsSent(server)).toEqual([]);
      for (const command of [withdraw, muteBrand, muteProgram]) {
        const before = server.posts.length;
        await flow.send(command);
        expect(server.posts).toHaveLength(before + 1);
        expect(flow.getState().pending).toBeNull();
      }
    });

  it('an unchanged wording stays usable after Check, and a refused one stays refused', async () => {
    const { server, flow } = await inDoubt();
    await flow.check();
    server.refuse = { code: 'wording_not_approved', status: 422 };
    await flow.send(grant());
    server.refuse = null;
    expect(wordingsSent(server)).toEqual([wordingId('en')]);
    server.loseAnswer();
    await flow.send(muteProgram);
    await flow.check();
    await flow.send(grant());
    expect(wordingsSent(server)).toEqual([wordingId('en')]);
  });

  it('counts although the change was not saved, or its brand not found', async () => {
    const { server, flow } = setup();
    await flow.load();
    server.dropRequest();
    await flow.send(muteBrand);
    server.version = 2;
    await flow.check();
    expect(flow.getState().pending).toMatchObject({ checked: 'not_applied' });
    expect(consentWording(flow.getState(), 'en').wording?.version).toBe(2);
    server.brands.length = 0;
    server.wordings = false;
    await flow.check();
    expect(flow.getState().pending).toMatchObject({ checked: 'not_found' });
    expect(consentWording(flow.getState(), 'en').status).toBe('unavailable');
  });

  it('an older read answered after Check does not bring the old wording back', async () => {
    const { server, flow } = setup();
    await flow.load();
    const held = server.holdRead();
    const older = flow.refresh();
    await held.reached;
    server.loseAnswer();
    await flow.send(muteBrand);
    server.version = 2;
    await flow.check();
    held.release();
    await older;
    expect(flow.getState().status).toBe('ready');
    await flow.send(grant(wordingId('en', 1)));
    expect(wordingsSent(server)).toEqual([]);
    await flow.send(grant(wordingId('en', 2)));
    expect(wordingsSent(server)).toEqual([wordingId('en', 2)]);
  });

  it('neither does an older page of brands', async () => {
    const { server, flow } = setup(25);
    await flow.load();
    const held = server.holdRead();
    const older = flow.more();
    await held.reached;
    server.loseAnswer();
    await flow.send(muteBrand);
    server.wordings = false;
    await flow.check();
    held.release();
    await older;
    expect(flow.getState().brands).toHaveLength(25);
    await flow.send(grant());
    expect(wordingsSent(server)).toEqual([]);
  });

  it('of a list read in several pages the last answer counts', async () => {
    const { server, flow } = setup(60);
    for (const read of [flow.load, flow.more, flow.more]) await read();
    const first = server.holdRead();
    const second = server.holdRead();
    const reading = flow.refresh();
    await first.reached;
    server.version = 2;
    first.release();
    await second.reached;
    second.release();
    await reading;
    expect(flow.getState().brands).toHaveLength(60);
    await flow.send(grant(wordingId('en', 1)));
    expect(wordingsSent(server)).toEqual([]);
    await flow.send(grant(wordingId('en', 2)));
    expect(wordingsSent(server)).toEqual([wordingId('en', 2)]);
  });
});

/** Each kind of change, its opposite, and how another device makes that opposite one. */
const CHANGES = (
  [
    [grant(), withdraw, 'consented'],
    [muteBrand, { ...muteBrand, muted: false }, 'brandMuted'],
    [muteProgram, { ...muteProgram, muted: false }, 'muted'],
  ] as [PreferenceCommand, PreferenceCommand, 'consented' | 'brandMuted' | 'muted'][]
).flatMap(([on, off, field]) => [
  { name: `${field} on`, command: on, field, asked: true },
  { name: `${field} off`, command: off, field, asked: false },
]);

describe.each(CHANGES)('80A, C5-02: a result and the read after it ($name)', ({ command, field, asked }) => {
  /** The change is on its way when the app returns to the front: that read waits for the answer. */
  async function deferred() {
    const { server, flow } = setup();
    const set = (value: boolean) => {
      const brand = server.brand(1);
      if (field === 'muted') for (const program of brand.programs) program.muted = value;
      else brand[field] = value;
    };
    set(!asked);
    await flow.load();
    const answer = server.holdPost();
    const sending = flow.send(command);
    await answer.reached;
    await flow.refresh();
    expect(server.reads).toHaveLength(1);
    const read = server.holdRead();
    return {
      server,
      flow,
      set,
      /** The answer arrives, and then that of the read. */
      async finish() {
        answer.release();
        await sending;
        await read.reached;
        expect(flow.getState().notice).toMatchObject({ kind: 'success', about: command });
        const reading = flow.open();
        read.release();
        await reading;
        expect(server.reads).toHaveLength(2);
      },
    };
  }

  it('stays while the read agrees', async () => {
    const { flow, finish } = await deferred();
    await finish();
    expect(flow.getState()).toMatchObject({ status: 'ready', notice: { kind: 'success', about: command } });
  });

  it('ends when another device has changed it since', async () => {
    const { flow, set, finish } = await deferred();
    set(!asked);
    await finish();
    expect(flow.getState()).toMatchObject({ status: 'ready', notice: null, pending: null });
    const brand = flow.getState().brands[0];
    expect(field === 'muted' ? brand?.programs[0]?.muted : brand?.[field]).toBe(!asked);
  });

  it('ends when the read fails', async () => {
    const { server, flow, finish } = await deferred();
    server.failRead();
    await finish();
    expect(flow.getState()).toMatchObject({ status: 'failed', notice: null, pending: null });
  });
});

describe('80A, C5-02: other ways to a result', () => {
  for (const settle of ['check', 'retry'] as const)
    for (const [name, agrees] of [
      ['stays when the read that waited agrees', true],
      ['ends when it does not', false],
    ] as const)
      it(`the result of ${settle} ${name}`, async () => {
        const { server, flow } = setup();
        await flow.load();
        server.loseAnswer();
        await flow.send(muteBrand);
        await flow.refresh();
        const settling = settle === 'check' ? server.holdRead() : server.holdPost();
        const done = flow[settle]();
        await settling.reached;
        const read = server.holdRead();
        if (!agrees) server.brand(1).brandMuted = false;
        settling.release();
        await done;
        await read.reached;
        expect(flow.getState().notice).toMatchObject({ kind: 'success' });
        const reading = flow.open();
        read.release();
        await reading;
        expect(flow.getState().brands[0]?.brandMuted).toBe(agrees);
        if (agrees) expect(flow.getState().notice).toMatchObject({ kind: 'success', about: muteBrand });
        else expect(flow.getState().notice).toBeNull();
      });

  for (const again of [false, true])
    it(`a replaced change says so, ${again ? 'until it is made again' : 'while that is still so'}`, async () => {
      const { server, flow } = setup();
      await flow.load();
      server.loseAnswer();
      await flow.send(muteBrand);
      await flow.refresh();
      server.brand(1).brandMuted = false;
      const answer = server.holdPost();
      const retried = flow.retry();
      await answer.reached;
      server.brand(1).brandMuted = again;
      const read = server.holdRead();
      answer.release();
      await retried;
      expect(flow.getState().notice).toMatchObject({ kind: 'info', key: 'prefs.superseded.brandUnmuted' });
      const reading = flow.open();
      read.release();
      await reading;
      expect(flow.getState().brands[0]?.brandMuted).toBe(again);
      if (again) expect(flow.getState().notice).toBeNull();
      else expect(flow.getState().notice).toMatchObject({ key: 'prefs.superseded.brandUnmuted' });
    });

  it('a refusal, and a change still in doubt, outlast the read', async () => {
    const { server, flow } = setup();
    await flow.load();
    server.refuse = { code: 'brand_not_found', status: 404 };
    server.failRead();
    const refused = flow.send(muteBrand);
    await flow.refresh();
    await refused;
    await flow.open();
    expect(flow.getState()).toMatchObject({ status: 'failed', notice: { kind: 'error' } });
    server.refuse = null;
    server.loseAnswer();
    await flow.send(muteBrand);
    await flow.refresh();
    expect(flow.getState().pending).toMatchObject({ status: 'unknown', command: muteBrand });
  });

  it('an older read never ends the result of a newer change', async () => {
    const { server, flow } = setup();
    await flow.load();
    for (const fails of [false, true]) {
      if (fails) server.failRead();
      const held = server.holdRead();
      const older = flow.refresh();
      await held.reached;
      await flow.send({ ...muteBrand, muted: !fails });
      held.release();
      await older;
      expect(flow.getState()).toMatchObject({
        brands: [{ brandMuted: !fails }],
        notice: { kind: 'success' },
      });
    }
  });

  it('a result that came on another page is kept for that page when it still holds', async () => {
    const { server, flow } = setup(2);
    await flow.open();
    flow.openBrand(brandId(1));
    const answer = server.holdPost();
    const sending = flow.send(muteBrand);
    await answer.reached;
    flow.back();
    flow.openBrand(brandId(2));
    await flow.refresh();
    answer.release();
    await sending;
    await flow.open();
    expect(flow.getState()).toMatchObject({
      page: { kind: 'brand', brandId: brandId(2) },
      notice: { kind: 'success', about: muteBrand },
    });
  });
});

describe('80A, C5-03: a visit never makes do with the read of an earlier one', () => {
  /** A read of an earlier visit that has not answered, and a change made elsewhere since. */
  async function leftWhileReading() {
    const { server, flow } = setup();
    await flow.open();
    const held = server.holdRead();
    const earlier = flow.refresh();
    await held.reached;
    flow.leave();
    server.brand(1).consented = true;
    return { server, flow, held, earlier };
  }

  it('reads for itself, does not wait for the earlier read, and is not undone by it', async () => {
    const { server, flow, held, earlier } = await leftWhileReading();
    await flow.open();
    expect(server.reads).toHaveLength(3);
    expect(flow.getState()).toMatchObject({ status: 'ready', brands: [{ consented: true }] });
    held.release();
    await earlier;
    expect(flow.getState()).toMatchObject({ status: 'ready', brands: [{ consented: true }] });
    expect(server.reads).toHaveLength(3);
  });

  it('an earlier read that fails late changes nothing', async () => {
    const { server, flow } = setup();
    server.failRead();
    const held = server.holdRead();
    const earlier = flow.open();
    await held.reached;
    flow.leave();
    await flow.open();
    held.release();
    await earlier;
    expect(flow.getState()).toMatchObject({ status: 'ready', error: null });
    expect(server.reads).toHaveLength(2);
  });

  it('leaving and coming back quickly reads once for each visit, and the last visit counts', async () => {
    const { server, flow } = setup();
    const gates = [server.holdRead(), server.holdRead(), server.holdRead()];
    const visits: Promise<void>[] = [];
    for (const [at, held] of gates.entries()) {
      if (at > 0) flow.leave();
      server.brand(1).consented = at === 2;
      visits.push(flow.open());
      await held.reached;
    }
    for (const held of gates.reverse()) held.release();
    await Promise.all(visits);
    expect(server.reads).toHaveLength(3);
    expect(flow.getState()).toMatchObject({ status: 'ready', brands: [{ consented: true }] });
  });

  it('within a visit the read on its way serves, and the pages read nothing', async () => {
    const { server, flow } = setup(2);
    const held = server.holdRead();
    const reading = Promise.all([flow.open(), flow.open()]);
    held.release();
    await reading;
    flow.openBrand(brandId(1));
    flow.openDevice();
    flow.back();
    flow.back();
    flow.openBrand(brandId(2));
    expect(server.reads).toHaveLength(1);
  });

  it('a change in doubt keeps its request; the visit reads once it is settled', async () => {
    const { server, flow } = setup();
    await flow.open();
    server.loseAnswer();
    await flow.send(muteBrand);
    flow.leave();
    server.brand(1).consented = true;
    await flow.open();
    expect(server.reads).toHaveLength(1);
    expect(flow.getState().pending).toMatchObject({ status: 'unknown', command: muteBrand });
    const read = server.holdRead();
    await flow.retry();
    expect(server.posts[1]).toEqual(server.posts[0]);
    await read.reached;
    const reading = flow.open();
    read.release();
    await reading;
    expect(server.reads).toHaveLength(2);
    expect(flow.getState()).toMatchObject({ brands: [{ consented: true, brandMuted: true }] });
  });

  it('a change answered after the customer left: nothing is read until the next visit, which says it', async () => {
    const { server, flow } = setup();
    await flow.open();
    const answer = server.holdPost();
    const sending = flow.send(muteBrand);
    await answer.reached;
    await flow.refresh();
    flow.leave();
    answer.release();
    await sending;
    expect(server.reads).toHaveLength(1);
    await flow.open();
    expect(server.reads).toHaveLength(2);
    expect(flow.getState()).toMatchObject({ status: 'ready', notice: { about: muteBrand } });
  });
});

describe('80A, C5-04: consent only to the wording of the language on the screen', () => {
  for (const [shown, other] of [
    ['en', 'ar'],
    ['ar', 'en'],
  ] as const) {
    it(`${shown}: its own wording is sent, the other one never`, async () => {
      const { server, flow } = setup(1, shown);
      await flow.load();
      await flow.send(grant(wordingId(other)));
      expect(server.posts).toHaveLength(0);
      await flow.send(grant(wordingId(shown)));
      expect(wordingsSent(server)).toEqual([wordingId(shown)]);
    });

    it(`${shown}, without a wording: nothing is sent in its place`, async () => {
      const { server, flow } = setup(1, shown);
      server.languages = [other];
      await flow.load();
      for (const language of [shown, other]) await flow.send(grant(wordingId(language)));
      expect(server.posts).toHaveLength(0);
      await flow.send(muteBrand);
      expect(server.posts).toHaveLength(1);
    });

    it(`${shown}: the language changes just before the change is sent`, async () => {
      const { server, flow } = setup(1, shown);
      await flow.load();
      flow.present(other);
      await flow.send(grant(wordingId(shown)));
      expect(server.posts).toHaveLength(0);
      await flow.send(grant(wordingId(other)));
      expect(wordingsSent(server)).toEqual([wordingId(other)]);
    });
  }

  it('nothing while no page is on the screen, and nothing in an old version', async () => {
    const { server, flow } = setup();
    server.version = 2;
    await flow.load();
    await flow.send(grant(wordingId('en', 1)));
    flow.present(null);
    await flow.send(grant(wordingId('en', 2)));
    expect(server.posts).toHaveLength(0);
  });

  for (const command of [grant(), withdraw, muteBrand])
    it(`in doubt (${command.kind}${'granted' in command ? ` ${command.granted}` : ''}): the same request again after a change of language`, async () => {
      const { server, flow } = setup();
      server.brand(1).consented = command === withdraw;
      await flow.load();
      server.dropRequest();
      await flow.send(command);
      flow.present('ar');
      server.version = 2;
      await flow.check();
      expect(server.posts).toHaveLength(1);
      expect(flow.getState().pending).toMatchObject({ command, checked: 'not_applied' });
      // Not even the wording of the page may take the place of the one agreed to.
      await flow.send(grant(wordingId('ar', 2)));
      expect(server.posts).toHaveLength(1);
      await flow.retry();
      expect(server.posts).toHaveLength(2);
      expect(server.posts[1]).toEqual(server.posts[0]);
      expect(flow.getState().pending).toBeNull();
    });

  it('an answer to the earlier language changes no wording of the present one', async () => {
    const { server, flow } = setup();
    await flow.load();
    server.refuse = { code: 'wording_not_approved', status: 422 };
    const sending = flow.send(grant());
    flow.present('ar');
    await sending;
    server.refuse = null;
    await flow.send(grant(wordingId('en')));
    expect(server.posts).toHaveLength(1);
    await flow.send(grant(wordingId('ar')));
    expect(wordingsSent(server)).toEqual([wordingId('en'), wordingId('ar')]);
  });
});

describe('80A, C5-R01: how many brands are read again', () => {
  it('220 loaded: 200 after a return, all of them while the last is open', async () => {
    const { server, flow } = setup(230);
    await flow.load();
    while (flow.getState().brands.length < 220) await flow.more();
    flow.openBrand(brandId(220));
    let before = server.reads.length;
    await flow.refresh();
    expect(flow.getState()).toMatchObject({ page: { kind: 'brand', brandId: brandId(220) } });
    expect([flow.getState().brands.length, server.reads.length - before]).toEqual([220, 5]);
    flow.back();
    before = server.reads.length;
    await flow.refresh();
    expect([flow.getState().brands.length, server.reads.length - before]).toEqual([200, 4]);
    await flow.more();
    expect(flow.getState().brands).toHaveLength(220);
  });
});
