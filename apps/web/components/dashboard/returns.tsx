'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  formatSpend,
  parseIntegerInput,
  parseMoneyInput,
  type SpendCurrency,
} from '@tornaki/domain/programs';
import { PendingOperation, operationOutcome } from '../../lib/pending-operation';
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
  purchase: PurchaseSummary & { posReferenceRequired: boolean; promotional: boolean };
  programs: ProgramFigures[];
  changes: Change[];
}

type Mode = { kind: 'return' } | { kind: 'correction' } | { kind: 'return_correction'; changeId: string };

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
  const [query, setQuery] = useState({ reference: '', receipt: '', date: '', till: '' });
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
  const [full, setFull] = useState(false);
  const [operation] = useState(() => new PendingOperation<Record<string, unknown>>(newIdempotencyKey));
  const [uncertain, setUncertain] = useState(false);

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

  async function search(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setDetail(null);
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
      setFound(answer.purchases);
    } catch (failure) {
      setFound(null);
      setError(errorText(failure));
    }
  }

  const open = useCallback(
    async (purchase: { kind: string; id: string }) => {
      setError(null);
      try {
        setDetail(
          await call<PurchaseDetail>('GET', `/v1/shops/${shopId}/purchases/${purchase.kind}/${purchase.id}`),
        );
        setAmounts({});
        setReason('');
        setPosReference('');
        setPosTill('');
        setFull(false);
        setMode({ kind: 'return' });
        operation.close();
        setUncertain(false);
      } catch (failure) {
        setError(errorText(failure));
      }
    },
    [call, errorText, shopId, operation],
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

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!detail || busy) return;
    const stated = inputs();
    if (!stated && !(mode.kind === 'return' && full)) {
      setError(text('error.amount_invalid'));
      return;
    }
    const base = `/v1/shops/${shopId}/purchases/${detail.purchase.kind}/${detail.purchase.id}`;
    const request: Record<string, unknown> =
      mode.kind === 'return'
        ? {
            path: `${base}/returns`,
            body: {
              reason: reason.trim(),
              ...(posReference.trim() ? { posReference: posReference.trim() } : {}),
              ...(posTill.trim() ? { posTillId: posTill.trim() } : {}),
              ...(full ? { full: true } : { returned: stated }),
            },
          }
        : mode.kind === 'correction'
          ? { path: `${base}/corrections`, body: { reason: reason.trim(), actual: stated } }
          : {
              path: `${base}/returns/${mode.changeId}/corrections`,
              body: { reason: reason.trim(), returned: stated },
            };
    const prepared = operation.prepare(request);
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const answer = await call<{ purchase: PurchaseDetail }>(
        'POST',
        prepared.request.path as string,
        prepared.request.body,
        { 'idempotency-key': prepared.key },
      );
      operation.close();
      setUncertain(false);
      setDetail(answer.purchase);
      setNotice(text('returns.recorded'));
      setAmounts({});
      setReason('');
      setPosReference('');
      setFull(false);
    } catch (failure) {
      const outcome = operationOutcome(failure);
      operation.failed(outcome);
      setUncertain(outcome === 'unknown');
      setError(outcome === 'unknown' ? text('returns.uncertain') : errorText(failure));
    } finally {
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
          <button type="submit" className="button button-primary">
            {text('returns.search')}
          </button>
        </form>
      )}
      <ErrorNote error={error} />
      {uncertain && (
        <button
          type="button"
          className="button button-secondary"
          onClick={(event) => void submit(event as unknown as FormEvent)}
        >
          {text('common.retry')}
        </button>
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
                onClick={() => {
                  setMode({ kind });
                  operation.close();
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
                <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />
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
                    value={posReference}
                    onChange={(e) => setPosReference(e.target.value)}
                  />
                </label>
                {detail.purchase.posReferenceRequired && (
                  <p className="small muted">{text('returns.posRequired')}</p>
                )}
                <label className="field">
                  <span>{text('returns.posTill')}</span>
                  <input type="text" dir="ltr" value={posTill} onChange={(e) => setPosTill(e.target.value)} />
                </label>
              </>
            )}
            <button type="submit" className="button button-primary" disabled={busy || !reason.trim()}>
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
                      onClick={() => {
                        setMode({ kind: 'return_correction', changeId: change.id });
                        operation.close();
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
    </div>
  );
}
