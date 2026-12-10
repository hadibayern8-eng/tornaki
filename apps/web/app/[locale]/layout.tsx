import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { LOCALES, direction, isLocale, t } from '@tornaki/i18n';
import { cssVariables } from '@tornaki/tokens';
import { notFound } from 'next/navigation';
import './sign-in/sign-in.css';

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
    title: isLocale(locale) ? t(locale, 'signIn.title') : 'Tornaki',
    robots: { index: false, follow: false },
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
