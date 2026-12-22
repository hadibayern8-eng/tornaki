'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { direction, errorMessage, isolateLtr, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { BrandLogo } from '../ui/brand';
import type { SessionClient } from '../../lib/session-client';
import { PendingOperation, operationOutcome } from '../../lib/pending-operation';
import { useAccount, type Account } from '../../lib/use-account';
import { AccountGate, AccountUnconfirmed } from '../session/account-gate';
import { newWebKey } from '../../lib/claim-model';

const API = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000';

type Section = 'wallet' | 'history' | 'reports' | 'deletion';

/** Where sign-in returns to: a plain path (the sign-in page accepts no query in `next`). */
const home = (locale: Locale, section: Section) =>
  `/${locale}/account/${section === 'deletion' ? 'deletion/' : ''}`;

interface Reward {
  id: string;
  programName: string;
  description: string;
  state: 'available' | 'paused' | 'collected' | 'expired';
  deadline: string;
  timeZone: string;
  handoverPending: boolean;
  complaint: { id: string; status: string; reference: string } | null;
}

interface Wallet {
  programs: {
    id: string;
    name: string;
    brand: string;
    balance: number;
    threshold: number;
    status: string;
    completed: boolean;
    endsAt: string;
    timeZone: string;
  }[];
  rewards: Reward[];
}

interface Report {
  id: string;
  reference: string;
  status: string;
  outcome: string | null;
  handledBy: 'retailer' | 'support' | null;
  firstResponseDueAt: string;
  canEscalate: boolean;
  escalationAllowedUntil: string | null;
  reward: { programName: string };
  shop: { name: string };
  actions: { kind: string; message: string | null; at: string }[];
}

interface Deletion {
  request: { reference: string; receivedAt: string } | null;
  pending: { pendingRewards: number; openComplaints: number; pendingOutageClaims: number };
  recentlyAuthenticated: boolean;
}

/**
 * The customer's loyalty records on the web (owner decision 51, D14 and D15): wallet with short codes,
 * reports and their escalation, history, and the account deletion request. Everything belongs to the
 * signed-in account (the content is keyed by it and every call names it). It holds no money (I9).
 */
export function AccountPage({ locale, initial = 'wallet' }: { locale: Locale; initial?: Section }) {
  const view = useAccount(API);
  const { client, account } = view;
  const other: Locale = locale === 'ar' ? 'en' : 'ar';
  const [section, setSection] = useState<Section>(initial);
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('section');
    if (wanted === 'deletion' || wanted === 'history' || wanted === 'reports') setSection(wanted);
  }, []);
  return (
    <div className="signin" dir={direction(locale)}>
      <header className="signin-header">
        <BrandLogo lockup="compact" treatment="primary" alt={t(locale, 'brand.name')} />
        <a className="language" href={`/${other}/account/?section=${section}`} hrefLang={other} lang={other}>
          {other === 'ar' ? 'العربية' : 'English'}
        </a>
      </header>
      <main className="panel stack" aria-live="polite">
        {account === undefined || !client ? (
          view.presence === 'unconfirmed' ? (
            <AccountUnconfirmed locale={locale} view={view} />
          ) : (
            <p>{t(locale, 'wallet.loading')}</p>
          )
        ) : account === null ? (
          <>
            <h1>{t(locale, section === 'deletion' ? 'deletion.publicTitle' : 'wallet.title')}</h1>
            <p>{t(locale, section === 'deletion' ? 'deletion.publicBody' : 'collect.signIn')}</p>
            <a
              className="button button-primary"
              href={`/${locale}/sign-in/?next=${encodeURIComponent(home(locale, section))}`}
            >
              {t(locale, 'deletion.publicSignIn')}
            </a>
          </>
        ) : (
          <AccountGate locale={locale} view={view}>
            <Records
              key={account.id}
              locale={locale}
              client={client}
              account={account}
              section={section}
              onSection={setSection}
            />
          </AccountGate>
        )}
      </main>
    </div>
  );
}

function Records({
  locale,
  client,
  account,
  section,
  onSection,
}: {
  locale: Locale;
  client: SessionClient;
  account: Account;
  section: Section;
  onSection: (section: Section) => void;
}) {
  const text = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params),
    [locale],
  );
  const call = useCallback(
    <T,>(method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
      client.request<T>(method, path, body, headers, { account: account.id }),
    [client, account.id],
  );
  const ltr = (value: string) => (locale === 'ar' ? isolateLtr(value) : value);
  const when = (iso: string, timeZone?: string) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      ...(timeZone ? { timeZone } : {}),
    }).format(new Date(iso));
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [history, setHistory] = useState<{
    items: {
      kind: string;
      id: string;
      at: string;
      shop: string | null;
      program: string | null;
      reference: string | null;
    }[];
    nextCursor: string | null;
  } | null>(null);
  const [reports, setReports] = useState<Report[] | null>(null);
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const [codes, setCodes] = useState<Record<string, { code: string; expiresAt: string; skewMs: number }>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const operations = useRef(new Map<string, PendingOperation<Record<string, unknown>>>());

  const describe = useCallback(
    (failure: unknown) => errorMessage(locale, (failure as { code?: string })?.code),
    [locale],
  );

  const load = useCallback(async () => {
    setError(null);
    try {
      if (section === 'wallet') setWallet(await call<Wallet>('GET', '/v1/me/wallet'));
      if (section === 'history') setHistory(await call('GET', '/v1/me/history?limit=20'));
      if (section === 'reports')
        setReports((await call<{ complaints: Report[] }>('GET', '/v1/me/complaints')).complaints);
      if (section === 'deletion') setDeletion(await call<Deletion>('GET', '/v1/me/deletion-request'));
    } catch (failure) {
      setError(describe(failure));
    }
  }, [call, section, describe]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => tick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [load]);

  async function send(id: string, path: string, body: unknown, after: (value: unknown) => void) {
    const operation = operations.current.get(id) ?? new PendingOperation<Record<string, unknown>>(newWebKey);
    operations.current.set(id, operation);
    const prepared = operation.prepare({ path, body: body as Record<string, unknown> });
    setBusy(true);
    setError(null);
    try {
      const value = await call('POST', prepared.request.path as string, prepared.request.body, {
        'idempotency-key': prepared.key,
      });
      operation.close();
      after(value);
    } catch (failure) {
      const outcome = operationOutcome(failure);
      operation.failed(outcome);
      setError(outcome === 'unknown' ? text('collect.uncertain') : describe(failure));
    } finally {
      setBusy(false);
    }
  }

  const secondsOf = (code: { expiresAt: string; skewMs: number }) =>
    Math.max(0, Math.ceil((new Date(code.expiresAt).getTime() + code.skewMs - Date.now()) / 1000));

  return (
    <div className="stack">
      <div className="tabs" role="tablist" aria-label={text('wallet.title')}>
        {(['wallet', 'history', 'reports', 'deletion'] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={section === id}
            onClick={() => onSection(id)}
          >
            {text(
              id === 'wallet'
                ? 'customer.tab.wallet'
                : id === 'history'
                  ? 'customer.tab.history'
                  : id === 'reports'
                    ? 'complaint.list'
                    : 'deletion.title',
            )}
          </button>
        ))}
      </div>
      {error && (
        <>
          <p className="alert alert-error" role="alert">
            {error}
          </p>
          <button type="button" className="button button-secondary" onClick={() => void load()}>
            {text('common.retry')}
          </button>
        </>
      )}
      {section === 'wallet' && wallet && (
        <section className="stack">
          <h1>{text('wallet.title')}</h1>
          <p className="small muted">{text('wallet.note')}</p>
          {wallet.programs.length === 0 && <p>{text('wallet.empty')}</p>}
          {wallet.programs.map((program) => (
            <article key={program.id} className="case-card stack">
              <strong>
                {program.name} · {program.brand}
              </strong>
              <p>{text('wallet.progress', { balance: program.balance, threshold: program.threshold })}</p>
              <p className="small muted">
                {program.completed ? `${text('wallet.program.completed')} · ` : ''}
                {text(program.status === 'ended' ? 'wallet.program.ended' : 'wallet.program.active', {
                  date: when(program.endsAt, program.timeZone),
                })}
              </p>
            </article>
          ))}
          {(['available', 'paused', 'collected', 'expired'] as const).map((state) => {
            const rewards = wallet.rewards.filter((reward) => reward.state === state);
            if (rewards.length === 0) return null;
            return (
              <div key={state} className="stack">
                <h2>{text(`wallet.rewards.${state}`)}</h2>
                {rewards.map((reward) => {
                  const code = codes[reward.id];
                  return (
                    <article key={reward.id} className="case-card stack">
                      <strong>{reward.description}</strong>
                      <p className="small muted">{reward.programName}</p>
                      {state === 'available' && (
                        <p className="small">
                          {text('reward.state.available', { date: when(reward.deadline, reward.timeZone) })}
                        </p>
                      )}
                      {state === 'available' && code && secondsOf(code) > 0 && (
                        <>
                          <p
                            className="reward-code"
                            aria-label={text('reward.code.accessible', {
                              code: code.code.split('').join(' '),
                            })}
                          >
                            <bdi dir="ltr">{code.code}</bdi>
                          </p>
                          <p className="small">
                            {text('reward.code.validFor', {
                              time: ltr(
                                `${Math.floor(secondsOf(code) / 60)}:${String(secondsOf(code) % 60).padStart(2, '0')}`,
                              ),
                            })}
                          </p>
                          <p className="small">{text('reward.code.next')}</p>
                        </>
                      )}
                      {state === 'available' && !reward.handoverPending && (
                        <button
                          type="button"
                          className="button button-primary"
                          disabled={busy}
                          onClick={() =>
                            void send(
                              `code:${reward.id}:${Date.now()}`,
                              `/v1/me/rewards/${reward.id}/code`,
                              undefined,
                              (value) => {
                                const issued = value as {
                                  code: string;
                                  expiresAt: string;
                                  serverTime: string;
                                };
                                setCodes({
                                  ...codes,
                                  [reward.id]: {
                                    code: issued.code,
                                    expiresAt: issued.expiresAt,
                                    skewMs: Date.now() - new Date(issued.serverTime).getTime(),
                                  },
                                });
                              },
                            )
                          }
                        >
                          {text(code ? 'reward.code.refresh' : 'reward.code.show')}
                        </button>
                      )}
                      {reward.handoverPending && (
                        <div className="stack">
                          <p>{text('reward.handover.body')}</p>
                          <div className="row">
                            {(['received', 'not_received'] as const).map((answer) => (
                              <button
                                key={answer}
                                type="button"
                                className={
                                  answer === 'received' ? 'button button-primary' : 'button button-secondary'
                                }
                                disabled={busy}
                                onClick={() =>
                                  void send(
                                    `handover:${reward.id}:${answer}`,
                                    `/v1/me/rewards/${reward.id}/handover`,
                                    { answer },
                                    () => void load(),
                                  )
                                }
                              >
                                {text(
                                  answer === 'received'
                                    ? 'reward.handover.received'
                                    : 'reward.handover.notReceived',
                                )}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            );
          })}
        </section>
      )}
      {section === 'history' && history && (
        <section className="stack">
          <h1>{text('history.title')}</h1>
          {history.items.length === 0 && <p>{text('history.empty')}</p>}
          {history.items.map((item) => (
            <p key={`${item.kind}-${item.id}`}>
              {text(`history.${item.kind as 'purchase'}`, {
                shop: item.shop ?? '',
                program: item.program ?? '',
                reference: ltr(item.reference ?? ''),
              })}{' '}
              · <span className="small muted">{when(item.at)}</span>
            </p>
          ))}
          {history.nextCursor && (
            <button
              type="button"
              className="button button-secondary"
              onClick={async () => {
                const page = await call<typeof history>(
                  'GET',
                  `/v1/me/history?limit=20&cursor=${encodeURIComponent(history.nextCursor as string)}`,
                );
                setHistory({ items: [...history.items, ...page.items], nextCursor: page.nextCursor });
              }}
            >
              {text('history.more')}
            </button>
          )}
        </section>
      )}
      {section === 'reports' && reports && (
        <section className="stack">
          <h1>{text('complaint.list')}</h1>
          {reports.length === 0 && <p>{text('complaint.none')}</p>}
          {reports.map((report) => (
            <article key={report.id} className="case-card stack">
              <strong>
                {text('complaint.reference', { reference: ltr(report.reference) })} ·{' '}
                {report.reward.programName} · {report.shop.name}
              </strong>
              <p className="small">
                {report.outcome === 'collected'
                  ? text('complaint.outcome.collected')
                  : report.outcome === 'rejected_final'
                    ? text('complaint.outcome.rejected_final')
                    : text(`complaint.status.${report.status as 'open'}`)}
                {report.handledBy === 'retailer' &&
                  ` · ${text('complaint.handledBy.retailer', { date: when(report.firstResponseDueAt) })}`}
                {report.handledBy === 'support' && ` · ${text('complaint.handledBy.support')}`}
              </p>
              {report.actions.map((action, index) => (
                <p key={`${action.at}-${index}`} className="small">
                  {text(`complaint.action.${action.kind as 'filed'}`)} · {when(action.at)}
                  {action.message ? ` · ${action.message}` : ''}
                </p>
              ))}
              {report.canEscalate && (
                <>
                  {report.escalationAllowedUntil && (
                    <p className="small">
                      {text('complaint.escalateUntil', { date: when(report.escalationAllowedUntil) })}
                    </p>
                  )}
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={busy}
                    onClick={() =>
                      void send(
                        `escalate:${report.id}`,
                        `/v1/me/complaints/${report.id}/escalation`,
                        undefined,
                        () => void load(),
                      )
                    }
                  >
                    {text('complaint.escalate')}
                  </button>
                </>
              )}
            </article>
          ))}
        </section>
      )}
      {section === 'deletion' && deletion && (
        <section className="stack">
          <h1>{text('deletion.title')}</h1>
          <p>{text('deletion.intro')}</p>
          <p>{text('deletion.keeps')}</p>
          <p className="alert alert-info">
            {text('deletion.pending', {
              rewards: deletion.pending.pendingRewards,
              complaints: deletion.pending.openComplaints,
              claims: deletion.pending.pendingOutageClaims,
            })}
          </p>
          {deletion.request ? (
            <p className="alert alert-success" role="status">
              {text('deletion.received', {
                reference: ltr(deletion.request.reference),
                date: when(deletion.request.receivedAt),
              })}
            </p>
          ) : deletion.recentlyAuthenticated ? (
            <button
              type="button"
              className="button button-primary"
              disabled={busy}
              onClick={() =>
                void send('deletion', '/v1/me/deletion-request', { confirm: true, channel: 'web' }, (value) =>
                  setDeletion(value as Deletion),
                )
              }
            >
              {text('deletion.confirm')}
            </button>
          ) : (
            <>
              <p className="alert alert-warning">{text('deletion.reauth')}</p>
              <a
                className="button button-primary"
                href={`/${locale}/sign-in/?next=${encodeURIComponent(home(locale, 'deletion'))}`}
              >
                {text('deletion.publicSignIn')}
              </a>
            </>
          )}
        </section>
      )}
    </div>
  );
}
