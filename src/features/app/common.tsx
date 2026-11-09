import { createContext, useContext, useId, useState } from 'react';
import { Icon } from '../../components/icons/Icon';
import type { ReactNode } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Badge, Button } from '../../components/ui';
import { ErrorState, ForbiddenState, Skeleton } from '../../components/states';
import type { QueryState } from '../../services/data/DataGate';
import type { Access } from '../../lib/access';

/** Access of the current 1C session (D-04), shared with every page of the student app. */
const AccessContext = createContext<Access | null>(null);
export const AccessProvider = AccessContext.Provider;
export function useAccess(): Access {
  const a = useContext(AccessContext);
  if (!a) throw new Error('useAccess outside the student app');
  return a;
}

/**
 * A-1: writing never happens in 1D. Every save/create/edit control is reachable and shows
 * why it is unavailable: the preview reason, or the D-04 read-only reason (which wins).
 */
export function useWriteReason(): string {
  const { t } = useApp();
  const access = useAccess();
  return access.state === 'readOnly' ? t('student.write.readOnly') : t('student.write.preview');
}

/** Page heading: the focus target after navigation (PreviewApp focuses #page-title). */
export function PageHeader({ title, description, actions, badge }: { title: string; description?: ReactNode; actions?: ReactNode; badge?: ReactNode }) {
  return (
    <header className="st-page-head">
      <div className="st-page-head__text">
        <div className="st-page-head__row">
          <h1 id="page-title" tabIndex={-1} className="st-page-head__title">{title}</h1>
          {badge}
        </div>
        {description && <p className="st-page-head__desc">{description}</p>}
      </div>
      {actions && <div className="st-page-head__actions">{actions}</div>}
    </header>
  );
}

/** "Sample data" label (D-19 B): every simulated value is marked as such. */
export function SampleBadge() {
  const { t } = useApp();
  return <Badge tone="gold">{t('student.sample.badge')}</Badge>;
}

/** Renders the loading / error / denied states of a query, or its content. */
export function QueryView<T>({ q, label, children, lines = 3 }: { q: QueryState<T>; label: string; children: (data: T) => ReactNode; lines?: number }) {
  const { t } = useApp();
  if (q.status === 'loading') return <div aria-busy="true"><Skeleton lines={lines} label={t('student.states.loading', { what: label })} /></div>;
  if (q.status === 'error') {
    if (q.denied) return <ForbiddenState title={t('student.states.deniedTitle')} description={t('student.states.deniedDesc')} />;
    return <ErrorState title={t('student.states.errorTitle', { what: label })} description={t('student.states.errorDesc')}
      action={<Button size="sm" onClick={q.retry}>{t('student.states.retry')}</Button>} />;
  }
  return <>{children(q.data)}</>;
}

/** P1-16: every computed sample value explains how the real value will be computed. */
export function HowComputed({ text }: { text: string }) {
  const { t } = useApp();
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="st-how">
      <button type="button" className="st-how__btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <Icon name="help" size={14} /> {t('student.how.label')}
      </button>
      {open && <p id={id} className="st-how__text">{text} {t('student.how.later')}</p>}
    </div>
  );
}

/** Course colour mark (tokens only) with the course name. */
export function CourseTag({ name, tone }: { name: string; tone: string }) {
  return <span className={`st-course st-tone--${tone}`}><span className="st-course__dot" aria-hidden="true" />{name}</span>;
}
