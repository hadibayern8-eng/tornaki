import {
  parseCoordinateInput,
  type CoordinateAxis,
  type CoordinateInputProblem,
} from '@tornaki/domain/coordinates';

/**
 * The add-a-shop form of the retailer dashboard (owner decision 40, MI-05). Pure; the API validates
 * everything again (`createShopRequest`: latitude -90 to 90, longitude -180 to 180) and still owns
 * ownership, MFA, plan, slot and verification rules.
 *
 * The map pin is read by `parseCoordinateInput` (docs/architecture/coding.md, "Coordinate input"):
 * a blank or malformed coordinate builds no request, so it can never be sent as zero or as another
 * reading. Every other field is sent as entered.
 */
export const POS_PARKING = ['unknown', 'supported', 'unsupported'] as const;
/** Whether staff can suspend a bill in the shop's POS (owner decision 42). */
export type PosParking = (typeof POS_PARKING)[number];

export interface ShopForm {
  brandId: string;
  name: string;
  addressLine: string;
  city: string;
  floorUnit: string;
  latitude: string;
  longitude: string;
  posParking: PosParking;
}

export const EMPTY_SHOP: ShopForm = {
  brandId: '',
  name: '',
  addressLine: '',
  city: '',
  floorUnit: '',
  latitude: '',
  longitude: '',
  posParking: 'unknown',
};

export const COORDINATE_AXES: readonly CoordinateAxis[] = ['latitude', 'longitude'];

/** Why the typed coordinate cannot be sent, or null when it can. */
export function coordinateProblem(form: ShopForm, axis: CoordinateAxis): CoordinateInputProblem | null {
  const result = parseCoordinateInput(form[axis], axis);
  return result.ok ? null : result.problem;
}

/** A valid coordinate rewritten in Western digits with `.` (on leaving the field); anything else unchanged. */
export function normalizedCoordinateText(text: string, axis: CoordinateAxis): string {
  const result = parseCoordinateInput(text, axis);
  return result.ok ? result.text : text;
}

/** Facts the page supplies that the form does not ask for. */
export interface ShopDefaults {
  brandId: string | undefined;
  countryCode: string;
  timeZone: string;
}

/** The `POST /v1/retailers/{id}/shops` body, or null when either coordinate is refused. */
export function shopRequestOf(form: ShopForm, defaults: ShopDefaults) {
  const latitude = parseCoordinateInput(form.latitude, 'latitude');
  const longitude = parseCoordinateInput(form.longitude, 'longitude');
  if (!latitude.ok || !longitude.ok) return null;
  return {
    brandId: form.brandId || defaults.brandId,
    name: form.name,
    timeZone: defaults.timeZone,
    addressLine: form.addressLine,
    city: form.city,
    countryCode: defaults.countryCode,
    latitude: latitude.value,
    longitude: longitude.value,
    floorUnit: form.floorUnit || undefined,
    posParking: form.posParking,
  };
}
