import { useState } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Button, RadioGroup } from '../../components/ui';
import { ForbiddenState, SimulatedNotice } from '../../components/states';
import { LogoMark } from '../../components/brand/Logo';
import { useAuth, type SimScenario } from '../../services/auth';
import { DisplaySettings } from '../../components/settings/DisplaySettings';
import type { AccountScreen } from '../../lib/access';

const QUICK: SimScenario[] = ['active', 'expiring', 'readOnly', 'locked', 'pending', 'suspended'];

/**
 * Shown instead of the app when the 1C session does not allow academic access
 * (signed out, pending, suspended, locked). It renders no academic data and no app
 * navigation — the data layer is not even created (DataGate).
 * Implementation note: the plan said "redirect to the matching 1C screen"; 1C's login
 * always lands on #account and must not change, so this gate links there instead and
 * carries the 1D review controls.
 */
export function AppGate({ screen }: { screen: Exclude<AccountScreen, 'app' | 'readOnly'> }) {
  const { t, brandName } = useApp();
  const { service, session, simulation } = useAuth();
  const [pick, setPick] = useState<SimScenario>('active');
  const [busy, setBusy] = useState(false);

  const enter = async () => {
    if (!simulation) return;
    setBusy(true);
    simulation.setScenario(pick);
    try {
      if (session) simulation.applyToSession();
      else await service.signIn('student@example.com', 'preview-only');
    } finally { setBusy(false); }
  };

  return (
    <div className="st-gate" data-testid="app-gate" data-screen={screen}>
      <main id="main" tabIndex={-1} className="st-gate__main">
        <div className="st-gate__brand"><LogoMark size={36} /><span>{brandName}</span></div>
        <h1 id="page-title" tabIndex={-1} className="st-gate__title">{t(`student.gate.${screen}.title`)}</h1>
        <ForbiddenState title={t(`student.gate.${screen}.state`)} description={t(`student.gate.${screen}.desc`)} />
        <div className="st-gate__links">
          {screen === 'signedOut'
            ? <a className="ui-btn ui-btn--primary ui-btn-link" href="#login"><span className="ui-btn__label">{t('student.gate.toLogin')}</span></a>
            : <a className="ui-btn ui-btn--primary ui-btn-link" href="#account"><span className="ui-btn__label">{t('student.gate.toAccount')}</span></a>}
          <a className="ui-btn ui-btn--ghost ui-btn-link" href="#"><span className="ui-btn__label">{t('student.gate.toHome')}</span></a>
        </div>
        {simulation && (
          <section className="st-gate__sim" aria-labelledby="gate-sim">
            <h2 id="gate-sim" className="st-sim__h">{t('student.gate.simTitle')}</h2>
            <SimulatedNotice title={t('student.gate.simNoticeTitle')} description={t('student.gate.simNoticeDesc')} />
            <RadioGroup legend={t('student.gate.simPick')} name="gate-scenario" value={pick} inline={false}
              options={QUICK.map((s) => ({ value: s, label: t(`student.gate.sc.${s}`) }))} onChange={(v) => setPick(v as SimScenario)} />
            <Button variant="primary" icon="check" loading={busy} onClick={() => { void enter(); }}>
              {session ? t('student.gate.simApply') : t('student.gate.simEnter')}
            </Button>
          </section>
        )}
        <DisplaySettings compact fields={['lang', 'theme']} namePrefix="gate-" />
      </main>
    </div>
  );
}
