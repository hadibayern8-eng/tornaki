import { HttpStatus } from '@nestjs/common';
import type { IdentityChangeRefusal } from '@tornaki/domain';
import { ApiError } from '../errors.js';

/** What the account does not allow, said the same way when it is confirmed and when it is changed. */
const REFUSALS: Record<IdentityChangeRefusal, [HttpStatus, string]> = {
  identity_not_found: [HttpStatus.NOT_FOUND, 'No such sign-in method'],
  provider_already_linked: [HttpStatus.CONFLICT, 'This account already has a sign-in with that provider'],
  sign_in_method_not_removable: [HttpStatus.CONFLICT, 'WhatsApp cannot be removed yet'],
  last_identity: [HttpStatus.CONFLICT, 'Keep at least one way to sign in'],
};

export const isChangeRefusal = <T extends { code: string }>(
  outcome: T,
): outcome is Extract<T, { code: IdentityChangeRefusal }> => Object.hasOwn(REFUSALS, outcome.code);

export const changeError = (code: IdentityChangeRefusal) =>
  new ApiError(REFUSALS[code][0], code, REFUSALS[code][1]);
