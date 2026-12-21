'use client';

import type { ReactNode } from 'react';
import { t, type Locale } from '@tornaki/i18n';
import type { AccountView } from '../../lib/use-account';

/**
 * Hides one account's private content, without discarding it, while a resumed page has not confirmed
 * that this account is still the one signed in (owner decision 45, P04-13).
 */
export function AccountGate({
  locale,
  view,
  children,
}: {
  locale: Locale;
  view: AccountView;
  children: ReactNode;
}) {
  return (
    <>
      {view.replaced && (
        <p className="alert alert-info" role="status">
          {t(locale, 'account.replaced')}
        </p>
      )}
      {view.presence === 'checking' && <p className="muted">{t(locale, 'common.loading')}</p>}
      {view.presence === 'unconfirmed' && (
        <>
          <p className="alert alert-warning" role="alert">
            {t(locale, 'account.unconfirmed')}
          </p>
          <button type="button" className="button button-primary" onClick={() => void view.confirm()}>
            {t(locale, 'common.retry')}
          </button>
        </>
      )}
      <div hidden={view.presence !== 'confirmed'}>
        <div className="stack">{children}</div>
      </div>
    </>
  );
}
