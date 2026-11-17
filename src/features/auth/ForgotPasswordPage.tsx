import { useMemo, useState } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Button, TextField } from '../../components/ui';
import { ErrorState, SuccessState } from '../../components/states';
import { AppLink } from '../../components/navigation';
import { useForm } from '../../components/form/useForm';
import { rules } from '../../lib/validation';
import { useAuth } from '../../services/auth';
import { AuthShell } from './AuthShell';
import { bindField } from './fieldBinding';

/** P1-13 — password reset request. Same neutral confirmation for any email. */
export function ForgotPasswordPage() {
  const { t } = useApp();
  const { service } = useAuth();
  const [state, setState] = useState<'form' | 'sent' | 'network'>('form');
  const schema = useMemo(() => ({ email: [rules.required(), rules.email()] }), []);
  const initial = useMemo(() => ({ email: '' }), []);
  const f = useForm(schema, initial);

  const onSubmit = f.handleSubmit(async (v) => {
    try { await service.requestPasswordReset(v.email); setState('sent'); }
    catch { setState('network'); }
  });

  return (
    <AuthShell stage title={t('auth.forgot.title')} lead={state === 'sent' ? undefined : t('auth.forgot.lead')}
      footer={<p><AppLink to="login">{t('auth.forgot.back')}</AppLink></p>}>
      {state === 'sent' ? (
        <div className="auth-form">
          <SuccessState title={t('auth.forgot.sentTitle')} description={t('auth.forgot.sent')} />
          <p className="pub-muted">{t('auth.forgot.simNote')}</p>
          <div><Button onClick={() => { f.reset(); setState('form'); }}>{t('auth.forgot.again')}</Button></div>
        </div>
      ) : (
        <form className="auth-form" noValidate onSubmit={onSubmit} aria-labelledby="page-title">
          {state === 'network' && <ErrorState title={t('auth.login.networkTitle')} description={t('auth.login.network')} />}
          <TextField label={t('auth.forgot.email')} type="email" dir="ltr" autoComplete="email" inputMode="email" {...bindField(f, t, 'email')} />
          <Button type="submit" variant="primary" fullWidth loading={f.submitting}>{t('auth.forgot.submit')}</Button>
        </form>
      )}
    </AuthShell>
  );
}
