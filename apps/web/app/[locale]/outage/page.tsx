import type { Metadata } from 'next';
import { isLocale } from '@tornaki/i18n';
import { notFound } from 'next/navigation';
import { OutageForm } from '../../../components/claim/outage-form';

export const metadata: Metadata = { referrer: 'no-referrer', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <OutageForm locale={locale} />;
}
