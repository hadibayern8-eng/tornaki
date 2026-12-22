'use client';

import { useState } from 'react';
import { usePagedList } from '../../lib/paged-list';
import { isComplaintAnswer } from '@tornaki/domain/rewards';
import { PendingOperation, checked, operationOutcome } from '../../lib/pending-operation';
import { PagedFooter } from '../ui/paged-footer';
import { newIdempotencyKey, useDashboard } from './context';
import { ErrorNote } from './shell';

interface SupportComplaint {
  id: string;
  reference: string;
  status: string;
  outcome: string | null;
  escalation: { cause: 'first_response_missed' | 'customer' | 'subscription_expired'; dueAt: string } | null;
  shop: { name: string };
  reward: { programName: string; description: string; state: string; deadline: string };
  filedAt: string;
  description?: string;
  retailer?: { name: string };
  customer?: { maskedPhone: string | null };
  actions?: { kind: string; by: string; message: string | null; at: string }[];
}

/**
 * Platform support for escalated reward complaints (owner decision 51, D13): the queue by the clock,
 * the case with a masked phone only (D12), internal notes, pickup coordination notes and the final
 * decision with a reason. Every read is audited by the API; MFA is required. The whole queue is reachable
 * page by page, oldest first (owner decision 52, P05-08).
 */
export function SupportDesk() {
  const { text, errorText, call, locale } = useDashboard();
  const [view, setView] = useState<'open' | 'resolved'>('open');
  const [selected, setSelected] = useState<SupportComplaint | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState({ kind: 'note' as 'note' | 'pickup_note', message: '' });
  const [reason, setReason] = useState('');
  const [operations] = useState(() => new Map<string, PendingOperation<Record<string, unknown>>>());
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));

  const list = usePagedList<SupportComplaint>(view, async (cursor) => {
    const answer = await call<{ complaints: SupportComplaint[]; nextCursor: string | null }>(
      'GET',
      `/v1/platform/support/complaints?view=${view}&limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    return { items: answer.complaints, nextCursor: answer.nextCursor };
  });
  const queue = list.items;
  const load = () => list.reload();

  const open = async (id: string) => {
    setError(null);
    try {
      setSelected(await call<SupportComplaint>('GET', `/v1/platform/support/complaints/${id}`));
    } catch (failure) {
      setError(errorText(failure));
    }
  };

  async function send(id: string, path: string, body: Record<string, unknown>) {
    const operation = operations.get(id) ?? new PendingOperation<Record<string, unknown>>(newIdempotencyKey);
    operations.set(id, operation);
    const prepared = operation.prepare({ path, body });
    setBusy(true);
    setError(null);
    try {
      // Only the complaint the command was sent for ends it (owner decision 53, P05-16).
      const complaintId = (prepared.request.path as string).split('/')[5];
      checked(
        await call('POST', prepared.request.path as string, prepared.request.body, {
          'idempotency-key': prepared.key,
        }),
        (value) => isComplaintAnswer(value, { audience: 'support', complaintId }),
      );
      operation.close();
      if (selected) await open(selected.id);
      await load();
      setNote({ kind: 'note', message: '' });
    } catch (failure) {
      const outcome = operationOutcome(failure);
      operation.failed(outcome);
      setError(outcome === 'unknown' ? text('returns.uncertain') : errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <h1>{text('support.title')}</h1>
      <div className="tabs" role="tablist" aria-label={text('support.title')}>
        {(['open', 'resolved'] as const).map((id) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}>
            {text(id === 'open' ? 'support.queue' : 'support.resolvedView')}
          </button>
        ))}
      </div>
      <ErrorNote error={error} />
      {queue?.length === 0 && <p className="muted">{text('support.none')}</p>}
      {queue?.map((complaint) => (
        <article key={complaint.id} className="case-card stack">
          <button type="button" className="link-button" onClick={() => void open(complaint.id)}>
            <bdi dir="ltr">{complaint.reference}</bdi> · {complaint.reward.programName} ·{' '}
            {complaint.shop.name}
          </button>
          {complaint.escalation && (
            <p className="small">{text(`support.cause.${complaint.escalation.cause}`)}</p>
          )}
          <p className="small muted">{when(complaint.filedAt)}</p>
        </article>
      ))}
      <PagedFooter list={list} locale={locale} />
      {selected && (
        <article className="card stack" aria-live="polite">
          <h2>
            <bdi dir="ltr">{selected.reference}</bdi> · {selected.reward.programName}:{' '}
            {selected.reward.description}
          </h2>
          {selected.retailer && (
            <p className="small">{text('support.retailer', { name: selected.retailer.name })}</p>
          )}
          {selected.customer?.maskedPhone && (
            <p className="small">
              {text('support.phone', { phone: '' })}
              <bdi dir="ltr">{selected.customer.maskedPhone}</bdi>
            </p>
          )}
          <p>{selected.description}</p>
          {selected.actions?.map((action, index) => (
            <p key={`${action.at}-${index}`} className="small">
              <strong>{text(`complaint.action.${action.kind as 'filed'}`)}</strong> · {when(action.at)}
              {action.message ? ` · ${action.message}` : ''}
            </p>
          ))}
          {selected.status === 'open' && (
            <div className="stack">
              <label className="field">
                <span>{text(note.kind === 'note' ? 'support.note' : 'support.pickupNote')}</span>
                <select
                  value={note.kind}
                  onChange={(e) => setNote({ ...note, kind: e.target.value as 'note' | 'pickup_note' })}
                >
                  <option value="note">{text('support.note')}</option>
                  <option value="pickup_note">{text('support.pickupNote')}</option>
                </select>
              </label>
              <textarea
                maxLength={1000}
                value={note.message}
                onChange={(e) => setNote({ ...note, message: e.target.value })}
              />
              <button
                type="button"
                className="button button-secondary"
                disabled={busy || !note.message.trim()}
                onClick={() =>
                  void send(
                    `note:${selected.id}:${note.kind}:${note.message}`,
                    `/v1/platform/support/complaints/${selected.id}/notes`,
                    {
                      kind: note.kind,
                      message: note.message.trim(),
                    },
                  )
                }
              >
                {text('support.addNote')}
              </button>
              <label className="field">
                <span>{text('complaints.decisionReason')}</span>
                <input
                  type="text"
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <div className="row">
                {(['upheld', 'rejected'] as const).map((outcome) => (
                  <button
                    key={outcome}
                    type="button"
                    className={outcome === 'upheld' ? 'button button-primary' : 'button button-secondary'}
                    disabled={busy || !reason.trim()}
                    onClick={() =>
                      void send(
                        // One decision per complaint: while one's outcome is unknown, only it is resent.
                        `decide:${selected.id}`,
                        `/v1/platform/support/complaints/${selected.id}/decision`,
                        {
                          outcome,
                          reason: reason.trim(),
                        },
                      )
                    }
                  >
                    {text(outcome === 'upheld' ? 'complaints.uphold' : 'complaints.reject')}
                  </button>
                ))}
              </div>
            </div>
          )}
        </article>
      )}
    </div>
  );
}
