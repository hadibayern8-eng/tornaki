/**
 * Language entry point. The landing page lives at /en/ and /ar/; this page sends the visitor to
 * one of them (the browser's preferred language, English otherwise) and links to both.
 */
const choose = `(function(){var l=(navigator.languages||[navigator.language||'en']).some(function(x){return /^ar/i.test(x)})?'ar':'en';location.replace('/'+l+'/');})();`;

export default function EntryPage() {
  return (
    <main style={{ maxWidth: 640, margin: '0 auto', padding: '48px 24px' }}>
      <h1 style={{ color: 'var(--color-action-primary-background)', marginBottom: 8 }}>Tornaki</h1>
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
