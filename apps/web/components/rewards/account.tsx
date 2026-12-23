'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { direction, errorMessage, isolateLtr, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { BrandLogo } from '../ui/brand';
import { PagedFooter } from '../ui/paged-footer';
import type { SessionClient } from '../../lib/session-client';
import { usePagedList } from '../../lib/paged-list';
import {
  isComplaintAnswer,
  isDeletionAnswer,
  isHandoverAnswer,
  readIssuedCode,
} from '@tornaki/domain/rewards';
import { PendingOperation, checked, operationOutcome } from '../../lib/pending-operation';
import { useAccount, type Account } from '../../lib/use-account';
import { AccountGate, AccountUnconfirmed } from '../session/account-gate';
import { newWebKey } from '../../lib/claim-model';
import { Preferences } from './preferences';

const API = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000';

type Section = 'wallet' | 'history' | 'notices' | 'reports' | 'preferences' | 'deletion';
const SECTIONS: Section[] = ['wallet', 'history', 'notices', 'reports', 'preferences', 'deletion'];

/** Where sign-in returns to: a plain path (the sign-in page accepts no query in `next`). */
const home = (locale: Locale, section: Section) =>
  `/${locale}/account/${section === 'deletion' ? 'deletion/' : ''}`;

interface Reward {
  id: string;
  programId: string;
  programName: string;
  description: string;
  state: 'available' | 'paused' | 'collected' | 'expired';
  deadline: string;
  /** Set only when an individual deadline really extends the program's end (decision 52, P05-10). */
  extendedUntil: string | null;
  timeZone: string;
  handoverPending: boolean;
  /** The review the customer answers (decision 52, P05-07). */
  handover: { reviewId: string; reportedAt: string; shop: string | null } | null;
  complaint: { id: string; status: string; reference: string } | null;
}

interface Program {
  id: string;
  name: string;
  brand: string;
  balance: number;
  threshold: number;
  status: string;
  completed: boolean;
  endsAt: string;
  timeZone: string;
}

interface WalletPage {
  programs: Program[];
  rewards: Reward[];
  nextCursor: string | null;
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

interface Notice {
  id: string;
  kind: string;
  deliveredAt: string;
  program: string | null;
  complaintReference: string | null;
  /** A pickup notice: the reward's effective deadline now, in the program's zone (P05-10). */
  pickupUntil: string | null;
  timeZone: string | null;
}

interface HistoryItem {
  kind: string;
  id: string;
  at: string;
  shop: string | null;
  program: string | null;
  reference: string | null;
}

interface Deletion {
  request: { reference: string; receivedAt: string } | null;
  pending: { pendingRewards: number; openComplaints: number; pendingOutageClaims: number };
  recentlyAuthenticated: boolean;
}

/**
 * The customer's loyalty records on the web (owner decision 51, D14 and D15; decision 52): wallet with
 * short codes and handover answers, history, notices, reports and their escalation, and the account
 * deletion request. Everything belongs to the signed-in account (the content is keyed by it and every
 * call names it); every list is read page by page to its end. It holds no money (I9).
 */
export function AccountPage({ locale, initial = 'wallet' }: { locale: Locale; initial?: Section }) {
  const view = useAccount(API);
  const { client, account } = view;
  const other: Locale = locale === 'ar' ? 'en' : 'ar';
  const [section, setSection] = useState<Section>(initial);
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('section');
    if (wanted && (SECTIONS as string[]).includes(wanted)) setSection(wanted as Section);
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

const cursorParam = (cursor: string | null) => (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');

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
  const when = (iso: string, timeZone?: string | null) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      ...(timeZone ? { timeZone } : {}),
    }).format(new Date(iso));

  // Every list belongs to this account (the component is keyed by it) and is read page by page.
  const wallet = usePagedList<{ id: string; program: Program; reward: Reward | null }>(
    section === 'wallet' ? 'wallet' : 'idle',
    async (cursor) => {
      if (section !== 'wallet') return { items: [], nextCursor: null };
      const page = await call<WalletPage>('GET', `/v1/me/wallet?limit=20${cursorParam(cursor)}`);
      const byProgram = new Map(page.rewards.map((reward) => [reward.programId, reward]));
      return {
        items: page.programs.map((program) => ({
          id: program.id,
          program,
          reward: byProgram.get(program.id) ?? null,
        })),
        nextCursor: page.nextCursor,
      };
    },
  );
  const history = usePagedList<HistoryItem & { key: string }>(
    section === 'history' ? 'history' : 'idle',
    async (cursor) => {
      if (section !== 'history') return { items: [], nextCursor: null };
      const page = await call<{ items: HistoryItem[]; nextCursor: string | null }>(
        'GET',
        `/v1/me/history?limit=20${cursorParam(cursor)}`,
      );
      return {
        items: page.items.map((item) => ({
          ...item,
          key: `${item.kind}-${item.id}`,
          id: `${item.kind}-${item.id}`,
        })),
        nextCursor: page.nextCursor,
      };
    },
  );
  const notices = usePagedList<Notice>(section === 'notices' ? 'notices' : 'idle', async (cursor) => {
    if (section !== 'notices') return { items: [], nextCursor: null };
    const page = await call<{ notices: Notice[]; nextCursor: string | null }>(
      'GET',
      `/v1/me/notices?limit=20${cursorParam(cursor)}`,
    );
    return { items: page.notices, nextCursor: page.nextCursor };
  });
  const reports = usePagedList<Report>(section === 'reports' ? 'reports' : 'idle', async (cursor) => {
    if (section !== 'reports') return { items: [], nextCursor: null };
    const page = await call<{ complaints: Report[]; nextCursor: string | null }>(
      'GET',
      `/v1/me/complaints?limit=20${cursorParam(cursor)}`,
    );
    return { items: page.complaints, nextCursor: page.nextCursor };
  });
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  // Kept mounted once opened, so an unconfirmed preference change survives a switch of tab (page-bound).
  const [preferencesOpened, setPreferencesOpened] = useState(section === 'preferences');
  useEffect(() => {
    if (section === 'preferences') setPreferencesOpened(true);
  }, [section]);
  const [deletionError, setDeletionError] = useState<unknown>(null);
  const [codes, setCodes] = useState<
    Record<string, { code: string; expiresAt: string; skewMs: number } | { recovered: true }>
  >({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const operations = useRef(new Map<string, PendingOperation<Record<string, unknown>>>());
  /** The last command whose answer was lost: Try again resends exactly it, under its key. */
  const uncertain = useRef<(() => Promise<void>) | null>(null);

  const describe = useCallback(
    (failure: unknown) => errorMessage(locale, (failure as { code?: string })?.code),
    [locale],
  );

  const loadDeletion = useCallback(async () => {
    setDeletionError(null);
    try {
      setDeletion(await call<Deletion>('GET', '/v1/me/deletion-request'));
    } catch (failure) {
      setDeletionError(failure);
    }
  }, [call]);

  useEffect(() => {
    if (section === 'deletion') void loadDeletion();
    const timer = setInterval(() => tick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [section, loadDeletion]);

  const reload = () => {
    if (section === 'wallet') return wallet.reload();
    if (section === 'history') return history.reload();
    if (section === 'notices') return notices.reload();
    if (section === 'reports') return reports.reload();
    if (section === 'preferences') return;
    return loadDeletion();
  };

  /**
   * Send one command with its operation key. The key stays with the exact request while its outcome is
   * unknown, so Try again (or pressing the same button) sends that request again and nothing is
   * recorded twice; a definite answer ends the operation, and the next press is a new one. Only an answer
   * `accept` recognizes as this command's is definite (owner decision 53, P05-16).
   */
  async function send(
    id: string,
    path: string,
    body: unknown,
    accept: (value: unknown) => boolean,
    after: (value: unknown) => void,
  ) {
    const operation = operations.current.get(id) ?? new PendingOperation<Record<string, unknown>>(newWebKey);
    operations.current.set(id, operation);
    const prepared = operation.prepare({ path, body: body as Record<string, unknown> });
    setBusy(true);
    setError(null);
    uncertain.current = null;
    try {
      const value = checked(
        await call('POST', prepared.request.path as string, prepared.request.body, {
          'idempotency-key': prepared.key,
        }),
        accept,
      );
      operation.close();
      after(value);
    } catch (failure) {
      const outcome = operationOutcome(failure);
      operation.failed(outcome);
      if (outcome === 'unknown') uncertain.current = () => send(id, path, body, accept, after);
      setError(outcome === 'unknown' ? text('collect.uncertain') : describe(failure));
    } finally {
      setBusy(false);
    }
  }

  const retry = () => {
    const again = uncertain.current;
    if (again) return again();
    setError(null);
    return reload();
  };

  const secondsOf = (code: { expiresAt: string; skewMs: number }) =>
    Math.max(0, Math.ceil((new Date(code.expiresAt).getTime() + code.skewMs - Date.now()) / 1000));

  const issueCode = (reward: Reward) =>
    send(
      `code:${reward.id}`,
      `/v1/me/rewards/${reward.id}/code`,
      undefined,
      (value) => readIssuedCode(value) !== null,
      (value) => {
        const issued = readIssuedCode(value);
        if (!issued) return;
        setCodes((current) => ({
          ...current,
          // A retry of a request whose code was already issued cannot show it again (only its digest is
          // kept): the customer asks for a new code deliberately, which is a new operation.
          [reward.id]:
            issued.kind === 'recovered'
              ? { recovered: true }
              : {
                  code: issued.code,
                  expiresAt: issued.expiresAt,
                  skewMs: Date.now() - new Date(issued.serverTime).getTime(),
                },
        }));
      },
    );

  const walletItems = wallet.items ?? [];
  const rewards = walletItems.flatMap((item) => (item.reward ? [item.reward] : []));

  return (
    <div className="stack">
      <div className="tabs" role="tablist" aria-label={text('wallet.title')}>
        {SECTIONS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={section === id}
            onClick={() => {
              setError(null);
              uncertain.current = null;
              onSection(id);
            }}
          >
            {text(
              id === 'wallet'
                ? 'customer.tab.wallet'
                : id === 'history'
                  ? 'customer.tab.history'
                  : id === 'notices'
                    ? 'customer.tab.notices'
                    : id === 'reports'
                      ? 'complaint.list'
                      : id === 'preferences'
                        ? 'customer.tab.preferences'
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
          <button type="button" className="button button-secondary" onClick={() => void retry()}>
            {text('common.retry')}
          </button>
        </>
      )}
      {section === 'wallet' && (
        <section className="stack">
          <h1>{text('wallet.title')}</h1>
          <p className="small muted">{text('wallet.note')}</p>
          {wallet.items?.length === 0 && <p>{text('wallet.empty')}</p>}
          {walletItems.map(({ program }) => (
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
            const shown = rewards.filter((reward) => reward.state === state);
            if (shown.length === 0) return null;
            return (
              <div key={state} className="stack">
                <h2>{text(`wallet.rewards.${state}`)}</h2>
                {shown.map((reward) => {
                  const code = codes[reward.id];
                  return (
                    <article
                      key={reward.id}
                      className="case-card stack"
                      data-testid="wallet-reward"
                      data-reward-id={reward.id}
                    >
                      <strong>{reward.description}</strong>
                      <p className="small muted">{reward.programName}</p>
                      {state === 'available' && (
                        <p className="small">
                          {text('reward.state.available', { date: when(reward.deadline, reward.timeZone) })}
                        </p>
                      )}
                      {state === 'available' && reward.extendedUntil && (
                        <p className="small">
                          {text('reward.pickupExtended', {
                            date: when(reward.extendedUntil, reward.timeZone),
                          })}
                        </p>
                      )}
                      {state === 'available' && code && 'recovered' in code && (
                        <p className="alert alert-info">{text('reward.code.recovered')}</p>
                      )}
                      {state === 'available' && code && 'code' in code && secondsOf(code) > 0 && (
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
                      {state === 'available' && !reward.handover && (
                        <button
                          type="button"
                          className="button button-primary"
                          disabled={busy}
                          onClick={() => void issueCode(reward)}
                        >
                          {text(
                            !code
                              ? 'reward.code.show'
                              : 'recovered' in code
                                ? 'reward.code.new'
                                : 'reward.code.refresh',
                          )}
                        </button>
                      )}
                      {reward.handover && (
                        <div className="stack" data-testid="handover-review">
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
                                    // One operation per reward (owner decision 53, P05-15): while an answer's
                                    // outcome is unknown, either button resends that answer to its review.
                                    `handover:${reward.id}`,
                                    `/v1/me/rewards/${reward.id}/handover`,
                                    { reviewId: reward.handover?.reviewId, answer },
                                    (value) => {
                                      const sent = operations.current.get(
                                        `handover:${reward.id}`,
                                      )?.unresolved;
                                      const request = (sent?.body ?? {
                                        reviewId: reward.handover?.reviewId,
                                        answer,
                                      }) as { reviewId: string; answer: 'received' | 'not_received' };
                                      return isHandoverAnswer(value, { rewardId: reward.id, ...request });
                                    },
                                    () => void wallet.reload(),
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
          <PagedFooter list={wallet} locale={locale} />
        </section>
      )}
      {section === 'history' && (
        <section className="stack">
          <h1>{text('history.title')}</h1>
          {history.items?.length === 0 && <p>{text('history.empty')}</p>}
          {history.items?.map((item) => (
            <p key={item.key}>
              {text(`history.${item.kind as 'purchase'}`, {
                shop: item.shop ?? '',
                program: item.program ?? '',
                reference: ltr(item.reference ?? ''),
              })}{' '}
              · <span className="small muted">{when(item.at)}</span>
            </p>
          ))}
          <PagedFooter list={history} locale={locale} />
        </section>
      )}
      {section === 'notices' && (
        <section className="stack" aria-labelledby="notices-title">
          <h1 id="notices-title">{text('notices.title')}</h1>
          {notices.items?.length === 0 && <p>{text('notices.empty')}</p>}
          {notices.items?.map((notice) => (
            <article key={notice.id} className="case-card stack" data-testid="notice">
              <p>
                {text(`notice.${notice.kind as 'reward_ready'}`, {
                  date: notice.pickupUntil ? when(notice.pickupUntil, notice.timeZone) : '',
                })}
              </p>
              {(notice.program || notice.complaintReference) && (
                <p className="small">
                  {notice.program}
                  {notice.complaintReference && (
                    <>
                      {notice.program ? ' · ' : ''}
                      {text('complaint.reference', { reference: ltr(notice.complaintReference) })}
                    </>
                  )}
                </p>
              )}
              <p className="small muted">{when(notice.deliveredAt)}</p>
            </article>
          ))}
          <PagedFooter list={notices} locale={locale} />
        </section>
      )}
      {section === 'reports' && (
        <section className="stack">
          <h1>{text('complaint.list')}</h1>
          {reports.items?.length === 0 && <p>{text('complaint.none')}</p>}
          {reports.items?.map((report) => (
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
                        (value) => isComplaintAnswer(value, { audience: 'customer', complaintId: report.id }),
                        () => void reports.reload(),
                      )
                    }
                  >
                    {text('complaint.escalate')}
                  </button>
                </>
              )}
            </article>
          ))}
          <PagedFooter list={reports} locale={locale} />
        </section>
      )}
      {preferencesOpened && (
        <div hidden={section !== 'preferences'}>
          <Preferences locale={locale} call={call} />
        </div>
      )}
      {section === 'deletion' && deletionError !== null && !deletion && (
        <div className="stack" role="alert">
          <p className="alert alert-error">{describe(deletionError)}</p>
          <button type="button" className="button button-secondary" onClick={() => void loadDeletion()}>
            {text('common.retry')}
          </button>
        </div>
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
                void send(
                  'deletion',
                  '/v1/me/deletion-request',
                  { confirm: true, channel: 'web' },
                  isDeletionAnswer,
                  (value) => setDeletion(value as Deletion),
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
