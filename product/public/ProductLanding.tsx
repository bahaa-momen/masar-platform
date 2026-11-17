import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Accordion, Badge } from '../../src/components/ui';
import { Icon, type IconName } from '../../src/components/icons/Icon';
import { ButtonLink } from '../../src/components/navigation';
import { ContactChannels } from '../../src/features/public/ContactChannels';
import { formatNumber } from '../../src/lib/format';
import { useAuth } from '../../src/services/auth';
import { brand } from '../../src/config/brand';
import { browserClient } from '../supabase/client';
import { loadPublicPricing, type PublicPricing } from '../pricing/api';
import { formatMoney } from '../pricing/money';
import { LaunchOfferCard } from '../pricing/LaunchOfferCard';
import './landing.css';

/**
 * The product's public website (the owner's brief, decisions W-1…W-8, 2026-11-17). The Phase 1 preview keeps its
 * approved landing page (G-1). Every feature named here exists in the product today; the assistant is "coming
 * soon" while it is off (W-7 a). Screens are real interface captures with made-up sample data, labelled as such
 * (W-4 a). Plans, prices and the trial are read from the owner's dashboard (W-1 a, W-6 a), never written here.
 */
const L = 'product.landing';
type Lang = 'ar' | 'en';
const shot = (name: string, lang: Lang) => `/marketing/${name}-${lang}.jpg`;

/** A screen in a browser frame (or a phone frame). Real captures with sample data. */
function Screen({ name, lang, alt, phone = false, eager = false }: { name: string; lang: Lang; alt: string; phone?: boolean; eager?: boolean }) {
  return (
    <figure className={phone ? 'lp-phone' : 'lp-browser'}>
      {!phone && <span className="lp-browser__bar" aria-hidden="true"><i /><i /><i /></span>}
      <img src={shot(phone ? `m-${name}` : name, lang)} alt={alt} width={phone ? 780 : 1280} height={phone ? 1688 : 800}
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

export function ProductLanding() {
  const { t, fmt, settings, brandName } = useApp();
  const lang: Lang = settings.language === 'en' ? 'en' : 'ar';
  const { session } = useAuth();
  const [pricing, setPricing] = useState<PublicPricing | null>(null);
  const [pricingFailed, setPricingFailed] = useState(false);
  const [tab, setTab] = useState<typeof TOUR[number]>('home');
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    let alive = true;
    loadPublicPricing(browserClient()).then((p) => { if (alive) setPricing(p); }).catch(() => { if (alive) setPricingFailed(true); });
    return () => { alive = false; };
  }, []);
  const tagline = brand.product.tagline[lang];
  const description = brand.product.description[lang];
  const startTo = session ? 'account' : 'register';
  const trialLine = pricing?.trialEnabled ? t(`${L}.pricing.trial`, { n: formatNumber(pricing.trialDays, fmt) }) : null;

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
          {pricing && !pricing.plans.length && <p className="lp-muted">{t(`${L}.pricing.none`)}</p>}
          {pricing && pricing.plans.length > 0 && (
            <ul className="lp-plans">
              {pricing.plans.map((p) => (
                <li key={p.id} className={`lp-plan${p.includesAi ? ' lp-plan--ai' : ''}`} data-plan={p.id} data-available={p.available ? 'true' : 'false'}>
                  <div className="lp-plan__head">
                    <h3 className="lp-plan__name"><bdi>{lang === 'en' ? p.nameEn : p.nameAr}</bdi></h3>
                    {!p.available && <Badge tone="gold">{t(`${L}.soon.badge`)}</Badge>}
                  </div>
                  <p className="lp-plan__price"><span className="lp-plan__amount">{t('product.pricing.price', { n: formatMoney(p.price, fmt) })}</span> <span className="lp-plan__per">{t(`${L}.pricing.per`)}</span></p>
                  <ul className="lp-plan__list">
                    {[1, 2, 3, 4].map((n) => <li key={n}><Icon name="check" size={16} />{t(`${L}.pricing.f${n}`)}</li>)}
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
          <div className="lp-pricing__notes">
            {trialLine && <p data-testid="pricing-trial"><Icon name="check" size={16} /> {trialLine}</p>}
            <p><Icon name="chat" size={16} /> {t(`${L}.pricing.manual`)}</p>
            <p><Icon name="shield" size={16} /> {t(`${L}.pricing.keep`)}</p>
          </div>
          <LaunchOfferCard />
        </div>
      </Section>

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
