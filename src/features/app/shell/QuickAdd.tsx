import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useApp } from '../../../i18n/I18nProvider';
import { Button, Menu, Modal, Select, TextArea, TextField } from '../../../components/ui';
import { SimulatedNotice } from '../../../components/states';
import { Icon, type IconName } from '../../../components/icons/Icon';
import { useQuery } from '../../../services/data/DataGate';
import { useWriteReason } from '../common';

export type QuickKind = 'task' | 'exam' | 'lecture' | 'note';
const KINDS: Array<{ id: QuickKind; icon: IconName }> = [
  { id: 'task', icon: 'tasks' }, { id: 'exam', icon: 'flag' }, { id: 'lecture', icon: 'layers' }, { id: 'note', icon: 'edit' },
];

/** "+" menu in the top bar, or an inline list in the mobile sheet. */
export function QuickAddMenu({ onPick, inline = false }: { onPick: (k: QuickKind) => void; inline?: boolean }) {
  const { t } = useApp();
  if (inline) {
    return (
      <ul className="st-quick__list">
        {KINDS.map((k) => (
          <li key={k.id}><Button fullWidth icon={k.icon} onClick={() => onPick(k.id)}>{t(`student.quick.${k.id}`)}</Button></li>
        ))}
      </ul>
    );
  }
  return <Menu label={t('student.quick.short')} icon="plus" items={KINDS.map((k) => ({ id: k.id, label: t(`student.quick.${k.id}`), icon: k.icon, onSelect: () => onPick(k.id) }))} />;
}

interface FormState { title: string; course: string; date: string; time: string; body: string }
const EMPTY: FormState = { title: '', course: '', date: '', time: '', body: '' };

/** A form the student can fill and check (A-1); saving stays unavailable with a stated reason. */
export function QuickAddDialog({ kind, onClose }: { kind: QuickKind | null; onClose: () => void }) {
  const { t } = useApp();
  const reason = useWriteReason();
  const [v, setV] = useState<FormState>(EMPTY);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [checked, setChecked] = useState(false);
  useEffect(() => { setV(EMPTY); setTouched({}); setChecked(false); }, [kind]);
  const courses = useQuery((r) => r.courses.list());
  if (!kind) return null;

  const needsCourse = kind !== 'task';
  const needsDate = kind !== 'note';
  const errors: Partial<Record<keyof FormState, string>> = {};
  const title = v.title.trim();
  if (!title) errors.title = t('student.form.required');
  else if (title.length < 3) errors.title = t('student.form.tooShort', { n: 3 });
  else if (title.length > 120) errors.title = t('student.form.tooLong', { n: 120 });
  if (needsCourse && !v.course) errors.course = t('student.form.pickCourse');
  if (needsDate && !v.date) errors.date = t('student.form.required');
  if (kind === 'note' && v.body.length > 2000) errors.body = t('student.form.tooLong', { n: 2000 });
  const show = (f: keyof FormState) => ((touched[f] || checked) ? errors[f] : undefined);
  const set = (f: keyof FormState) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [f]: e.target.value }));
  const blur = (f: keyof FormState) => () => setTouched((s) => ({ ...s, [f]: true }));
  const ok = Object.keys(errors).length === 0;
  const courseOptions = courses.status === 'ok' ? courses.data.map((c) => ({ value: c.id, label: c.name })) : [];

  return (
    <Modal open onClose={onClose} title={t(`student.quick.${kind}`)} footer={(
      <div className="st-form__foot">
        <Button onClick={onClose}>{t('student.form.close')}</Button>
        <Button variant="secondary" icon="check" onClick={() => setChecked(true)}>{t('student.form.check')}</Button>
        <Button variant="primary" disabledReason={reason}>{t('student.form.save')}</Button>
      </div>
    )}>
      <form className="st-form" noValidate onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); setChecked(true); }} aria-describedby="quick-note">
        <div id="quick-note"><SimulatedNotice title={t('student.form.previewTitle')} description={reason} /></div>
        <TextField label={t('student.form.title')} required value={v.title} onChange={set('title')} onBlur={blur('title')} error={show('title')} maxLength={200} />
        <Select label={t('student.form.course')} required={needsCourse} value={v.course} onChange={set('course')} onBlur={blur('course')} error={show('course')}
          placeholder={needsCourse ? t('student.form.choose') : t('student.common.general')} options={courseOptions} />
        {needsDate && (
          <div className="st-form__row">
            <TextField label={t('student.form.date')} type="date" required value={v.date} onChange={set('date')} onBlur={blur('date')} error={show('date')} />
            <TextField label={t('student.form.time')} type="time" value={v.time} onChange={set('time')} />
          </div>
        )}
        {kind === 'note' && <TextArea label={t('student.form.body')} value={v.body} onChange={set('body')} onBlur={blur('body')} error={show('body')} rows={5} />}
        {checked && (
          <p className={ok ? 'st-form__ok' : 'st-form__bad'} role="status">
            <Icon name={ok ? 'check' : 'alert'} size={16} /> {ok ? t('student.form.valid') : t('student.form.invalid', { n: Object.keys(errors).length })}
          </p>
        )}
      </form>
    </Modal>
  );
}
