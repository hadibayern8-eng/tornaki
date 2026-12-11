'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDate, money } from '../ui/summaries';
import { useDashboard } from './context';
import { ErrorNote, useAction } from './shell';

/**
 * Finance tab of the platform console (docs/product/billing.md, dual control). Every money
 * movement needs a named proposer and a different approver; the API enforces both and rechecks
 * roles inside the transaction. Split from admin.tsx in the phase 02 review (finding 6).
 */
interface FinanceData {
  cases: {
    id: string;
    reason: string;
    status: string;
    retailer_name: string | null;
    invoice_reference: string | null;
    amount_minor: number | null;
    currency: string | null;
    provider_reference: string | null;
    attempt_id: string | null;
    opened_at: string | null;
    due_at: string | null;
    proposed_resolution: string | null;
    evidence_reference: string | null;
    lookups: { at: string | null; outcome: string }[];
  }[];
  refunds: {
    id: string;
    reason: string;
    amount_minor: number;
    currency: string;
    status: string;
    root_kind: string | null;
    proposed_by: string | null;
    retailer_name: string | null;
  }[];
  bankTransfers: {
    id: string;
    amount_minor: number;
    currency: string;
    bank_reference: string;
    invoice_reference: string;
  }[];
  compensations: {
    id: string;
    status: string;
    suggested_amount_minor: number;
    amount_minor: number | null;
    currency: string;
    retailer_name: string | null;
    unavailable_from: string | null;
    unavailable_until: string | null;
  }[];
}

export function Finance({ capabilities }: { capabilities: string[] }) {
  const { text, call, locale } = useDashboard();
  const [data, setData] = useState<FinanceData | null>(null);
  const [proposal, setProposal] = useState<
    Record<string, { resolution: string; evidence: string; capturedAt: string }>
  >({});
  const [transfer, setTransfer] = useState({
    invoiceReference: '',
    amountMinor: '',
    bankReference: '',
    valueDate: '',
  });
  const action = useAction();
  const can = (cap: string) => capabilities.includes(cap);
  const load = useCallback(
    async () => setData(await call<FinanceData>('GET', '/v1/platform/finance')),
    [call],
  );
  useEffect(() => {
    void action.run(load);
  }, [load]);
  const post = (path: string, body: unknown) =>
    action.run(async () => {
      await call('POST', `/v1/platform/finance/${path}`, body);
      await load();
    });
  if (!data) return <ErrorNote error={action.error} />;
  const approveButtons = (path: string) => (
    <div className="row">
      <button
        type="button"
        className="button button-primary button-small"
        onClick={() => void post(path, { approve: true })}
      >
        {text('admin.approve')}
      </button>
      <button
        type="button"
        className="button button-secondary button-small"
        onClick={() => void post(path, { approve: false })}
      >
        {text('admin.decline')}
      </button>
    </div>
  );
  return (
    <div className="stack">
      <ErrorNote error={action.error} />
      <p className="small muted">{text('admin.dualControl')}</p>
      <h2>{text('admin.cases')}</h2>
      {data.cases.length === 0 && <p className="muted">{text('admin.empty')}</p>}
      {data.cases.map((row) => {
        const draft = proposal[row.id] ?? { resolution: 'settled', evidence: '', capturedAt: '' };
        return (
          <div key={row.id} className="card">
            <div className="row">
              <strong>{row.retailer_name ?? '—'}</strong>
              <span className="mono small" dir="ltr">
                {row.invoice_reference} · {row.provider_reference ?? '—'}
              </span>
              <span className="chip chip-warning">{row.status}</span>
            </div>
            <p className="small">
              {row.amount_minor !== null ? money(locale, row.amount_minor, row.currency ?? 'USD') : '—'} ·{' '}
              {formatDate(locale, row.opened_at)} → {formatDate(locale, row.due_at)}
            </p>
            <p className="small muted">
              {text('admin.lookups')}: {row.lookups.map((lookup) => lookup.outcome).join(', ') || '—'}
            </p>
            {row.status === 'open' && can('finance.resolution.propose') && row.attempt_id && (
              <div className="toolbar">
                <div className="field">
                  <label htmlFor={`res-${row.id}`}>{text('sub.status')}</label>
                  <select
                    id={`res-${row.id}`}
                    value={draft.resolution}
                    onChange={(event) =>
                      setProposal({ ...proposal, [row.id]: { ...draft, resolution: event.target.value } })
                    }
                  >
                    <option value="settled">{text('admin.settled')}</option>
                    <option value="not_settled">{text('admin.notSettled')}</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor={`ev-${row.id}`}>{text('admin.evidenceRef')}</label>
                  <input
                    id={`ev-${row.id}`}
                    type="text"
                    dir="ltr"
                    value={draft.evidence}
                    onChange={(event) =>
                      setProposal({ ...proposal, [row.id]: { ...draft, evidence: event.target.value } })
                    }
                  />
                </div>
                {draft.resolution === 'settled' && (
                  <div className="field">
                    <label htmlFor={`cap-${row.id}`}>{text('admin.capturedAt')}</label>
                    <input
                      id={`cap-${row.id}`}
                      type="datetime-local"
                      value={draft.capturedAt}
                      onChange={(event) =>
                        setProposal({ ...proposal, [row.id]: { ...draft, capturedAt: event.target.value } })
                      }
                    />
                  </div>
                )}
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() =>
                    void post(`cases/${row.id}/propose`, {
                      resolution: draft.resolution,
                      evidenceReference: draft.evidence,
                      capturedAt: draft.capturedAt ? new Date(draft.capturedAt).toISOString() : undefined,
                    })
                  }
                >
                  {text('admin.propose')}
                </button>
              </div>
            )}
            {row.status === 'resolution_proposed' && (
              <>
                <p className="small">
                  {row.proposed_resolution} · <span className="mono">{row.evidence_reference}</span>
                </p>
                {can('finance.resolution.approve') && approveButtons(`cases/${row.id}/approve`)}
              </>
            )}
          </div>
        );
      })}
      <h2>{text('admin.refunds')}</h2>
      {data.refunds
        .filter((row) => row.status === 'suggested' || row.status === 'pending_approval')
        .map((row) => (
          <div key={row.id} className="card row" style={{ justifyContent: 'space-between' }}>
            <span>
              {row.retailer_name} · {row.reason} · {text('admin.refund.basis')}: {row.root_kind ?? '—'} ·{' '}
              <span className="ltr">{money(locale, row.amount_minor, row.currency)}</span>
            </span>
            {/* Two people: a named proposer first, then a different approver (finding 4). */}
            {row.status === 'suggested' && (
              <span className="stack">
                <span className="small muted">{text('admin.refund.suggested')}</span>
                {can('finance.refund.propose') && (
                  <button
                    type="button"
                    className="button button-secondary button-small"
                    onClick={() => void post(`refunds/${row.id}/propose`, {})}
                  >
                    {text('admin.propose')}
                  </button>
                )}
              </span>
            )}
            {row.status === 'pending_approval' &&
              can('finance.refund.approve') &&
              approveButtons(`refunds/${row.id}/approve`)}
          </div>
        ))}
      <h2>{text('admin.transfers')}</h2>
      {data.bankTransfers.map((row) => (
        <div key={row.id} className="card row" style={{ justifyContent: 'space-between' }}>
          <span className="mono" dir="ltr">
            {row.invoice_reference} · {row.bank_reference} · {money(locale, row.amount_minor, row.currency)}
          </span>
          {can('finance.bank_transfer.approve') && approveButtons(`bank-transfers/${row.id}/approve`)}
        </div>
      ))}
      {can('finance.bank_transfer.propose') && (
        <div className="card toolbar">
          {(['invoiceReference', 'amountMinor', 'bankReference', 'valueDate'] as const).map((key) => (
            <div className="field" key={key}>
              <label htmlFor={`bt-${key}`}>{key === 'amountMinor' ? text('admin.amount') : key}</label>
              <input
                id={`bt-${key}`}
                type={key === 'valueDate' ? 'date' : 'text'}
                dir="ltr"
                value={transfer[key]}
                onChange={(event) => setTransfer({ ...transfer, [key]: event.target.value })}
              />
            </div>
          ))}
          <button
            type="button"
            className="button button-primary"
            onClick={() =>
              void post('bank-transfers', { ...transfer, amountMinor: Number(transfer.amountMinor) })
            }
          >
            {text('admin.propose')}
          </button>
        </div>
      )}
      <h2>{text('admin.compensations')}</h2>
      {data.compensations.map((row) => (
        <div key={row.id} className="card">
          <p>
            {row.retailer_name} · {formatDate(locale, row.unavailable_from)} →{' '}
            {formatDate(locale, row.unavailable_until)} ·{' '}
            <span className="ltr">
              {money(locale, row.amount_minor ?? row.suggested_amount_minor, row.currency)}
            </span>
          </p>
          {(row.status === 'suggested' || row.status === 'pending_rule_confirmation') &&
            can('finance.compensation.propose') && (
              <button
                type="button"
                className="button button-secondary button-small"
                onClick={() =>
                  // The amount is fixed by the R6 formula on the server.
                  void post(`compensations/${row.id}/propose`, { note: 'Proposed from the platform console' })
                }
              >
                {text('admin.propose')}
              </button>
            )}
          {row.status === 'proposed' &&
            can('finance.compensation.approve') &&
            approveButtons(`compensations/${row.id}/approve`)}
        </div>
      ))}
    </div>
  );
}
