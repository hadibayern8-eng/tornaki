'use client';

import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@tornaki/i18n';
import { saveFile } from '../../lib/save-file';
import { CaseStatusChip, formatDate } from '../ui/summaries';
import { useDashboard } from './context';
import { Finance } from './admin-finance';
import { AdminFlags } from './admin-flags';
import { ErrorNote, useAction } from './shell';

type Tab = 'verification' | 'moderation' | 'finance' | 'flags';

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

const TABS: { id: Tab; cap: string; label: MessageKey }[] = [
  { id: 'verification', cap: 'verification.queue.read', label: 'admin.verification' },
  { id: 'moderation', cap: 'moderation.queue.read', label: 'admin.moderation' },
  { id: 'finance', cap: 'finance.read', label: 'admin.finance' },
  // Feature flags (owner decisions 58 and 59): platform administrators only.
  { id: 'flags', cap: 'platform.flags.read', label: 'admin.flags' },
];

/**
 * Restricted platform console (docs/decisions/0009). What each tab offers follows the user's
 * platform roles; the API enforces every capability and MFA. Evidence downloads only for the
 * assigned reviewer, and every download is audited by the API.
 */
export function Admin() {
  const { text, call } = useDashboard();
  const [access, setAccess] = useState<{ capabilities: string[]; mfaVerified: boolean } | null>(null);
  const [tab, setTab] = useState<Tab>('verification');
  /** A flag change on its way or without a confirmed result keeps the Flags tab open (decision 60, P06-07). */
  const [flagHeld, setFlagHeld] = useState(false);
  useEffect(() => {
    void call<{ capabilities: string[]; mfaVerified: boolean }>('GET', '/v1/platform/me').then((value) => {
      setAccess(value);
      // The first tab the user's capabilities allow.
      const first = TABS.find((item) => value.capabilities.includes(item.cap));
      setTab(first?.id ?? 'finance');
    });
  }, [call]);
  if (!access) return <p className="muted">{text('common.loading')}</p>;
  if (access.capabilities.length === 0) return <p className="card">{text('admin.noAccess')}</p>;
  const tabs = TABS;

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
              disabled={flagHeld && item.id !== tab}
              onClick={() => {
                if (!flagHeld) setTab(item.id);
              }}
            >
              {text(item.label)}
            </button>
          ))}
      </div>
      {tab === 'verification' && <Verification />}
      {tab === 'moderation' && <Moderation />}
      {tab === 'finance' && <Finance capabilities={access.capabilities} />}
      {tab === 'flags' && access.capabilities.includes('platform.flags.read') && (
        <AdminFlags onHold={setFlagHeld} />
      )}
    </>
  );
}

function Verification() {
  const { text, call, download, locale } = useDashboard();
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

  /** Only to the reviewer on screen: the shared download asks again whose session it is (SEC-01). */
  const saveEvidence = (evidenceId: string) =>
    action.run(async () => {
      if (!selected) return;
      const path = `/v1/platform/verification/cases/${selected.id}/evidence/${evidenceId}`;
      saveFile(await download(path), 'evidence');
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
                    onClick={() => void saveEvidence(item.id)}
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
