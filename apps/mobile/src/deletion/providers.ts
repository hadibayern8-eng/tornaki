import type { ProofMethod } from '@tornaki/domain/rewards';
import type { CheckoutCall } from '../checkout-flow';
import { UNUSABLE } from '../error-info';

/**
 * Where a proof with Google, Apple or Facebook comes from. Today only the synthetic provider of local development
 * answers; elsewhere the method is said to be unavailable. A real provider must first show that its answer comes from
 * a sign-in made just now, which is a condition of the pilot (owner decision 75, D12; docs/decisions/0005, section 11).
 */
export type Provider = Exclude<ProofMethod, 'phone'>;

export interface Person {
  id: string;
  displayName: string;
  method: Provider;
}

const isPerson = (value: unknown): value is { id: string; displayName: string; method: string } => {
  const { id, displayName, method } = (value ?? {}) as Record<string, unknown>;
  return typeof id === 'string' && typeof displayName === 'string' && typeof method === 'string';
};

export function createProviders(call: CheckoutCall) {
  return {
    /** The synthetic people of one provider, to choose who signs in there. */
    async people(method: Provider): Promise<Person[]> {
      const config = await call<{ authMode?: unknown } | null>('GET', '/v1/auth/config');
      if (config?.authMode !== 'fake') throw { code: 'identity_provider_unavailable', status: 503 };
      const answer = await call<{ personas?: unknown } | null>('GET', '/v1/auth/fake/personas');
      if (!Array.isArray(answer?.personas) || !answer.personas.every(isPerson)) throw UNUSABLE;
      return answer.personas
        .filter((person) => person.method === method)
        .map(({ id, displayName }) => ({ id, displayName, method }));
    },
    credential: (person: Person) => `fake-${person.id}`,
  };
}
