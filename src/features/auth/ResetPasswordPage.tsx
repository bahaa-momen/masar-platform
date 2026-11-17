import { useMemo, useState } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Button, PasswordField } from '../../components/ui';
import { ErrorState, SuccessState } from '../../components/states';
import { AppLink, ButtonLink } from '../../components/navigation';
import { useForm } from '../../components/form/useForm';
import { rules } from '../../lib/validation';
import { formatNumber } from '../../lib/format';
import { useAuth } from '../../services/auth';
import { AuthShell } from './AuthShell';
import { PasswordHints } from './AuthStage';
import { useProductMode } from '../../lib/productMode';
import { bindField } from './fieldBinding';

const MIN_PASSWORD = 8;

/**
 * Phase 2 — choose a new password after the reset (or invitation) e-mail link.
 * The link signs the user in first (app/auth/callback); without a session the page says so.
 */
export function ResetPasswordPage() {
  const { t, fmt } = useApp();
  const product = useProductMode(); // owner's authentication brief: live password guidance in the product
  const { service, session } = useAuth();
  const [state, setState] = useState<'form' | 'done' | 'failed'>('form');
  const schema = useMemo(() => ({
    password: [rules.required(), rules.minLength(MIN_PASSWORD), rules.password()],
    confirm: [rules.required(), rules.matches('password')],
  }), []);
  const initial = useMemo(() => ({ password: '', confirm: '' }), []);
  const f = useForm(schema, initial);

  const onSubmit = f.handleSubmit(async (v) => {
    try {
      if (!service.updatePassword) throw new Error('unsupported');
      await service.updatePassword(v.password);
      setState('done');
    } catch {
      setState('failed');
    }
  });

  if (!session) {
    return (
      <AuthShell stage title={t('auth.reset.title')} lead={t('auth.reset.noSession')}
        footer={<p><AppLink to="forgot-password">{t('auth.reset.again')}</AppLink></p>}>
        <div><ButtonLink to="login" variant="primary" icon="user">{t('auth.account.toLogin')}</ButtonLink></div>
      </AuthShell>
    );
  }

  return (
    <AuthShell stage title={t('auth.reset.title')} lead={state === 'done' ? undefined : t('auth.reset.lead')}
      footer={<p><AppLink to="account">{t('auth.reset.toAccount')}</AppLink></p>}>
      {state === 'done' ? (
        <div className="auth-form" data-testid="reset-done">
          <SuccessState title={t('auth.reset.doneTitle')} description={t('auth.reset.done')} />
          <div><ButtonLink to="account" variant="primary">{t('auth.reset.toAccount')}</ButtonLink></div>
        </div>
      ) : (
        <form className="auth-form" noValidate onSubmit={onSubmit} aria-labelledby="page-title">
          {state === 'failed' && <ErrorState title={t('auth.reset.failedTitle')} description={t('auth.reset.failed')} />}
          <PasswordField label={t('auth.reset.password')} autoComplete="new-password" hint={product ? undefined : t('auth.register.passwordRules', { n: formatNumber(MIN_PASSWORD, fmt) })} {...bindField(f, t, 'password')} />
          {product && <PasswordHints value={f.values.password} min={MIN_PASSWORD} />}
          <PasswordField label={t('auth.reset.confirm')} autoComplete="new-password" {...bindField(f, t, 'confirm')} />
          <Button type="submit" variant="primary" fullWidth loading={f.submitting}>{t('auth.reset.submit')}</Button>
        </form>
      )}
    </AuthShell>
  );
}
