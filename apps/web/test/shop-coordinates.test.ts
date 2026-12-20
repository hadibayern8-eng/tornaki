import { describe, expect, it } from 'vitest';
import { CATALOGS } from '@tornaki/i18n';
import {
  EMPTY_SHOP,
  coordinateProblem,
  normalizedCoordinateText,
  shopRequestOf,
  type ShopForm,
} from '../components/dashboard/shop-model';

/**
 * The add-a-shop request (owner decision 40, MI-05). On 02f6c00 the form sent `Number(text)` for
 * each coordinate: blank as 0 (when constraint validation was bypassed), `1e1` as 10, and Chromium's
 * number input dropped `x` and `,` so `0x10` became 10 and `33,89` 3389. Now a refused coordinate
 * builds no request body at all.
 */
const DEFAULTS = { brandId: 'brand-1', countryCode: 'LB', timeZone: 'Asia/Beirut' };
const form = (latitude: string, longitude: string, patch: Partial<ShopForm> = {}): ShopForm => ({
  ...EMPTY_SHOP,
  name: 'Synthetic Bakery · Hamra',
  addressLine: '1 Synthetic Street',
  city: 'Beirut',
  latitude,
  longitude,
  ...patch,
});

describe('a valid pin is sent as exact decimal degrees', () => {
  it('Beirut, with every other field as entered', () => {
    expect(shopRequestOf(form('33.8938', '35.5018', { floorUnit: 'Ground floor' }), DEFAULTS)).toEqual({
      brandId: 'brand-1',
      name: 'Synthetic Bakery · Hamra',
      timeZone: 'Asia/Beirut',
      addressLine: '1 Synthetic Street',
      city: 'Beirut',
      countryCode: 'LB',
      latitude: 33.8938,
      longitude: 35.5018,
      floorUnit: 'Ground floor',
      posParking: 'unknown',
    });
  });

  it.each([
    ['٣٣٫٨٩٣٨', '٣٥٫٥٠١٨', 33.8938, 35.5018],
    ['۳۳.۸۹۳۸', '۳۵.۵۰۱۸', 33.8938, 35.5018],
    ['-33.8688', '-151.2093', -33.8688, -151.2093],
    ['0', '0', 0, 0],
    ['90', '-180', 90, -180],
    [' 33.893812 ', '35.501812', 33.893812, 35.501812],
  ])('%j, %j', (latitude, longitude, lat, lng) => {
    const body = shopRequestOf(form(latitude, longitude), DEFAULTS);
    expect(body).toMatchObject({ latitude: lat, longitude: lng });
    expect(Object.is(body?.latitude, -0)).toBe(false);
  });

  it('keeps the chosen brand and leaves an empty floor out', () => {
    const body = shopRequestOf(form('33.9', '35.5', { brandId: 'brand-2' }), DEFAULTS);
    expect(body?.brandId).toBe('brand-2');
    expect(body?.floorUnit).toBeUndefined();
  });
});

describe('a refused coordinate builds no request body', () => {
  it.each([
    ['', '35.5018', 'latitude', 'empty'],
    ['33.8938', '', 'longitude', 'empty'],
    ['   ', '   ', 'latitude', 'empty'],
    ['1e1', '35.5018', 'latitude', 'malformed'],
    ['0x10', '35.5018', 'latitude', 'malformed'],
    ['33,89', '35.5018', 'latitude', 'malformed'],
    ['33.8938', '35,5018', 'longitude', 'malformed'],
    ['-', '35.5018', 'latitude', 'malformed'],
    ['33.', '35.5018', 'latitude', 'malformed'],
    ['Infinity', '35.5018', 'latitude', 'malformed'],
    ['3٣.8', '35.5018', 'latitude', 'malformed'],
    ['33 .8', '35.5018', 'latitude', 'malformed'],
    ['33.12345678', '35.5018', 'latitude', 'precision'],
    ['1e-7', '35.5018', 'latitude', 'malformed'],
    ['90.000001', '35.5018', 'latitude', 'out_of_range'],
    ['33.8938', '180.000001', 'longitude', 'out_of_range'],
    ['120', '35.5018', 'latitude', 'out_of_range'],
  ] as const)('%j, %j: %s %s', (latitude, longitude, axis, problem) => {
    const shop = form(latitude, longitude);
    expect(coordinateProblem(shop, axis)).toBe(problem);
    expect(shopRequestOf(shop, DEFAULTS)).toBeNull();
  });

  it('never sends zero for a blank pin', () => {
    expect(shopRequestOf(form('', ''), DEFAULTS)).toBeNull();
    expect(shopRequestOf(EMPTY_SHOP, DEFAULTS)).toBeNull();
  });
});

describe('display', () => {
  it('rewrites a valid value in Western digits with a point, and leaves anything else as typed', () => {
    expect(normalizedCoordinateText('٣٣٫٨٩٣٨', 'latitude')).toBe('33.8938');
    expect(normalizedCoordinateText(' ۳۵.۵ ', 'longitude')).toBe('35.5');
    expect(normalizedCoordinateText('-0', 'latitude')).toBe('0');
    expect(normalizedCoordinateText('33,89', 'latitude')).toBe('33,89');
    expect(normalizedCoordinateText('1e1', 'latitude')).toBe('1e1');
    expect(normalizedCoordinateText('', 'latitude')).toBe('');
  });
});

describe('messages', () => {
  const keys = [
    'shops.latitude.hint',
    'shops.longitude.hint',
    'shops.coordinate.empty',
    'shops.coordinate.malformed',
    'shops.coordinate.precision',
    'shops.latitude.range',
    'shops.longitude.range',
  ] as const;
  it.each(keys)('%s exists in English and Arabic, and differs', (key) => {
    expect(CATALOGS.en[key]).toBeTruthy();
    expect(CATALOGS.ar[key]).toBeTruthy();
    expect(CATALOGS.ar[key]).not.toBe(CATALOGS.en[key]);
  });

  it('isolates the negative bounds in Arabic so the minus stays before the digits', () => {
    expect(CATALOGS.ar['shops.latitude.range']).toContain('⁦-90⁩');
    expect(CATALOGS.ar['shops.longitude.range']).toContain('⁦-180⁩');
  });
});
