import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { LOCALES, direction, isLocale, t } from '@tornaki/i18n';
import { cssVariables } from '@tornaki/tokens';
import { notFound } from 'next/navigation';
import { BRAND_ICONS } from '../../components/ui/brand';
import './base.css';
import './sign-in/sign-in.css';
import '../../components/landing/fonts.css';
import '../../components/landing/landing.css';
import '../../components/dashboard/dashboard.css';

/** One static page tree per launch language: /en/... and /ar/... (French is deferred). */
export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}
export const dynamicParams = false;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return {
    title: isLocale(locale) ? `Tornaki · ${t(locale, 'landing.hero.title')}` : 'Tornaki',
    description: isLocale(locale) ? t(locale, 'landing.hero.text') : undefined,
    // Not indexed until launch: the site is not public yet.
    robots: { index: false, follow: false },
    icons: BRAND_ICONS,
  };
}

const tokenStyles = `:root {\n${cssVariables()}\n}`;

/** Root layout per locale, so the document itself carries the language and direction. */
export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <html lang={locale} dir={direction(locale)}>
      <head>
        <style>{tokenStyles}</style>
      </head>
      <body>{children}</body>
    </html>
  );
}
