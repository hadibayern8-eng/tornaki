import type { CheckoutCall } from '../../src/checkout-flow';
import { gate, type Gate } from './controls';

/**
 * A stand-in for the preference API (apps/api/src/preferences): pages by cursor, one effect for each operation key, and
 * the present state with `superseded` when a key comes again after a newer change. Synthetic data only.
 */
const id = (kind: string, n: number) => `00000000-0000-4000-8000-0000${kind}${String(n).padStart(6, '0')}`;
export const brandId = (n: number) => id('b0', n);
export const programId = (n: number) => id('c0', n);
/** The wording of a language in one version: each version is a record of its own. */
export const wordingId = (language: 'en' | 'ar', version = 1) => id(language === 'en' ? 'e0' : 'a0', version);
export const brandName = (n: number) => (n === 1 ? 'Cedar Cup' : n === 2 ? 'Olive Crumb' : `Brand ${n}`);
export const wordingBody = (language: 'en' | 'ar', version = 1) =>
  language === 'en' ? `Synthetic wording ${version}` : `صياغة تجريبية ${version}`;

interface Wanted {
  granted?: boolean;
  muted?: boolean;
}
interface Post {
  path: string;
  key: string;
  body: Record<string, unknown>;
}

export function preferencesServer(count = 1) {
  const applied = new Map<
    string,
    { wanted: boolean; changed: boolean; read: () => boolean; answer: () => object }
  >();
  const holds: { on: 'GET' | 'POST'; gate: ReturnType<typeof gate> }[] = [];
  let failReads = 0;
  let loseAnswers = 0;
  let dropRequests = 0;

  const server = {
    brands: Array.from({ length: count }, (_, at) => ({
      brandId: brandId(at + 1),
      brandName: brandName(at + 1),
      consented: false,
      brandMuted: false,
      programs: [
        { programId: programId(at + 1), brandId: brandId(at + 1), name: `Program ${at + 1}`, muted: false },
      ],
    })),
    /** The nth brand, changed as another device would. */
    brand(n: number) {
      const found = server.brands[n - 1];
      if (!found) throw new Error(`no brand ${n}`);
      return found;
    },
    version: 1,
    wordings: true,
    /** The languages that have a usable wording. */
    languages: ['en', 'ar'] as ('en' | 'ar')[],
    refuse: null as { code: string; status: number } | null,
    reads: [] as string[],
    posts: [] as Post[],
    /** The next read fails. */
    failRead: () => void (failReads += 1),
    /** The next change is made, and its answer lost. */
    loseAnswer: () => void (loseAnswers += 1),
    /** The next change never arrives. */
    dropRequest: () => void (dropRequests += 1),
    holdRead: (): Gate => hold('GET'),
    holdPost: (): Gate => hold('POST'),
    call: (async (method: string, path: string, headers?: Record<string, string>, body?: unknown) => {
      if (method === 'GET') return read(path);
      const key = headers?.['idempotency-key'] ?? '';
      server.posts.push({ path, key, body: body as Record<string, unknown> });
      if (dropRequests > 0) {
        dropRequests -= 1;
        throw { code: 'network' };
      }
      if (server.refuse) throw server.refuse;
      const again = applied.has(key);
      if (!again) apply(key, path, body as Wanted);
      const effect = applied.get(key);
      if (!effect) throw { code: 'network' };
      const { wanted, changed, read: now, answer } = effect;
      const result = { ...answer(), changed, superseded: now() !== wanted };
      await wait('POST');
      if (loseAnswers > 0) {
        loseAnswers -= 1;
        throw { code: 'network' };
      }
      return result;
    }) as CheckoutCall,
  };

  function hold(on: 'GET' | 'POST'): Gate {
    const held = gate();
    holds.push({ on, gate: held });
    return held;
  }
  async function wait(on: 'GET' | 'POST') {
    const at = holds.findIndex((held) => held.on === on);
    if (at < 0) return;
    const [held] = holds.splice(at, 1);
    held?.gate.arrive();
    await held?.gate.opened;
  }
  const view = (brand: (typeof server.brands)[number]) => ({
    ...brand,
    consentedAt: brand.consented ? '2027-01-12T08:00:00.000Z' : null,
    programs: brand.programs.map((program) => ({ ...program })),
  });

  async function read(path: string) {
    server.reads.push(path);
    const query = new URLSearchParams(path.split('?')[1]);
    const limit = Number(query.get('limit'));
    if (!(limit >= 1 && limit <= 50)) throw { code: 'invalid_request', status: 400 };
    const from = server.brands.findIndex((brand) => brand.brandId === query.get('cursor')) + 1;
    if (query.get('cursor') && from === 0) throw { code: 'invalid_request', status: 400 };
    const rows = server.brands.slice(from, from + limit);
    const { version } = server;
    const page = {
      brands: rows.map(view),
      wordings: server.wordings
        ? server.languages.map((language) => ({
            id: wordingId(language, version),
            language,
            version,
            body: wordingBody(language, version),
            legalStatus: 'synthetic_v0',
          }))
        : [],
      consentAvailable: server.wordings,
      channels: ['push', 'in_app_list'],
      nextCursor: from + limit < server.brands.length ? rows.at(-1)?.brandId : null,
    };
    const fails = failReads > 0;
    if (fails) failReads -= 1;
    await wait('GET');
    if (fails) throw { code: 'network' };
    return page;
  }

  function apply(key: string, path: string, body: Wanted) {
    const program = server.brands
      .flatMap(({ programs }) => programs)
      .find((one) => path.includes(one.programId));
    if (program) {
      const wanted = body.muted === true;
      const changed = program.muted !== wanted;
      program.muted = wanted;
      applied.set(key, {
        wanted,
        changed,
        read: () => program.muted,
        answer: () => ({ program: { ...program } }),
      });
      return;
    }
    const brand = server.brands.find((one) => path.includes(one.brandId));
    if (!brand) throw { code: 'brand_not_found', status: 404 };
    const field = path.endsWith('/mute') ? 'brandMuted' : 'consented';
    const wanted = (field === 'brandMuted' ? body.muted : body.granted) === true;
    const changed = brand[field] !== wanted;
    brand[field] = wanted;
    applied.set(key, { wanted, changed, read: () => brand[field], answer: () => ({ brand: view(brand) }) });
  }

  return server;
}
