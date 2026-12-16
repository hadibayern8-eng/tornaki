'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MessageKey } from '@tornaki/i18n';
import { buildPurchaseInputs, type FormProgram } from '@tornaki/domain/checkout';
import { API_BASE, useDashboard } from './context';
import { ErrorNote } from './shell';

/**
 * The shop manager's outage receipt review (business flow: Platform outage at the till; checkout
 * rule 9; docs/decisions/0017). The manager checks the proof against the POS record, confirms the
 * eligible items or spend per program (read with the shared purchase form), and approves, rejects
 * or refers the claim to support. The API judges the purchase at its original time and credits the
 * receipt identity once; competing claims and earlier credits of the same receipt are shown.
 */
type Claim = {
  id: string;
  status: 'pending' | 'approved' | 'rejected' | 'needs_support';
  version: number;
  purchasedAt: string;
  receiptReference: string;
  tillId: string | null;
  evidenceStatus: string | null;
  customer: { displayName: string | null };
  competingClaims: number;
  receiptCredits: { source: string; tillId: string | null }[];
};
type Tile = FormProgram & { name: string };

export function OutageReview() {
  const { text, errorText, call, retailers, locale } = useDashboard();
  const shop = useMemo(
    () => retailers.find((entry) => entry.role === 'manager' && entry.shop)?.shop ?? null,
    [retailers],
  );
  const [claims, setClaims] = useState<Claim[]>([]);
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [values, setValues] = useState<Record<string, Record<string, string>>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const keys = useRef(new Map<string, string>());

  const load = useCallback(async () => {
    if (!shop) return;
    const [queue, programTiles] = await Promise.all([
      call<{ claims: Claim[] }>('GET', `/v1/shops/${shop.id}/outage-claims`),
      call<{ tiles: Tile[] & { programId: string; name: string; input: FormProgram['input'] }[] }>(
        'GET',
        `/v1/shops/${shop.id}/program-tiles`,
      ),
    ]);
    setClaims(queue.claims);
    setTiles(
      programTiles.tiles.map((tile) => ({ programId: tile.programId, name: tile.name, input: tile.input })),
    );
  }, [call, shop]);

  useEffect(() => {
    void load().catch((failure: unknown) => setError(errorText(failure)));
  }, [load, errorText]);

  async function decide(claim: Claim, decision: 'approve' | 'reject' | 'refer_to_support') {
    if (!shop) return;
    setError(null);
    setNotice(null);
    const reason = (reasons[claim.id] ?? '').trim();
    if (!reason) {
      setError(text('review.reason'));
      return;
    }
    let inputs;
    if (decision === 'approve') {
      const form = values[claim.id] ?? {};
      const transactionSpend = Object.fromEntries(
        Object.entries(form)
          .filter(([field]) => field.startsWith('transaction:'))
          .map(([field, value]) => [field.slice('transaction:'.length), value]),
      );
      const built = buildPurchaseInputs(tiles, { transactionSpend, programs: form }, locale);
      if (!built.ok) {
        setError(text('checkout.invalid.nothing'));
        return;
      }
      inputs = built.inputs;
    }
    const slot = `${claim.id}:${decision}`;
    const key = keys.current.get(slot) ?? `web-${crypto.randomUUID()}`;
    keys.current.set(slot, key);
    try {
      await call(
        'POST',
        `/v1/shops/${shop.id}/outage-claims/${claim.id}/decision`,
        { expectedVersion: claim.version, decision, reason, ...(inputs ? { inputs } : {}) },
        { 'idempotency-key': key },
      );
      keys.current.delete(slot);
      setNotice(text('review.decided'));
      await load();
    } catch (failure) {
      if ((failure as { code?: string }).code !== 'network') keys.current.delete(slot);
      setError(errorText(failure));
    }
  }

  async function download(claim: Claim) {
    if (!shop) return;
    const response = await fetch(`${API_BASE}/v1/shops/${shop.id}/outage-claims/${claim.id}/evidence`, {
      credentials: 'include',
    });
    if (!response.ok) {
      setError(errorText(await response.json().catch(() => ({}))));
      return;
    }
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'proof-of-purchase';
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const time = (iso: string) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));

  return (
    <div className="stack">
      <h1>{text('review.title')}</h1>
      <ErrorNote error={error} />
      {notice && <p className="alert alert-success">{notice}</p>}
      {claims.length === 0 && <p className="muted">{text('review.empty')}</p>}
      {claims.map((claim) => (
        <article key={claim.id} className="card stack" data-testid="outage-claim">
          <p>
            <strong>{text('review.customer', { name: claim.customer.displayName ?? '' })}</strong> ·{' '}
            <span className="chip chip-neutral">{text(`outage.status.${claim.status}` as MessageKey)}</span>
          </p>
          <p>
            {text('review.receipt', { receipt: '', till: '' }).replace(/[,،]\s*$/, '')}
            <bdi dir="ltr" className="ltr">
              {claim.receiptReference}
            </bdi>{' '}
            ·{' '}
            <bdi dir="ltr" className="ltr">
              {claim.tillId ?? text('review.noTill')}
            </bdi>
          </p>
          <p className="muted small">{text('review.purchased', { time: time(claim.purchasedAt) })}</p>
          <p className="muted small">
            {text('review.competing', { count: claim.competingClaims })} ·{' '}
            {text('review.credited', { count: claim.receiptCredits.length })}
          </p>
          {claim.evidenceStatus === 'clean' && (
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={() => void download(claim)}
            >
              {text('review.proof')}
            </button>
          )}
          {claim.status === 'pending' && (
            <div className="stack">
              <fieldset className="stack">
                <legend>{text('review.inputs')}</legend>
                {[
                  ...new Set(
                    tiles
                      .filter((tile) => tile.input.kind === 'transaction_spend')
                      .map((tile) => (tile.input as { currency: string }).currency),
                  ),
                ].map((currency) => (
                  <label key={currency} className="field">
                    <span>{text('checkout.spend.label', { currency })}</span>
                    <input
                      dir="ltr"
                      inputMode="decimal"
                      value={values[claim.id]?.[`transaction:${currency}`] ?? ''}
                      onChange={(event) =>
                        setValues((current) => ({
                          ...current,
                          [claim.id]: {
                            ...current[claim.id],
                            [`transaction:${currency}`]: event.target.value,
                          },
                        }))
                      }
                    />
                  </label>
                ))}
                {tiles
                  .filter((tile) => tile.input.kind !== 'transaction_spend')
                  .map((tile) => (
                    <label key={tile.programId} className="field">
                      <span>
                        {tile.name} ·{' '}
                        {tile.input.kind === 'item_quantity'
                          ? text('checkout.items.label', {
                              item: tile.input.qualifyingItem ?? text('checkout.items.anyItem'),
                            })
                          : text('checkout.eligible.label', { currency: tile.input.currency })}
                      </span>
                      <input
                        dir="ltr"
                        inputMode={tile.input.kind === 'item_quantity' ? 'numeric' : 'decimal'}
                        value={values[claim.id]?.[tile.programId] ?? ''}
                        onChange={(event) =>
                          setValues((current) => ({
                            ...current,
                            [claim.id]: { ...current[claim.id], [tile.programId]: event.target.value },
                          }))
                        }
                      />
                    </label>
                  ))}
              </fieldset>
              <label className="field">
                <span>{text('review.reason')}</span>
                <input
                  value={reasons[claim.id] ?? ''}
                  onChange={(event) =>
                    setReasons((current) => ({ ...current, [claim.id]: event.target.value }))
                  }
                />
              </label>
              <div className="row">
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => void decide(claim, 'approve')}
                >
                  {text('review.approve')}
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => void decide(claim, 'refer_to_support')}
                >
                  {text('review.refer')}
                </button>
                <button
                  type="button"
                  className="button button-danger"
                  onClick={() => void decide(claim, 'reject')}
                >
                  {text('review.reject')}
                </button>
              </div>
            </div>
          )}
        </article>
      ))}
    </div>
  );
}
