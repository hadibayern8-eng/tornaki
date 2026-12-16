/**
 * Language entry point. The landing page lives at /en/ and /ar/; this page sends the visitor to
 * one of them (the browser's preferred language, English otherwise) and links to both.
 */
import { BrandLogo } from '../../components/ui/brand';

const choose = `(function(){var l=(navigator.languages||[navigator.language||'en']).some(function(x){return /^ar/i.test(x)})?'ar':'en';location.replace('/'+l+'/');})();`;

export default function EntryPage() {
  return (
    <main style={{ maxWidth: 640, margin: '0 auto', padding: '48px 24px' }}>
      {/* The heading's name is the logo's: this page has no language yet, so it is "Tornaki". */}
      <h1 style={{ margin: '0 0 16px', lineHeight: 0 }}>
        <BrandLogo
          lockup="horizontal"
          treatment="primary"
          alt="Tornaki"
          style={{ display: 'block', blockSize: 48, inlineSize: 'auto' }}
        />
      </h1>
      <p>
        <a href="/en/">English</a> ·{' '}
        <a href="/ar/" lang="ar" dir="rtl">
          العربية
        </a>
      </p>
      <script dangerouslySetInnerHTML={{ __html: choose }} />
    </main>
  );
}
