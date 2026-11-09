import type { Change } from '../ui';
import { useState } from 'react';
import { Badge, Button, Card, Switch, TextArea, TextField } from '../../../components/ui';
import { whatsappUrl } from '../../../lib/whatsapp';
import type { Staff } from '../model';
import { useAdmin, type DispatchResult } from '../store';
import { AdminPage, SimTag, fieldError, useAdminText, useRun } from '../ui';

function ContactEditor({ st }: { st: Staff }) {
  const { t, tx } = useAdminText();
  const run = useRun();
  const [v, setV] = useState({ publicName: tx(st.publicName), whatsapp: st.whatsapp, hours: tx(st.hours), available: st.available });
  const [res, setRes] = useState<DispatchResult | null>(null);
  const save = () => setRes(run({ type: 'contact.update', staffId: st.id, ...v }, 'admin.contact.saved', { name: v.publicName }));
  return (
    <div className="ad-stack" data-testid={`contact-${st.id}`}>
      <TextField label={t('admin.contact.publicName')} value={v.publicName} name="publicName" onChange={(e: Change) => setV({ ...v, publicName: e.currentTarget.value })} error={fieldError(res, 'publicName', t)} />
      <TextField label={t('admin.contact.whatsapp')} hint={t('admin.contact.whatsappHint')} dir="ltr" inputMode="tel" value={v.whatsapp} name="whatsapp" onChange={(e: Change) => setV({ ...v, whatsapp: e.currentTarget.value })} error={fieldError(res, 'whatsapp', t)} />
      <TextField label={t('admin.contact.hours')} value={v.hours} name="hours" onChange={(e: Change) => setV({ ...v, hours: e.currentTarget.value })} maxLength={120} />
      <Switch label={t('admin.contact.available')} checked={v.available} onChange={(x) => setV({ ...v, available: x })} />
      <div className="ad-actions"><Button variant="primary" onClick={save} data-testid="save-contact">{t('admin.common.save')}</Button></div>
    </div>
  );
}

/** What a student would see on the public contact card (preview only). */
function PreviewCard({ st, message }: { st: Staff; message: string }) {
  const { t, tx } = useAdminText();
  const url = st.whatsapp ? whatsappUrl(st.whatsapp, message) : null;
  return (
    <div className="ad-contact-preview" data-testid={`preview-${st.id}`}>
      <p className="ad-contact-preview__name">{tx(st.publicName)} <Badge tone={st.available ? 'success' : 'neutral'}>{t(st.available ? 'admin.contact.isAvailable' : 'admin.contact.isAway')}</Badge></p>
      <p className="ad-small ad-muted">{tx(st.hours) || t('admin.contact.noHours')}</p>
      {url
        ? <a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={url} target="_blank" rel="noopener noreferrer"><span className="ui-btn__label">{t('admin.contact.open')}</span></a>
        : <p className="ad-small ad-muted">{t('admin.contact.noNumber')}</p>}
    </div>
  );
}

export function ContactPage() {
  const { t, tx } = useAdminText();
  const { state, can, me } = useAdmin();
  const run = useRun();
  const manage = can('contact.manage');
  const [msg, setMsg] = useState(tx(state.settings.openingMessage));
  const [res, setRes] = useState<DispatchResult | null>(null);
  const list = manage ? state.staff.filter((s) => s.active) : state.staff.filter((s) => s.id === me?.id);
  const message = tx(state.settings.openingMessage);
  return (
    <AdminPage title={t('admin.nav.contact')} description={t(manage ? 'admin.contact.desc' : 'admin.contact.descOwn')} badge={<SimTag />}>
      <p className="ad-callout">{t('admin.contact.publicNote')}</p>
      {manage && (
        <Card title={t('admin.contact.messageTitle')} headingLevel={2}>
          <div className="ad-stack">
            <TextArea label={t('admin.contact.message')} hint={t('admin.contact.messageHint')} value={msg} onChange={(e: Change) => setMsg(e.currentTarget.value)} rows={2} maxLength={500} name="openingMessage" error={fieldError(res, 'openingMessage', t)} />
            <div className="ad-actions"><Button variant="primary" onClick={() => setRes(run({ type: 'contact.message', openingMessage: msg }, 'admin.contact.messageSaved'))}>{t('admin.common.save')}</Button></div>
          </div>
        </Card>
      )}
      <ul className="ad-cards">
        {list.map((s) => (
          <li key={s.id}>
            <Card title={tx(s.name)} meta={t(`admin.roles.${s.role}`)} headingLevel={2}>
              <div className="ad-grid">
                {manage ? <ContactEditor key={`${s.whatsapp}|${s.available}|${tx(s.publicName)}`} st={s} /> : (
                  <div className="ad-stack" data-testid="own-availability">
                    <Switch label={t('admin.contact.available')} checked={s.available}
                      onChange={(x) => run({ type: 'contact.availability', staffId: s.id, available: x }, 'admin.contact.availabilitySaved')} />
                    <p className="ad-small ad-muted">{t('admin.contact.ownOnly')}</p>
                  </div>
                )}
                <div className="ad-stack"><p className="ad-small"><strong>{t('admin.contact.preview')}</strong></p><PreviewCard st={s} message={message} /></div>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </AdminPage>
  );
}
