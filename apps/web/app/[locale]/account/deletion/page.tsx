import type { Metadata } from 'next';
import { isLocale } from '@tornaki/i18n';
import { notFound } from 'next/navigation';
import { AccountPage } from '../../../../components/rewards/account';

/** The account deletion request (owner decision 51, D15): the public page's sign-in leads here. */
export const metadata: Metadata = { referrer: 'no-referrer', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <AccountPage locale={locale} initial="deletion" />;
}
