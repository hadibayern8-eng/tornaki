import { PROOF_METHODS, type ProofMethod } from '@tornaki/domain/rewards';
import type { CheckoutCall } from '../checkout-flow';
import { UNUSABLE } from '../error-info';
import { newOperationId } from '../operation-id';

/**
 * Where a confirmation by Google, Apple or Facebook comes from: a proof, or a method to add. Today only the synthetic
 * provider of local development answers; elsewhere the method is said to be unavailable. A real provider must first show
 * that its answer comes from a sign-in made just now, which is a condition of the pilot (owner decision 75, D12;
 * docs/decisions/0005, section 9).
 */
export type Provider = Exclude<ProofMethod, 'phone'>;

export interface Person {
  id: string;
  displayName: string;
  method: Provider;
}

/** The identifiers the fake provider reads in a credential (apps/api/src/auth/identity-provider.ts). */
const PERSONA = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const isPerson = (value: unknown): value is { id: string; displayName: string; method: ProofMethod } => {
  const { id, displayName, method } = (value ?? {}) as Record<string, unknown>;
  return (
    typeof id === 'string' &&
    PERSONA.test(id) &&
    typeof displayName === 'string' &&
    displayName !== '' &&
    (PROOF_METHODS as readonly unknown[]).includes(method)
  );
};

const arePeople = (value: unknown): value is { id: string; displayName: string; method: ProofMethod }[] =>
  Array.isArray(value) && value.every(isPerson) && new Set(value.map(({ id }) => id)).size === value.length;

export type Providers = ReturnType<typeof createProviders>;

export function createProviders(call: CheckoutCall) {
  /** Whether the synthetic provider answers here. No real one is connected to the app yet. */
  const connected = async () =>
    (await call<{ authMode?: unknown } | null>('GET', '/v1/auth/config'))?.authMode === 'fake';
  return {
    connected,
    /** The synthetic people of one provider, to choose who signs in there. */
    async people(method: Provider): Promise<Person[]> {
      if (!(await connected())) throw { code: 'identity_provider_unavailable', status: 503 };
      const answer = await call<{ personas?: unknown } | null>('GET', '/v1/auth/fake/personas');
      if (!arePeople(answer?.personas)) throw UNUSABLE;
      return answer.personas
        .filter((person) => person.method === method)
        .map(({ id, displayName }) => ({ id, displayName, method }));
    },
    /**
     * The customer confirms there now: another confirmation at every call, as at a real provider. Presenting one again
     * is the caller's to do, with the same credential (owner decision 75C, C4.2-01).
     */
    confirm: (person: Person) => `fake-${person.id}.${newOperationId()}`,
  };
}
