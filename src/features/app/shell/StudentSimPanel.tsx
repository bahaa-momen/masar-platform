import { useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../i18n/I18nProvider';
import { Button, Modal, Segmented, Switch, TextField } from '../../../components/ui';
import { SimulatedNotice } from '../../../components/states';
import { SimulationPanel } from '../../auth/SimulationPanel';
import { useClock } from '../../../lib/clock';
import { instantFromWall, zonedParts } from '../../../lib/tz';
import { useStudentPrefs, type WeekStart } from '../state';
import { environmentCheck } from '../files/session';
import { pdfWorkerMode } from '../files/pdf';
import type { GradingScheme } from '../../../services/data/types';

export const TIME_ZONES = ['Asia/Hebron', 'Asia/Gaza', 'Asia/Amman'] as const;
const pad = (n: number) => String(n).padStart(2, '0');

/** Review-only controls for the 1D preview. Everything here is session state and is lost on reload. */
export function StudentSimPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, settings, update } = useApp();
  const clock = useClock();
  const { prefs, setPrefs } = useStudentPrefs();
  const tz = settings.timeZone;
  const z = zonedParts(new Date(clock.reference), tz);
  const wall = `${z.year}-${pad(z.month)}-${pad(z.day)}T${pad(z.hour)}:${pad(z.minute)}`;
  const [draft, setDraft] = useState(wall);
  useEffect(() => { setDraft(wall); }, [wall]);
  const [env, setEnv] = useState<{ blobImage: boolean; worker: boolean } | null>(null);
  const runEnv = async () => { setEnv(null); setEnv(await environmentCheck()); };
  const applyDraft = () => {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(draft);
    if (!m) return;
    clock.setReference(instantFromWall(+m[1], +m[2], +m[3], +m[4], +m[5], tz).toISOString());
  };

  return (
    <Modal open={open} onClose={onClose} title={t('student.sim.title')} footer={<Button onClick={onClose}>{t('student.form.close')}</Button>}>
      <div className="st-sim">
        <SimulatedNotice title={t('student.sim.noticeTitle')} description={t('student.sim.noticeDesc')} />
        <section className="st-sim__block" aria-labelledby="sim-clock">
          <h3 id="sim-clock" className="st-sim__h">{t('student.sim.clock')}</h3>
          <Segmented legend={t('student.sim.clockMode')} name="sim-clock-mode" value={clock.mode} onChange={(v) => clock.setMode(v as 'fixed' | 'live')}
            options={[{ value: 'fixed', label: t('student.sim.fixed') }, { value: 'live', label: t('student.sim.live') }]} />
          <div className="st-form__row">
            <TextField label={t('student.sim.reference', { tz })} type="datetime-local" value={draft} onChange={(e: ChangeEvent<HTMLInputElement>) => setDraft(e.target.value)}
              disabledReason={clock.mode === 'live' ? t('student.sim.liveReason') : undefined} readOnly={clock.mode === 'live'} />
          </div>
          <div className="st-sim__row">
            <Button size="sm" icon="check" onClick={applyDraft} disabledReason={clock.mode === 'live' ? t('student.sim.liveReason') : undefined}>{t('student.sim.applyClock')}</Button>
            <Button size="sm" variant="ghost" onClick={clock.reset}>{t('student.sim.resetClock')}</Button>
          </div>
        </section>
        <section className="st-sim__block" aria-labelledby="sim-locale">
          <h3 id="sim-locale" className="st-sim__h">{t('student.sim.locale')}</h3>
          <Segmented legend={t('student.sim.timeZone')} name="sim-tz" value={tz} onChange={(v) => update({ timeZone: v })}
            options={TIME_ZONES.map((z2) => ({ value: z2, label: t(`student.tz.${z2.split('/')[1]}`) }))} />
          <Segmented legend={t('student.sim.weekStart')} name="sim-week" value={String(prefs.weekStart)} onChange={(v) => setPrefs({ weekStart: Number(v) as WeekStart })}
            options={[6, 0, 1].map((d) => ({ value: String(d), label: t(`student.weekdays.long.${d}`) }))} />
          <Segmented legend={t('student.sim.scheme')} name="sim-scheme" value={prefs.scheme} onChange={(v) => setPrefs({ scheme: v as GradingScheme })}
            options={[{ value: 'gpa4', label: t('student.scheme.gpa4') }, { value: 'pct100', label: t('student.scheme.pct100') }]} />
        </section>
        <section className="st-sim__block" aria-labelledby="sim-data">
          <h3 id="sim-data" className="st-sim__h">{t('student.sim.data')}</h3>
          <Segmented legend={t('student.sim.variant')} name="sim-variant" value={prefs.variant} onChange={(v) => setPrefs({ variant: v as 'full' | 'empty' })}
            options={[{ value: 'full', label: t('student.sim.variantFull') }, { value: 'empty', label: t('student.sim.variantEmpty') }]} />
          <Segmented legend={t('student.sim.delay')} name="sim-delay" value={String(prefs.delayMs)} onChange={(v) => setPrefs({ delayMs: Number(v) })}
            options={[0, 250, 1500].map((ms) => ({ value: String(ms), label: t(`student.sim.delay${ms}`) }))} />
          <Switch label={t('student.sim.fail')} checked={prefs.fail} onChange={(v) => setPrefs({ fail: v })} />
        </section>
        <section className="st-sim__block" aria-labelledby="sim-env">
          <h3 id="sim-env" className="st-sim__h">{t('student.sim.envTitle')}</h3>
          <p className="st-small st-muted">{t('student.sim.envDesc')}</p>
          <div><Button size="sm" onClick={() => { void runEnv(); }} data-testid="env-check">{t('student.sim.envRun')}</Button></div>
          {env && (
            <ul className="st-plain" role="status" data-testid="env-result">
              <li>{t('student.sim.envBlob')}: <strong>{t(env.blobImage ? 'student.sim.envOk' : 'student.sim.envNo')}</strong></li>
              <li>{t('student.sim.envWorker')}: <strong>{t(env.worker ? 'student.sim.envOk' : 'student.sim.envNo')}</strong></li>
              <li>{t('student.sim.envPdf')}: <strong>{t(`student.sim.pdfMode.${pdfWorkerMode()}`)}</strong></li>
            </ul>
          )}
        </section>
        <SimulationPanel applyToSession />
      </div>
    </Modal>
  );
}
