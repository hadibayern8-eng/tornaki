'use client';

import { useEffect, useState } from 'react';
import { usePagedList } from '../../lib/paged-list';
import { isCaseResolution, isComplaintAnswer } from '@tornaki/domain/rewards';
import { PendingOperation, checked, operationOutcome } from '../../lib/pending-operation';
import { PagedFooter } from '../ui/paged-footer';
import { newIdempotencyKey, useDashboard } from './context';
import { ErrorNote } from './shell';

interface RewardCase {
  id: string;
  kind: 'post_collection_return' | 'unconfirmed_handover';
  status: 'open' | 'resolved';
  openedAt: string;
  note: string | null;
  outcome: string | null;
  resolutionReason: string | null;
  reward: { programName: string; description: string };
  purchase: {
    reference: string | null;
    outageClaim: boolean;
    returnReason: string;
    posReference: string | null;
  } | null;
}

interface Complaint {
  id: string;
  reference: string;
  status: 'open' | 'rejected' | 'upheld' | 'closed';
  handledBy: 'retailer' | 'support' | null;
  appealEnded?: boolean;
  escalationAllowedUntil?: string | null;
  escalation: { cause: string } | null;
  reward: { programName: string; description: string };
  filedAt: string;
  firstResponseDueAt: string;
  firstRespondedAt: string | null;
  description?: string;
  actions?: { kind: string; by: string; message: string | null; at: string }[];
}

interface MyAssignment {
  role: string;
  shop: { id: string; name: string } | null;
}

const COMPLAINT_VIEWS = ['actionable', 'support', 'rejected', 'appeal_ended', 'resolved'] as const;
type ComplaintView = (typeof COMPLAINT_VIEWS)[number];

/**
 * The shop manager's reward desk (owner decision 51, D6, D7, D10, D12): review cases (a return after
 * collection; a handover the customer never confirmed) and refusal complaints with their 24-hour first
 * response. The customer is never named. A decision whose answer was lost is sent again only as itself.
 * Every case and complaint is reachable page by page, and each complaint is in one operational view
 * (owner decision 52, P05-08): to answer, with support, rejected and open to escalation, rejected with
 * the escalation period ended (nothing to do), resolved.
 */
export function RewardsDesk() {
  const { text, errorText, call, locale } = useDashboard();
  const [shops, setShops] = useState<{ id: string; name: string }[] | null>(null);
  const [shopId, setShopId] = useState('');
  const [view, setView] = useState<'open' | 'resolved'>('open');
  const [complaintView, setComplaintView] = useState<ComplaintView>('actionable');
  const [selected, setSelected] = useState<Complaint | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, { outcome: string; reason: string }>>({});
  const [message, setMessage] = useState('');
  const [decision, setDecision] = useState({ reason: '' });
  const [operations] = useState(() => new Map<string, PendingOperation<Record<string, unknown>>>());
  const operationFor = (id: string) => {
    const kept = operations.get(id) ?? new PendingOperation<Record<string, unknown>>(newIdempotencyKey);
    operations.set(id, kept);
    return kept;
  };
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));

  useEffect(() => {
    call<{ assignments: MyAssignment[] }>('GET', '/v1/me/assignments').then(
      (own) => {
        const managed = own.assignments.flatMap((row) =>
          row.role === 'manager' && row.shop ? [row.shop] : [],
        );
        setShops(managed);
        setShopId((current) => current || (managed[0]?.id ?? ''));
      },
      (failure: unknown) => setError(errorText(failure)),
    );
  }, [call, errorText]);

  const page = (cursor: string | null) => (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
  const caseList = usePagedList<RewardCase>(`${shopId}:${view}`, async (cursor) => {
    if (!shopId) return { items: [], nextCursor: null };
    const answer = await call<{ cases: RewardCase[]; nextCursor: string | null }>(
      'GET',
      `/v1/shops/${shopId}/reward-cases?status=${view}&limit=20${page(cursor)}`,
    );
    return { items: answer.cases, nextCursor: answer.nextCursor };
  });
  const complaintList = usePagedList<Complaint>(`${shopId}:${complaintView}`, async (cursor) => {
    if (!shopId) return { items: [], nextCursor: null };
    const answer = await call<{ complaints: Complaint[]; nextCursor: string | null }>(
      'GET',
      `/v1/shops/${shopId}/complaints?view=${complaintView}&limit=20${page(cursor)}`,
    );
    return { items: answer.complaints, nextCursor: answer.nextCursor };
  });
  const cases = caseList.items;
  const complaints = complaintList.items;
  const load = async () => {
    await Promise.all([caseList.reload(), complaintList.reload()]);
  };

  /** One command; only an answer `accept` recognizes as its own ends it (owner decision 53, P05-16). */
  async function send(
    id: string,
    path: string,
    body: Record<string, unknown>,
    accept: (value: unknown) => boolean,
    after: () => Promise<void>,
  ) {
    const operation = operationFor(id);
    const prepared = operation.prepare({ path, body });
    setBusy(true);
    setError(null);
    try {
      checked(
        await call('POST', prepared.request.path as string, prepared.request.body, {
          'idempotency-key': prepared.key,
        }),
        accept,
      );
      operation.close();
      await after();
    } catch (failure) {
      const outcome = operationOutcome(failure);
      operation.failed(outcome);
      setError(outcome === 'unknown' ? text('returns.uncertain') : errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  const openComplaint = async (id: string) => {
    setError(null);
    try {
      setSelected(await call<Complaint>('GET', `/v1/shops/${shopId}/complaints/${id}`));
      setMessage('');
      setDecision({ reason: '' });
    } catch (failure) {
      setError(errorText(failure));
    }
  };

  return (
    <div className="stack">
      <h1>{text('cases.title')}</h1>
      {shops && shops.length > 1 && (
        <label className="field">
          <span>{text('outage.shop')}</span>
          <select value={shopId} onChange={(event) => setShopId(event.target.value)}>
            {shops.map((shop) => (
              <option key={shop.id} value={shop.id}>
                {shop.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {shops?.length === 0 && <p className="muted">{text('review.noShop')}</p>}
      <div className="tabs" role="tablist" aria-label={text('cases.title')}>
        {(['open', 'resolved'] as const).map((id) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}>
            {text(id === 'open' ? 'cases.open' : 'cases.resolved')}
          </button>
        ))}
      </div>
      <p className="small muted">{text('complaints.privacy')}</p>
      <ErrorNote error={error} />
      <section className="stack" aria-label={text(view === 'open' ? 'cases.open' : 'cases.resolved')}>
        <h2>{text(view === 'open' ? 'cases.open' : 'cases.resolved')}</h2>
        {cases?.length === 0 && <p className="muted">{text('cases.none')}</p>}
        {cases?.map((item) => {
          const draft = drafts[item.id] ?? {
            outcome: item.kind === 'unconfirmed_handover' ? 'manager_released' : 'kept_by_customer',
            reason: '',
          };
          const outcomes =
            item.kind === 'unconfirmed_handover'
              ? ['manager_released']
              : ['kept_by_customer', 'settled_at_till', 'other'];
          return (
            <article key={item.id} className="case-card stack">
              <p>
                <strong>{text(`cases.kind.${item.kind}`)}</strong> · {item.reward.programName}:{' '}
                {item.reward.description}
              </p>
              <p className="small muted">{when(item.openedAt)}</p>
              {item.purchase && (
                <p className="small">
                  {item.purchase.reference && <bdi dir="ltr">{item.purchase.reference}</bdi>} ·{' '}
                  {item.purchase.returnReason}
                </p>
              )}
              {item.note && <p className="small">{item.note}</p>}
              {item.kind === 'unconfirmed_handover' && (
                <p className="small muted">{text('cases.handoverNote')}</p>
              )}
              {item.status === 'resolved' ? (
                <p className="small">
                  {text('cases.outcome')}: {text(`cases.outcome.${item.outcome as 'other'}`)}
                  {item.resolutionReason ? ` · ${item.resolutionReason}` : ''}
                </p>
              ) : (
                <div className="stack">
                  <label className="field">
                    <span>{text('cases.outcome')}</span>
                    <select
                      value={draft.outcome}
                      onChange={(e) =>
                        setDrafts({ ...drafts, [item.id]: { ...draft, outcome: e.target.value } })
                      }
                    >
                      {outcomes.map((outcome) => (
                        <option key={outcome} value={outcome}>
                          {text(`cases.outcome.${outcome as 'other'}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>{text('cases.reason')}</span>
                    <input
                      type="text"
                      maxLength={500}
                      value={draft.reason}
                      onChange={(e) =>
                        setDrafts({ ...drafts, [item.id]: { ...draft, reason: e.target.value } })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={busy || !draft.reason.trim()}
                    onClick={() =>
                      void send(
                        `case:${item.id}`,
                        `/v1/shops/${shopId}/reward-cases/${item.id}/resolution`,
                        { outcome: draft.outcome, reason: draft.reason.trim() },
                        (value) => isCaseResolution(value, item.id),
                        load,
                      )
                    }
                  >
                    {text('cases.resolve')}
                  </button>
                </div>
              )}
            </article>
          );
        })}
        <PagedFooter list={caseList} locale={locale} />
      </section>
      <section className="stack">
        <h2>{text('complaints.title')}</h2>
        <div className="tabs" role="tablist" aria-label={text('complaints.title')}>
          {COMPLAINT_VIEWS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={complaintView === id}
              onClick={() => setComplaintView(id)}
            >
              {text(`complaints.view.${id}`)}
            </button>
          ))}
        </div>
        {complaints?.length === 0 && <p className="muted">{text('complaints.none')}</p>}
        {complaints?.map((complaint) => (
          <article key={complaint.id} className="case-card stack">
            <button type="button" className="link-button" onClick={() => void openComplaint(complaint.id)}>
              <bdi dir="ltr">{complaint.reference}</bdi> · {complaint.reward.programName}
            </button>
            <p className="small">
              {complaint.handledBy === 'support'
                ? complaint.escalation?.cause === 'first_response_missed'
                  ? text('complaints.overdue')
                  : text('complaints.withSupport')
                : complaint.status === 'open'
                  ? text('complaints.due', { date: when(complaint.firstResponseDueAt) })
                  : complaint.appealEnded
                    ? text('complaints.appealEnded')
                    : text(`complaint.status.${complaint.status}`)}
            </p>
          </article>
        ))}
        <PagedFooter list={complaintList} locale={locale} />
        {selected && (
          <article className="card stack" aria-live="polite">
            <h3>
              <bdi dir="ltr">{selected.reference}</bdi> · {selected.reward.programName}:{' '}
              {selected.reward.description}
            </h3>
            <p>{selected.description}</p>
            {selected.actions?.map((action, index) => (
              <p key={`${action.at}-${index}`} className="small">
                <strong>{text(`complaint.action.${action.kind as 'filed'}`)}</strong> · {when(action.at)}
                {action.message ? ` · ${action.message}` : ''}
              </p>
            ))}
            {selected.status === 'open' && selected.handledBy === 'retailer' && (
              <div className="stack">
                <label className="field">
                  <span>{text('complaints.response')}</span>
                  <textarea maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} />
                </label>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy || !message.trim()}
                  onClick={() =>
                    void send(
                      `respond:${selected.id}`,
                      `/v1/shops/${shopId}/complaints/${selected.id}/responses`,
                      { message: message.trim() },
                      (value) =>
                        isComplaintAnswer(value, { audience: 'manager', complaintId: selected.id, shopId }),
                      async () => {
                        await openComplaint(selected.id);
                        await load();
                      },
                    )
                  }
                >
                  {text('complaints.respond')}
                </button>
                <label className="field">
                  <span>{text('complaints.decisionReason')}</span>
                  <input
                    type="text"
                    maxLength={500}
                    value={decision.reason}
                    onChange={(e) => setDecision({ reason: e.target.value })}
                  />
                </label>
                <div className="row">
                  {(['upheld', 'rejected'] as const).map((outcome) => (
                    <button
                      key={outcome}
                      type="button"
                      className={outcome === 'upheld' ? 'button button-primary' : 'button button-secondary'}
                      disabled={busy || !decision.reason.trim()}
                      onClick={() =>
                        void send(
                          // One decision per complaint: while one's outcome is unknown, only it is resent.
                          `decide:${selected.id}`,
                          `/v1/shops/${shopId}/complaints/${selected.id}/decision`,
                          { outcome, reason: decision.reason.trim() },
                          (value) =>
                            isComplaintAnswer(value, {
                              audience: 'manager',
                              complaintId: selected.id,
                              shopId,
                            }),
                          async () => {
                            await openComplaint(selected.id);
                            await load();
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
      </section>
    </div>
  );
}
