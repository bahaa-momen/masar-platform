import { createContext, useContext } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Badge, Button, Card } from '../../components/ui';
import { EmptyState } from '../../components/states';
import { Icon } from '../../components/icons/Icon';
import { contactChannels, type ContactChannel } from '../../config/contact';
import { whatsappUrl } from '../../lib/whatsapp';

/** Phase 10B: the real product passes the channels the owner set (contact_channels()); the preview passes none. */
export interface LiveContact { channels: Array<ContactChannel & { mine?: boolean }>; message: string; /** Phase 10C: a signed-in student can also write a ticket. */ support?: boolean }
export const LiveContactContext = createContext<LiveContact | null>(null);

/**
 * WhatsApp contact options. With no configured channels it shows an honest empty
 * state and a disabled button with its reason — never a placeholder number.
 * Phase 10B (Q-80 a): a supervisor who is not available now still shows, with a note.
 */
export function ContactChannels({ channels: given }: { channels?: ContactChannel[] }) {
  const { t } = useApp();
  const live = useContext(LiveContactContext);
  if (!live?.support) return <Channels given={given} />;
  return (
    <div className="pub-stack">
      <Channels given={given} />
      <p><a className="ui-btn ui-btn--secondary ui-btn-link" href="#support" data-testid="contact-support"><Icon name="ticket" /> <span className="ui-btn__label">{t('public.subscribe.ticket')}</span></a></p>
    </div>
  );
}

function Channels({ given }: { given?: ContactChannel[] }) {
  const { t, brandName } = useApp();
  const live = useContext(LiveContactContext);
  const channels: Array<ContactChannel & { mine?: boolean }> = given ?? live?.channels ?? contactChannels;
  const message = live?.message.trim() || t('public.subscribe.waMessage', { name: brandName });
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
        // Phase 10B (Q-80 a): the number works even when not available now — the badge and note say so
        const url = live ? whatsappUrl(c.whatsapp, message) : (c.available ? whatsappUrl(c.whatsapp, message) : null);
        return (
          <li key={c.id} data-channel={c.id} data-mine={c.mine ? 'true' : undefined}>
            <Card title={c.displayName} meta={c.hours ? t('public.subscribe.hours', { hours: c.hours }) : undefined}>
              <Badge tone={c.available ? 'success' : 'neutral'}>{c.available ? t('public.subscribe.available') : t('public.subscribe.unavailable')}</Badge>
              {c.mine && <Badge tone="brand">{t('public.subscribe.yours')}</Badge>}
              {live && !c.available && <p className="pub-muted">{t('public.subscribe.laterReply')}</p>}
              {url ? (
                <a className={`ui-btn ${c.available ? 'ui-btn--primary' : 'ui-btn--secondary'} ui-btn-link`} href={url} target="_blank" rel="noopener noreferrer" data-testid="whatsapp-link"><Icon name="chat" /> <span className="ui-btn__label">{t('public.subscribe.whatsapp')}</span></a>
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
