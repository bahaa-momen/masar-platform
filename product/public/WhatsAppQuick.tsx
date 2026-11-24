import { useContext } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Icon } from '../../src/components/icons/Icon';
import { LiveContactContext } from '../../src/features/public/ContactChannels';
import { whatsappUrl } from '../../src/lib/whatsapp';

/**
 * 13H (owner, 2026-11-24): WhatsApp within reach without scrolling to the bottom — in the site header,
 * under the hero, and under the sign-in / sign-up card. The number is the one the owner set in "Contact"
 * (her own supervisor first, then whoever is available); with no number nothing shows (never an invented one).
 */
function useWhatsAppUrl(): string | null {
  const { t, brandName } = useApp();
  const live = useContext(LiveContactContext);
  const channels = live?.channels ?? [];
  const c = channels.find((x) => x.mine) ?? channels.find((x) => x.available) ?? channels[0];
  if (!c) return null;
  return whatsappUrl(c.whatsapp, live?.message.trim() || t('public.subscribe.waMessage', { name: brandName }));
}

/** The header button: a round icon (a word made the menu wrap to two lines); its name is the label and the tooltip. */
export function HeaderWhatsApp() {
  const { t } = useApp();
  const url = useWhatsAppUrl();
  if (!url) return null;
  return (
    <a className="ui-btn ui-btn--secondary ui-btn-link pub-header__wa" href={url} target="_blank" rel="noopener noreferrer"
      aria-label={t('product.contactQuick.header')} title={t('product.contactQuick.header')} data-testid="header-whatsapp">
      <Icon name="chat" size={18} />
    </a>
  );
}

/** A quiet line: under the hero's buttons, and under the sign-in / sign-up / reset card. */
export function WhatsAppHelp({ testId = 'auth-whatsapp' }: { testId?: string }) {
  const { t } = useApp();
  const url = useWhatsAppUrl();
  if (!url) return null;
  return (
    <p className="wa-help" data-testid={testId}>
      <span>{t('product.contactQuick.question')}</span>{' '}
      <a href={url} target="_blank" rel="noopener noreferrer"><Icon name="chat" size={16} /> {t('product.contactQuick.link')}</a>
    </p>
  );
}

export function HeroWhatsApp() { return <WhatsAppHelp testId="hero-whatsapp" />; }
