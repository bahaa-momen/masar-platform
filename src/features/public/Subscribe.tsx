import { useApp } from '../../i18n/I18nProvider';
import { Badge, Card } from '../../components/ui';
import { Icon } from '../../components/icons/Icon';
import { ButtonLink } from '../../components/navigation';
import { ContactChannels } from './ContactChannels';
import { ActivationSteps } from './sections';
import { formatInteger } from '../../lib/format';
import { READ_ONLY_WINDOW_HOURS } from '../../config/subscription';


/** P1-10 — subscription & contact page. No prices (D-11 deferred), no invented contacts. */
export function Subscribe() {
  const { t, fmt } = useApp();
  return (
    <div className="pub-page">
      <div className="pub-container pub-page__head">
        <h1 id="page-title" tabIndex={-1}>{t('public.subscribe.title')}</h1>
        <p className="pub-lead">{t('public.subscribe.lead')}</p>
      </div>
      <div className="pub-container pub-subscribe">
        <Card title={t('public.subscribe.included')} headingLevel={2} accentColor="brand">
          <ul className="pub-checklist">
            {[1, 2, 3, 4].map((n) => <li key={n}><Icon name="check" size={18} /> {t(`public.subscribe.i${n}`)}</li>)}
          </ul>
        </Card>
        <Card title={t('public.subscribe.steps')} headingLevel={2}>
          <ActivationSteps headingLevel={3} />
        </Card>
        <Card title={t('public.subscribe.prices')} headingLevel={2} actions={<Badge tone="gold">{t('public.subscribe.pricesBadge')}</Badge>}>
          <p>{t('public.subscribe.pricesText')}</p>
        </Card>
        <Card title={t('public.subscribe.expiry')} headingLevel={2} actions={<Badge tone="success">{t('public.subscribe.expiryBadge')}</Badge>}>
          <p>{t('public.subscribe.expiryText', { hours: formatInteger(READ_ONLY_WINDOW_HOURS, fmt) })}</p>
        </Card>
        <section className="pub-subscribe__contact" aria-labelledby="contact-title">
          <h2 id="contact-title">{t('public.subscribe.contact')}</h2>
          <p className="pub-muted">{t('public.subscribe.contactDesc')}</p>
          <ContactChannels />
        </section>
        <Card className="pub-subscribe__cta" accentColor="gold">
          <p>{t('public.subscribe.ctaDesc')}</p>
          <div><ButtonLink to="register" variant="primary" iconEnd="arrowNext">{t('public.subscribe.cta')}</ButtonLink></div>
        </Card>
      </div>
    </div>
  );
}
