'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  formatSpend,
  parseIntegerInput,
  parseMoneyInput,
  type SpendCurrency,
} from '@tornaki/domain/programs';
import { usePagedList } from '../../lib/paged-list';
import { isPurchaseChangeAnswer } from '@tornaki/domain/rewards';
import { PendingOperation, checked, operationOutcome } from '../../lib/pending-operation';
import { PagedFooter } from '../ui/paged-footer';
import { newIdempotencyKey, useDashboard } from './context';
import { ErrorNote } from './shell';

interface PurchaseSummary {
  kind: 'sale' | 'outage_claim';
  id: string;
  reference: string | null;
  receiptReference: string | null;
  businessDate: string;
  purchasedAt: string;
}

interface ProgramFigures {
  programId: string;
  name: string;
  mechanic: 'stamps' | 'visits' | 'points';
  currency: SpendCurrency | null;
  open: boolean;
  field: 'itemCount' | 'transactionSpendMinor' | 'spendMinor';
  original: number | null;
  corrected: number | null;
  returned: number;
  remaining: number | null;
  creditedQuantity: number;
}

interface Change {
  id: string;
  kind: 'return' | 'correction' | 'return_correction';
  reason: string;
  posReference: string | null;
  posBusinessDate: string | null;
  posDateBasis: 'pos_refund' | 'recording_date' | null;
  recordedAt: string;
  redemptionLinked: boolean;
  lines: {
    programId: string;
    name: string;
    quantityBefore: number;
    quantityAfter: number;
    outcome: 'recalculated' | 'unchanged' | 'program_ended';
    rewardEffect: 'none' | 'honored' | 'paused' | 'resumed' | 'review_opened';
  }[];
}

interface PurchaseDetail {
  purchase: PurchaseSummary & {
    posReferenceRequired: boolean;
    promotional: boolean;
    /** The shop's business date now: the refund date's default and latest value (decision 52, D5). */
    shopBusinessDate: string;
  };
  programs: ProgramFigures[];
  changes: Change[];
}

type Mode = { kind: 'return' } | { kind: 'correction' } | { kind: 'return_correction'; changeId: string };

/**
 * One return, correction or return correction as it was first sent (owner decision 54, P05-19): the
 * shop, the purchase, the command and its exact request. It is fixed when created and sent again as it
 * is; nothing on the screen rebuilds it.
 */
export interface ChangeRequest {
  shopId: string;
  purchase: { kind: 'sale' | 'outage_claim'; id: string };
  command: Mode['kind'];
  /** The return a return correction corrects. */
  corrects?: string;
  path: string;
  body: Record<string, unknown>;
}

const NO_QUERY = { reference: '', receipt: '', date: '', till: '' };

interface MyAssignment {
  role: string;
  shop: { id: string; name: string } | null;
}

/**
 * The shop manager's returns and corrections (owner decision 51, D1 to D6; docs/decisions/0021). Find a
 * purchase of this shop by its Tornaki reference or POS receipt, see what each program earned and what
 * remains, and record a return, a correction or a compensating correction of a return. Tornaki moves no
 * money; the customer is never named (D12). A command whose answer was lost is sent again only as itself.
 */
export function Returns() {
  const { text, errorText, call, locale } = useDashboard();
  const [shops, setShops] = useState<{ id: string; name: string }[] | null>(null);
  const [shopId, setShopId] = useState('');
  const [query, setQuery] = useState(NO_QUERY);
  const [found, setFound] = useState<PurchaseSummary[] | null>(null);
  const [detail, setDetail] = useState<PurchaseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<Mode>({ kind: 'return' });
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [posReference, setPosReference] = useState('');
  const [posTill, setPosTill] = useState('');
  const [posDate, setPosDate] = useState('');
  const [full, setFull] = useState(false);
  const [operation] = useState(() => new PendingOperation<ChangeRequest>(newIdempotencyKey));
  const [uncertain, setUncertain] = useState(false);
  /**
   * The request on its way or without a confirmed result (owner decision 54, P05-19). While it is set,
   * it is the only change this screen can send: the form shows it as it was sent and is locked, and
   * nothing that would act on another purchase, command or shop is available, so the earlier request
   * is never replaced, closed or recorded twice. Only a definite answer clears it.
   */
  const [held, setHeld] = useState<ChangeRequest | null>(null);
  /** Synchronous guard: one request at a time, whatever the order of clicks and renders. */
  const sending = useRef(false);
  const shown = useRef<PurchaseDetail | null>(null);
  shown.current = detail;
  /**
   * The latest read of this screen (owner decision 55, P05-22), as in `usePagedList`: a change of shop and
   * every new search or purchase read supersede what came before, so an answer that arrives after it was
   * superseded (another shop, A → B → A, a later read, or a screen already left) is dropped.
   */
  const latestRead = useRef(0);
  /** The shop the purchase on screen was read for: a request is only ever built for that shop. */
  const openedFor = useRef<string | null>(null);
  const locked = busy || held !== null;

  useEffect(
    () => () => {
      latestRead.current += 1;
    },
    [],
  );

  // The operation lives in this page only (as for every dashboard command): leaving the page while a
  // request has no confirmed result asks first, because a new page cannot know what it sent.
  useEffect(() => {
    if (!held) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [held]);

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

  const money = (minor: number, currency: SpendCurrency | null) =>
    currency ? formatSpend(minor, currency, locale) : String(minor);
  const figure = (program: ProgramFigures, value: number | null) =>
    value === null ? '—' : program.field === 'itemCount' ? String(value) : money(value, program.currency);

  /** Everything typed for one purchase, back to its starting values. */
  const clearForm = useCallback((refundDate: string) => {
    setAmounts({});
    setReason('');
    setPosReference('');
    setPosTill('');
    setPosDate(refundDate);
    setFull(false);
  }, []);

  /**
   * Another of the manager's shops (owner decision 55, P05-22). The screen starts again for it: the
   * earlier shop's purchase, results, search, form and messages go, its history is read afresh, and any
   * read still on its way for the earlier shop is dropped. Never while a change is on its way or without
   * a confirmed result (owner decision 54, P05-19): that change keeps its shop, purchase and request.
   */
  function changeShop(next: string) {
    if (operation.unresolved || sending.current || next === shopId) return;
    latestRead.current += 1;
    openedFor.current = null;
    setShopId(next);
    setQuery(NO_QUERY);
    setFound(null);
    setDetail(null);
    clearForm('');
    setMode({ kind: 'return' });
    setError(null);
    setNotice(null);
  }

  async function search(event: FormEvent) {
    event.preventDefault();
    if (operation.unresolved) return;
    const at = ++latestRead.current;
    setError(null);
    setDetail(null);
    openedFor.current = null;
    const params = query.reference.trim()
      ? new URLSearchParams({ reference: query.reference.trim() })
      : new URLSearchParams({
          receipt: query.receipt.trim(),
          date: query.date,
          ...(query.till.trim() ? { till: query.till.trim() } : {}),
        });
    try {
      const answer = await call<{ purchases: PurchaseSummary[] }>(
        'GET',
        `/v1/shops/${shopId}/purchases?${params.toString()}`,
      );
      if (at !== latestRead.current) return;
      setFound(answer.purchases);
    } catch (failure) {
      if (at !== latestRead.current) return;
      setFound(null);
      setError(errorText(failure));
    }
  }

  const open = useCallback(
    async (purchase: { kind: string; id: string }) => {
      // Another purchase waits until the change on its way or without a result is resolved (P05-19).
      if (operation.unresolved) return;
      const at = ++latestRead.current;
      setError(null);
      try {
        const fetched = await call<PurchaseDetail>(
          'GET',
          `/v1/shops/${shopId}/purchases/${purchase.kind}/${purchase.id}`,
        );
        // Read for a shop or a moment the screen has left (P05-22).
        if (at !== latestRead.current) return;
        // A change sent while this page was being read keeps the screen it was sent from.
        if (operation.unresolved) return;
        openedFor.current = shopId;
        setDetail(fetched);
        clearForm(fetched.purchase.shopBusinessDate);
        setMode({ kind: 'return' });
        setNotice(null);
      } catch (failure) {
        if (at !== latestRead.current) return;
        setError(errorText(failure));
      }
    },
    [call, errorText, shopId, operation, clearForm],
  );

  /** Parse what the manager typed for each program into the request's inputs, exact minor units. */
  function inputs() {
    if (!detail) return null;
    const programs: { programId: string; itemCount?: number; eligibleSpendMinor?: number }[] = [];
    let transactionSpendMinor: number | undefined;
    let currency: string | undefined;
    for (const program of detail.programs) {
      const raw = (amounts[program.programId] ?? '').trim();
      if (!raw) continue;
      // The approved parsers (coding: Monetary input, Integer input): exact, in the form's language.
      const result =
        program.field === 'itemCount'
          ? parseIntegerInput(raw, { min: 0, max: 1_000 })
          : parseMoneyInput(raw, program.currency ?? 'USD', locale);
      if (!result.ok) return null;
      const parsed = 'value' in result ? result.value : result.minor;
      if (program.field === 'itemCount') programs.push({ programId: program.programId, itemCount: parsed });
      else if (program.field === 'spendMinor') {
        programs.push({ programId: program.programId, eligibleSpendMinor: parsed });
        currency = program.currency ?? undefined;
      } else {
        transactionSpendMinor = parsed;
        currency = program.currency ?? undefined;
      }
    }
    return {
      ...(currency ? { currency } : {}),
      ...(transactionSpendMinor !== undefined ? { transactionSpendMinor } : {}),
      programs,
    };
  }

  /** The change the form describes now, for the purchase on screen: a new, deliberate request. */
  function fromForm(): ChangeRequest | null {
    // Only the purchase read for the shop now selected (P05-22): never one shop's ID with another's purchase.
    if (!detail || openedFor.current !== shopId) return null;
    const stated = inputs();
    if (!stated && !(mode.kind === 'return' && full)) {
      setError(text('error.amount_invalid'));
      return null;
    }
    const purchase = { kind: detail.purchase.kind, id: detail.purchase.id };
    const base = `/v1/shops/${shopId}/purchases/${purchase.kind}/${purchase.id}`;
    if (mode.kind === 'return')
      return {
        shopId,
        purchase,
        command: 'return',
        path: `${base}/returns`,
        body: {
          reason: reason.trim(),
          ...(posReference.trim() ? { posReference: posReference.trim(), posBusinessDate: posDate } : {}),
          ...(posTill.trim() ? { posTillId: posTill.trim() } : {}),
          ...(full ? { full: true } : { returned: stated }),
        },
      };
    if (mode.kind === 'correction')
      return {
        shopId,
        purchase,
        command: 'correction',
        path: `${base}/corrections`,
        body: { reason: reason.trim(), actual: stated },
      };
    return {
      shopId,
      purchase,
      command: 'return_correction',
      corrects: mode.changeId,
      path: `${base}/returns/${mode.changeId}/corrections`,
      body: { reason: reason.trim(), returned: stated },
    };
  }

  /**
   * Record, or Try again. While a request is on its way or has no confirmed result, that exact request is
   * the only one sent, under its key, whatever the form or the screen shows (owner decision 54, P05-19);
   * otherwise the form makes a new one, with a new key.
   */
  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (sending.current) return;
    const request = operation.unresolved ?? fromForm();
    if (!request) return;
    const prepared = operation.prepare(request);
    const sent = prepared.request;
    sending.current = true;
    setHeld(sent);
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      // Only this command's change, recorded on the purchase it was sent for, ends the operation, and only
      // a whole answer (owner decisions 53 and 54, P05-16 and P05-20).
      const answer = checked<{ purchase: PurchaseDetail }>(
        await call<unknown>('POST', sent.path, sent.body, { 'idempotency-key': prepared.key }),
        (value) =>
          isPurchaseChangeAnswer(value, {
            ...sent.purchase,
            command: sent.command,
            ...(sent.corrects ? { corrects: sent.corrects } : {}),
          }),
      );
      operation.close();
      setHeld(null);
      setUncertain(false);
      // The answer describes the purchase it was sent for; it is shown only over that purchase.
      const current = shown.current?.purchase;
      if (current && current.kind === sent.purchase.kind && current.id === sent.purchase.id) {
        setDetail(answer.purchase);
        setNotice(text('returns.recorded'));
        clearForm(answer.purchase.purchase.shopBusinessDate);
      }
    } catch (failure) {
      const outcome = operationOutcome(failure);
      operation.failed(outcome);
      // A retry stopped before being judged leaves an earlier unknown outcome unknown.
      setHeld(operation.unresolved);
      setUncertain(operation.unknown);
      setError(outcome === 'unknown' ? text('returns.uncertain') : errorText(failure));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const fieldLabel = (program: ProgramFigures) =>
    text(`${mode.kind === 'correction' ? 'returns.actual' : 'returns.field'}.${program.field}`, {
      currency: program.currency ?? '',
    });

  return (
    <div className="stack">
      <h1>{text('returns.title')}</h1>
      <p className="muted">{text('returns.intro')}</p>
      {shops && shops.length > 1 && (
        <label className="field">
          <span>{text('outage.shop')}</span>
          <select value={shopId} disabled={locked} onChange={(event) => changeShop(event.target.value)}>
            {shops.map((shop) => (
              <option key={shop.id} value={shop.id}>
                {shop.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {shops?.length === 0 && <p className="muted">{text('review.noShop')}</p>}
      {shopId && (
        <form className="card stack" onSubmit={(event) => void search(event)}>
          <h2>{text('returns.find')}</h2>
          <label className="field">
            <span>{text('returns.byReference')}</span>
            <input
              type="text"
              dir="ltr"
              value={query.reference}
              onChange={(e) => setQuery({ ...query, reference: e.target.value })}
            />
          </label>
          <div className="row">
            <label className="field">
              <span>{text('returns.byReceipt')}</span>
              <input
                type="text"
                dir="ltr"
                value={query.receipt}
                onChange={(e) => setQuery({ ...query, receipt: e.target.value })}
              />
            </label>
            <label className="field">
              <span>{text('returns.date')}</span>
              <input
                type="date"
                dir="ltr"
                value={query.date}
                onChange={(e) => setQuery({ ...query, date: e.target.value })}
              />
            </label>
            <label className="field">
              <span>{text('returns.till')}</span>
              <input
                type="text"
                dir="ltr"
                value={query.till}
                onChange={(e) => setQuery({ ...query, till: e.target.value })}
              />
            </label>
          </div>
          <button type="submit" className="button button-primary" disabled={locked}>
            {text('returns.search')}
          </button>
        </form>
      )}
      <ErrorNote error={error} />
      {uncertain && held && (
        <>
          <p className="alert alert-warning" role="status" data-testid="returns-held">
            {text('returns.held', { kind: text(`returns.heldKind.${held.command}`) })}
          </p>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={() => void submit()}
          >
            {text('common.retry')}
          </button>
        </>
      )}
      {notice && (
        <p className="alert alert-success" role="status">
          {notice}
        </p>
      )}
      {found?.length === 0 && <p className="muted">{text('returns.none')}</p>}
      {found && found.length > 0 && !detail && (
        <ul className="stack">
          {found.map((purchase) => (
            <li key={purchase.id}>
              <button type="button" className="button button-secondary" onClick={() => void open(purchase)}>
                {purchase.kind === 'sale'
                  ? text('returns.purchase', { reference: purchase.reference ?? '' })
                  : text('returns.outagePurchase', { reference: purchase.receiptReference ?? '' })}{' '}
                · <bdi dir="ltr">{purchase.businessDate}</bdi>
              </button>
            </li>
          ))}
        </ul>
      )}
      {detail && (
        <section className="card stack" aria-live="polite">
          <h2>
            {detail.purchase.kind === 'sale'
              ? text('returns.purchase', { reference: detail.purchase.reference ?? '' })
              : text('returns.outagePurchase', { reference: detail.purchase.receiptReference ?? '' })}
          </h2>
          {detail.purchase.promotional && <p className="alert alert-info">{text('returns.promotional')}</p>}
          {detail.programs.map((program) => (
            <div key={program.programId} className="stack">
              <h3>{program.name}</h3>
              <p className="small">
                {text('returns.figures', {
                  corrected: figure(program, program.corrected),
                  returned: figure(program, program.returned),
                  remaining: figure(program, program.remaining),
                  credited: program.creditedQuantity,
                })}
              </p>
              {!program.open && <p className="alert alert-warning">{text('returns.ended')}</p>}
            </div>
          ))}
          <div className="tabs" role="tablist" aria-label={text('returns.title')}>
            {(['return', 'correction'] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                role="tab"
                aria-selected={mode.kind === kind}
                disabled={locked}
                onClick={() => {
                  // A request without a confirmed result keeps its command; the same tab changes nothing.
                  if (operation.unresolved || mode.kind === kind) return;
                  setMode({ kind });
                }}
              >
                {text(kind === 'return' ? 'returns.record' : 'returns.correct')}
              </button>
            ))}
          </div>
          <form className="stack" onSubmit={(event) => void submit(event)}>
            {mode.kind === 'return_correction' && <p className="muted">{text('returns.correctReturn')}</p>}
            {mode.kind === 'return' && (
              <label className="row">
                <input
                  type="checkbox"
                  checked={full}
                  disabled={locked}
                  onChange={(e) => setFull(e.target.checked)}
                />
                <span>{text('returns.full')}</span>
              </label>
            )}
            {!(mode.kind === 'return' && full) &&
              detail.programs.map((program) => (
                <label key={program.programId} className="field">
                  <span>
                    {program.name}: {fieldLabel(program)}
                  </span>
                  <input
                    type="text"
                    dir="ltr"
                    inputMode="decimal"
                    disabled={locked}
                    value={amounts[program.programId] ?? ''}
                    onChange={(e) => setAmounts({ ...amounts, [program.programId]: e.target.value })}
                  />
                </label>
              ))}
            <label className="field">
              <span>{text('returns.reason')}</span>
              <input
                type="text"
                required
                maxLength={300}
                disabled={locked}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            {mode.kind === 'return' && (
              <>
                <label className="field">
                  <span>{text('returns.posReference')}</span>
                  <input
                    type="text"
                    dir="ltr"
                    required={detail.purchase.posReferenceRequired}
                    disabled={locked}
                    value={posReference}
                    onChange={(e) => setPosReference(e.target.value)}
                  />
                </label>
                {detail.purchase.posReferenceRequired && (
                  <p className="small muted">{text('returns.posRequired')}</p>
                )}
                <label className="field">
                  <span>{text('returns.posDate')}</span>
                  <input
                    type="date"
                    dir="ltr"
                    required={posReference.trim() !== ''}
                    min={detail.purchase.businessDate}
                    max={detail.purchase.shopBusinessDate}
                    disabled={locked}
                    value={posDate}
                    onChange={(e) => setPosDate(e.target.value)}
                  />
                </label>
                <p className="small muted">
                  {text('returns.posDateHint', {
                    today: detail.purchase.shopBusinessDate,
                    purchase: detail.purchase.businessDate,
                  })}
                </p>
                <label className="field">
                  <span>{text('returns.posTill')}</span>
                  <input
                    type="text"
                    dir="ltr"
                    disabled={locked}
                    value={posTill}
                    onChange={(e) => setPosTill(e.target.value)}
                  />
                </label>
              </>
            )}
            <button type="submit" className="button button-primary" disabled={locked || !reason.trim()}>
              {text(
                mode.kind === 'correction'
                  ? 'returns.correct'
                  : mode.kind === 'return'
                    ? 'returns.record'
                    : 'returns.correctReturn',
              )}
            </button>
          </form>
          {detail.changes.length > 0 && (
            <div className="stack">
              <h3>{text('returns.history')}</h3>
              {detail.changes.map((change) => (
                <article key={change.id} className="case-card stack">
                  <p>
                    <strong>{text(`returns.kind.${change.kind}`)}</strong> ·{' '}
                    <bdi dir="ltr">{change.recordedAt.slice(0, 16).replace('T', ' ')}</bdi>
                    {change.posReference && (
                      <>
                        {' '}
                        · <bdi dir="ltr">{change.posReference}</bdi>
                        {change.posBusinessDate && (
                          <>
                            {' '}
                            ·{' '}
                            {text(
                              change.posDateBasis === 'pos_refund'
                                ? 'returns.posDateShown'
                                : 'returns.posDateRecorded',
                              { date: change.posBusinessDate },
                            )}
                          </>
                        )}
                      </>
                    )}
                  </p>
                  <p className="small">{change.reason}</p>
                  {change.lines.map((line) => (
                    <p key={line.programId} className="small">
                      {text(`returns.outcome.${line.outcome}`, {
                        program: line.name,
                        before: line.quantityBefore,
                        after: line.quantityAfter,
                      })}
                      {line.rewardEffect !== 'none' && <> · {text(`returns.effect.${line.rewardEffect}`)}</>}
                    </p>
                  ))}
                  {change.kind === 'return' && (
                    <button
                      type="button"
                      className="button button-secondary button-small"
                      disabled={locked}
                      onClick={() => {
                        if (operation.unresolved) return;
                        setMode({ kind: 'return_correction', changeId: change.id });
                      }}
                    >
                      {text('returns.correctReturn')}
                    </button>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}
      {shopId && !detail && <ShopHistory shopId={shopId} onOpen={(purchase) => void open(purchase)} />}
    </div>
  );
}

interface HistoryItem {
  kind: 'purchase' | 'outage_purchase' | 'return' | 'correction' | 'return_correction' | 'reward_collected';
  id: string;
  at: string;
  reference: string | null;
  detail: string | null;
  changes: number | null;
  purchase: { kind: 'sale' | 'outage_claim'; id: string } | null;
}

/**
 * The shop's history for its manager (owner decision 51, D14; decision 52, P05-R02): final purchases,
 * approved outage purchases, returns and corrections, and rewards collected here, newest first, page by
 * page. Each purchase opens its returns screen. Customers are never named (D12); every page read is
 * audited by the API.
 */
function ShopHistory({
  shopId,
  onOpen,
}: {
  shopId: string;
  onOpen: (purchase: { kind: string; id: string }) => void;
}) {
  const { text, call, locale } = useDashboard();
  const list = usePagedList<HistoryItem & { key: string }>(shopId, async (cursor) => {
    const answer = await call<{ items: HistoryItem[]; nextCursor: string | null }>(
      'GET',
      `/v1/shops/${shopId}/history?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    // A row is unique by its kind and ID (a purchase and its change are different rows).
    return {
      items: answer.items.map((item) => ({
        ...item,
        key: `${item.kind}:${item.id}`,
        id: `${item.kind}:${item.id}`,
      })),
      nextCursor: answer.nextCursor,
    };
  });
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  const label = (item: HistoryItem) => {
    if (item.kind === 'purchase') return text('shopHistory.purchase', { reference: item.reference ?? '' });
    if (item.kind === 'outage_purchase')
      return text('shopHistory.outage_purchase', { reference: item.detail ?? '' });
    if (item.kind === 'reward_collected')
      return text('shopHistory.reward_collected', { reward: item.detail ?? '' });
    return text(`shopHistory.${item.kind}`);
  };
  return (
    <section className="card stack" aria-labelledby="shop-history">
      <h2 id="shop-history">{text('shopHistory.title')}</h2>
      <p className="small muted">{text('shopHistory.intro')}</p>
      {list.items?.length === 0 && <p className="muted">{text('shopHistory.empty')}</p>}
      {list.items?.map((item) => (
        <article key={item.key} className="case-card stack" data-testid="shop-history-item">
          <p>
            <strong>{label(item)}</strong> · <span className="small muted">{when(item.at)}</span>
          </p>
          {item.kind === 'purchase' && item.detail && (
            <p className="small">
              {text('shopHistory.receipt', { receipt: '' })}
              <bdi dir="ltr">{item.detail}</bdi>
            </p>
          )}
          {['return', 'correction', 'return_correction'].includes(item.kind) && (
            <p className="small">
              {item.reference && <bdi dir="ltr">{item.reference}</bdi>} {item.detail}
            </p>
          )}
          {item.changes !== null && item.changes > 0 && (
            <p className="small">{text('shopHistory.changes', { count: item.changes })}</p>
          )}
          {item.purchase && (
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={() => onOpen(item.purchase as { kind: string; id: string })}
            >
              {text('shopHistory.open')}
            </button>
          )}
        </article>
      ))}
      <PagedFooter list={list} locale={locale} />
    </section>
  );
}
