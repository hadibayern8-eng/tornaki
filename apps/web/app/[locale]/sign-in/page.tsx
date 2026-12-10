import { isLocale } from '@tornaki/i18n';
import { notFound } from 'next/navigation';
import { SignIn } from './sign-in';

export default async function SignInPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <SignIn locale={locale} apiBase={process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000'} />;
}
