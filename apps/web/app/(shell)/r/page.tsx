import type { Metadata } from 'next';

/**
 * The collection QR's short link, https://<web>/r/#t=<token> (docs/decisions/0021, section 5). The token
 * is in the fragment, which no server and no Referer ever sees. This static page only picks the
 * customer's language and forwards to the confirmation page, keeping the fragment; it loads nothing else.
 */
export const metadata: Metadata = {
  title: 'Tornaki',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

const forward = `(function(){var l=(navigator.languages||[navigator.language||'en']).some(function(x){return /^ar/i.test(x)})?'ar':'en';location.replace('/'+l+'/collect/'+location.hash);})();`;

export default function CollectionLink() {
  return (
    <main style={{ maxWidth: 640, margin: '0 auto', padding: '48px 24px' }}>
      <p>
        <a href="/en/collect/">English</a> ·{' '}
        <a href="/ar/collect/" lang="ar" dir="rtl">
          العربية
        </a>
      </p>
      <script dangerouslySetInnerHTML={{ __html: forward }} />
    </main>
  );
}
