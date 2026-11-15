import { useCallback, useEffect, useId, useLayoutEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Modal, TextArea, TextField, useToast } from '../../src/components/ui';
import { EmptyState } from '../../src/components/states';
import { useAdmin } from '../../src/features/admin/store';
import { useProductAuth } from '../auth/ProductAuth';
import { VERSE_MAX, VERSE_SECTIONS, loadVersesAdmin, saveVerse, toAnnError, verseErrors, type AdminVerse } from './announcementsApi';

/**
 * Phase 10E (Q-86 a) — the verses at the top of the student's sections, managed by staff holding
 * announcements.manage (the owner by default). The text is pasted from quran.com exactly as it is
 * there (Uthmani script) — never retyped; a verse reaches students only once approved, and can be
 * hidden at any time. Every change is the audited admin_verse_save.
 */
const V = 'product.admin.verses';
type Dialog = { kind: 'add' } | { kind: 'edit'; verse: AdminVerse } | null;

export function Verses() {
  const { t } = useApp();
  const { client } = useProductAuth();
  const { reset } = useAdmin();
  const toast = useToast();
  const [list, setList] = useState<AdminVerse[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setList(await loadVersesAdmin(client)); setFailed(false); } catch { setFailed(true); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  const done = async (msg: string) => { toast.show(msg, 'success'); await load(); reset(); };
  const change = async (v: AdminVerse, p: Partial<Pick<AdminVerse, 'approved' | 'active'>>, msg: string) => {
    setBusy(v.id);
    try { const { id, ...rest } = v; await saveVerse(client, id, { ...rest, ...p }); await done(t(msg)); }
    catch (e) { toast.show(t(`${V}.errors.${toAnnError(e).code}`), 'error'); }
    setBusy(null);
  };
  return (
    <Card title={t(`${V}.title`)} headingLevel={2} data-testid="verses-admin"
      actions={<Button size="sm" variant="primary" icon="plus" onClick={() => setDialog({ kind: 'add' })} disabledReason={list === null ? t(`${V}.loading`) : undefined} data-testid="verse-add">{t(`${V}.add`)}</Button>}>
      <div className="ad-stack">
        <p className="ad-small ad-muted">{t(`${V}.desc`)}</p>
        {failed && <p className="ad-callout" role="alert">{t(`${V}.loadError`)}</p>}
        {list && !list.length && <EmptyState icon="star" title={t(`${V}.empty`)} />}
        {list && list.length > 0 && (
          <ul className="an-list" data-testid="verse-list">
            {list.map((x) => (
              <li key={x.id} className="an-tip" data-verse={x.id} data-approved={x.approved ? 'true' : 'false'} data-active={x.active ? 'true' : 'false'}>
                <p className="an-text" lang="ar" dir="rtl"><bdi>{x.body}</bdi></p>
                <p className="ad-small an-meta">
                  <bdi>{x.ref}</bdi>{' · '}{x.sections.map((s) => t(`${V}.section.${s}`)).join(t(`${V}.sep`))}{' '}
                  {!x.approved && <Badge tone="gold">{t(`${V}.notApproved`)}</Badge>}{' '}
                  {!x.active && <Badge tone="neutral">{t(`${V}.hidden`)}</Badge>}
                </p>
                <div className="an-tip__actions">
                  <Button size="sm" icon="edit" onClick={() => setDialog({ kind: 'edit', verse: x })} data-testid="verse-edit">{t(`${V}.edit`)}</Button>
                  {!x.approved && <Button size="sm" variant="primary" icon="check" loading={busy === x.id} onClick={() => { void change(x, { approved: true }, `${V}.approvedToast`); }} data-testid="verse-approve">{t(`${V}.approve`)}</Button>}
                  <Button size="sm" loading={busy === x.id} onClick={() => { void change(x, { active: !x.active }, x.active ? `${V}.hiddenToast` : `${V}.shownToast`); }} data-testid="verse-toggle">{t(x.active ? `${V}.hide` : `${V}.show`)}</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <VerseDialog dialog={dialog} onClose={() => setDialog(null)} onDone={done} />
    </Card>
  );
}

function VerseDialog({ dialog, onClose, onDone }: { dialog: Dialog; onClose: () => void; onDone: (msg: string) => Promise<void> }) {
  const { t } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const formId = useId();
  const [sections, setSections] = useState<string[]>([]);
  const [surah, setSurah] = useState('');
  const [ayah, setAyah] = useState('');
  const [partial, setPartial] = useState(false);
  const [body, setBody] = useState('');
  const [ref, setRef] = useState('');
  const [approved, setApproved] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    if (!dialog) return;
    const x = dialog.kind === 'edit' ? dialog.verse : null;
    setSections(x?.sections ?? []); setSurah(x ? String(x.surah) : ''); setAyah(x?.ayah ?? ''); setPartial(x?.partial ?? false);
    setBody(x?.body ?? ''); setRef(x?.ref ?? ''); setApproved(x?.approved ?? false); setTried(false);
  }, [dialog]);
  const errs = verseErrors({ sections, surah, ayah, body, ref });
  const e = (k: keyof typeof errs) => (tried && errs[k] ? t(`${V}.v.${errs[k]}`) : undefined);
  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    setTried(true);
    if (!dialog || Object.keys(errs).length || busy) return;
    setBusy(true);
    try {
      await saveVerse(client, dialog.kind === 'edit' ? dialog.verse.id : null,
        { sections, surah: Number(surah), ayah, partial, body, ref, approved, active: dialog.kind === 'edit' ? dialog.verse.active : true });
      onClose(); await onDone(t(dialog.kind === 'edit' ? `${V}.saved` : `${V}.added`));
    } catch (x) { toast.show(t(`${V}.errors.${toAnnError(x).code}`), 'error'); }
    setBusy(false);
  };
  return (
    <Modal open={Boolean(dialog)} onClose={onClose} title={t(dialog?.kind === 'edit' ? `${V}.editTitle` : `${V}.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${V}.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} data-testid="verse-save">{t(`${V}.save`)}</Button>
      </>}>
      <form id={formId} noValidate onSubmit={submit} className="ad-stack" data-testid="verse-form">
        <p className="ad-small ad-callout">{t(`${V}.copyRule`)}</p>
        <TextArea name="verse-body" rows={3} maxLength={VERSE_MAX} lang="ar" dir="rtl" label={t(`${V}.body`)} hint={t(`${V}.bodyHint`)} value={body}
          error={e('body')} onChange={(x: ChangeEvent<HTMLTextAreaElement>) => setBody(x.target.value)} />
        <div className="ad-row">
          <TextField name="verse-surah" inputMode="numeric" dir="ltr" label={t(`${V}.surah`)} value={surah} error={e('surah')} onChange={(x: ChangeEvent<HTMLInputElement>) => setSurah(x.target.value)} />
          <TextField name="verse-ayah" dir="ltr" label={t(`${V}.ayah`)} hint={t(`${V}.ayahHint`)} value={ayah} error={e('ayah')} onChange={(x: ChangeEvent<HTMLInputElement>) => setAyah(x.target.value)} />
          <TextField name="verse-ref" lang="ar" dir="rtl" label={t(`${V}.ref`)} hint={t(`${V}.refHint`)} value={ref} error={e('ref')} onChange={(x: ChangeEvent<HTMLInputElement>) => setRef(x.target.value)} />
        </div>
        <Checkbox name="verse-partial" label={t(`${V}.partial`)} checked={partial} onChange={(x: ChangeEvent<HTMLInputElement>) => setPartial(x.target.checked)} />
        <fieldset className="ad-stack" data-testid="verse-sections">
          <legend className="ui-field__label">{t(`${V}.sections`)}</legend>
          {VERSE_SECTIONS.map((s) => (
            <Checkbox key={s} name={`verse-section-${s}`} label={t(`${V}.section.${s}`)} checked={sections.includes(s)}
              onChange={(x: ChangeEvent<HTMLInputElement>) => setSections((cur) => (x.target.checked ? [...cur, s] : cur.filter((k) => k !== s)))} />
          ))}
          {e('sections') && <p className="ui-field__error" role="alert">{e('sections')}</p>}
        </fieldset>
        {body.trim() && <figure className="an-tip" data-testid="verse-preview"><p className="an-text" lang="ar" dir="rtl"><bdi>{body.trim()}</bdi></p><figcaption className="ad-small" lang="ar" dir="rtl">{ref.trim()}</figcaption></figure>}
        <Checkbox name="verse-approved" label={t(`${V}.approvedLabel`)} checked={approved} onChange={(x: ChangeEvent<HTMLInputElement>) => setApproved(x.target.checked)} />
      </form>
    </Modal>
  );
}
