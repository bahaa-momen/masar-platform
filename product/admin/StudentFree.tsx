import { useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Button, RadioGroup, TextField, useToast } from '../../src/components/ui';
import { useAdmin } from '../../src/features/admin/store';
import { useAdminText } from '../../src/features/admin/ui';
import { formatNumber } from '../../src/lib/format';
import { useProductAuth } from '../auth/ProductAuth';
import { loadStudentFree, saveStudentFree, type FreeOverride } from '../pricing/api';

/**
 * Phase 13M-1 (owner, 2026-11-30): the free plan for one student — follow the platform's switch, always
 * allowed (even while the owner has it off), or withdrawn (read-only unless she has paid time).
 * subscriptions.manage only; audited by the database. Nothing is deleted either way, and no academic
 * content is read here: only her state and how many courses are running.
 */
const K = 'product.admin.freeStudent';
type Choice = 'follow' | 'allow' | 'deny';
const toChoice = (a: FreeOverride): Choice => (a === true ? 'allow' : a === false ? 'deny' : 'follow');
const toAllowed = (c: Choice): FreeOverride => (c === 'allow' ? true : c === 'deny' ? false : null);

export function StudentFree({ studentId }: { studentId: string }) {
  const { t, fmt } = useAdminText();
  const { can } = useAdmin();
  const { client } = useProductAuth();
  const toast = useToast();
  const [info, setInfo] = useState<{ choice: Choice; state: string; running: number } | null>(null);
  const [choice, setChoice] = useState<Choice>('follow');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const allowed = can('subscriptions.manage');
  useEffect(() => {
    if (!allowed) return undefined;
    let alive = true;
    loadStudentFree(client, studentId).then((x) => {
      if (!alive) return;
      setInfo({ choice: toChoice(x.allowed), state: x.state, running: x.coursesRunning }); setChoice(toChoice(x.allowed));
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [client, studentId, allowed]);
  if (!allowed || !info) return null;
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await saveStudentFree(client, studentId, toAllowed(choice), note.trim());
      const x = await loadStudentFree(client, studentId);
      setInfo({ choice: toChoice(x.allowed), state: x.state, running: x.coursesRunning }); setNote('');
      toast.show(t(`${K}.saved`), 'success');
    } catch { toast.show(t(`${K}.error`), 'error'); }
    setBusy(false);
  };
  const stateKey = ['free', 'active', 'read_only', 'suspended'].includes(info.state) ? info.state : 'none';
  return (
    <div className="ad-stack" data-testid="student-free" data-choice={info.choice} data-state={info.state}>
      <p className="ad-small">{t(`${K}.state`, { state: t(`${K}.states.${stateKey}`) })} · {t(`${K}.running`, { n: formatNumber(info.running, fmt) })}</p>
      <RadioGroup name={`free-${studentId}`} legend={t(`${K}.title`)} value={choice}
        onChange={(v: string) => setChoice(v as Choice)}
        options={(['follow', 'allow', 'deny'] as const).map((c) => ({ value: c, label: t(`${K}.${c}`) }))} />
      <p className="ad-small ad-muted">{t(`${K}.hint`)}</p>
      <TextField name={`free-note-${studentId}`} label={t(`${K}.note`)} value={note} maxLength={300}
        onChange={(e: ChangeEvent<HTMLInputElement>) => setNote(e.target.value)} />
      <div><Button size="sm" variant="primary" loading={busy} disabled={choice === info.choice && !note.trim()} onClick={() => { void save(); }} data-testid="student-free-save">{t(`${K}.save`)}</Button></div>
    </div>
  );
}
