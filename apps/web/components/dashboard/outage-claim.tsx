'use client';

import { useRef, useState } from 'react';
import type { MessageKey } from '@tornaki/i18n';
import { buildPurchaseInputs, transactionCurrencies } from '@tornaki/domain/checkout';
import { operationOutcome, type PendingOperation } from '../../lib/pending-operation';
import { API_BASE, useDashboard } from './context';
import {
  decidedStatus,
  optionIds,
  type DecisionRequest,
  type OnlineSale,
  type ReviewClaim,
  type ReviewOption,
  type ReviewPreview,
} from './outage-model';
import { Ltr } from '../ui/ltr';
import { RelatedPurchases } from './related-purchases';
import { ErrorNote } from './shell';

type Decision = DecisionRequest['decision'];
const DECISION_LABEL: Record<Decision, MessageKey> = {
  approve: 'review.approve',
  reject: 'review.reject',
  refer_to_support: 'review.refer',
};

/** The online purchases the manager reconciles with this receipt: references and states only. */
function OnlineSales({ sales, time }: { sales: OnlineSale[]; time: (iso: string) => string }) {
  const { text } = useDashboard();
  if (sales.length === 0) return null;
  return (
    <section className="stack" data-testid="online-sales">
      <h3>{text('review.online.title')}</h3>
      <ul className="stack">
        {sales.map((sale) => (
          <li key={sale.id}>
            <strong>
              <Ltr>{sale.reference}</Ltr>
            </strong>{' '}
            · {text(`sale.state.${sale.status}` as MessageKey)} ·{' '}
            <span className={`chip ${sale.resolution === 'unresolved' ? 'chip-warning' : 'chip-neutral'}`}>
              {text(`review.online.${sale.resolution}`)}
            </span>
            <br />
            <span className="muted small">
              {time(sale.purchasedAt)} · {text(`review.online.match.${sale.match}`)}
              {sale.receiptReference && (
                <>
                  {' '}
                  · <Ltr>{`${sale.receiptReference}${sale.tillId ? ` / ${sale.tillId}` : ''}`}</Ltr>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One outage receipt claim under review (business flow: Platform outage at the till; docs/decisions/
 * 0018). The manager reads the proof, enters what the POS record shows for the programs open at the
 * purchase time, checks what that earned, and records the customer's choice when there is one. The
 * API decides everything again; this only shows its answers. While a decision's outcome is unknown, only
 * that decision can be sent again, unchanged (`PendingOperation`; owner decision 45, P04-14).
 */
export function OutageClaim({
  claim,
  shopId,
  operation,
  onDecided,
}: {
  claim: ReviewClaim;
  shopId: string;
  /** This claim's decision, kept by the list while its outcome is unknown. */
  operation: PendingOperation<DecisionRequest>;
  onDecided: (status: ReviewClaim['status']) => void;
}) {
  const { text, errorText, call, locale } = useDashboard();
  const [preview, setPreview] = useState<ReviewPreview | null>(null);
  const [transaction, setTransaction] = useState<Record<string, string>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  const [choice, setChoice] = useState<ReviewOption | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Set at once, unlike state: Approve and Reject pressed together send one decision. */
  const running = useRef(false);
  const unresolved = claim.status === 'pending' ? operation.unresolved : null;
  /** The decision to recover: not while it is being sent for the first time from this card. */
  const recovering = unresolved && (operation.unknown || !busy) ? unresolved : null;
  const locked = busy || recovering !== null;
  const path = `/v1/shops/${shopId}/outage-claims/${claim.id}`;
  const programs = preview?.programs ?? [];
  const options = preview?.selection?.options ?? null;
  const time = (iso: string) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));

  async function run(work: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  /** A changed value makes the shown options stale: they are checked again before approving. */
  const edit = (change: () => void) => {
    change();
    setChoice(null);
    setPreview((current) => current && { ...current, selection: null });
  };

  const typedInputs = () => {
    const built = buildPurchaseInputs(programs, { transactionSpend: transaction, programs: values }, locale);
    if (built.ok) return built.inputs;
    setError(text(built.problems.form ? 'checkout.invalid.nothing' : 'error.selection_inputs_invalid'));
    return null;
  };

  const open = () => run(async () => setPreview(await call<ReviewPreview>('POST', `${path}/preview`, {})));

  const check = () =>
    run(async () => {
      const inputs = typedInputs();
      if (!inputs) return;
      const answer = await call<ReviewPreview>('POST', `${path}/preview`, { inputs });
      setPreview(answer);
      // One option needs no choice; with several, the customer's is recorded, none is preselected.
      setChoice(answer.selection?.options.length === 1 ? (answer.selection.options[0] ?? null) : null);
    });

  const decide = (decision: Decision) =>
    run(async () => {
      if (!reason.trim()) {
        setError(text('review.reasonNeeded'));
        return;
      }
      const inputs = decision === 'approve' ? typedInputs() : null;
      if (decision === 'approve' && (!inputs || !choice)) return;
      await send({
        expectedVersion: claim.version,
        decision,
        reason: reason.trim(),
        ...(inputs && choice ? { inputs, programIds: optionIds(choice) } : {}),
      });
    });

  /** Send this decision, or the unresolved one again. The server replays what it already recorded. */
  async function send(typed: DecisionRequest) {
    const { key, request } = operation.prepare(typed);
    try {
      const answer = await call('POST', `${path}/decision`, request, { 'idempotency-key': key });
      const status = decidedStatus(answer, claim.id);
      if (!status) throw {};
      operation.close();
      onDecided(status);
    } catch (failure) {
      const outcome = operationOutcome(failure);
      operation.failed(outcome);
      // Unknown says so by itself, with the only step left; otherwise the API's reason.
      if (outcome !== 'unknown') throw failure;
    }
  }

  const retry = () =>
    run(async () => {
      const decision = operation.unresolved;
      if (decision) await send(decision);
    });

  const download = () =>
    run(async () => {
      const response = await fetch(`${API_BASE}${path}/evidence`, { credentials: 'include' });
      if (!response.ok) throw await response.json().catch(() => ({}));
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'proof-of-purchase';
      anchor.click();
      URL.revokeObjectURL(url);
    });

  const field = (key: string, label: string, value: string, whole: boolean, set: (next: string) => void) => (
    <label key={key} className="field">
      <span>{label}</span>
      <input
        type="text"
        dir="ltr"
        inputMode={whole ? 'numeric' : 'decimal'}
        value={value}
        disabled={locked}
        onChange={(event) => edit(() => set(event.target.value))}
      />
    </label>
  );
  const optionText = (option: ReviewOption) =>
    text(option.kind === 'exclusive' ? 'claim.option.exclusive' : 'claim.option.sharing', {
      programs: option.programs.map((program) => `${program.name} (+${program.quantity})`).join(', '),
      program: option.programs.map((program) => `${program.name} (+${program.quantity})`).join(', '),
    });

  const contested = claim.blocker === 'receipt_ownership_contested';
  return (
    <article className="card stack" data-testid="outage-claim">
      <p>
        <strong>{text('review.customer', { name: claim.customer.displayName ?? '' })}</strong>{' '}
        <span className="chip chip-neutral">{text(`outage.status.${claim.status}`)}</span>
      </p>
      <p>
        {text('review.receiptLabel')} <Ltr>{claim.receiptReference}</Ltr> · {text('review.tillLabel')}{' '}
        {claim.tillId ? <Ltr>{claim.tillId}</Ltr> : text('review.noTill')}
      </p>
      <p className="muted small">{text('review.purchased', { time: time(claim.purchasedAt) })}</p>
      <p className="muted small">
        {text('review.competing', { count: claim.competingClaims })} ·{' '}
        {text('review.credited', { count: claim.receiptCredits.length })}
      </p>
      {claim.decisionReason && (
        <p className="muted small">{text('review.reasonGiven', { reason: claim.decisionReason })}</p>
      )}
      <OnlineSales sales={claim.onlineSales} time={time} />
      {claim.blocker && <p className="alert alert-warning">{text(`review.blocker.${claim.blocker}`)}</p>}
      {claim.evidenceStatus === 'clean' ? (
        <button
          type="button"
          className="button button-secondary button-small"
          disabled={busy}
          onClick={() => void download()}
        >
          {text('review.proof')}
        </button>
      ) : (
        <p className="muted small">
          {text(claim.evidenceStatus === 'rejected' ? 'review.proof.rejected' : 'review.proof.waiting')}
        </p>
      )}
      {claim.status === 'pending' && !preview && !recovering && (
        <button type="button" className="button button-primary" disabled={locked} onClick={() => void open()}>
          {text('review.open')}
        </button>
      )}
      {claim.status === 'pending' && preview && (
        <div className="stack">
          <RelatedPurchases path={path} time={time} />
          {preview.entitlement === 'unresolved' && (
            <p className="alert alert-warning">{text('review.entitlementUnresolved')}</p>
          )}
          {!claim.blocker && programs.length === 0 && (
            <p className="alert alert-info">{text('review.noPrograms')}</p>
          )}
          {!claim.blocker && programs.length > 0 && (
            <>
              <fieldset className="stack">
                <legend>{text('review.inputs')}</legend>
                <p className="muted small">{text('review.inputsHint')}</p>
                {transactionCurrencies(programs).map((currency) =>
                  field(
                    `transaction:${currency}`,
                    text('checkout.spend.label', { currency }),
                    transaction[currency] ?? '',
                    false,
                    (next) => setTransaction((current) => ({ ...current, [currency]: next })),
                  ),
                )}
                {programs.map(({ programId, name, input }) =>
                  input.kind === 'transaction_spend'
                    ? null
                    : field(
                        programId,
                        `${name} · ${
                          input.kind === 'item_quantity'
                            ? text('checkout.items.label', {
                                item: input.qualifyingItem ?? text('checkout.items.anyItem'),
                              })
                            : text('checkout.eligible.label', { currency: input.currency })
                        }`,
                        values[programId] ?? '',
                        input.kind === 'item_quantity',
                        (next) => setValues((current) => ({ ...current, [programId]: next })),
                      ),
                )}
              </fieldset>
              <button
                type="button"
                className={`button ${options ? 'button-secondary' : 'button-primary'}`}
                disabled={locked}
                onClick={() => void check()}
              >
                {text('review.check')}
              </button>
              {options && (
                <fieldset className="stack" data-testid="review-options">
                  <legend>{text(options.length > 1 ? 'review.choice' : 'review.earned')}</legend>
                  {options.length === 0 && <p>{text('error.nothing_to_credit')}</p>}
                  {options.length === 1 && options[0] && <p>{optionText(options[0])}</p>}
                  {options.length > 1 && (
                    <>
                      <p className="muted small">{text('review.choiceHint')}</p>
                      {options.map((option) => (
                        <label key={optionIds(option).join()} className="checkbox">
                          <input
                            type="radio"
                            name={`choice-${claim.id}`}
                            checked={choice === option}
                            disabled={locked}
                            onChange={() => setChoice(option)}
                          />
                          <span>{optionText(option)}</span>
                        </label>
                      ))}
                    </>
                  )}
                  {(preview.selection?.excluded.length ?? 0) > 0 && (
                    <p className="muted small">
                      {text('review.notCounted', {
                        programs: preview.selection?.excluded.map((program) => program.name).join(', ') ?? '',
                      })}
                    </p>
                  )}
                </fieldset>
              )}
            </>
          )}
          <label className="field">
            <span>{text('review.reason')}</span>
            <input
              type="text"
              value={reason}
              disabled={locked}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          {!recovering && (
            <>
              <ErrorNote error={error} />
              <div className="row">
                {!claim.blocker && (
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={locked || !choice}
                    onClick={() => void decide('approve')}
                  >
                    {text('review.approve')}
                  </button>
                )}
                <button
                  type="button"
                  className={`button ${contested ? 'button-primary' : 'button-secondary'}`}
                  disabled={locked}
                  onClick={() => void decide('refer_to_support')}
                >
                  {text('review.refer')}
                </button>
                {!contested && (
                  <button
                    type="button"
                    className="button button-danger"
                    disabled={locked}
                    onClick={() => void decide('reject')}
                  >
                    {text('review.reject')}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}
      {(!preview || recovering) && <ErrorNote error={error} />}
      {recovering && (
        <>
          {!busy && (
            <p className="alert alert-warning" role="alert">
              {text('review.unknown', { decision: text(DECISION_LABEL[recovering.decision]) })}
            </p>
          )}
          <button
            type="button"
            className="button button-primary"
            disabled={busy}
            onClick={() => void retry()}
          >
            {text('common.retry')}
          </button>
        </>
      )}
    </article>
  );
}
