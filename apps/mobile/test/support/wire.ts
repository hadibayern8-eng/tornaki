import type { CheckoutCall } from '../../src/checkout-flow';
import { createTransport } from '../../src/transport';

type Json = Record<string, unknown>;
/** What happens to the text of an answer between the server and the app. */
export type Spoil = (text: string) => string;

/** Change the answer as an object: a field missing, another value, another record. */
export const altered =
  (change: (body: Json) => unknown): Spoil =>
  (text) =>
    JSON.stringify(change(JSON.parse(text) as Json));
/** The same, inside the answer's sale. */
export const alteredSale = (patch: Json) =>
  altered((body) => ({ ...body, sale: { ...(body.sale as Json), ...patch } }));

/** A sale that says the opposite of what its status and offer say about leaving it (MDA-062). */
export const contradictory = altered(({ sale, ...body }) => ({
  ...body,
  sale: { ...(sale as Json), releasesCashier: !(sale as Json).releasesCashier },
}));
/** The same answer with another link in its QR, whichever of the two QRs it is (MDA-R08). */
export const relinked = (change: (link: string) => string) =>
  altered(({ qr, ...body }) => {
    const name = 'claimUrl' in (qr as Json) ? 'claimUrl' : 'url';
    return { ...body, qr: { ...(qr as Json), [name]: change((qr as Json)[name] as string) } };
  });
/** Links that carry the right token and that no camera can open, or that open something else. */
export const BAD_LINKS: [string, Spoil][] = [
  ['a link that is only a path', relinked((link) => new URL(link).pathname + new URL(link).hash)],
  ['a link that is only a fragment', relinked((link) => new URL(link).hash)],
  ['a link without its host', relinked((link) => link.replace(/\/\/[^/]+/, '//'))],
  ['a link of another scheme', relinked((link) => link.replace(/^https?/, 'ftp'))],
  ['a link to another page', relinked((link) => link.replace(/\/([cr])\/#/, '/x/#'))],
  ['a link that says more than its token', relinked((link) => `${link}&shop=1`)],
];
/** Links that only look right: the website reads no token from the first, and the second has no host (65D). */
export const MISREAD_LINKS: [string, Spoil][] = [
  ['a link with #T= for #t=', relinked((link) => link.replace('#t=', '#T='))],
  ['a link to an impossible IPv6 address', relinked((link) => link.replace(/\/\/[^/]+/, '//[:::]'))],
];

/** Bodies that no command or read can use, whatever it asked for. */
export const UNREADABLE: [string, Spoil][] = [
  ['an empty body', () => ''],
  ['only white space', () => ' \n '],
  ['an empty object', () => '{}'],
  ['null', () => 'null'],
  ['an array', (text) => `[${text}]`],
  ['a text', () => '"ok"'],
  ['JSON cut off', (text) => text.slice(0, Math.floor(text.length / 2))],
  ['malformed JSON', (text) => text.replace(':', '=')],
  ['a web page', () => '<html><body>Welcome</body></html>'],
];

/**
 * The app's own transport over a fake server (owner decision 65B): the server answers, and so has recorded
 * what it was asked, then the text of a chosen answer is spoiled with its successful status kept. A refusal
 * travels as its status and body, and a lost answer as a failed request.
 */
export function wire(server: CheckoutCall) {
  const spoils: { end: string; method: string; spoil: Spoil }[] = [];
  const base = 'http://api.test';
  globalThis.fetch = (async (url: string, init: { method: string; headers: Json; body?: string }) => {
    const path = url.slice(base.length);
    const headers = init.headers as Record<string, string>;
    const at = spoils.findIndex(
      ({ end, method }) => method === init.method && (path.split('?')[0] as string).endsWith(end),
    );
    const spoil = at < 0 ? undefined : spoils.splice(at, 1)[0]?.spoil;
    let status = init.method === 'POST' ? 201 : 200;
    let text: string;
    try {
      text = JSON.stringify(
        await server(init.method, path, headers, init.body === undefined ? undefined : JSON.parse(init.body)),
      );
    } catch (failure) {
      const refusal = failure as Json;
      if (typeof refusal.status !== 'number')
        throw new TypeError('Network request failed', { cause: failure });
      status = refusal.status;
      text = JSON.stringify({ ...refusal, status: undefined });
    }
    if (spoil) text = spoil(text);
    return { ok: status < 400, status, json: async () => JSON.parse(text) as unknown };
  }) as unknown as typeof fetch;
  const transport = createTransport(base);
  const call: CheckoutCall = (method, path, headers, body, signal) =>
    transport.call(method, path, body, undefined, headers, signal);
  return {
    call,
    /** The next `times` answers to `method` at an address that ends with `end`. */
    spoil(end: string, spoil: Spoil, { method = 'POST', times = 1 } = {}) {
      for (let n = 0; n < times; n += 1) spoils.push({ end, method, spoil });
    },
    /** How many are still to come: a test that expects one to be met checks that none is left. */
    left: () => spoils.length,
  };
}
