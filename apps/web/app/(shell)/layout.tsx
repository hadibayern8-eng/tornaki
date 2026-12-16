import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { cssVariables } from '@tornaki/tokens';
import { BRAND_ICONS } from '../../components/ui/brand';

export const metadata: Metadata = {
  title: 'Tornaki',
  description: 'Tornaki local development shell',
  robots: { index: false, follow: false },
  icons: BRAND_ICONS,
};

// Shared provisional color tokens from @tornaki/tokens, exposed as CSS custom properties.
const tokenStyles = `:root {\n${cssVariables()}\n}
body { margin: 0; background: var(--color-surface-public); color: var(--color-text-primary);
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }`;

export default function RootLayout({ children }: { children: ReactNode }) {
  // English and Arabic (with dir="rtl") arrive with the localized screens in later phases.
  return (
    <html lang="en" dir="ltr">
      <head>
        <style>{tokenStyles}</style>
      </head>
      <body>{children}</body>
    </html>
  );
}
