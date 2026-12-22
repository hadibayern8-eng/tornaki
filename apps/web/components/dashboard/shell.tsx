'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { direction, type Locale, type MessageKey } from '@tornaki/i18n';
import { AccountGate, AccountUnconfirmed } from '../session/account-gate';
import { BrandLogo } from '../ui/brand';
import { DashboardProvider, useDashboard } from './context';

export type Section =
  | 'overview'
  | 'shops'
  | 'programs'
  | 'subscription'
  | 'staff'
  | 'outage'
  | 'returns'
  | 'rewards'
  | 'admin'
  | 'support';

const NAV: { section: Section; path: string; key: MessageKey }[] = [
  { section: 'overview', path: 'dashboard/', key: 'dash.nav.overview' },
  { section: 'shops', path: 'dashboard/shops/', key: 'dash.nav.shops' },
  { section: 'programs', path: 'dashboard/programs/', key: 'dash.nav.programs' },
  { section: 'subscription', path: 'dashboard/subscription/', key: 'dash.nav.subscription' },
  { section: 'staff', path: 'dashboard/staff/', key: 'dash.nav.staff' },
  { section: 'outage', path: 'dashboard/outage/', key: 'dash.nav.outage' },
  { section: 'returns', path: 'dashboard/returns/', key: 'returns.nav' },
  { section: 'rewards', path: 'dashboard/rewards/', key: 'cases.nav' },
  { section: 'admin', path: 'admin/', key: 'dash.nav.admin' },
  { section: 'support', path: 'admin/support/', key: 'support.nav' },
];

function ShellFrame({ section, children }: { section: Section; children: ReactNode }) {
  const { locale, text, session, view, retailers, retailerId, selectRetailer, client } = useDashboard();
  /** The frame names the account's retailers and person: they wait for the same confirmation. */
  const shown = view.presence === 'confirmed';
  const [search, setSearch] = useState('');
  useEffect(() => setSearch(window.location.search), [retailerId]);
  // On narrow screens the navigation is a horizontal strip: keep the current section in view.
  const nav = useRef<HTMLElement | null>(null);
  useEffect(() => {
    nav.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [section]);
  const other: Locale = locale === 'ar' ? 'en' : 'ar';
  const here = NAV.find((item) => item.section === section)?.path ?? 'dashboard/';
  return (
    <div className="workspace">
      <a className="skip-link" href="#main">
        {text('nav.skip')}
      </a>
      <header className="workspace-top">
        <div className="container bar">
          <a className="brand-link" href={`/${locale}/`}>
            <BrandLogo lockup="compact" treatment="primary" alt={text('brand.home')} />
          </a>
          <div className="row">
            {shown && retailers.length > 1 && section !== 'admin' && section !== 'support' && (
              <label className="row small">
                <span className="muted">{text('dash.retailer')}</span>
                <select
                  value={retailerId ?? ''}
                  onChange={(event) => selectRetailer(event.target.value)}
                  style={{ minBlockSize: 40 }}
                >
                  {retailers.map((retailer) => (
                    <option key={retailer.id} value={retailer.id}>
                      {retailer.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {shown && view.account?.displayName && (
              <span className="small muted">{view.account.displayName}</span>
            )}
            <a
              className="lang-link"
              href={`/${other}/${here}${search}`}
              hrefLang={other}
              lang={other}
              dir={direction(other)}
            >
              {text('nav.language')}
            </a>
            {session === 'signed-in' && (
              <button
                type="button"
                className="button button-secondary button-small"
                onClick={() => void client?.signOut()}
              >
                {text('signIn.signOut')}
              </button>
            )}
          </div>
        </div>
      </header>
      <div className="container workspace-body">
        <nav ref={nav} className="side-nav" aria-label={text('dash.title')}>
          {NAV.map((item) => (
            <a
              key={item.section}
              href={`/${locale}/${item.path}${search}`}
              aria-current={item.section === section ? 'page' : undefined}
            >
              {text(item.key)}
            </a>
          ))}
        </nav>
        <main id="main">
          {session === 'loading' &&
            (view.presence === 'unconfirmed' ? (
              <AccountUnconfirmed locale={locale} view={view} />
            ) : (
              <p className="muted">{text('common.loading')}</p>
            ))}
          {session === 'signed-out' && (
            <div className="card">
              <p>{text('common.signInNeeded')}</p>
              <a
                className="button button-primary"
                href={`/${locale}/sign-in/?next=${encodeURIComponent(`/${locale}/${here}`)}`}
              >
                {text('nav.signIn')}
              </a>
            </div>
          )}
          {session === 'signed-in' && (
            <AccountGate locale={locale} view={view}>
              {children}
            </AccountGate>
          )}
        </main>
      </div>
    </div>
  );
}

/** The authenticated workspace frame shared by the retailer dashboard and the platform console. */
export function DashboardShell({
  locale,
  section,
  children,
}: {
  locale: Locale;
  section: Section;
  children: ReactNode;
}) {
  return (
    <DashboardProvider locale={locale}>
      <ShellFrame section={section}>{children}</ShellFrame>
    </DashboardProvider>
  );
}

/** Shows an action's failure next to it, in the page's language. */
export function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p className="alert alert-error" role="alert">
      {error}
    </p>
  );
}

/** Run an action with a busy flag and a localized error. */
export function useAction() {
  const { errorText } = useDashboard();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}
