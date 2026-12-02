import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Accordion, Badge } from '../../src/components/ui';
import { Icon, type IconName } from '../../src/components/icons/Icon';
import { ButtonLink } from '../../src/components/navigation';
import { ContactChannels } from '../../src/features/public/ContactChannels';
import { HeroWhatsApp } from './WhatsAppQuick';
import { formatDate, formatNumber } from '../../src/lib/format';
import { useAuth } from '../../src/services/auth';
import { brand } from '../../src/config/brand';
import { browserClient } from '../supabase/client';
import { loadPublicPricing, type PublicPricing } from '../pricing/api';
import { formatMoney } from '../pricing/money';
import { LaunchOfferCard } from '../pricing/LaunchOfferCard';
import { loadPublicReviews, type PublicReviews } from '../reviews/api';
import '../reviews/reviews.css';
import './landing.css';
import { WhyPaid } from '../pricing/WhyPaid';

/**
 * The product's public website (the owner's brief, decisions W-1…W-8, 2026-11-17). The Phase 1 preview keeps its
 * approved landing page (G-1). Every feature named here exists in the product today; the assistant is "coming
 * soon" while it is off (W-7 a). Screens are real interface captures with made-up sample data, labelled as such
 * (W-4 a). Plans, prices and the trial are read from the owner's dashboard (W-1 a, W-6 a), never written here.
 */
const L = 'product.landing';
type Lang = 'ar' | 'en';
// 13G: the captures follow the visitor's theme (light or dark set), so only one set is ever downloaded.
const shot = (name: string, lang: Lang, dark: boolean) => `/marketing/${name}-${lang}${dark ? '-dark' : ''}.jpg`;

/** A screen in a browser frame (or a phone frame). Real captures with sample data. */
function Screen({ name, lang, alt, phone = false, eager = false }: { name: string; lang: Lang; alt: string; phone?: boolean; eager?: boolean }) {
  const dark = useApp().resolvedTheme === 'dark';
  return (
    <figure className={phone ? 'lp-phone' : 'lp-browser'}>
      {!phone && <span className="lp-browser__bar" aria-hidden="true"><i /><i /><i /></span>}
      <img src={shot(phone ? `m-${name}` : name, lang, dark)} alt={alt} width={phone ? 780 : 1280} height={phone ? 1688 : 800}
        loading={eager ? 'eager' : 'lazy'} decoding="async" {...(eager ? { fetchPriority: 'high' as const } : {})} />
    </figure>
  );
}

function Section({ id, title, lead, tone = 'plain', children }: { id: string; title: string; lead?: string; tone?: 'plain' | 'ivory' | 'dark'; children: ReactNode }) {
  return (
    <section id={id} className={`lp-section lp-section--${tone}`} aria-labelledby={`${id}-title`}>
      <div className="pub-container">
        <header className="lp-head">
          <h2 id={`${id}-title`} tabIndex={-1} className="lp-title">{title}</h2>
          {lead && <p className="lp-lead">{lead}</p>}
        </header>
        {children}
      </div>
    </section>
  );
}

const ORBIT: Array<{ icon: IconName; key: string }> = [
  { icon: 'book', key: 'courses' }, { icon: 'layers', key: 'lectures' }, { icon: 'tasks', key: 'tasks' }, { icon: 'flag', key: 'exams' },
  { icon: 'folder', key: 'files' }, { icon: 'cards', key: 'review' }, { icon: 'calendar', key: 'calendar' }, { icon: 'grad', key: 'grades' },
];

const GROUPS: Array<{ key: string; shots: [string, string] | null; icons: IconName[] }> = [
  { key: 'g1', shots: ['courses', 'timetable'], icons: ['book', 'layers', 'calendar', 'map'] },
  { key: 'g2', shots: ['tasks', 'exams'], icons: ['tasks', 'flag', 'clock', 'alert'] },
  { key: 'g3', shots: null, icons: ['folder', 'search', 'cards', 'check'] },
  { key: 'g4', shots: ['grades', 'home'], icons: ['grad', 'chart', 'bell', 'download'] },
];

const TOUR = ['home', 'calendar', 'courses', 'timetable', 'tasks', 'exams', 'grades'] as const;

/** Phase 13B (Q-143): the plans side by side — price, length, what every plan has, the assistant. Read from the owner's plans. */
function CompareTable({ pricing, lang }: { pricing: PublicPricing; lang: Lang }) {
  const { t, fmt } = useApp();
  const plans = pricing.plans;
  const yes = <><Icon name="check" size={16} /><span className="visually-hidden">{t(`${L}.compare.yes`)}</span></>;
  const no = <><Icon name="x" size={16} /><span className="visually-hidden">{t(`${L}.compare.no`)}</span></>;
  // 13L: the free plan is the first column (its limits are the owner's settings)
  const free = pricing.free;
  // 13M-1: while the owner has the free plan switched off, the website does not offer it
  const fc = (c: ReactNode) => (free.on ? <td>{c}</td> : null);
  const size = (mb: number) => (mb >= 1024 && mb % 1024 === 0 ? t('product.pricing.free.gb', { n: formatNumber(mb / 1024, fmt) }) : t('product.pricing.free.mb', { n: formatNumber(mb, fmt) }));
  return (
    <div className="lp-compare" data-testid="plans-compare">
      <h3 className="lp-compare__title">{t(`${L}.compare.title`)}</h3>
      <div className="lp-compare__scroll" tabIndex={0} role="region" aria-label={t(`${L}.compare.title`)}>
        <table className="lp-compare__table">
          <thead>
            <tr>
              <th scope="col">{t(`${L}.compare.feature`)}</th>
              {free.on && <th scope="col" data-testid="compare-free">{t('product.pricing.free.name')}</th>}
              {plans.map((p) => <th key={p.id} scope="col"><bdi>{lang === 'en' ? p.nameEn : p.nameAr}</bdi>{pricing.popularPlanId === p.id && <span className="lp-compare__pop"> · {t(`${L}.pricing.popular`)}</span>}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr><th scope="row">{t(`${L}.compare.price`)}</th>{fc(t('product.pricing.price', { n: formatMoney(0, fmt) }))}{plans.map((p) => <td key={p.id}>{t('product.pricing.price', { n: formatMoney(p.price, fmt) })}</td>)}</tr>
            <tr><th scope="row">{t(`${L}.compare.length`)}</th>{fc(t('product.pricing.free.badge'))}{plans.map((p) => <td key={p.id}>{t(`${L}.compare.days`, { n: formatNumber(p.durationDays, fmt) })}</td>)}</tr>
            {[1, 2, 3, 4].map((n) => <tr key={n}><th scope="row">{t(`${L}.pricing.f${n}`)}</th>{fc(yes)}{plans.map((p) => <td key={p.id}>{yes}</td>)}</tr>)}
            <tr><th scope="row">{t(`${L}.compare.library`)}</th>{fc(no)}{plans.map((p) => <td key={p.id}>{yes}</td>)}</tr>
            <tr><th scope="row">{t(`${L}.compare.courses`)}</th>{fc(t(`${L}.compare.upTo`, { n: formatNumber(free.courses, fmt) }))}{plans.map((p) => <td key={p.id}>{t(`${L}.compare.unlimited`)}</td>)}</tr>
            <tr><th scope="row">{t(`${L}.compare.storage`)}</th>{fc(t('product.pricing.free.f.storage', { size: size(free.storageMb), file: size(free.fileMb) }))}
              {plans.map((p) => <td key={p.id}>{t('product.pricing.free.f.storage', { size: size(free.paidStorageMb), file: size(50) })}</td>)}</tr>
            <tr><th scope="row">{t(`${L}.compare.ai`)}</th>{fc(pricing.aiEnabled && free.smallDaily > 0 ? t('product.pricing.free.f.aiSmallShort', { n: formatNumber(free.smallDaily, fmt) }) : no)}{plans.map((p) => <td key={p.id}>{p.includesAi ? (p.available ? yes : <Badge tone="gold">{t(`${L}.soon.badge`)}</Badge>) : no}</td>)}</tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ProductLanding() {
  const { t, fmt, settings, brandName } = useApp();
  const lang: Lang = settings.language === 'en' ? 'en' : 'ar';
  const { session } = useAuth();
  const [pricing, setPricing] = useState<PublicPricing | null>(null);
  const [pricingFailed, setPricingFailed] = useState(false);
  const [tab, setTab] = useState<typeof TOUR[number]>('home');
  const [phone, setPhone] = useState(false);
  const [reviews, setReviews] = useState<PublicReviews | null>(null);
  useEffect(() => {
    let alive = true;
    loadPublicPricing(browserClient()).then((p) => { if (alive) setPricing(p); }).catch(() => { if (alive) setPricingFailed(true); });
    // Phase 13B: the section exists only when at least one review is visible (nothing is made up)
    loadPublicReviews(browserClient()).then((r) => { if (alive) setReviews(r); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const tagline = brand.product.tagline[lang];
  const description = brand.product.description[lang];
  const startTo = session ? 'account' : 'register';
  const freeSize = (mb: number) => (mb >= 1024 && mb % 1024 === 0 ? t('product.pricing.free.gb', { n: formatNumber(mb / 1024, fmt) }) : t('product.pricing.free.mb', { n: formatNumber(mb, fmt) }));
  // the launch offer replaces the trial (2026-12-02): the owner's own text, with {to} {days} {plan}
  const offer = pricing?.offer ?? null;
  const trialLine = offer
    ? (fmt.lang === 'en' ? offer.textEn : offer.textAr)
        .replace(/\{to\}/g, formatDate(new Date(offer.to), fmt)).replace(/\{days\}/g, formatNumber(offer.days, fmt))
        .replace(/\{plan\}/g, fmt.lang === 'en' ? offer.planEn : offer.planAr)
    : pricing?.trialEnabled ? t(`${L}.pricing.trial`, { n: formatNumber(pricing.trialDays, fmt) }) : null;

  return (
    <div className="lp" data-testid="product-landing">
      {/* ---------------------------------------------------------------- hero */}
      <section className="lp-hero" aria-labelledby="page-title">
        <div className="pub-container lp-hero__inner">
          <div className="lp-hero__text">
            <p className="lp-eyebrow"><span className="lp-dot" aria-hidden="true" />{brandName} · {description}</p>
            <h1 id="page-title" tabIndex={-1} className="lp-hero__title">{tagline}</h1>
            <p className="lp-hero__lead">{t(`${L}.hero.lead`, { name: brandName })}</p>
            <div className="lp-hero__cta">
              <ButtonLink to={startTo} variant="primary" iconEnd="arrowNext" data-testid="hero-start">{t(session ? `${L}.hero.account` : `${L}.hero.start`)}</ButtonLink>
              <ButtonLink to="tour" className="lp-ghost" data-testid="hero-explore">{t(`${L}.hero.explore`)}</ButtonLink>
            </div>
            <HeroWhatsApp />
            {trialLine && <p className="lp-hero__note" data-testid="hero-trial"><Icon name="check" size={16} /> {trialLine}</p>}
            <div className="lp-hero__offer"><LaunchOfferCard compact /></div>
          </div>
          <div className="lp-hero__visual">
            <Screen name="home" lang={lang} alt={t(`${L}.shots.home`)} eager />
            <div className="lp-hero__phone"><Screen name="home" lang={lang} alt={t(`${L}.shots.phone`)} phone eager /></div>
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------------- the concept */}
      <Section id="about" title={t(`${L}.concept.title`, { name: brandName })} lead={t(`${L}.concept.lead`)} tone="ivory">
        <div className="lp-concept">
          <div className="lp-scatter">
            <h3 id="lp-before" className="lp-subtitle">{t(`${L}.concept.before`)}</h3>
            <ul>{[1, 2, 3, 4, 5].map((n) => <li key={n} className={`lp-scatter__item lp-scatter__item--${n}`}>{t(`${L}.concept.b${n}`)}</li>)}</ul>
          </div>
          <div className="lp-orbit">
            <h3 id="lp-after" className="lp-subtitle">{t(`${L}.concept.after`, { name: brandName })}</h3>
            <div className="lp-orbit__ring">
              <span className="lp-orbit__center">{brandName}</span>
              <ul>
                {ORBIT.map((o, i) => (
                  <li key={o.key} className="lp-orbit__node" style={{ ['--i' as string]: i }}>
                    <Icon name={o.icon} size={18} /><span>{t(`${L}.orbit.${o.key}`)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </Section>

      {/* ---------------------------------------------------------------- features (only what exists today) */}
      <Section id="features" title={t(`${L}.features.title`)} lead={t(`${L}.features.lead`)}>
        <div className="lp-groups">
          {GROUPS.map((g, gi) => (
            <article key={g.key} className={`lp-group${gi % 2 ? ' lp-group--flip' : ''}`} aria-labelledby={`lp-${g.key}`}>
              <div className="lp-group__text">
                <p className="lp-kicker">{t(`${L}.features.${g.key}.kicker`)}</p>
                <h3 id={`lp-${g.key}`} className="lp-group__title">{t(`${L}.features.${g.key}.title`)}</h3>
                <p className="lp-group__lead">{t(`${L}.features.${g.key}.lead`)}</p>
                <ul className="lp-list">
                  {g.icons.map((ic, i) => (
                    <li key={ic}><span className="lp-list__icon" aria-hidden="true"><Icon name={ic} size={18} /></span>
                      <span><strong>{t(`${L}.features.${g.key}.i${i + 1}`)}</strong> {t(`${L}.features.${g.key}.i${i + 1}d`)}</span></li>
                  ))}
                </ul>
              </div>
              <div className="lp-group__visual">
                {g.shots
                  ? <Screen name={g.shots[0]} lang={lang} alt={t(`${L}.shots.${g.shots[0]}`)} />
                  : (
                    <ul className="lp-tiles" aria-hidden="true">
                      {g.icons.map((ic, i) => <li key={ic} className={`lp-tile lp-tile--${i + 1}`}><Icon name={ic} size={28} /><span>{t(`${L}.features.${g.key}.i${i + 1}`)}</span></li>)}
                    </ul>
                  )}
              </div>
            </article>
          ))}
        </div>
        <ul className="lp-extras" aria-label={t(`${L}.features.extrasLabel`)}>
          {[1, 2, 3, 4].map((n) => <li key={n}><Icon name={(['globe', 'shield', 'download', 'moon'] as IconName[])[n - 1]} size={18} />{t(`${L}.features.x${n}`)}</li>)}
        </ul>
        <p className="lp-soon" data-testid="soon-ai"><Badge tone="gold">{t(`${L}.soon.badge`)}</Badge> {t(`${L}.soon.ai`)}</p>
      </Section>

      {/* ---------------------------------------------------------------- showcase */}
      <Section id="tour" title={t(`${L}.tour.title`)} lead={t(`${L}.tour.lead`)} tone="dark">
        <div className="lp-tour">
          <div className="lp-tour__tabs" role="tablist" aria-label={t(`${L}.tour.tabs`)}>
            {TOUR.map((k) => (
              <button key={k} type="button" role="tab" id={`lp-tab-${k}`} aria-selected={tab === k} aria-controls="lp-tour-panel"
                className="lp-tab" onClick={() => setTab(k)} data-testid={`tour-${k}`}>{t(`${L}.tour.t.${k}`)}</button>
            ))}
          </div>
          <div className="lp-tour__device">
            <button type="button" className="lp-tab lp-tab--device" aria-pressed={phone} onClick={() => setPhone((x) => !x)} data-testid="tour-phone">
              <Icon name={phone ? 'grid' : 'user'} size={16} /> {t(phone ? `${L}.tour.desktop` : `${L}.tour.phone`)}
            </button>
          </div>
          <div id="lp-tour-panel" role="tabpanel" aria-labelledby={`lp-tab-${tab}`} className="lp-tour__panel">
            {phone && (tab === 'home' || tab === 'tasks')
              ? <Screen key={`m-${tab}-${lang}`} name={tab} lang={lang} alt={t(`${L}.shots.${tab}`)} phone />
              : <Screen key={`${tab}-${lang}`} name={tab} lang={lang} alt={t(`${L}.shots.${tab}`)} />}
            {phone && tab !== 'home' && tab !== 'tasks' && <p className="lp-tour__hint">{t(`${L}.tour.phoneOnly`)}</p>}
          </div>
          <p className="lp-tour__note">{t(`${L}.tour.note`)}</p>
        </div>
      </Section>

      {/* ---------------------------------------------------------------- how it works */}
      <Section id="how" title={t(`${L}.how.title`)} lead={t(`${L}.how.lead`)}>
        <ol className="lp-steps">
          {[1, 2, 3, 4, 5].map((n) => (
            <li key={n} className="lp-step">
              <span className="lp-step__num" aria-hidden="true">{formatNumber(n, fmt)}</span>
              <h3 className="lp-step__title">{t(`${L}.how.s${n}`)}</h3>
              <p className="lp-step__desc">{n === 1 && trialLine ? `${t(`${L}.how.s1d`)} ${trialLine}` : t(`${L}.how.s${n}d`)}</p>
            </li>
          ))}
        </ol>
      </Section>

      {/* ---------------------------------------------------------------- pricing (from the owner's dashboard) */}
      <Section id="pricing-info" title={t(`${L}.pricing.title`)} lead={t(`${L}.pricing.lead`)} tone="ivory">
        <div className="lp-pricing" data-testid="public-pricing">
          {pricingFailed && <p className="lp-muted" role="alert">{t(`${L}.pricing.failed`)}</p>}
          {!pricing && !pricingFailed && <p className="lp-muted" role="status">{t(`${L}.pricing.loading`)}</p>}
          {pricing && (
            <ul className="lp-plans">
              {/* 13L (owner, 2026-11-27): "Free forever" beside the paid plans */}
              {pricing.free.on && <li className="lp-plan lp-plan--free" data-plan="free" data-testid="plan-free">
                <div className="lp-plan__head">
                  <h3 className="lp-plan__name">{t('product.pricing.free.name')}</h3>
                  <Badge tone="brand">{t('product.pricing.free.badge')}</Badge>
                </div>
                <p className="lp-plan__price"><span className="lp-plan__amount">{t('product.pricing.price', { n: formatMoney(0, fmt) })}</span> <span className="lp-plan__per">{t('product.pricing.free.forever')}</span></p>
                <ul className="lp-plan__list">
                  <li><Icon name="check" size={16} />{t('product.pricing.free.f.organise')}</li>
                  <li><Icon name="check" size={16} />{t('product.pricing.free.f.courses', { n: formatNumber(pricing.free.courses, fmt) })}</li>
                  <li><Icon name="check" size={16} />{t('product.pricing.free.f.storage', { size: freeSize(pricing.free.storageMb), file: freeSize(pricing.free.fileMb) })}</li>
                  {pricing.aiEnabled && pricing.free.smallDaily > 0 && <li><Icon name="spark" size={16} />{t('product.pricing.free.f.aiSmall', { n: formatNumber(pricing.free.smallDaily, fmt) })}</li>}
                  {pricing.aiEnabled && pricing.free.tools.coins && <li><Icon name="spark" size={16} />{pricing.free.welcomeCoins > 0 ? t('product.pricing.free.f.aiCoinsWelcome', { n: formatNumber(pricing.free.welcomeCoins, fmt) }) : t('product.pricing.free.f.aiCoins')}</li>}
                  <li><Icon name="shield" size={16} />{t('product.pricing.free.f.keep')}</li>
                </ul>
                <ButtonLink to={session ? 'app' : 'register'} variant="secondary" fullWidth data-testid="plan-free-start">{t(session ? `${L}.pricing.openApp` : 'product.pricing.free.start')}</ButtonLink>
              </li>}
              {pricing.plans.map((p) => (
                <li key={p.id} className={`lp-plan${p.includesAi ? ' lp-plan--ai' : ''}${pricing.popularPlanId === p.id ? ' lp-plan--popular' : ''}`} data-plan={p.id} data-available={p.available ? 'true' : 'false'}>
                  <div className="lp-plan__head">
                    <h3 className="lp-plan__name"><bdi>{lang === 'en' ? p.nameEn : p.nameAr}</bdi></h3>
                    {!p.available && <Badge tone="gold">{t(`${L}.soon.badge`)}</Badge>}
                    {p.available && pricing.popularPlanId === p.id && <span data-testid="plan-popular"><Badge tone="gold">{t(`${L}.pricing.popular`)}</Badge></span>}
                  </div>
                  <p className="lp-plan__price"><span className="lp-plan__amount">{t('product.pricing.price', { n: formatMoney(p.price, fmt) })}</span> <span className="lp-plan__per">{t(`${L}.pricing.per`)}</span></p>
                  <ul className="lp-plan__list">
                    {[1, 2, 3, 4].map((n) => <li key={n}><Icon name="check" size={16} />{t(`${L}.pricing.f${n}`)}</li>)}
                    <li><Icon name="check" size={16} />{t(`${L}.compare.library`)}</li>
                    <li className={p.includesAi ? '' : 'lp-plan__no'}><Icon name={p.includesAi ? 'spark' : 'x'} size={16} />{t(p.includesAi ? `${L}.pricing.ai` : `${L}.pricing.noAi`)}</li>
                  </ul>
                  {p.available
                    ? <ButtonLink to={session ? 'subscribe' : 'register'} variant={p.includesAi ? 'primary' : 'secondary'} fullWidth data-testid="plan-start">
                      {t(session ? `${L}.pricing.subscribe` : `${L}.pricing.start`)}</ButtonLink>
                    : <p className="lp-plan__soon">{t(`${L}.pricing.aiSoon`)}</p>}
                </li>
              ))}
            </ul>
          )}
          {pricing && pricing.plans.length > 0 && <CompareTable pricing={pricing} lang={lang} />}
          <div className="lp-pricing__notes">
            {trialLine && <p data-testid="pricing-trial"><Icon name="check" size={16} /> {trialLine}</p>}
            <p><Icon name="chat" size={16} /> {t(`${L}.pricing.manual`)}</p>
            <p><Icon name="shield" size={16} /> {t(`${L}.pricing.keep`)}</p>
            <p><WhyPaid toPlans={false} /></p>
          </div>
          <LaunchOfferCard />
        </div>
      </Section>

      {/* ---------------------------------------------------------------- reviews (13B: only real, visible ones) */}
      {reviews && reviews.items.length > 0 && (
        <Section id="reviews" title={t(`${L}.reviews.title`)}
          lead={reviews.average != null ? t(`${L}.reviews.lead`, { avg: formatNumber(reviews.average, fmt, 1), n: formatNumber(reviews.count, fmt) }) : undefined}>
          <ul className="lp-reviews" data-testid="public-reviews">
            {reviews.items.map((r, i) => (
              <li key={i} className="lp-review">
                <p className="rv-stars" aria-label={t('product.reviews.starsLabel', { n: formatNumber(r.rating, fmt) })}>{'★'.repeat(r.rating)}<span aria-hidden="true" className="rv-stars__off">{'★'.repeat(5 - r.rating)}</span></p>
                <blockquote className="lp-review__body">{r.body}</blockquote>
                <p className="lp-review__who"><bdi>{r.name ?? t(`${L}.reviews.anonymous`)}</bdi>{r.university && <> · <bdi>{r.university}</bdi></>}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* ---------------------------------------------------------------- privacy */}
      <Section id="data-privacy" title={t(`${L}.privacy.title`)}>
        <ul className="lp-promises">
          {[1, 2, 3, 4].map((n) => <li key={n}><Icon name="shield" size={20} /><span>{t(`${L}.privacy.p${n}`)}</span></li>)}
        </ul>
      </Section>

      {/* ---------------------------------------------------------------- FAQ */}
      <Section id="faq" title={t(`${L}.faq.title`)} tone="ivory">
        <div className="lp-faq">
          <Accordion headingLevel={3} items={Array.from({ length: 10 }, (_, i) => i + 1).map((n) => ({
            id: `lpq${n}`, title: t(`${L}.faq.q${n}`, { name: brandName }), content: <p>{t(`${L}.faq.a${n}`, { name: brandName })}</p>,
          }))} />
        </div>
      </Section>

      {/* ---------------------------------------------------------------- contact */}
      <Section id="contact" title={t(`${L}.contact.title`)} lead={t(`${L}.contact.lead`)}>
        <ContactChannels />
      </Section>

      {/* ---------------------------------------------------------------- closing call */}
      <section className="lp-final" aria-labelledby="lp-final-title">
        <div className="pub-container lp-final__inner">
          <h2 id="lp-final-title" className="lp-final__title">{t(`${L}.final.title`, { name: brandName })}</h2>
          <p className="lp-final__lead">{tagline}</p>
          <ButtonLink to={startTo} variant="primary" iconEnd="arrowNext">{t(session ? `${L}.hero.account` : `${L}.hero.start`)}</ButtonLink>
        </div>
      </section>
    </div>
  );
}
