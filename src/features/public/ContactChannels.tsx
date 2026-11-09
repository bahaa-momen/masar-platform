import { useApp } from '../../i18n/I18nProvider';
import { Badge, Button, Card } from '../../components/ui';
import { EmptyState } from '../../components/states';
import { Icon } from '../../components/icons/Icon';
import { contactChannels, type ContactChannel } from '../../config/contact';
import { whatsappUrl } from '../../lib/whatsapp';

/**
 * WhatsApp contact options. With no configured channels it shows an honest empty
 * state and a disabled button with its reason — never a placeholder number.
 */
export function ContactChannels({ channels = contactChannels }: { channels?: ContactChannel[] }) {
  const { t, brandName } = useApp();
  const message = t('public.subscribe.waMessage', { name: brandName });
  if (!channels.length) {
    return (
      <div className="pub-stack">
        <EmptyState icon="chat" title={t('public.subscribe.emptyTitle')} description={t('public.subscribe.emptyDesc')} />
        <div><Button variant="primary" icon="chat" disabledReason={t('public.subscribe.whatsappReason')}>{t('public.subscribe.whatsapp')}</Button></div>
      </div>
    );
  }
  return (
    <ul className="pub-grid pub-grid--2 pub-channels">
      {channels.map((c) => {
        const url = c.available ? whatsappUrl(c.whatsapp, message) : null;
        return (
          <li key={c.id}>
            <Card title={c.displayName} meta={t('public.subscribe.hours', { hours: c.hours })}>
              <Badge tone={c.available ? 'success' : 'neutral'}>{c.available ? t('public.subscribe.available') : t('public.subscribe.unavailable')}</Badge>
              {url ? (
                <a className="ui-btn ui-btn--primary ui-btn-link" href={url} target="_blank" rel="noopener noreferrer"><Icon name="chat" /> <span className="ui-btn__label">{t('public.subscribe.whatsapp')}</span></a>
              ) : (
                <div><Button icon="chat" disabledReason={c.available ? t('public.subscribe.whatsappReason') : t('public.subscribe.unavailable')}>{t('public.subscribe.whatsapp')}</Button></div>
              )}
            </Card>
          </li>
        );
      })}
    </ul>
  );
}
