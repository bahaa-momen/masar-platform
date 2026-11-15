import { useCallback, useEffect, useId, useLayoutEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Modal, Select, TextArea, useToast } from '../../src/components/ui';
import { EmptyState } from '../../src/components/states';
import { useAdmin } from '../../src/features/admin/store';
import { useProductAuth } from '../auth/ProductAuth';
import { TIP_MAX, TIP_OCCASIONS, loadTipsAdmin, saveTip, toAnnError, type AdminTip, type TipOccasion } from './announcementsApi';

/**
 * Phase 8C (Q-65 c) — the daily tips, managed on the Announcements page by staff holding
 * announcements.manage: list, add, edit, turn off / on. Every change is the audited admin_tip_save.
 * A tip is general advice attributed to no one; the student sees one a day on her home page.
 */
const T = 'product.admin.tips';
type Dialog = { kind: 'add' } | { kind: 'edit'; tip: AdminTip } | null;

export function Tips() {
  const { t } = useApp();
  const { client } = useProductAuth();
  const { reset } = useAdmin();
  const toast = useToast();
  const [list, setList] = useState<AdminTip[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [filter, setFilter] = useState<TipOccasion | 'all'>('all');
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setList(await loadTipsAdmin(client)); setFailed(false); } catch { setFailed(true); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  const done = async (msg: string) => { toast.show(msg, 'success'); await load(); reset(); };
  const flip = async (tip: AdminTip) => {
    setBusy(tip.id);
    try { await saveTip(client, tip.id, { body: tip.body, occasion: tip.occasion, active: !tip.active }); await done(t(tip.active ? `${T}.turnedOff` : `${T}.turnedOn`)); }
    catch (e) { toast.show(t(`${T}.errors.${toAnnError(e).code}`), 'error'); }
    setBusy(null);
  };
  const shown = (list ?? []).filter((x) => filter === 'all' || x.occasion === filter);
  return (
    <Card title={t(`${T}.title`)} headingLevel={2} data-testid="tips-admin"
      actions={<Button size="sm" variant="primary" icon="plus" onClick={() => setDialog({ kind: 'add' })} disabledReason={list === null ? t(`${T}.loading`) : undefined} data-testid="tip-add">{t(`${T}.add`)}</Button>}>
      <div className="ad-stack">
        <p className="ad-small ad-muted">{t(`${T}.desc`)}</p>
        {failed && <p className="ad-callout" role="alert">{t(`${T}.loadError`)}</p>}
        {list && (
          <Select label={t(`${T}.filter`)} value={filter} onChange={(ev: ChangeEvent<HTMLSelectElement>) => setFilter(ev.target.value as TipOccasion | 'all')} data-testid="tip-filter"
            options={[{ value: 'all', label: t(`${T}.all`, { n: String(list.length) }) }, ...TIP_OCCASIONS.map((o) => ({ value: o, label: t(`${T}.occasion.${o}`) }))]} />
        )}
        {list && !shown.length && <EmptyState icon="star" title={t(`${T}.empty`)} />}
        {shown.length > 0 && (
          <ul className="an-list" data-testid="tip-list">
            {shown.map((x) => (
              <li key={x.id} className="an-tip" data-tip={x.id} data-active={x.active ? 'true' : 'false'}>
                <p className="an-text"><bdi>{x.body}</bdi></p>
                <p className="ad-small an-meta">
                  <Badge tone="neutral">{t(`${T}.occasion.${x.occasion}`)}</Badge>{' '}
                  {!x.active && <Badge tone="gold">{t(`${T}.off`)}</Badge>}
                </p>
                <div className="an-tip__actions">
                  <Button size="sm" icon="edit" onClick={() => setDialog({ kind: 'edit', tip: x })} data-testid="tip-edit">{t(`${T}.edit`)}</Button>
                  <Button size="sm" loading={busy === x.id} onClick={() => { void flip(x); }} data-testid="tip-toggle">{t(x.active ? `${T}.turnOff` : `${T}.turnOn`)}</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <TipDialog dialog={dialog} onClose={() => setDialog(null)} onDone={done} />
    </Card>
  );
}

function TipDialog({ dialog, onClose, onDone }: { dialog: Dialog; onClose: () => void; onDone: (msg: string) => Promise<void> }) {
  const { t } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const formId = useId();
  const [body, setBody] = useState('');
  const [occasion, setOccasion] = useState<TipOccasion>('general');
  const [active, setActive] = useState(true);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    if (!dialog) return;
    const x = dialog.kind === 'edit' ? dialog.tip : null;
    setBody(x?.body ?? ''); setOccasion(x?.occasion ?? 'general'); setActive(x?.active ?? true); setTried(false);
  }, [dialog]);
  const err = !body.trim() ? 'required' : body.trim().length > TIP_MAX ? 'tooLong' : [...body.trim()].some((c) => c.charCodeAt(0) < 32) ? 'lines' : undefined;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!dialog || err || busy) return;
    setBusy(true);
    try { await saveTip(client, dialog.kind === 'edit' ? dialog.tip.id : null, { body, occasion, active }); onClose(); await onDone(t(dialog.kind === 'edit' ? `${T}.saved` : `${T}.added`)); }
    catch (x) { toast.show(t(`${T}.errors.${toAnnError(x).code}`), 'error'); }
    setBusy(false);
  };
  return (
    <Modal open={Boolean(dialog)} onClose={onClose} title={t(dialog?.kind === 'edit' ? `${T}.editTitle` : `${T}.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${T}.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} data-testid="tip-save">{t(`${T}.save`)}</Button>
      </>}>
      <form id={formId} noValidate onSubmit={submit} className="ad-stack" data-testid="tip-form">
        <TextArea name="tip-body" rows={3} maxLength={TIP_MAX} label={t(`${T}.body`)} hint={t(`${T}.bodyHint`)} value={body}
          error={tried && err ? t(`${T}.v.${err}`) : undefined} onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => setBody(ev.target.value)} />
        <Select label={t(`${T}.occasionLabel`)} value={occasion} onChange={(ev: ChangeEvent<HTMLSelectElement>) => setOccasion(ev.target.value as TipOccasion)} data-testid="tip-occasion"
          options={TIP_OCCASIONS.map((o) => ({ value: o, label: t(`${T}.occasion.${o}`) }))} />
        <Checkbox label={t(`${T}.activeLabel`)} checked={active} onChange={(ev: ChangeEvent<HTMLInputElement>) => setActive(ev.target.checked)} data-testid="tip-active" />
      </form>
    </Modal>
  );
}
