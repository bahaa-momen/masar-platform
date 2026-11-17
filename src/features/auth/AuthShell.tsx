import type { ReactNode } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Badge } from '../../components/ui';
import { SimulatedNotice } from '../../components/states';
import { cx } from '../../lib/cx';
import { useProductMode } from '../../lib/productMode';
import { SimulationPanel } from './SimulationPanel';
import { AuthStage } from './AuthStage';

/**
 * Inner frame for every account screen (inside PublicLayout): page title,
 * permanent "simulated" badge + note, content, and the review-only simulation panel.
 */
export function AuthShell({ title, lead, wide = false, children, footer, applyToSession = false, stage = false, offer = false }: {
  title: string; lead?: string; wide?: boolean; children: ReactNode; footer?: ReactNode; applyToSession?: boolean;
  /** 2026-11-17 (owner's authentication brief): the sign-in / sign-up / password pages get the product's two-panel layout. Product only. */
  stage?: boolean;
  /** Pricing C: show the product's launch announcement above the card (sign-in, sign-up). */
  offer?: boolean;
}) {
  const { t } = useApp();
  const product = useProductMode(); // Phase 2: no simulation badge or note on real accounts
  if (product && stage) return <AuthStage title={title} lead={lead} footer={footer} offer={offer}>{children}</AuthStage>;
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
