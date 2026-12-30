import { sameChange, type ChangeProof, type IdentityChange } from '@tornaki/domain/identity';
import type { EligibleMethod, ProofMethod } from '@tornaki/domain/rewards';
import type { CheckoutCall } from '../../src/checkout-flow';
import { Answer, type FakeApi, type ServerSession } from './fake-api';

export const ME = 'GET /v1/me';
export const LINK = 'POST /v1/me/identities';
export const PROOF = '/v1/me/identities/proof';
export const READ_PROOF = `GET ${PROOF}`;
export const PROVE = `POST ${PROOF}`;
export const ASK_CODE = `POST ${PROOF}/phone`;
export const CHECK_CODE = `POST ${PROOF}/phone/verify`;
export const MASKED = '+120••••••01';
export const AT = '2026-12-14T09:30:00.000Z';
const UNTIL = '2026-12-14T09:40:00.000Z';

export const idOf = (n: number) => `50000000-0000-4000-8000-00000000000${n}`;
export const removalOf = (n: number) => `DELETE /v1/me/identities/${idOf(n)}`;

interface Identity {
  id: string;
  method: ProofMethod;
  linkedAt: string;
  /** Who signs in with it at the local provider. */
  person: string;
}

/**
 * What the API knows about one account's sign-in methods, over the scripted API (owner decision 77; docs/decisions/0005,
 * section 10): one proof for one change, used up by it; a removal that ends every session of its method; and a second
 * account, whose sign-ins it never gives away. Refusals are scripted with `refuse`. Synthetic data only.
 */
export class MethodsServer {
  identities: Identity[] = [];
  /** The method each session was opened with; the first one when nothing else is said. */
  usedBy = new Map<string, string>();
  /** An API from before decision 77 does not say which method is in use. */
  namesCurrent = true;
  recent = false;
  proof: ChangeProof | null = null;
  phone: { masked: string; verifiedAt: string } | null = null;
  codes = 0;
  resendAvailableAt = '2026-12-14T09:31:00.000Z';
  /** Changes made, in order. */
  made: string[] = [];
  private used = new Set<string>();

  constructor(
    readonly api: FakeApi,
    ...methods: ProofMethod[]
  ) {
    for (const method of methods) this.has(method);
    api.personas = [
      { id: 'mine-google', displayName: 'Synthetic Google', method: 'google', hasAccount: true },
      { id: 'mine-apple', displayName: 'Synthetic Apple', method: 'apple', hasAccount: true },
      { id: 'mine-facebook', displayName: 'Synthetic Facebook', method: 'facebook', hasAccount: false },
      { id: 'other-apple', displayName: 'Somebody Else', method: 'apple', hasAccount: true },
    ];
    api.data.set(ME, (session) => this.me(session));
    api.data.set(READ_PROOF, () => ({
      methods: this.eligible(),
      recentlyAuthenticated: this.recent,
      proof: this.proof,
    }));
    api.data.set(PROVE, (_, body) => {
      const { change, credential } = body as { change: IdentityChange; credential: string };
      const own = this.identities.find(({ person }) => person === personOf(credential));
      return own ? this.prove(own.method, change) : no(403, 'identity_not_linked');
    });
    let asked: IdentityChange | null = null;
    api.data.set(ASK_CODE, (_, body) => {
      asked = (body as { change: IdentityChange }).change;
      this.codes += 1;
      return {
        challengeId: `70000000-0000-4000-8000-00000000000${this.codes}`,
        maskedPhone: MASKED,
        expiresAt: new Date(Date.parse(this.resendAvailableAt) + 540_000).toISOString(),
        resendAvailableAt: this.resendAvailableAt,
        delivery: 'sent',
      };
    });
    api.data.set(CHECK_CODE, (_, body) =>
      (body as { code: string }).code === '123456' && asked
        ? this.prove('phone', asked)
        : no(400, 'invalid_code', { attemptsRemaining: 4 }),
    );
    api.data.set(LINK, (_, body) => this.link((body as { credential: string }).credential));
  }

  /** The account has this method, as it is or from now on. */
  has(method: ProofMethod, linkedAt = AT, person = `mine-${method}`) {
    const entry = { id: idOf(this.identities.length + 1), method, linkedAt, person };
    this.identities = [...this.identities, entry];
    if (method === 'phone') this.phone = { masked: MASKED, verifiedAt: AT };
    this.api.data.set(`DELETE /v1/me/identities/${entry.id}`, () => this.unlink(entry.id));
    return entry;
  }
  /** Removed on another device, or by a request whose answer was lost. */
  remove(id: string) {
    this.identities = this.identities.filter((entry) => entry.id !== id);
    for (const session of this.api.sessions)
      if (this.currentOf(session) === id) session.revoked ??= 'method_removed';
  }
  private currentOf = (session: ServerSession) => this.usedBy.get(session.id) ?? idOf(1);
  private me(session: ServerSession) {
    return {
      user: { id: '60000000-0000-4000-8000-000000000001', displayName: 'Synthetic Customer 1' },
      identities: this.identities.map(({ id, method, linkedAt }) => ({
        id,
        method,
        linkedAt,
        ...(this.namesCurrent && { current: id === this.currentOf(session) }),
      })),
      phone: this.phone,
      assignments: [],
    };
  }
  private eligible(): EligibleMethod[] {
    const kinds = [...new Set(this.identities.map(({ method }) => method))];
    return kinds.map((method) => (method === 'phone' ? { method, maskedPhone: MASKED } : { method }));
  }
  private prove(method: ProofMethod, change: IdentityChange) {
    this.proof = { method, change, provedUntil: UNTIL };
    return this.proof;
  }
  private mayMake(change: IdentityChange) {
    return this.recent || (this.proof !== null && sameChange(this.proof.change, change));
  }
  private link(credential: string) {
    const person = personOf(credential);
    const known = this.api.personas.find(({ id }) => id === person);
    const method = known?.method as 'google' | 'apple' | 'facebook';
    const own = this.identities.find((entry) => entry.person === person);
    if (own) return { identity: shown(own), alreadyLinked: true };
    if (!this.mayMake({ operation: 'add', method })) return no(401, 'reauthentication_required');
    if (this.used.has(credential)) return no(409, 'confirmation_already_used');
    if (person.startsWith('other-')) return no(409, 'identity_linked_to_another_account');
    if (this.identities.some((entry) => entry.method === method)) return no(409, 'provider_already_linked');
    this.used.add(credential);
    this.proof = null;
    this.made.push(`add ${method}`);
    return { identity: shown(this.has(method, AT, person)), alreadyLinked: false };
  }
  private unlink(id: string) {
    const entry = this.identities.find((candidate) => candidate.id === id);
    if (!entry) return no(404, 'identity_not_found');
    if (entry.method === 'phone') return no(409, 'sign_in_method_not_removable');
    if (this.identities.length === 1) return no(409, 'last_identity');
    if (!this.mayMake({ operation: 'remove', identityId: id })) return no(401, 'reauthentication_required');
    this.proof = null;
    this.made.push(`remove ${entry.method}`);
    this.remove(id);
    return new Answer(204);
  }

  /** The next request of this kind gets this answer, and nothing is applied. */
  refuse(key: string, status: number, code?: string, more: object = {}) {
    this.api.answer(key, status, { ...(code && { code }), status, ...more });
  }
  /** The app's way to it, as one signed-in session. */
  call(): CheckoutCall {
    const { access } = this.api.issue();
    return (method, path, headers, body) => this.api.call(method, path, body, access, headers);
  }
  /** The bodies sent to one address. */
  bodies(key: string) {
    return this.api.sent.filter((request) => request.key === key).map(({ body }) => body);
  }
}

/** "fake-<person>.<confirmation>", the local provider's credential. */
const personOf = (credential: string) => credential.slice('fake-'.length).split('.')[0] ?? '';
const shown = ({ id, method, linkedAt }: Identity) => ({ id, method, linkedAt });
const no = (status: number, code: string, more: object = {}) => new Answer(status, { code, status, ...more });
