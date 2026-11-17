import { useMemo, useState } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Button, PasswordField, TextField } from '../../components/ui';
import { ErrorState } from '../../components/states';
import { AppLink, navigate } from '../../components/navigation';
import { useForm } from '../../components/form/useForm';
import { rules } from '../../lib/validation';
import { formatNumber } from '../../lib/format';
import { AuthError, useAuth } from '../../services/auth';
import { AuthShell } from './AuthShell';
import { bindField } from './fieldBinding';

/** P1-11 — log in. One generic error for wrong credentials (never reveals whether the email exists). */
export function LoginPage() {
  const { t, fmt } = useApp();
  const { service } = useAuth();
  const [failure, setFailure] = useState<'invalid' | 'unconfirmed' | 'network' | null>(null);
  const schema = useMemo(() => ({ email: [rules.required(), rules.email()], password: [rules.required()] }), []);
  const initial = useMemo(() => ({ email: '', password: '' }), []);
  const f = useForm(schema, initial);
  const errorCount = Object.keys(f.errors).length;

  const onSubmit = f.handleSubmit(async (v) => {
    setFailure(null);
    try {
      await service.signIn(v.email, v.password);
      navigate('account');
    } catch (e) {
      setFailure(e instanceof AuthError && e.code === 'invalid_credentials' ? 'invalid' : e instanceof AuthError && e.code === 'email_not_confirmed' ? 'unconfirmed' : 'network');
    }
  });

  return (
    <AuthShell stage offer title={t('auth.login.title')} lead={t('auth.login.lead')}
      footer={<p>{t('auth.login.noAccount')} <AppLink to="register">{t('auth.login.register')}</AppLink></p>}>
      <form className="auth-form" noValidate onSubmit={onSubmit} aria-labelledby="page-title">
        {errorCount > 0 && Object.values(f.touched).some(Boolean) && (
          <p className="auth-form__summary" role="alert">{t('forms.summary', { n: formatNumber(errorCount, fmt) })}</p>
        )}
        {failure === 'invalid' && <ErrorState title={t('auth.login.invalidTitle')} description={t('auth.login.invalid')} />}
        {failure === 'unconfirmed' && <ErrorState title={t('auth.login.unconfirmedTitle')} description={t('auth.login.unconfirmed')} />}
        {failure === 'network' && <ErrorState title={t('auth.login.networkTitle')} description={t('auth.login.network')} />}
        <TextField label={t('auth.login.email')} type="email" dir="ltr" autoComplete="email" inputMode="email" {...bindField(f, t, 'email')} />
        <PasswordField label={t('auth.login.password')} autoComplete="current-password" {...bindField(f, t, 'password')} />
        <p className="auth-form__aside"><AppLink to="forgot-password">{t('auth.login.forgot')}</AppLink></p>
        <Button type="submit" variant="primary" fullWidth loading={f.submitting}>{t('auth.login.submit')}</Button>
      </form>
    </AuthShell>
  );
}
