import { t, type Locale, type MessageKey } from '@tornaki/i18n';
import {
  Check,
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
import { Pricing } from './pricing';
import { SiteFooter, SiteHeader } from './site-chrome';

/**
 * The public landing page (owner decision 6). Sections: navigation and language, hero, how it
 * works, retailer benefits, customer wallet, product previews, plans with the calculator and
 * market notice, FAQ, final call to action, footer. Statically rendered in both languages.
 *
 * Imagery: the hero is an illustrative composition of the approved stamp, receipt and ticket
 * motifs. Licensed merchant photography is not available yet (docs/landing/design.md); none is
 * substituted.
 */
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

export function Landing({ locale }: { locale: Locale }) {
  const text = (key: MessageKey) => t(locale, key);
  return (
    <>
      <SiteHeader locale={locale} />
      <main id="main">
        <section className="hero" aria-labelledby="hero-title">
          <div className="container hero-grid">
            <div>
              <p className="eyebrow reveal">{text('landing.eyebrow')}</p>
              <h1 id="hero-title" className="reveal reveal-2">
                <HeroTitle title={text('landing.hero.title')} />
              </h1>
              <p className="lead reveal reveal-3">{text('landing.hero.text')}</p>
              <div className="cta">
                <a className="button button-primary" href={`/${locale}/register/`}>
                  {text('nav.getStarted')}
                </a>
                <a className="button button-secondary" href="#how">
                  {text('nav.how')}
                </a>
              </div>
              <p className="muted small">{text('landing.hero.note')}</p>
            </div>
            <div
              className="hero-art"
              role="img"
              aria-label={`${text('common.illustrative')}: ${text('landing.phone.card')}`}
            >
              <div className="art-panel" />
              <div className="receipt" aria-hidden="true" dir="ltr">
                <div className="line">
                  <span>CEDAR CUP</span>
                  <span>#0412</span>
                </div>
                <div className="rule" />
                <div className="line">
                  <span>2 × Flat white</span>
                  <span>9.00</span>
                </div>
                <div className="line">
                  <span>1 × Croissant</span>
                  <span>3.50</span>
                </div>
                <div className="rule" />
                <div className="line">
                  <strong>TOTAL</strong>
                  <strong>12.50</strong>
                </div>
              </div>
              <div className="phone" aria-hidden="true">
                <div className="phone-screen">
                  <span className="wordmark phone-mark" dir="ltr">
                    tornaki.
                  </span>
                  <div className="phone-shop">
                    <strong dir="ltr">Cedar Cup</strong>
                    <span className="small muted" dir="ltr">
                      Coffee &amp; Bakery
                    </span>
                  </div>
                  <span className="small">{text('landing.phone.card')}</span>
                  <div className="stamps">
                    {Array.from({ length: 5 }, (_, index) => (
                      <span
                        key={index}
                        className={`stamp${index < 3 ? ' earned' : ''}${index === 2 ? ' last' : ''}`}
                      >
                        {index < 3 ? <Check /> : null}
                      </span>
                    ))}
                  </div>
                  <div className="reward-pill">
                    <Gift />
                    <span>
                      <strong>{text('landing.phone.reward')}</strong>
                      <span className="small">{text('landing.ticket.reward')}</span>
                    </span>
                  </div>
                </div>
              </div>
              <div className="ticket" aria-hidden="true">
                <div className="stub">
                  <span className="round-stamp" dir="ltr">
                    t.
                  </span>
                </div>
                <div className="main">
                  <span className="label">{text('landing.ticket.next')}</span>
                  <span className="reward-pill compact">
                    <Gift />
                    <strong>{text('landing.ticket.reward')}</strong>
                  </span>
                </div>
              </div>
              <span className="art-caption muted">{text('common.illustrative')}</span>
            </div>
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
            <div className="feature-visual mini-app" aria-hidden="true">
              <span className="wordmark phone-mark" dir="ltr">
                tornaki.
              </span>
              <div className="row small">
                <span className="chip chip-neutral tab-on">{text('landing.features.nearby')}</span>
                <span className="muted">{text('landing.features.allShops')}</span>
              </div>
              <div className="row small" dir="ltr">
                <strong>Cedar Cup</strong>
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
            <div className="feature-visual ticket-strip" aria-hidden="true">
              <span className="small">{text('landing.phone.card')}</span>
              <div className="stamps">
                {Array.from({ length: 5 }, (_, index) => (
                  <span key={index} className={`stamp${index < 3 ? ' earned' : ''}`}>
                    {index < 3 ? <Check /> : null}
                  </span>
                ))}
              </div>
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
            <div className="feature-visual" aria-hidden="true">
              <span className="reward-pill wide">
                <Gift />
                <strong>{text('landing.ticket.reward')}</strong>
              </span>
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
      <SiteFooter locale={locale} />
    </>
  );
}
