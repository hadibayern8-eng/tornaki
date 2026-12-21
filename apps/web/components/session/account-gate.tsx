'use client';

import type { ReactNode } from 'react';
import { t, type Locale } from '@tornaki/i18n';
import type { AccountView } from '../../lib/use-account';

/** Nobody could say who is signed in: says so, and asks again when the person wants it. */
export function AccountUnconfirmed({ locale, view }: { locale: Locale; view: AccountView }) {
  if (view.presence !== 'unconfirmed') return null;
  return (
    <>
      <p className="alert alert-warning" role="alert">
        {t(locale, 'account.unconfirmed')}
      </p>
      <button type="button" className="button button-primary" onClick={() => void view.confirm()}>
        {t(locale, 'common.retry')}
      </button>
    </>
  );
}

/**
 * Hides one account's private content, without discarding it, while a resumed page has not confirmed
 * that this account is still the one signed in (owner decisions 45 and 46, P04-13 and P04-18).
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
      <AccountUnconfirmed locale={locale} view={view} />
      <div hidden={view.presence !== 'confirmed'}>{children}</div>
    </>
  );
}
