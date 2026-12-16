'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { MessageKey } from '@tornaki/i18n';
import { formatDate } from '../ui/summaries';
import { newIdempotencyKey, useDashboard } from './context';
import { ErrorNote, useAction } from './shell';

interface Assignment {
  id: string;
  role: 'owner' | 'manager' | 'cashier';
  status: 'active' | 'revoked';
  user: { id: string; displayName: string | null };
}
interface Invitation {
  id: string;
  role: string;
  status: string;
  expiresAt: string;
}
interface MyAssignment {
  role: string;
  retailer: { id: string; name: string };
  shop: { id: string; name: string } | null;
}

/**
 * Staff at one shop: assignments, invitations by link or user ID, and removing a cashier's access
 * (owner with MFA, or a manager of the same shop: business flow revision R4). Below, the signed-in
 * user's own shops with shift start and the retailer's operational status.
 */
export function Staff() {
  const { text, call, locale, retailerId, retailers } = useDashboard();
  const [shops, setShops] = useState<{ id: string; name: string }[]>([]);
  const [shopId, setShopId] = useState<string>('');
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [mine, setMine] = useState<MyAssignment[]>([]);
  const [invite, setInvite] = useState({ role: 'cashier', userId: '' });
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  /** The shift start awaiting a confirmed answer, if any, and its operation key. */
  const pendingShift = useRef<{ shopId: string; key: string } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const action = useAction();
  const role = retailers.find((row) => row.id === retailerId)?.role;

  useEffect(() => {
    void action.run(async () => {
      const own = await call<{ assignments: MyAssignment[] }>('GET', '/v1/me/assignments');
      setMine(own.assignments);
      if (!retailerId) return;
      let list: { id: string; name: string }[];
      if (role === 'owner') {
        const overview = await call<{ shops: { id: string; name: string; lifecycle: string }[] }>(
          'GET',
          `/v1/retailers/${retailerId}/overview`,
        );
        list = overview.shops.filter((shop) => shop.lifecycle !== 'rejected');
      } else {
        list = own.assignments.flatMap((row) =>
          row.retailer.id === retailerId && row.role === 'manager' && row.shop ? [row.shop] : [],
        );
      }
      setShops(list);
      setShopId((current) => current || list[0]?.id || '');
    });
    // Reload when the retailer changes.
  }, [retailerId, role]);

  const load = useCallback(async () => {
    if (!shopId) return;
    const [a, i] = await Promise.all([
      call<{ assignments: Assignment[] }>('GET', `/v1/shops/${shopId}/assignments`),
      call<{ invitations: Invitation[] }>('GET', `/v1/shops/${shopId}/invitations`),
    ]);
    setAssignments(a.assignments);
    setInvitations(i.invitations);
  }, [call, shopId]);

  useEffect(() => {
    void action.run(load);
  }, [load]);

  const sendInvite = (event: FormEvent) => {
    event.preventDefault();
    void action.run(async () => {
      const result = await call<{ token: string; expiresAt: string }>(
        'POST',
        `/v1/shops/${shopId}/invitations`,
        {
          role: invite.role,
          inviteeUserId: invite.userId || undefined,
        },
      );
      // The token travels in the fragment, which browsers never send to a server.
      setLink({
        url: `${window.location.origin}/${locale}/invite/#${result.token}`,
        expiresAt: result.expiresAt,
      });
      await load();
    });
  };

  const revoke = (assignment: Assignment) => {
    const reason = window.prompt(`${text('staff.revokeConfirm')}\n${text('staff.revokeReason')}:`);
    if (!reason) return;
    void action.run(async () => {
      await call('POST', `/v1/shops/${shopId}/assignments/${assignment.id}/revoke`, { reason });
      await load();
    });
  };

  /**
   * One shift start is one operation key (ST-04, owner decision 37). Pressing the same shop's
   * button again after a failure retries that operation with its key, so a start whose answer
   * was lost is not applied twice; a success, or another shop, begins a new operation.
   */
  const startShift = (shop: { id: string; name: string }) =>
    action.run(async () => {
      const pending =
        pendingShift.current?.shopId === shop.id
          ? pendingShift.current
          : { shopId: shop.id, key: newIdempotencyKey() };
      pendingShift.current = pending;
      let context: { operationalStatus?: string };
      try {
        context = await call<{ operationalStatus?: string }>(
          'POST',
          `/v1/shops/${shop.id}/shift`,
          undefined,
          {
            'idempotency-key': pending.key,
          },
        );
      } catch (failure) {
        const code = (failure as { code?: string }).code;
        // The server will not replay this key: the next press is a new operation.
        if (code === 'shift_superseded' || code === 'idempotency_key_reused') pendingShift.current = null;
        throw failure;
      }
      pendingShift.current = null;
      setStatus(
        `${text('staff.shiftStarted', { shop: shop.name })} ${text(`staff.operational.${context.operationalStatus ?? 'inactive'}` as MessageKey)}`,
      );
    });

  return (
    <>
      <h1>{text('staff.title')}</h1>
      <ErrorNote error={action.error} />
      {shops.length > 0 && (
        <div className="stack">
          <div className="field" style={{ maxInlineSize: '24rem' }}>
            <label htmlFor="staff-shop">{text('staff.shop')}</label>
            <select id="staff-shop" value={shopId} onChange={(event) => setShopId(event.target.value)}>
              {shops.map((shop) => (
                <option key={shop.id} value={shop.id}>
                  {shop.name}
                </option>
              ))}
            </select>
          </div>
          <section aria-labelledby="assignments-title">
            <h2 id="assignments-title">{text('staff.assignments')}</h2>
            <div className="table-scroll">
              <table className="data">
                <tbody>
                  {assignments.map((assignment) => (
                    <tr key={assignment.id}>
                      <td>{assignment.user.displayName ?? assignment.user.id}</td>
                      <td>{text(`staff.role.${assignment.role}` as MessageKey)}</td>
                      <td>
                        <span
                          className={`chip ${assignment.status === 'active' ? 'chip-success' : 'chip-neutral'}`}
                        >
                          {text(`staff.status.${assignment.status}` as MessageKey)}
                        </span>
                      </td>
                      <td>
                        {assignment.status === 'active' && assignment.role === 'cashier' && (
                          <button
                            type="button"
                            className="button button-danger button-small"
                            onClick={() => revoke(assignment)}
                          >
                            {text('staff.revoke')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {invitations
                    .filter((row) => row.status === 'pending')
                    .map((row) => (
                      <tr key={row.id}>
                        <td className="muted">—</td>
                        <td>{text(`staff.role.${row.role}` as MessageKey)}</td>
                        <td>
                          <span className="chip chip-warning">{text('staff.status.pending')}</span>
                        </td>
                        <td className="small muted">{formatDate(locale, row.expiresAt)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>
          <form className="card" onSubmit={sendInvite}>
            <h3>{text('staff.invite')}</h3>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="invite-role">{text('staff.assignments')}</label>
                <select
                  id="invite-role"
                  value={invite.role}
                  onChange={(event) => setInvite({ ...invite, role: event.target.value })}
                >
                  <option value="cashier">{text('staff.role.cashier')}</option>
                  {role === 'owner' && <option value="manager">{text('staff.role.manager')}</option>}
                </select>
              </div>
              <div className="field">
                <label htmlFor="invite-user">{text('staff.byUser')}</label>
                <input
                  id="invite-user"
                  type="text"
                  dir="ltr"
                  value={invite.userId}
                  onChange={(event) => setInvite({ ...invite, userId: event.target.value.trim() })}
                />
              </div>
            </div>
            <button type="submit" className="button button-primary" disabled={action.busy}>
              {text('staff.invite')}
            </button>
            {link && (
              <div className="stack" style={{ marginBlockStart: 'var(--space-4)' }}>
                <p className="alert alert-success" role="status">
                  {text('staff.linkCreated', { date: formatDate(locale, link.expiresAt) })}
                </p>
                <div className="code-box">{link.url}</div>
                <p className="small muted">{text('staff.qrLater')}</p>
              </div>
            )}
          </form>
        </div>
      )}
      <section aria-labelledby="mine-title">
        <h2 id="mine-title">{text('staff.myShops')}</h2>
        {status && (
          <p className="alert alert-info" role="status">
            {status}
          </p>
        )}
        <div className="table-scroll">
          <table className="data">
            <tbody>
              {mine
                .filter((row) => row.shop && row.role !== 'owner')
                .map((row) => (
                  <tr key={`${row.retailer.id}-${row.shop?.id}`}>
                    <td>{row.retailer.name}</td>
                    <td>{row.shop?.name}</td>
                    <td>{text(`staff.role.${row.role}` as MessageKey)}</td>
                    <td>
                      <button
                        type="button"
                        className="button button-secondary button-small"
                        onClick={() => row.shop && void startShift(row.shop)}
                      >
                        {text('staff.startShift')}
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
