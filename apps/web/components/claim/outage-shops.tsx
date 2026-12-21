'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, t, type Locale, type MessageKey } from '@tornaki/i18n';
import type { ApiFailure } from '../../lib/session-client';

export interface OutageShop {
  id: string;
  name: string;
  brand: string;
}
interface ShopPage {
  shops: OutageShop[];
  nextCursor: string | null;
}

const PAGE = 20;
const TYPING_MS = 300;

/**
 * The shop of an outage claim, from the active shops in pages the API orders (docs/decisions/0020,
 * section 4). One page is held at a time. The chosen shop is kept by its parent and always shown, so
 * paging or filtering never changes it. The text only narrows this list.
 */
export function OutageShops({
  locale,
  chosen,
  onChoose,
  load,
  disabled,
}: {
  locale: Locale;
  chosen: OutageShop | null;
  onChoose: (shop: OutageShop) => void;
  load: (query: string) => Promise<ShopPage>;
  disabled: boolean;
}) {
  const text = (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params);
  const [typed, setTyped] = useState('');
  const [filter, setFilter] = useState('');
  /** The cursors that led to the page on screen; empty on the first page. */
  const [trail, setTrail] = useState<string[]>([]);
  const [page, setPage] = useState<ShopPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const cursor = trail.at(-1);

  const read = useCallback(async () => {
    const mine = ++request.current;
    setPage(null);
    setError(null);
    try {
      const query = new URLSearchParams({
        limit: String(PAGE),
        ...(filter ? { q: filter } : {}),
        ...(cursor ? { cursor } : {}),
      });
      const answer = await load(query.toString());
      if (mine === request.current) setPage(answer);
    } catch (failure) {
      if (mine !== request.current) return;
      const { code } = (failure ?? {}) as ApiFailure;
      // The shop the page started after is no longer listed: begin again.
      if (code === 'invalid_request' && cursor) setTrail([]);
      else setError(errorMessage(locale, code));
    }
  }, [load, locale, filter, cursor]);

  useEffect(() => {
    void read();
  }, [read]);

  const search = useCallback(
    (value: string) => {
      if (value.trim() === filter) return;
      setFilter(value.trim());
      setTrail([]);
    },
    [filter],
  );
  useEffect(() => {
    const timer = setTimeout(() => search(typed), TYPING_MS);
    return () => clearTimeout(timer);
  }, [typed, search]);

  const label = (shop: OutageShop) => `${shop.name} (${shop.brand})`;
  return (
    <fieldset className="field shop-choice" disabled={disabled}>
      <legend>{text('outage.shop')}</legend>
      <p role="status">
        {chosen ? text('outage.shop.chosen', { shop: label(chosen) }) : text('outage.shop.none')}
      </p>
      <input
        type="text"
        autoComplete="off"
        maxLength={60}
        aria-label={text('outage.shop.search')}
        placeholder={text('outage.shop.search')}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          // Enter searches; it must not send the claim.
          if (event.key !== 'Enter') return;
          event.preventDefault();
          search(typed);
        }}
      />
      {!page && !error && <p className="muted">{text('common.loading')}</p>}
      {error && (
        <>
          <p className="alert alert-error" role="alert">
            {error}
          </p>
          <button type="button" className="button button-secondary button-small" onClick={() => void read()}>
            {text('common.retry')}
          </button>
        </>
      )}
      {page?.shops.length === 0 && <p>{text('outage.shop.empty')}</p>}
      {page?.shops.map((shop) => (
        <label key={shop.id} className="checkbox">
          <input
            type="radio"
            name="outage-shop"
            checked={chosen?.id === shop.id}
            onChange={() => onChoose(shop)}
          />
          <span>
            <bdi>{shop.name}</bdi> <span className="muted small">{shop.brand}</span>
          </span>
        </label>
      ))}
      {(trail.length > 0 || page?.nextCursor) && (
        <nav className="row" aria-label={text('outage.shop.pages')}>
          <button
            type="button"
            className="button button-secondary button-small"
            disabled={trail.length === 0}
            onClick={() => setTrail(trail.slice(0, -1))}
          >
            {text('review.previous')}
          </button>
          <span className="small muted">{text('review.page', { page: trail.length + 1 })}</span>
          <button
            type="button"
            className="button button-secondary button-small"
            disabled={!page?.nextCursor}
            onClick={() => page?.nextCursor && setTrail([...trail, page.nextCursor])}
          >
            {text('review.next')}
          </button>
        </nav>
      )}
    </fieldset>
  );
}
