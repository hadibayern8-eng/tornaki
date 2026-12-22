'use client';

import { errorMessage, t, type Locale } from '@tornaki/i18n';
import type { PagedList } from '../../lib/paged-list';

/**
 * The end of a paged list (owner decision 52, P05-08): loading, a failed page with Try again, "Show more"
 * while pages remain, and a note once everything is shown. The empty state is the list's own.
 */
export function PagedFooter({ list, locale }: { list: PagedList<{ id: string }>; locale: Locale }) {
  if (list.error) {
    const code = (list.error as { code?: string })?.code;
    return (
      <div className="stack" role="alert">
        <p className="alert alert-error">
          {list.items === null
            ? errorMessage(locale, code)
            : `${t(locale, 'list.failed')} ${errorMessage(locale, code)}`}
        </p>
        <button
          type="button"
          className="button button-secondary"
          onClick={() => void (list.items === null ? list.reload() : list.more())}
        >
          {t(locale, 'common.retry')}
        </button>
      </div>
    );
  }
  if (list.loading)
    return (
      <p className="small muted" aria-live="polite">
        {t(locale, 'list.loading')}
      </p>
    );
  if (list.nextCursor)
    return (
      <button type="button" className="button button-secondary" onClick={() => void list.more()}>
        {t(locale, 'list.more')}
      </button>
    );
  if (list.items && list.items.length > 0) return <p className="small muted">{t(locale, 'list.end')}</p>;
  return null;
}
