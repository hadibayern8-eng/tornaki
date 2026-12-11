'use client';

import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@tornaki/i18n';
import { CaseStatusChip, formatDate, money } from '../ui/summaries';
import { API_BASE, useDashboard } from './context';
import { ErrorNote, useAction } from './shell';

type Tab = 'verification' | 'moderation' | 'finance';

interface QueueCase {
  id: string;
  subject: string;
  retailerName: string;
  brandName: string | null;
  shopName: string | null;
  submittedAt: string | null;
  overdue: boolean;
  assignedToMe: boolean;
  assigned: boolean;
}

interface CaseDetail {
  id: string;
  subject: string;
  status: string;
  assignedToMe: boolean;
  policy: { id: string; legalStatus: string } | null;
  retailer: {
    legalName: string;
    tradeName: string | null;
    countryCode: string | null;
    taxRegistered: boolean | null;
  };
  brand: { name: string; thirdPartyBrand: boolean } | null;
  shop: {
    name: string;
    address: string | null;
    city: string | null;
    floorUnit: string | null;
    pin: { latitude: number; longitude: number } | null;
  } | null;
  evidence: { id: string; requirementCode: string; contentType: string; byteSize: number }[];
  history: { action: string; reason: string | null; at: string | null }[];
}

/**
 * Restricted platform console (docs/decisions/0009). What each tab offers follows the user's
 * platform roles; the API enforces every capability and MFA. Evidence downloads only for the
 * assigned reviewer, and every download is audited by the API.
 */
export function Admin() {
  const { text, call } = useDashboard();
  const [access, setAccess] = useState<{ capabilities: string[]; mfaVerified: boolean } | null>(null);
  const [tab, setTab] = useState<Tab>('verification');
  useEffect(() => {
    void call<{ capabilities: string[]; mfaVerified: boolean }>('GET', '/v1/platform/me').then((value) => {
      setAccess(value);
      setTab(
        value.capabilities.includes('verification.queue.read')
          ? 'verification'
          : value.capabilities.includes('moderation.queue.read')
            ? 'moderation'
            : 'finance',
      );
    });
  }, [call]);
  if (!access) return <p className="muted">{text('common.loading')}</p>;
  if (access.capabilities.length === 0) return <p className="card">{text('admin.noAccess')}</p>;
  const tabs: { id: Tab; cap: string; label: MessageKey }[] = [
    { id: 'verification', cap: 'verification.queue.read', label: 'admin.verification' },
    { id: 'moderation', cap: 'moderation.queue.read', label: 'admin.moderation' },
    { id: 'finance', cap: 'finance.read', label: 'admin.finance' },
  ];
  return (
    <>
      <h1>{text('admin.title')}</h1>
      {!access.mfaVerified && <p className="alert alert-info">{text('admin.mfa')}</p>}
      <div className="tabs" role="tablist">
        {tabs
          .filter((item) => access.capabilities.includes(item.cap))
          .map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
            >
              {text(item.label)}
            </button>
          ))}
      </div>
      {tab === 'verification' && <Verification />}
      {tab === 'moderation' && <Moderation />}
      {tab === 'finance' && <Finance capabilities={access.capabilities} />}
    </>
  );
}

function Verification() {
  const { text, call, locale } = useDashboard();
  const [queue, setQueue] = useState<QueueCase[]>([]);
  const [selected, setSelected] = useState<CaseDetail | null>(null);
  const [reason, setReason] = useState('');
  const action = useAction();

  const load = useCallback(
    async () =>
      setQueue((await call<{ cases: QueueCase[] }>('GET', '/v1/platform/verification/cases')).cases),
    [call],
  );
  const open = (id: string) =>
    action.run(async () =>
      setSelected(await call<CaseDetail>('GET', `/v1/platform/verification/cases/${id}`)),
    );
  useEffect(() => {
    void action.run(load);
  }, [load]);

  const act = (path: string, body?: unknown) =>
    action.run(async () => {
      if (!selected) return;
      await call('POST', `/v1/platform/verification/cases/${selected.id}/${path}`, body);
      await load();
      if (path === 'decision') setSelected(null);
      else setSelected(await call<CaseDetail>('GET', `/v1/platform/verification/cases/${selected.id}`));
      setReason('');
    });

  const download = (evidenceId: string) =>
    action.run(async () => {
      if (!selected) return;
      const response = await fetch(
        `${API_BASE}/v1/platform/verification/cases/${selected.id}/evidence/${evidenceId}`,
        { credentials: 'include' },
      );
      if (!response.ok) throw (await response.json().catch(() => ({}))) as { code?: string };
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'evidence';
      anchor.click();
      URL.revokeObjectURL(url);
    });

  return (
    <div className="stack">
      <ErrorNote error={action.error} />
      {queue.length === 0 && <p className="muted">{text('admin.empty')}</p>}
      <div className="table-scroll">
        <table className="data">
          <tbody>
            {queue.map((row) => (
              <tr key={row.id} className={`queue-row${selected?.id === row.id ? ' selected' : ''}`}>
                <td>{row.retailerName}</td>
                <td>{text(`ver.${row.subject}` as MessageKey)}</td>
                <td>{row.shopName ?? row.brandName ?? '—'}</td>
                <td>
                  {formatDate(locale, row.submittedAt)}{' '}
                  {row.overdue && <span className="chip chip-error">{text('admin.overdue')}</span>}
                </td>
                <td>
                  {row.assignedToMe
                    ? text('admin.assigned')
                    : row.assigned
                      ? text('admin.assignedOther')
                      : ''}
                </td>
                <td>
                  <button
                    type="button"
                    className="button button-secondary button-small"
                    onClick={() => void open(row.id)}
                  >
                    {text('admin.open')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selected && (
        <section className="card" aria-labelledby="case-title">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 id="case-title" style={{ margin: 0 }}>
              {text(`ver.${selected.subject}` as MessageKey)} · {selected.retailer.legalName}
            </h2>
            <CaseStatusChip locale={locale} status={selected.status} />
          </div>
          {selected.policy && (
            <p className="small muted">{text('admin.legal', { policy: selected.policy.id })}</p>
          )}
          <dl className="facts">
            <dt>{text('register.country')}</dt>
            <dd>{selected.retailer.countryCode}</dd>
            {selected.brand && (
              <>
                <dt>{text('shops.brand')}</dt>
                <dd>
                  {selected.brand.name}{' '}
                  {selected.brand.thirdPartyBrand ? `· ${text('shops.thirdParty')}` : ''}
                </dd>
              </>
            )}
            {selected.shop && (
              <>
                <dt>{text('shops.address')}</dt>
                <dd>
                  {selected.shop.address}, {selected.shop.city}{' '}
                  {selected.shop.floorUnit ? `· ${selected.shop.floorUnit}` : ''}
                </dd>
                <dt>{text('shops.latitude')}</dt>
                <dd className="ltr">
                  {selected.shop.pin ? `${selected.shop.pin.latitude}, ${selected.shop.pin.longitude}` : '—'}
                </dd>
              </>
            )}
          </dl>
          {!selected.assignedToMe ? (
            <button
              type="button"
              className="button button-primary"
              style={{ marginBlockStart: 'var(--space-4)' }}
              onClick={() => void act('claim')}
            >
              {text('admin.claim')}
            </button>
          ) : (
            <>
              <h3>{text('admin.evidence')}</h3>
              {selected.evidence.map((item) => (
                <div key={item.id} className="requirement">
                  <span>{text(`req.${item.requirementCode}` as MessageKey)}</span>
                  <button
                    type="button"
                    className="button button-secondary button-small"
                    onClick={() => void download(item.id)}
                  >
                    {text('admin.view')}
                  </button>
                </div>
              ))}
              <div className="field" style={{ marginBlockStart: 'var(--space-4)' }}>
                <label htmlFor="reason">{text('admin.reason')}</label>
                <textarea id="reason" value={reason} onChange={(event) => setReason(event.target.value)} />
              </div>
              <div className="row">
                <button
                  type="button"
                  className="button button-primary"
                  disabled={action.busy}
                  onClick={() => void act('decision', { decision: 'approve' })}
                >
                  {text('admin.approve')}
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={action.busy}
                  onClick={() =>
                    void act('decision', { decision: 'request_info', reason: reason || undefined })
                  }
                >
                  {text('admin.requestInfo')}
                </button>
                <button
                  type="button"
                  className="button button-danger"
                  disabled={action.busy}
                  onClick={() => void act('decision', { decision: 'reject', reason: reason || undefined })}
                >
                  {text('admin.reject')}
                </button>
                <button type="button" className="link-button" onClick={() => void act('release')}>
                  {text('admin.release')}
                </button>
              </div>
            </>
          )}
          <h3>{text('admin.history')}</h3>
          <ul className="small">
            {selected.history.map((entry, index) => (
              <li key={index}>
                {formatDate(locale, entry.at)} · {entry.action}
                {entry.reason ? `: ${entry.reason}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Moderation() {
  const { text, call } = useDashboard();
  const [shops, setShops] = useState<
    { id: string; name: string; brandName: string; retailerName: string; city: string | null }[]
  >([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const action = useAction();
  const load = useCallback(
    async () => setShops((await call<{ shops: typeof shops }>('GET', '/v1/platform/moderation/shops')).shops),
    [call],
  );
  useEffect(() => {
    void action.run(load);
  }, [load]);
  const decide = (id: string, decision: 'approve' | 'reject') =>
    action.run(async () => {
      await call('POST', `/v1/platform/moderation/shops/${id}/decision`, {
        decision,
        reason: reasons[id] || undefined,
      });
      await load();
    });
  return (
    <div className="stack">
      <ErrorNote error={action.error} />
      {shops.length === 0 && <p className="muted">{text('admin.empty')}</p>}
      {shops.map((shop) => (
        <div key={shop.id} className="card">
          <strong>{shop.name}</strong>{' '}
          <span className="muted">
            · {shop.brandName} · {shop.retailerName}
          </span>
          <div className="field" style={{ marginBlockStart: 'var(--space-3)' }}>
            <label htmlFor={`mod-${shop.id}`}>{text('admin.reason')}</label>
            <input
              id={`mod-${shop.id}`}
              type="text"
              value={reasons[shop.id] ?? ''}
              onChange={(event) => setReasons({ ...reasons, [shop.id]: event.target.value })}
            />
          </div>
          <div className="row">
            <button
              type="button"
              className="button button-primary"
              onClick={() => void decide(shop.id, 'approve')}
            >
              {text('admin.approve')}
            </button>
            <button
              type="button"
              className="button button-danger"
              onClick={() => void decide(shop.id, 'reject')}
            >
              {text('admin.reject')}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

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

function Finance({ capabilities }: { capabilities: string[] }) {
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
        .filter((row) => row.status === 'pending_approval')
        .map((row) => (
          <div key={row.id} className="card row" style={{ justifyContent: 'space-between' }}>
            <span>
              {row.retailer_name} · {row.reason} ·{' '}
              <span className="ltr">{money(locale, row.amount_minor, row.currency)}</span>
            </span>
            {can('finance.refund.approve') && approveButtons(`refunds/${row.id}/approve`)}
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
          {row.status === 'pending_rule_confirmation' && can('finance.compensation.propose') && (
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={() =>
                void post(`compensations/${row.id}/propose`, {
                  amountMinor: row.suggested_amount_minor,
                  note: 'Proposed from the platform console',
                })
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
