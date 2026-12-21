'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { PendingOperation } from '../../lib/pending-operation';
import { newIdempotencyKey, useDashboard } from './context';
import { OutageClaim } from './outage-claim';
import {
  REVIEW_PAGE,
  REVIEW_VIEWS,
  type DecisionRequest,
  type ReviewClaim,
  type ReviewPage,
  type ReviewView,
} from './outage-model';
import { ErrorNote } from './shell';

interface MyAssignment {
  role: string;
  shop: { id: string; name: string } | null;
}

/**
 * The shop manager's outage receipt review: claims waiting for a decision first, with support and
 * decided claims apart, in pages the API orders (docs/decisions/0018). A manager of several shops
 * reviews one at a time. Answers for an earlier shop, view or page are dropped. A decision whose outcome
 * is unknown is kept here, so leaving its tab or page and coming back cannot start another one (P04-14).
 */
export function OutageReview() {
  const { text, errorText, call } = useDashboard();
  const [shops, setShops] = useState<{ id: string; name: string }[] | null>(null);
  const [shopId, setShopId] = useState('');
  const [view, setView] = useState<ReviewView>('pending');
  /** The cursors that led to the page on screen; empty on the first page. */
  const [trail, setTrail] = useState<string[]>([]);
  const [page, setPage] = useState<ReviewPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const request = useRef(0);
  const cursor = trail.at(-1);
  const [decisions] = useState(() => new Map<string, PendingOperation<DecisionRequest>>());
  const decisionFor = (claimId: string) => {
    const kept = decisions.get(claimId) ?? new PendingOperation<DecisionRequest>(newIdempotencyKey);
    decisions.set(claimId, kept);
    return kept;
  };

  useEffect(() => {
    call<{ assignments: MyAssignment[] }>('GET', '/v1/me/assignments').then(
      (own) => {
        const managed = own.assignments.flatMap((row) =>
          row.role === 'manager' && row.shop ? [row.shop] : [],
        );
        setShops(managed);
        setShopId((current) => current || (managed[0]?.id ?? ''));
        if (managed.length === 0) setLoading(false);
      },
      (failure: unknown) => {
        setError(errorText(failure));
        setLoading(false);
      },
    );
  }, [call, errorText]);

  const load = useCallback(async () => {
    if (!shopId) return;
    const mine = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const query = new URLSearchParams({ view, limit: String(REVIEW_PAGE), ...(cursor ? { cursor } : {}) });
      const answer = await call<ReviewPage>('GET', `/v1/shops/${shopId}/outage-claims?${query.toString()}`);
      if (mine !== request.current) return;
      // The list is the server's own word: a decided claim has nothing left to recover.
      for (const claim of answer.claims) if (claim.status !== 'pending') decisions.delete(claim.id);
      setPage(answer);
    } catch (failure) {
      if (mine !== request.current) return;
      setPage(null);
      setError(errorText(failure));
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [call, errorText, shopId, view, cursor, decisions]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Another shop, view or page: the old list leaves the screen at once. */
  const go = (change: () => void) => {
    setPage(null);
    setNotice(null);
    change();
  };

  const decided = (status: ReviewClaim['status']) => {
    setNotice(text(status === 'needs_support' ? 'review.referred' : 'review.decided'));
    // The last claim of a later page was decided: step back instead of showing an empty page.
    if (page?.claims.length === 1 && trail.length > 0) setTrail(trail.slice(0, -1));
    else void load();
  };
  /** Always the latest: a decision may be answered after the manager moved to another view. */
  const latest = useRef(decided);
  useEffect(() => {
    latest.current = decided;
  });

  return (
    <div className="stack">
      <h1>{text('review.title')}</h1>
      {shops && shops.length > 1 && (
        <label className="field">
          <span>{text('outage.shop')}</span>
          <select
            value={shopId}
            onChange={(event) => {
              const next = event.target.value;
              go(() => {
                setShopId(next);
                setTrail([]);
              });
            }}
          >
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
        <div className="tabs" role="tablist" aria-label={text('review.title')}>
          {REVIEW_VIEWS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === view}
              onClick={() =>
                go(() => {
                  setView(id);
                  setTrail([]);
                })
              }
            >
              {text(`review.view.${id}`)}
            </button>
          ))}
        </div>
      )}
      <ErrorNote error={error} />
      {error && shopId && (
        <button type="button" className="button button-secondary" onClick={() => void load()}>
          {text('common.retry')}
        </button>
      )}
      {notice && (
        <p className="alert alert-success" role="status">
          {notice}
        </p>
      )}
      {loading && <p className="muted">{text('common.loading')}</p>}
      {page?.claims.length === 0 && <p className="muted">{text(`review.empty.${view}`)}</p>}
      {page?.claims.map((claim) => (
        <OutageClaim
          key={`${claim.id}:${claim.version}`}
          claim={claim}
          shopId={shopId}
          operation={decisionFor(claim.id)}
          onDecided={(status) => latest.current(status)}
        />
      ))}
      {page && (trail.length > 0 || page.nextCursor) && (
        <nav className="row" aria-label={text('review.pages')}>
          <button
            type="button"
            className="button button-secondary"
            disabled={loading || trail.length === 0}
            onClick={() => go(() => setTrail(trail.slice(0, -1)))}
          >
            {text('review.previous')}
          </button>
          <span className="small muted">{text('review.page', { page: trail.length + 1 })}</span>
          <button
            type="button"
            className="button button-secondary"
            disabled={loading || !page.nextCursor}
            onClick={() => go(() => setTrail([...trail, page.nextCursor as string]))}
          >
            {text('review.next')}
          </button>
        </nav>
      )}
    </div>
  );
}
