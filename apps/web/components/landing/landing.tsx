import { t, type Locale, type MessageKey } from '@tornaki/i18n';
import { preload } from 'react-dom';
import {
  ArrowEnd,
  ChevronEnd,
  Gift,
  IllustrativeQr,
  Language,
  People,
  Pin,
  Receipt,
  Shield,
  StampIcon,
  Store,
} from '../ui/icons';
import { Checklist, SubscriptionSummary } from '../ui/summaries';
import { PhotoCrop, RewardPill, RewardTicket, StampCard, StampRow } from './motifs';
import { Pricing } from './pricing';
import { PublicSite } from './site-chrome';

/**
 * The public landing page (owner decision 6; visual refinement in phase 02). Sections: navigation
 * and language, hero, three feature cards, how it works, retailer benefits, customer wallet,
 * product previews, plans with the calculator and market notice, FAQ, final call to action,
 * footer. Statically rendered in both languages.
 *
 * Imagery (docs/landing/design.md, "Imagery and provenance"): the English hero uses the
 * QR-free generated café photograph with a visible "illustrative preview" caption. Its incidental
 * lettering is English, so the Arabic hero keeps the localized HTML phone and ticket over a
 * blurred crop of the same photograph until a neutral or Arabic asset exists.
 */
const HERO_PHOTO: Partial<Record<Locale, true>> = { en: true };

const HERO_IMAGE = {
  large: '/images/landing/hero-editorial.webp',
  small: '/images/landing/hero-editorial-mobile.webp',
} as const;

/** Display fonts the hero needs first, per language (docs/decisions/0012). */
const HERO_FONTS: Record<Locale, string[]> = {
  en: ['/fonts/libre-baskerville-latin-700-normal.woff2', '/fonts/inter-latin-wght-normal.woff2'],
  ar: ['/fonts/noto-naskh-arabic-arabic-700-normal.woff2', '/fonts/noto-sans-arabic-arabic-400-normal.woff2'],
};

/** The last words of the headline get the apricot underline of the concept. */
function HeroTitle({ title }: { title: string }) {
  const words = title.split(' ');
  const tail = words.slice(-2).join(' ');
  return (
    <>
      {words.slice(0, -2).join(' ')} <span className="underline">{tail}</span>
    </>
  );
}

function HeroMedia({ locale }: { locale: Locale }) {
  const text = (key: MessageKey) => t(locale, key);
  const ticket = (
    <RewardTicket
      id="hero-stamp"
      className="hero-ticket"
      label={text('landing.ticket.next')}
      reward={text('landing.ticket.reward')}
    />
  );
  if (HERO_PHOTO[locale]) {
    return (
      <figure className="hero-media">
        <div className="hero-stage">
          <div className="hero-frame">
            <img
              src={HERO_IMAGE.large}
              srcSet={`${HERO_IMAGE.small} 720w, ${HERO_IMAGE.large} 1440w`}
              sizes="(max-width: 56rem) calc(100vw - 2rem), 56vw"
              width={1440}
              height={1080}
              alt={text('landing.hero.imageAlt')}
              fetchPriority="high"
              decoding="async"
            />
          </div>
          {ticket}
        </div>
        <figcaption className="hero-caption">{text('landing.hero.imageCaption')}</figcaption>
      </figure>
    );
  }
  return (
    <figure className="hero-media composed">
      <div className="hero-stage">
        <div
          className="hero-frame"
          role="img"
          aria-label={`${text('common.illustrative')}: ${text('landing.phone.card')}, ${text('landing.ticket.reward')}`}
        >
          <img
            className="hero-backdrop"
            src={HERO_IMAGE.small}
            width={720}
            height={540}
            alt=""
            fetchPriority="high"
          />
          <div className="hero-phone" aria-hidden="true">
            <div className="hero-phone-screen">
              <span className="mini-wordmark" dir="ltr">
                tornaki.
              </span>
              <PhotoCrop crop="latte" className="hero-phone-photo" />
              <div className="hero-phone-shop">
                <span className="shop-logo" dir="ltr">
                  t.
                </span>
                <span>
                  <strong dir="ltr">Cedar Cup</strong>
                  <span className="small">{text('landing.sample.cafe')}</span>
                </span>
              </div>
              <div className="hero-phone-progress">
                <span>{text('landing.phone.card')}</span>
                <span dir="ltr">3 / 5</span>
              </div>
              <StampRow earned={3} total={5} pressLast />
              <RewardPill trailing={<ChevronEnd />}>
                <strong>{text('landing.phone.reward')}</strong>
                <span className="small">{text('landing.ticket.reward')}</span>
              </RewardPill>
            </div>
          </div>
        </div>
        {ticket}
      </div>
      <figcaption className="hero-caption">{text('common.illustrative')}</figcaption>
    </figure>
  );
}

export function Landing({ locale }: { locale: Locale }) {
  const text = (key: MessageKey) => t(locale, key);
  for (const href of HERO_FONTS[locale])
    preload(href, { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' });
  return (
    <PublicSite locale={locale}>
      <main id="main">
        <section className="hero" aria-labelledby="hero-title">
          <div className="container hero-grid">
            <div className="hero-copy">
              <p className="eyebrow reveal">{text('landing.eyebrow')}</p>
              <h1 id="hero-title" className="reveal reveal-2">
                <HeroTitle title={text('landing.hero.title')} />
              </h1>
              <p className="lead reveal reveal-3">{text('landing.hero.text')}</p>
              <div className="cta">
                <a className="button button-primary button-hero" href={`/${locale}/register/`}>
                  {text('nav.getStarted')}
                  <ArrowEnd />
                </a>
                <a className="button button-secondary button-hero" href="#how">
                  {text('nav.how')}
                </a>
              </div>
              <p className="hero-note">{text('landing.hero.note')}</p>
            </div>
            <HeroMedia locale={locale} />
          </div>
        </section>

        <section className="container features-trio" aria-label={text('landing.how.title')}>
          <article className="feature">
            <span className="icon">
              <Pin />
            </span>
            <div>
              <h2>{text('landing.features.discover.title')}</h2>
              <p className="muted">{text('landing.features.discover.text')}</p>
            </div>
            <div className="feature-visual discover-visual" aria-hidden="true">
              <img
                className="visual-backdrop"
                src={HERO_IMAGE.small}
                width={720}
                height={540}
                alt=""
                loading="lazy"
              />
              <div className="mini-app">
                <div className="mini-app-head">
                  <span className="mini-wordmark" dir="ltr">
                    tornaki.
                  </span>
                  <Pin />
                </div>
                <div className="mini-app-tabs">
                  <span className="on">{text('landing.features.nearby')}</span>
                  <span>{text('landing.features.allShops')}</span>
                </div>
                {(
                  [
                    ['Cedar Cup', 'landing.sample.cafe', 'cup'],
                    ['Olive Crumb', 'landing.sample.bakery', 'pastry'],
                  ] as const
                ).map(([name, category, crop]) => (
                  <div key={name} className="mini-app-row">
                    <PhotoCrop crop={crop} className="thumb" />
                    <span>
                      <strong dir="ltr">{name}</strong>
                      <span className="small">{text(category)}</span>
                    </span>
                    <ChevronEnd />
                  </div>
                ))}
              </div>
            </div>
          </article>
          <article className="feature">
            <span className="icon">
              <StampIcon />
            </span>
            <div>
              <h2>{text('landing.features.earn.title')}</h2>
              <p className="muted">{text('landing.features.earn.text')}</p>
            </div>
            <div className="feature-visual earn-visual" aria-hidden="true">
              <StampCard
                id="earn-stamp"
                title={text('landing.phone.card')}
                example={text('landing.features.earn.example')}
                earned={3}
                total={5}
              />
            </div>
          </article>
          <article className="feature">
            <span className="icon">
              <Gift />
            </span>
            <div>
              <h2>{text('landing.features.unlock.title')}</h2>
              <p className="muted">{text('landing.features.unlock.text')}</p>
            </div>
            <div className="feature-visual unlock-visual" aria-hidden="true">
              <RewardTicket
                id="unlock-stamp"
                label={text('landing.ticket.next')}
                reward={text('landing.ticket.reward')}
              />
            </div>
          </article>
        </section>

        <section className="section section-white" id="how" aria-labelledby="how-title">
          <div className="container">
            <h2 id="how-title" className="section-title">
              {text('landing.how.title')}
            </h2>
            <div className="steps">
              {(['one', 'two', 'three'] as const).map((step, index) => (
                <div key={step} className="step">
                  <span className="number" dir="ltr">
                    0{index + 1}
                  </span>
                  <h3>{text(`landing.how.${step}.title` as MessageKey)}</h3>
                  <p className="muted">{text(`landing.how.${step}.text` as MessageKey)}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="section" aria-labelledby="benefits-title">
          <div className="container">
            <h2 id="benefits-title" className="section-title">
              {text('landing.benefits.title')}
            </h2>
            <div className="bento">
              <article className="tile wide brand">
                <span className="icon">
                  <Store />
                </span>
                <h3>{text('landing.benefits.plan.title')}</h3>
                <p style={{ margin: 0 }}>{text('landing.benefits.plan.text')}</p>
              </article>
              <article className="tile">
                <span className="icon">
                  <Shield />
                </span>
                <h3>{text('landing.benefits.verified.title')}</h3>
                <p className="muted" style={{ margin: 0 }}>
                  {text('landing.benefits.verified.text')}
                </p>
              </article>
              <article className="tile">
                <span className="icon">
                  <People />
                </span>
                <h3>{text('landing.benefits.staff.title')}</h3>
                <p className="muted" style={{ margin: 0 }}>
                  {text('landing.benefits.staff.text')}
                </p>
              </article>
              <article className="tile reward">
                <span className="icon">
                  <Receipt />
                </span>
                <h3>{text('landing.benefits.billing.title')}</h3>
                <p style={{ margin: 0 }}>{text('landing.benefits.billing.text')}</p>
              </article>
              <article className="tile">
                <span className="icon">
                  <Language />
                </span>
                <h3>{text('landing.benefits.languages.title')}</h3>
                <p className="muted" style={{ margin: 0 }}>
                  {text('landing.benefits.languages.text')}
                </p>
              </article>
            </div>
          </div>
        </section>

        <section className="section section-white" id="customers" aria-labelledby="customers-title">
          <div className="container customers">
            <div>
              <h2 id="customers-title" className="section-title">
                {text('landing.customers.title')}
              </h2>
              <p className="lead">{text('landing.customers.text')}</p>
              <p className="muted">{text('landing.customers.availability')}</p>
            </div>
            <div className="wallet" aria-hidden="true">
              {[
                { name: 'Cedar Cup', progress: 9, of: 10 },
                { name: 'Olive Crumb', progress: 3, of: 8 },
                { name: 'Harbor Pages', progress: 60, of: 100 },
              ].map((card) => (
                <div key={card.name} className="wallet-card">
                  <strong dir="ltr">{card.name}</strong>
                  <span className="muted small" dir="ltr">
                    {card.progress} / {card.of}
                  </span>
                  <div className="progress">
                    <span style={{ inlineSize: `${(card.progress / card.of) * 100}%` }} />
                  </div>
                </div>
              ))}
              <p className="muted small" style={{ margin: 0 }}>
                {text('common.illustrative')}
              </p>
            </div>
          </div>
        </section>

        <section className="section" aria-labelledby="previews-title">
          <div className="container">
            <h2 id="previews-title" className="section-title">
              {text('landing.previews.title')}
            </h2>
            <div className="previews">
              <figure className="preview" style={{ margin: 0 }}>
                <figcaption className="label">
                  {text('common.fromDashboard')} · {text('landing.previews.subscription')}
                </figcaption>
                <SubscriptionSummary
                  locale={locale}
                  plan="basic"
                  term={12}
                  status="active"
                  paidThrough="2027-06-04T07:00:00.000Z"
                  renewalTotalMinor={10_000}
                  renewalMode="manual"
                  currency="USD"
                />
              </figure>
              <figure className="preview" style={{ margin: 0 }}>
                <figcaption className="label">
                  {text('common.fromDashboard')} · {text('landing.previews.verification')}
                </figcaption>
                <div className="card">
                  <Checklist
                    locale={locale}
                    items={[
                      { key: 'dash.checklist.plan', done: true },
                      { key: 'dash.checklist.business', done: true },
                      { key: 'dash.checklist.brand', done: true },
                      { key: 'dash.checklist.shop', done: false },
                    ]}
                  />
                </div>
              </figure>
              <figure className="preview" style={{ margin: 0 }}>
                <figcaption className="label">
                  {text('common.illustrative')} · {text('landing.previews.customer')}
                </figcaption>
                <div className="wallet-card">
                  <strong dir="ltr">Cedar Cup</strong>
                  <span className="chip chip-info">{text('landing.ticket.reward')}</span>
                  <div className="progress">
                    <span style={{ inlineSize: '90%' }} />
                  </div>
                </div>
                <p className="muted small" style={{ margin: 0 }}>
                  {text('landing.previews.later')}
                </p>
              </figure>
              <figure className="preview" style={{ margin: 0 }}>
                <figcaption className="label">
                  {text('common.illustrative')} · {text('landing.previews.cashier')}
                </figcaption>
                <div className="qr-mock">
                  <IllustrativeQr />
                </div>
                <p className="muted small" style={{ margin: 0 }}>
                  {text('landing.previews.qrNote')} {text('landing.previews.later')}
                </p>
              </figure>
            </div>
          </div>
        </section>

        <section className="section section-white" id="plans" aria-labelledby="plans-title">
          <div className="container">
            <h2 id="plans-title" className="section-title">
              {text('landing.pricing.title')}
            </h2>
            <p className="muted">{text('landing.pricing.subtitle')}</p>
            <Pricing locale={locale} />
            <p className="alert alert-info">{text('landing.pricing.market')}</p>
            <p className="muted small">{text('landing.pricing.tax')}</p>
            <p className="muted small">{text('landing.pricing.pilot')}</p>
          </div>
        </section>

        <section className="section" id="faq" aria-labelledby="faq-title">
          <div className="container">
            <h2 id="faq-title" className="section-title">
              {text('landing.faq.title')}
            </h2>
            <div className="faq">
              {([1, 2, 3, 4, 5] as const).map((index) => (
                <details key={index}>
                  <summary>{text(`landing.faq.q${index}` as MessageKey)}</summary>
                  <p>{text(`landing.faq.a${index}` as MessageKey)}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="container" aria-labelledby="final-title">
          <div className="final">
            <h2 id="final-title">{text('landing.final.title')}</h2>
            <p style={{ margin: 0 }}>{text('landing.final.text')}</p>
            <a className="button button-accent" href={`/${locale}/register/`}>
              {text('nav.getStarted')}
            </a>
          </div>
        </section>
      </main>
    </PublicSite>
  );
}
