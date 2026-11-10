import type { ReactNode } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Badge } from '../../components/ui';
import { SimulatedNotice } from '../../components/states';
import { cx } from '../../lib/cx';
import { useProductMode } from '../../lib/productMode';
import { SimulationPanel } from './SimulationPanel';

/**
 * Inner frame for every account screen (inside PublicLayout): page title,
 * permanent "simulated" badge + note, content, and the review-only simulation panel.
 */
export function AuthShell({ title, lead, wide = false, children, footer, applyToSession = false }: {
  title: string; lead?: string; wide?: boolean; children: ReactNode; footer?: ReactNode; applyToSession?: boolean;
}) {
  const { t } = useApp();
  const product = useProductMode(); // Phase 2: no simulation badge or note on real accounts
  return (
    <div className="pub-page auth-page">
      <div className={cx('pub-container auth-wrap', wide && 'auth-wrap--wide')}>
        <div className="auth-head">
          <div className="auth-head__row">
            <h1 id="page-title" tabIndex={-1}>{title}</h1>
            {!product && <Badge tone="gold">{t('auth.sim.badge')}</Badge>}
          </div>
          {lead && <p className="pub-lead">{lead}</p>}
        </div>
        {!product && <SimulatedNotice title={t('states.simulatedTitle')} description={t('auth.sim.note')} />}
        <div className="auth-body">{children}</div>
        {footer && <div className="auth-foot">{footer}</div>}
        <SimulationPanel applyToSession={applyToSession} />
      </div>
    </div>
  );
}
