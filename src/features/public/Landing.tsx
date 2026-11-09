import { useApp } from '../../i18n/I18nProvider';
import { Accordion, Badge } from '../../components/ui';
import { Icon } from '../../components/icons/Icon';
import { ButtonLink } from '../../components/navigation';
import { HeroIllustration } from './HeroIllustration';
import { ProductTour } from './ProductTour';
import { ActivationSteps, FeatureCard, PubSection } from './sections';
import type { IconName } from '../../components/icons/Icon';

const FEATURE_ICONS: IconName[] = ['book', 'calendar', 'flag', 'map', 'clock', 'grad', 'alert', 'cards', 'folder', 'spark'];
const BENEFIT_ICONS: IconName[] = ['layers', 'map', 'bell', 'clock'];

/** P1-09 — public landing page. All copy from i18n; no prices, no invented contacts. */
export function Landing() {
  const { t } = useApp();
  return (
    <>
      <section className="pub-hero" aria-labelledby="page-title">
        <div className="pub-container pub-hero__inner">
          <div className="pub-hero__text">
            <h1 id="page-title" tabIndex={-1} className="pub-hero__title">{t('public.hero.title')}</h1>
            <p className="pub-hero__subtitle">{t('public.hero.subtitle')}</p>
            <div className="pub-row">
              <ButtonLink to="register" variant="primary" iconEnd="arrowNext">{t('public.hero.ctaPrimary')}</ButtonLink>
              <ButtonLink to="features">{t('public.hero.ctaSecondary')}</ButtonLink>
            </div>
            <ul className="pub-hero__points">
              {[1, 2, 3].map((n) => <li key={n}><Icon name="check" size={18} /> {t(`public.hero.p${n}`)}</li>)}
            </ul>
          </div>
          <HeroIllustration />
        </div>
      </section>

      <PubSection id="about" title={t('public.about.title')}>
        <p className="pub-lead">{t('public.about.text')}</p>
        <ul className="pub-questions">
          {[1, 2, 3].map((n) => <li key={n}>{t(`public.about.q${n}`)}</li>)}
        </ul>
      </PubSection>

      <PubSection id="benefits" title={t('public.benefits.title')} tone="tinted">
        <ul className="pub-grid pub-grid--4">
          {[1, 2, 3, 4].map((n) => <FeatureCard key={n} icon={BENEFIT_ICONS[n - 1]} title={t(`public.benefits.b${n}`)} desc={t(`public.benefits.b${n}d`)} />)}
        </ul>
      </PubSection>

      <PubSection id="features" title={t('public.features.title')} desc={t('public.features.desc')}>
        <ul className="pub-grid pub-grid--feature">
          {FEATURE_ICONS.map((ic, i) => <FeatureCard key={ic} icon={ic} title={t(`public.features.f${i + 1}`)} desc={t(`public.features.f${i + 1}d`)} />)}
        </ul>
      </PubSection>

      <PubSection id="tour" title={t('public.tour.title')} desc={t('public.tour.desc')} tone="tinted">
        <div className="pub-tour"><ProductTour /></div>
      </PubSection>

      <PubSection id="how" title={t('public.how.title')}>
        <ActivationSteps />
      </PubSection>

      <PubSection id="data-privacy" title={t('public.privacy.title')} tone="tinted">
        <ul className="pub-promises">
          {[1, 2, 3, 4].map((n) => <li key={n}><Icon name="shield" size={20} /><span>{t(`public.privacy.p${n}`)}</span></li>)}
        </ul>
      </PubSection>

      <PubSection id="pricing-info" title={t('public.pricing.title')}>
        <div className="pub-pricing">
          <p className="pub-lead">{t('public.pricing.desc')}</p>
          <p className="pub-row"><Badge tone="gold">{t('public.subscribe.pricesBadge')}</Badge> <span className="pub-muted">{t('public.pricing.pending')}</span></p>
          <ButtonLink to="subscribe" variant="primary" iconEnd="arrowNext">{t('public.pricing.cta')}</ButtonLink>
        </div>
      </PubSection>

      <PubSection id="faq" title={t('public.faq.title')} tone="tinted">
        <Accordion headingLevel={3} items={[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ id: `q${n}`, title: t(`public.faq.q${n}`), content: <p>{t(`public.faq.a${n}`)}</p> }))} />
      </PubSection>
    </>
  );
}
