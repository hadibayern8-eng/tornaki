import { describe, expect, it } from 'vitest';
import { linkToken } from '../src/answer-checks.js';
import { readCreatedSale } from '../src/checkout/answers.js';
import { readQrAnswer } from '../src/rewards/answers.js';

/**
 * Owner decision 65C, MDA-R08: the link in a QR is a complete web address to the page that reads its token.
 * Decision 65D: its fragment is exactly `#t=`, and a bracketed host is a real IPv6 address.
 * The API's own links are the positive control in apps/api/test/qr-links.test.ts, and the website's own
 * readers in apps/web/e2e/qr-links.spec.ts. Synthetic tokens only.
 */
const KINDS = [
  ['purchase', '/c/', 'tq_', '/r/', 'tc_'],
  ['reward', '/r/', 'tc_', '/c/', 'tq_'],
] as const;
const NOW = '2027-06-20T10:00:00.000Z';
const SHOP = '0b8f5490-0000-4000-8000-000000000003';
const ID = '0b8f5490-0000-4000-8000-000000000001';

/** Whether an answer with this link is used, through the readers the app calls. */
const accepts = {
  purchase: (claimUrl: unknown, token: string) =>
    readCreatedSale(
      {
        sale: {
          id: ID,
          reference: 'ABCD2345',
          shopId: SHOP,
          status: 'issued',
          version: 1,
          purchasedAt: NOW,
          offerStatus: 'none',
          offerRefusal: null,
          offer: null,
          posCanPark: false,
          parkExpiresAt: null,
          qrDeadline: NOW,
          pendingClaimExpiresAt: null,
          receiptRequired: false,
          receiptReference: null,
          tillId: null,
          inputs: { programs: [] },
          credits: [],
          voidReason: null,
          releasesCashier: false,
          serverTime: NOW,
        },
        qr: { token, claimUrl, deadline: NOW },
        replayed: false,
      },
      SHOP,
    ) !== null,
  reward: (url: unknown) =>
    readQrAnswer(
      {
        attemptId: ID,
        shopId: SHOP,
        status: 'qr_issued',
        endReason: null,
        reward: {
          programName: 'Card',
          description: 'Coffee',
          kind: 'item',
          percent: null,
          amountMinor: null,
          currency: null,
        },
        collectionDeadline: NOW,
        canReissue: false,
        activeUntil: NOW,
        qrExpiresAt: NOW,
        serverTime: NOW,
        qr: { url, expiresAt: NOW },
      },
      { shopId: SHOP, attemptId: ID },
    ) !== null,
};

const VALID_IPV6 = [
  '::1',
  '::',
  'fe80::1',
  '2001:db8::8:800:200c:417a',
  '2001:db8::',
  '2001:db8:0:0:8:800:200c:417a',
  '2001:0DB8:0000:0000:0008:0800:200C:417A',
  '1:2:3:4:5:6:7::',
  '::2:3:4:5:6:7:8',
  '1:2:3::5:6:7:8',
  '::ffff:192.168.1.20',
  '::192.168.1.20',
  '64:ff9b::192.0.2.33',
  '1:2:3:4:5:6:192.168.1.20',
  '1:2:3:4:5::192.168.1.20',
  '::ffff:0.0.0.0',
  '::ffff:255.255.255.255',
];
const INVALID_IPV6 = [
  ['nothing', ''],
  ['one colon', ':'],
  ['three colons', ':::'],
  ['three colons before a group', ':::1'],
  ['three colons between groups', '1:::2'],
  ['four colons', '::::'],
  ['two compressions', '1::2::3'],
  ['nine groups', '1:2:3:4:5:6:7:8:9'],
  ['a compression of no group', '1:2:3:4::5:6:7:8'],
  ['a compression after eight groups', '1:2:3:4:5:6:7:8::'],
  ['seven groups', '1:2:3:4:5:6:7'],
  ['one group', '1'],
  ['a group of five digits', '2001:db8::12345'],
  ['a letter that is no hexadecimal digit', '2001:db8::g'],
  ['a colon first', ':1:2:3:4:5:6:7'],
  ['a colon last', '1:2:3:4:5:6:7:'],
  ['a colon after a compressed address', '::1:'],
  ['a zone', 'fe80::1%25eth0'],
  ['a space', ':: 1'],
  ['only an IPv4 address', '192.168.1.20'],
  ['an IPv4 number too high', '::ffff:192.168.1.256'],
  ['an IPv4 address of three numbers', '::ffff:192.168.1'],
  ['an IPv4 address of five numbers', '::ffff:192.168.1.20.1'],
  ['an IPv4 number with a zero before it', '::ffff:192.168.01.20'],
  ['an empty IPv4 number', '::ffff:192..1.20'],
  ['an IPv4 address that is not last', '::192.168.1.20:1'],
  ['an IPv4 address before the compression', '192.168.1.20::'],
  ['an IPv4 address after seven groups', '1:2:3:4:5:6:7:192.168.1.20'],
  ['an IPv4 address after five groups', '1:2:3:4:5:192.168.1.20'],
] as const;

describe.each(KINDS)('the link of a %s QR', (kind, route, prefix, otherRoute, otherPrefix) => {
  const token = `${prefix}${'aZ0_-'.repeat(8)}abc`;
  const used = (url: unknown) => accepts[kind](url, token);

  it.each([
    'https://tornaki.example',
    'http://localhost:3001',
    'http://localhost',
    'http://127.0.0.1:4173',
    'http://192.168.1.20:3001',
    'http://10.0.2.2:3001',
    'http://[::1]:3001',
    'http://[fe80::1]',
    'http://web',
    'http://my_test-host:8080',
    'https://a.b-c.example.co.uk:443',
    'https://xn--mgbh0fb.example',
    'https://متجر.example',
    'HTTPS://Tornaki.Example',
  ])('%s is a web base', (base) => {
    expect(used(`${base}${route}#t=${token}`)).toBe(true);
    expect(linkToken(`${base}${route}#t=${token}`, route)).toBe(token);
  });

  const good = `https://tornaki.example${route}#t=${token}`;
  it.each([
    ['only a path', `${route}#t=${token}`],
    ['only a fragment', `#t=${token}`],
    ['only the token', token],
    ['no scheme', `tornaki.example${route}#t=${token}`],
    ['a relative scheme', `//tornaki.example${route}#t=${token}`],
    ['no host', `https://${route}#t=${token}`],
    ['no host but a port', `https://:3001${route}#t=${token}`],
    ['an empty label', `https://a..b${route}#t=${token}`],
    ['a space in the host', `https://a b.example${route}#t=${token}`],
    ['an impossible address', `http://192.168.1.999${route}#t=${token}`],
    ['a short address', `http://192.168.1${route}#t=${token}`],
    ['an open bracket', `http://[::1${route}#t=${token}`],
    ['a port of letters', `http://localhost:web${route}#t=${token}`],
    ['a port too high', `http://localhost:65536${route}#t=${token}`],
    ['port 0', `http://localhost:0${route}#t=${token}`],
    ['a name before the host', `https://tornaki.example@other.example${route}#t=${token}`],
    ['a backslash', `https:\\\\tornaki.example${route}#t=${token}`],
    ['another scheme', `ftp://tornaki.example${route}#t=${token}`],
    ['a script', `javascript:alert(1)//x${route}#t=${token}`],
    ['the app’s scheme', `tornaki://tornaki.example${route}#t=${token}`],
    ['the other route', `https://tornaki.example${otherRoute}#t=${token}`],
    ['no route', `https://tornaki.example/#t=${token}`],
    ['the route without its slash', `https://tornaki.example${route.slice(0, -1)}#t=${token}`],
    ['a longer route', `https://tornaki.example${route}x/#t=${token}`],
    ['something before the route', `https://tornaki.example/shop${route}#t=${token}`],
    ['the route in capitals', `https://tornaki.example${route.toUpperCase()}#t=${token}`],
    ['a query', `https://tornaki.example${route}?a=1#t=${token}`],
    ['the token in the query', `https://tornaki.example${route}?t=${token}`],
    ['no fragment', `https://tornaki.example${route}`],
    ['no token', `https://tornaki.example${route}#t=`],
    ['the token’s name in capitals', `https://tornaki.example${route}#T=${token}`],
    ['another name for the token', `https://tornaki.example${route}#token=${token}`],
    ['more before the token', `https://tornaki.example${route}#a=1&t=${token}`],
    ['the token twice', `${good}&t=${token}`],
    ['more after the token', `${good}&a=1`],
    ['a second fragment', `${good}#x`],
    ['the token of the other QR', good.replace(prefix, otherPrefix)],
    ['a token too short', good.slice(0, -1)],
    ['a token too long', `${good}a`],
    ['a character no token has', `${good.slice(0, -1)}+`],
    ['a space before', ` ${good}`],
    ['a line after', `${good}\n`],
    ['nothing', ''],
    ['no link', undefined],
    ['null', null],
    ['an object', { href: good }],
  ])('is not one with %s', (_, url) => {
    expect(used(url)).toBe(false);
  });

  describe('on an IPv6 address', () => {
    const at = (host: string) => `http://${host}${route}#t=${token}`;

    // Node's own URL parser agrees with each table; the app does not use it.
    it.each(VALID_IPV6)('[%s] is a host, with and without a port', (address) => {
      expect(URL.canParse(at(`[${address}]`))).toBe(true);
      for (const port of ['', ':1', ':3001', ':65535']) expect(used(at(`[${address}]${port}`))).toBe(true);
    });

    it.each(INVALID_IPV6)('%s is no host: [%s]', (_, address) => {
      expect(URL.canParse(at(`[${address}]`))).toBe(false);
      for (const port of ['', ':3001']) expect(used(at(`[${address}]${port}`))).toBe(false);
    });

    it.each([
      ['no brackets', '::1'],
      ['no closing bracket', '[::1'],
      ['no opening bracket', '::1]'],
      ['two opening brackets', '[[::1]'],
      ['two closing brackets', '[::1]]'],
      ['text after the bracket', '[::1]a'],
      ['text before the bracket', 'a[::1]'],
      ['a port without its colon', '[::1]3001'],
      ['port 0', '[::1]:0'],
      ['a port too high', '[::1]:65536'],
      ['a port of six digits', '[::1]:100000'],
      ['a port of letters', '[::1]:web'],
      ['a negative port', '[::1]:-1'],
      ['two ports', '[::1]:3001:3001'],
    ])('is not one with %s', (_, host) => {
      expect(used(at(host))).toBe(false);
    });
  });
});

it('a purchase link carries the very token it came with', () => {
  const link = (end: string) => `https://tornaki.example/c/#t=tq_${'a'.repeat(42)}${end}`;
  expect(accepts.purchase(link('a'), `tq_${'a'.repeat(43)}`)).toBe(true);
  expect(accepts.purchase(link('b'), `tq_${'a'.repeat(43)}`)).toBe(false);
});
