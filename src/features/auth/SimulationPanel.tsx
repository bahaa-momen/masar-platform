import { useApp } from '../../i18n/I18nProvider';
import { Button, RadioGroup, useToast } from '../../components/ui';
import { Icon } from '../../components/icons/Icon';
import { SIM_HOURS, simScenarios, useSimulation, type SimScenario } from '../../services/auth';
import { formatNumber } from '../../lib/format';

/** Review-only control for D-17. Rendered only when a SimulationController is provided (never in production). */
export function SimulationPanel({ applyToSession = false }: { applyToSession?: boolean }) {
  const { t, fmt } = useApp();
  const toast = useToast();
  const sim = useSimulation();
  if (!sim) return null;
  const scenario = sim.getScenario();
  const label = (s: SimScenario) => t(`auth.sim.s_${s}`, {
    h: formatNumber(s === 'readOnly' ? SIM_HOURS.readOnlySince : SIM_HOURS.lockedSince, fmt),
  });
  const sessionOnly = scenario === 'invalid' || scenario === 'network';
  return (
    <aside className="auth-sim" aria-labelledby="sim-title">
      <h2 id="sim-title" className="auth-sim__title"><Icon name="settings" size={18} /> {t('auth.sim.panelTitle')}</h2>
      <p className="auth-sim__desc">{t('auth.sim.panelDesc')}</p>
      <RadioGroup legend={t('auth.sim.scenario')} name="sim-scenario" value={scenario} inline={false}
        options={simScenarios.map((s) => ({ value: s, label: label(s) }))}
        onChange={(v) => sim.setScenario(v as SimScenario)} />
      <div className="auth-sim__foot">
        {applyToSession && (
          <Button size="sm" icon="check" disabledReason={sessionOnly ? t('auth.sim.applyReason') : undefined}
            onClick={() => { if (sim.applyToSession()) toast.show(t('auth.sim.applied'), 'info'); }}>
            {t('auth.sim.apply')}
          </Button>
        )}
        <p className="auth-sim__calls" data-testid="sim-calls">{t('auth.sim.calls', { n: formatNumber(sim.callCount(), fmt) })}</p>
      </div>
    </aside>
  );
}
