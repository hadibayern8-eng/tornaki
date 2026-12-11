import { isLocale } from '@tornaki/i18n';
import { notFound } from 'next/navigation';
import { Subscription } from '../../../../components/dashboard/subscription';
import { DashboardShell } from '../../../../components/dashboard/shell';

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <DashboardShell locale={locale} section="subscription">
      <Subscription />
    </DashboardShell>
  );
}
