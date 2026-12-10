import { TOKENS_STATUS } from '@tornaki/tokens';

/**
 * Development shell only. This is not the landing page: the landing design in
 * docs/landing/design.md is exploratory and is built in phase 02 after owner approval.
 */
export default function HomePage() {
  return (
    <main style={{ maxWidth: 640, margin: '0 auto', padding: '48px 24px' }}>
      <h1 style={{ color: 'var(--color-action-primary-background)', marginBottom: 8 }}>Tornaki</h1>
      <p style={{ color: 'var(--color-text-muted)' }}>
        Local development shell. Phase 01 adds the sign-in screens: <a href="/en/sign-in/">English</a> ·{' '}
        <a href="/ar/sign-in/" lang="ar" dir="rtl">
          العربية
        </a>
      </p>
      <p style={{ color: 'var(--color-text-muted)', fontSize: 14 }}>Color tokens: {TOKENS_STATUS}.</p>
    </main>
  );
}
