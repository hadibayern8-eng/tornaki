import type { Metadata } from 'next';
import { isLocale } from '@tornaki/i18n';
import { notFound } from 'next/navigation';
import { CollectPage } from '../../../components/rewards/collect';

/** The customer's collection confirmation, opened by the phone camera. No Referer; never indexed. */
export const metadata: Metadata = { referrer: 'no-referrer', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <CollectPage locale={locale} />;
}
