import type { ReactNode } from 'react';
import { direction, t, type Locale } from '@tornaki/i18n';
import { BrandLogo } from '../ui/brand';

/**
 * Wrapper for public website pages (landing and legal placeholders). Its `public-site` class
 * applies the self-hosted public typography (docs/decisions/0012) without touching the dashboard.
 */
export function PublicSite({
  locale,
  path,
  children,
}: {
  locale: Locale;
  path?: string;
  children: ReactNode;
}) {
  return (
    <div className="public-site">
      <SiteHeader locale={locale} path={path} />
      {children}
      <SiteFooter locale={locale} />
    </div>
  );
}

/** Path for the same page in the other language. */
export function otherLocalePath(locale: Locale, path: string): { locale: Locale; href: string } {
  const other: Locale = locale === 'ar' ? 'en' : 'ar';
  return { locale: other, href: `/${other}${path}` };
}

export function SiteHeader({ locale, path = '/' }: { locale: Locale; path?: string }) {
  const text = (key: Parameters<typeof t>[1]) => t(locale, key);
  const other = otherLocalePath(locale, path);
  const links = [
    { href: `/${locale}/#how`, label: text('nav.how') },
    { href: `/${locale}/#plans`, label: text('nav.plans') },
    { href: `/${locale}/#customers`, label: text('nav.customers') },
    { href: `/${locale}/#faq`, label: text('nav.faq') },
  ];
  const language = (
    <a
      className="lang-link"
      href={other.href}
      hrefLang={other.locale}
      lang={other.locale}
      dir={direction(other.locale)}
    >
      {text('nav.language')}
    </a>
  );
  return (
    <header className="site-header">
      <a className="skip-link" href="#main">
        {text('nav.skip')}
      </a>
      <div className="container bar">
        <a className="brand-link" href={`/${locale}/`}>
          <BrandLogo lockup="horizontal" treatment="primary" alt={text('brand.home')} />
        </a>
        <nav className="site-nav" aria-label="Primary">
          <div className="links">
            {links.map((link) => (
              <a key={link.href} className="nav-link" href={link.href}>
                {link.label}
              </a>
            ))}
          </div>
          <div className="actions">
            {language}
            <a className="button button-secondary button-small" href={`/${locale}/sign-in/`}>
              {text('nav.signIn')}
            </a>
            <a className="button button-primary button-small" href={`/${locale}/register/`}>
              {text('nav.getStarted')}
            </a>
          </div>
        </nav>
        <details className="mobile-menu">
          <summary>{text('nav.menu')}</summary>
          <nav className="panel" aria-label="Primary">
            {links.map((link) => (
              <a key={link.href} className="nav-link" href={link.href}>
                {link.label}
              </a>
            ))}
            {language}
            <a className="button button-secondary" href={`/${locale}/sign-in/`}>
              {text('nav.signIn')}
            </a>
            <a className="button button-primary" href={`/${locale}/register/`}>
              {text('nav.getStarted')}
            </a>
          </nav>
        </details>
      </div>
    </header>
  );
}

export function SiteFooter({ locale }: { locale: Locale }) {
  const text = (key: Parameters<typeof t>[1]) => t(locale, key);
  const pages = [
    ['privacy', text('footer.privacy')],
    ['terms', text('footer.terms')],
    ['help', text('footer.help')],
    ['contact', text('footer.contact')],
    ['account-deletion', text('footer.deletion')],
  ] as const;
  return (
    <footer className="site-footer">
      <div className="container cols">
        <a className="brand-link" href={`/${locale}/`}>
          <BrandLogo lockup="horizontal" treatment="reverse" alt={text('brand.home')} />
        </a>
        <nav aria-label="Footer">
          <ul>
            {pages.map(([page, label]) => (
              <li key={page}>
                <a href={`/${locale}/legal/${page}/`}>{label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <p className="small" style={{ margin: 0 }} dir="ltr">
          {text('footer.rights')}
        </p>
      </div>
    </footer>
  );
}
