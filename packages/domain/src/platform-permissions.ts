/**
 * Platform staff roles and capabilities (docs/product/roles-permissions.md: platform
 * reviewer/support, finance/operations). Separate from retailer roles: no retailer role ever
 * yields a platform capability, and every platform capability requires an MFA-verified session.
 * Document review, moderation and finance are separate roles, and finance proposals and
 * approvals are held by different roles so one person cannot complete a dual-control action.
 */

export const PLATFORM_ROLES = [
  'platform_admin',
  'verification_reviewer',
  'moderator',
  'finance_operator',
  'finance_approver',
  /** Reward complaints only (owner decision 51, D13); the Support Supervisor stays deferred. */
  'support_agent',
] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const PLATFORM_CAPABILITIES = [
  'platform.staff.manage',
  'verification.queue.read',
  'verification.case.claim',
  'verification.case.decide',
  'verification.evidence.read',
  'moderation.queue.read',
  'moderation.decide',
  'finance.read',
  'finance.resolution.propose',
  'finance.resolution.approve',
  'finance.refund.propose',
  'finance.refund.approve',
  'finance.bank_transfer.propose',
  'finance.bank_transfer.approve',
  'finance.compensation.propose',
  'finance.compensation.approve',
  'support.complaints.read',
  'support.complaints.decide',
] as const;
export type PlatformCapability = (typeof PLATFORM_CAPABILITIES)[number];

const BY_ROLE: Readonly<Record<PlatformRole, readonly PlatformCapability[]>> = {
  platform_admin: ['platform.staff.manage'],
  verification_reviewer: [
    'verification.queue.read',
    'verification.case.claim',
    'verification.case.decide',
    'verification.evidence.read',
  ],
  moderator: ['moderation.queue.read', 'moderation.decide'],
  finance_operator: [
    'finance.read',
    'finance.resolution.propose',
    'finance.refund.propose',
    'finance.bank_transfer.propose',
    'finance.compensation.propose',
  ],
  finance_approver: [
    'finance.read',
    'finance.resolution.approve',
    'finance.refund.approve',
    'finance.bank_transfer.approve',
    'finance.compensation.approve',
  ],
  // Escalated reward complaints: queue, case, notes, decisions. No finance, review or staff powers.
  support_agent: ['support.complaints.read', 'support.complaints.decide'],
};

export function platformCapabilities(roles: readonly PlatformRole[]): PlatformCapability[] {
  const set = new Set<PlatformCapability>();
  for (const role of roles) for (const capability of BY_ROLE[role] ?? []) set.add(capability);
  return [...set].sort();
}

export function isPlatformRole(value: unknown): value is PlatformRole {
  return typeof value === 'string' && (PLATFORM_ROLES as readonly string[]).includes(value);
}
