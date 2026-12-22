import { isLocale, t, type MessageKey } from '@tornaki/i18n';
import { notFound } from 'next/navigation';
import { PublicSite } from '../../../../components/landing/site-chrome';

/**
 * Footer destinations required on the public site (business flow: privacy, help and an account
 * deletion route; docs/ux/screens.md). The legal texts are not written yet and must come from
 * legal review, so each page says so instead of inventing terms or contact details.
 */
const PAGES = ['privacy', 'terms', 'help', 'contact', 'account-deletion'] as const;
type Page = (typeof PAGES)[number];

export function generateStaticParams() {
  return PAGES.map((page) => ({ page }));
}
export const dynamicParams = false;

const BODY: Record<Page, MessageKey> = {
  privacy: 'legal.pending',
  terms: 'legal.pending',
  help: 'legal.help.text',
  contact: 'legal.contact.text',
  'account-deletion': 'legal.account-deletion.text',
};

export default async function LegalPage({ params }: { params: Promise<{ locale: string; page: string }> }) {
  const { locale, page } = await params;
  if (!isLocale(locale) || !(PAGES as readonly string[]).includes(page)) notFound();
  const key = page as Page;
  return (
    <PublicSite locale={locale} path={`/legal/${key}/`}>
      <main id="main" className="container legal">
        <h1>{t(locale, `legal.${key}.title` as MessageKey)}</h1>
        <p className="lead">{t(locale, BODY[key])}</p>
        {key === 'account-deletion' && (
          // Phase 05 (owner decision 51, D15): the request itself is made signed in, on the account page.
          <>
            <h2>{t(locale, 'deletion.publicTitle')}</h2>
            <p>{t(locale, 'deletion.publicBody')}</p>
            <p>
              <a className="button button-primary" href={`/${locale}/account/deletion/`}>
                {t(locale, 'deletion.publicSignIn')}
              </a>
            </p>
          </>
        )}
      </main>
    </PublicSite>
  );
}
