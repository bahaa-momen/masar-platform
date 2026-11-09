import { useCallback } from 'react';
import type { ChangeEvent, ReactNode } from 'react';

export type Change = ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>;
import { useApp } from '../../i18n/I18nProvider';
import { Badge, Button, useToast } from '../../components/ui';
import type { ButtonProps } from '../../components/ui';
import type { Tone } from '../../components/ui/Display';
import { formatDate, formatTime } from '../../lib/format';
import { txt, type AdminAction, type PermKey, type SubView, type Text } from './model';
import { useAdmin, type DispatchResult } from './store';
import { useProductMode } from '../../lib/productMode';

export function AdminPage({ title, description, actions, badge, children }: { title: string; description?: ReactNode; actions?: ReactNode; badge?: ReactNode; children: ReactNode }) {
  return (
    <div className="ad-page">
      <header className="ad-page-head">
        <div>
          <div className="ad-page-head__row">
            <h1 id="page-title" tabIndex={-1} className="ad-page-head__title">{title}</h1>
            {badge}
          </div>
          {description && <p className="ad-page-head__desc">{description}</p>}
        </div>
        {actions && <div className="ad-page-head__actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

/** Localised text helpers shared by every section. */
export function useAdminText() {
  const { t, settings, fmt } = useApp();
  const { state } = useAdmin();
  const lang = settings.language;
  const tx = useCallback((v: Text | null | undefined) => (v ? txt(v, lang) : ''), [lang]);
  const when = useCallback((iso: string | null | undefined, style: 'long' | 'short' = 'short') => {
    if (!iso) return t('admin.common.none');
    const d = new Date(iso);
    return `${formatDate(d, fmt, style)} ${formatTime(d, fmt)}`;
  }, [fmt, t]);
  const day = useCallback((iso: string | null | undefined) => (iso ? formatDate(new Date(iso), fmt, 'short') : t('admin.common.none')), [fmt, t]);
  const staffName = useCallback((id: string | null) => {
    if (!id) return t('admin.common.unassigned');
    if (id === 'self') return t('admin.common.selfSignup');
    const s = state.staff.find((x) => x.id === id);
    return s ? txt(s.name, lang) : t('admin.common.unknownStaff');
  }, [state.staff, lang, t]);
  const studentName = useCallback((id: string) => {
    const s = state.students.find((x) => x.id === id);
    return s ? txt(s.name, lang) : t('admin.common.deletedStudent');
  }, [state.students, lang, t]);
  return { t, lang, tx, when, day, staffName, studentName, fmt };
}

const SUB_TONE: Record<SubView, Tone> = {
  pending: 'neutral', active: 'success', expiring: 'warning', readOnly: 'gold', locked: 'danger', suspended: 'danger', deactivated: 'neutral',
};
export function SubBadge({ view }: { view: SubView }) {
  const { t } = useApp();
  return <Badge tone={SUB_TONE[view]}>{t(`admin.sub.view.${view}`)}</Badge>;
}

/** Runs an action, shows a toast and returns the result (the caller keeps the dialog open on errors). */
export function useRun() {
  const { dispatch } = useAdmin();
  const { t } = useApp();
  const toast = useToast();
  return useCallback((a: AdminAction, successKey: string, vars?: Record<string, string>): DispatchResult => {
    const r = dispatch(a);
    if (r.ok) toast.show(t(successKey, vars), 'success');
    else toast.show(t(`admin.errors.${r.error.code}`), 'error');
    return r;
  }, [dispatch, t, toast]);
}

/** Field-level message for a failed action (or undefined). */
export function fieldError(r: DispatchResult | null, field: string, t: (k: string) => string): string | undefined {
  if (!r || r.ok || r.error.field !== field) return undefined;
  return t(`admin.fieldErrors.${r.error.code}.${field}`);
}

/** A button that needs a permission: stays visible and explains why it is unavailable (A-1 style). */
export function PermButton({ perm, reason, ...rest }: ButtonProps & { perm: PermKey; reason?: string | null }) {
  const { can } = useAdmin();
  const { t } = useApp();
  const why = !can(perm) ? t('admin.perm.missing', { perm: t(`admin.perms.${perm}`) }) : reason ?? undefined;
  return <Button {...rest} disabledReason={why || undefined} />;
}

export function SimTag() {
  const { t } = useApp();
  if (useProductMode()) return null; // Phase 2: real data, no simulation tag
  return <Badge tone="gold">{t('admin.common.sim')}</Badge>;
}

export const PRESET_DAYS = [30, 90, 120, 365];
