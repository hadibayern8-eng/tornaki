import { isLocale } from '@tornaki/i18n';
import { notFound } from 'next/navigation';
import { DashboardShell } from '../../../../components/dashboard/shell';
import { RewardsDesk } from '../../../../components/dashboard/rewards-desk';

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <DashboardShell locale={locale} section="rewards">
      <RewardsDesk />
    </DashboardShell>
  );
}
