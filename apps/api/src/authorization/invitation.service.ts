import { createHash, randomBytes } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import type { Kysely } from 'kysely';
import type { Database } from '@tornaki/db';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import { ApiError, isUniqueViolation, unauthenticated } from '../errors.js';
import type { AuthorizationService } from './authorization.service.js';

/** Invitations stay valid for 7 days (technical default; docs/decisions/0009). */
export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const conflict = (code: string, message: string) => new ApiError(HttpStatus.CONFLICT, code, message);
const gone = (code: string, message: string) => new ApiError(HttpStatus.GONE, code, message);

/**
 * Staff invitations (business flow, Retailer permissions and cashier invitations). The owner
 * invites cashiers and managers to any shop of the retailer; a shop manager invites cashiers to
 * their own shop. A link carries a single-use token (stored as a digest); an invitation by user
 * ID can be accepted only by that user. Accepting grants exactly that shop assignment.
 */
export class InvitationService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authz: AuthorizationService,
    private readonly sessions: SessionService,
  ) {}

  async create(
    principal: Principal,
    shopId: string,
    input: { role: 'manager' | 'cashier'; inviteeUserId?: string },
  ) {
    const now = this.clock.now();
    const token = `tki_${randomBytes(32).toString('base64url')}`;
    return this.db.transaction().execute(async (trx) => {
      const access = await this.authz.requireShop(
        principal,
        shopId,
        input.role === 'manager' ? 'manager.invite' : 'cashier.invite',
        trx,
      );
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      const shop = await trx
        .selectFrom('shops')
        .select('lifecycle_status')
        .where('id', '=', access.shop.id)
        .executeTakeFirstOrThrow();
      if (shop.lifecycle_status === 'rejected' || shop.lifecycle_status === 'removed') {
        throw conflict('shop_closed', 'This shop is not open for staff');
      }
      if (input.inviteeUserId) {
        const invitee = await trx
          .selectFrom('users')
          .select(['id', 'status'])
          .where('id', '=', input.inviteeUserId)
          .executeTakeFirst();
        // Same answer for a missing and a disabled user.
        if (!invitee || invitee.status !== 'active')
          throw new ApiError(HttpStatus.NOT_FOUND, 'user_not_found', 'No such active user');
      }
      const row = await trx
        .insertInto('invitations')
        .values({
          retailer_id: access.retailer.id,
          shop_id: access.shop.id,
          role: input.role,
          token_digest: digest(token),
          invited_user_id: input.inviteeUserId ?? null,
          status: 'pending',
          created_by: principal.userId,
          created_at: now,
          expires_at: new Date(now.getTime() + INVITATION_TTL_MS),
        })
        .returning(['id', 'expires_at'])
        .executeTakeFirstOrThrow();
      await writeAudit(trx, this.clock, {
        action: 'invitation.created',
        actorUserId: principal.userId,
        subjectUserId: input.inviteeUserId ?? null,
        retailerId: access.retailer.id,
        shopId: access.shop.id,
        details: { invitationId: row.id, role: input.role, byUserId: input.inviteeUserId !== undefined },
      });
      // The token is returned once, to the inviter, for the link or QR code; only its digest is kept.
      return { invitationId: row.id, token, role: input.role, expiresAt: row.expires_at.toISOString() };
    });
  }

  async list(principal: Principal, shopId: string) {
    const access = await this.authz.requireShop(principal, shopId, 'shop.assignments.read');
    const rows = await this.db
      .selectFrom('invitations')
      .select(['id', 'role', 'status', 'invited_user_id', 'created_at', 'expires_at', 'accepted_at'])
      .where('retailer_id', '=', access.retailer.id)
      .where('shop_id', '=', access.shop.id)
      .orderBy('created_at', 'desc')
      .limit(100)
      .execute();
    const now = this.clock.now();
    return {
      invitations: rows.map((row) => ({
        id: row.id,
        role: row.role,
        status: row.status === 'pending' && row.expires_at <= now ? 'expired' : row.status,
        byUserId: row.invited_user_id !== null,
        createdAt: row.created_at.toISOString(),
        expiresAt: row.expires_at.toISOString(),
        acceptedAt: row.accepted_at ? row.accepted_at.toISOString() : null,
      })),
    };
  }

  async accept(principal: Principal, token: string) {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const invitation = await trx
        .selectFrom('invitations')
        .selectAll()
        .where('token_digest', '=', digest(token))
        .forUpdate()
        .executeTakeFirst();
      if (!invitation)
        throw new ApiError(HttpStatus.NOT_FOUND, 'invitation_not_found', 'This invitation is not valid');
      if (invitation.status === 'accepted' && invitation.accepted_by === principal.userId) {
        return {
          assignmentId: invitation.assignment_id,
          retailerId: invitation.retailer_id,
          shopId: invitation.shop_id,
          role: invitation.role,
        };
      }
      if (invitation.status !== 'pending')
        throw gone('invitation_used', 'This invitation was already used or withdrawn');
      if (invitation.expires_at <= now)
        throw gone('invitation_expired', 'This invitation has expired. Ask for a new one.');
      if (invitation.invited_user_id && invitation.invited_user_id !== principal.userId) {
        throw new ApiError(HttpStatus.NOT_FOUND, 'invitation_not_found', 'This invitation is not valid');
      }
      if (invitation.created_by === principal.userId)
        throw conflict('self_invitation', 'You cannot accept your own invitation');
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      let assignment: { id: string };
      try {
        assignment = await trx
          .insertInto('role_assignments')
          .values({
            user_id: principal.userId,
            role: invitation.role,
            retailer_id: invitation.retailer_id,
            shop_id: invitation.shop_id,
            granted_by: invitation.created_by,
            granted_at: now,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
      } catch (error) {
        if (isUniqueViolation(error, 'role_assignments_active_shop_key')) {
          throw conflict('already_assigned', 'You already have a role at this shop');
        }
        throw error;
      }
      await trx
        .updateTable('invitations')
        .set({
          status: 'accepted',
          accepted_by: principal.userId,
          accepted_at: now,
          assignment_id: assignment.id,
        })
        .where('id', '=', invitation.id)
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'assignment.granted',
        actorUserId: invitation.created_by,
        subjectUserId: principal.userId,
        retailerId: invitation.retailer_id,
        shopId: invitation.shop_id,
        details: { invitationId: invitation.id, assignmentId: assignment.id, role: invitation.role },
      });
      return {
        assignmentId: assignment.id,
        retailerId: invitation.retailer_id,
        shopId: invitation.shop_id,
        role: invitation.role,
      };
    });
  }

  async revoke(principal: Principal, shopId: string, invitationId: string): Promise<void> {
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      const invitation = await trx
        .selectFrom('invitations')
        .selectAll()
        .where('id', '=', invitationId)
        .where('shop_id', '=', shopId)
        .forUpdate()
        .executeTakeFirst();
      const capability = invitation?.role === 'manager' ? 'manager.invite' : 'cashier.invite';
      const access = await this.authz.requireShop(principal, shopId, capability, trx);
      if (!invitation || invitation.retailer_id !== access.retailer.id) {
        throw new ApiError(HttpStatus.NOT_FOUND, 'invitation_not_found', 'No such invitation at this shop');
      }
      if (invitation.status !== 'pending') return;
      await trx
        .updateTable('invitations')
        .set({ status: 'revoked', revoked_at: now, revoked_by: principal.userId })
        .where('id', '=', invitation.id)
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'invitation.revoked',
        actorUserId: principal.userId,
        retailerId: invitation.retailer_id,
        shopId: invitation.shop_id,
        details: { invitationId: invitation.id },
      });
    });
  }
}
