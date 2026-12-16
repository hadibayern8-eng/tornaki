import { isLocale } from '@tornaki/i18n';
import { notFound } from 'next/navigation';
import { DashboardShell } from '../../../../components/dashboard/shell';
import { OutageReview } from '../../../../components/dashboard/outage-review';

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <DashboardShell locale={locale} section="outage">
      <OutageReview />
    </DashboardShell>
  );
}
