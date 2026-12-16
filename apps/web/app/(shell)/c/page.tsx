import type { Metadata } from 'next';

/**
 * The purchase QR's short claim link, https://<web>/c/#t=<token> (docs/decisions/0017). The token
 * is in the fragment, which no server and no Referer ever sees. This static page only picks the
 * shopper's language and forwards to the claim page, keeping the fragment; it loads nothing else.
 */
export const metadata: Metadata = {
  title: 'Tornaki',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

const forward = `(function(){var l=(navigator.languages||[navigator.language||'en']).some(function(x){return /^ar/i.test(x)})?'ar':'en';location.replace('/'+l+'/claim/'+location.hash);})();`;

export default function ClaimLink() {
  return (
    <main style={{ maxWidth: 640, margin: '0 auto', padding: '48px 24px' }}>
      <p>
        <a href="/en/claim/">English</a> ·{' '}
        <a href="/ar/claim/" lang="ar" dir="rtl">
          العربية
        </a>
      </p>
      <script dangerouslySetInnerHTML={{ __html: forward }} />
    </main>
  );
}
