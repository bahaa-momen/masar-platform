import { useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Button, Checkbox, PasswordField, RadioGroup, TextField } from '../../components/ui';
import { ErrorState, SuccessState } from '../../components/states';
import { AppLink, navigate } from '../../components/navigation';
import { useForm } from '../../components/form/useForm';
import { normalisePhone, rules } from '../../lib/validation';
import { formatNumber } from '../../lib/format';
import { useAuth } from '../../services/auth';
import { AuthShell } from './AuthShell';
import { PasswordHints } from './AuthStage';
import { useProductMode } from '../../lib/productMode';
import { bindField } from './fieldBinding';
import { LegalDialog } from './LegalDialog';

const MIN_PASSWORD = 8;

/** P1-12 — self sign-up (D-03, fields per D-18). Always ends at "pending activation", never inside the app. */
export function RegisterPage() {
  const { t, fmt } = useApp();
  const product = useProductMode(); // owner's authentication brief: live password guidance in the product
  const { service } = useAuth();
  const [failed, setFailed] = useState(false);
  const [checkEmail, setCheckEmail] = useState(false); // Phase 2: confirmation e-mail sent
  const [legal, setLegal] = useState<'terms' | 'privacy' | null>(null); // Phase 13C: the texts open here (product)
  // Invite codes (product only): a friend's code, filled from the shared link (?invite=CODE)
  const [invite, setInvite] = useState(() => (typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('invite') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)));
  const [addressAs, setAddressAs] = useState('');
  const schema = useMemo(() => ({
    fullName: [rules.required(), rules.minLength(3), rules.maxLength(80)],
    email: [rules.required(), rules.email()],
    phone: [rules.intlPhone()],
    password: [rules.required(), rules.minLength(MIN_PASSWORD), rules.password()],
    confirm: [rules.required(), rules.matches('password')],
    terms: [rules.checked()],
  }), []);
  const initial = useMemo(() => ({ fullName: '', email: '', phone: '', password: '', confirm: '', terms: 'false' }), []);
  const f = useForm(schema, initial);
  const errorCount = Object.keys(f.errors).length;
  const termsError = f.errors.terms ? t(f.errors.terms.key) : undefined;

  const onSubmit = f.handleSubmit(async (v) => {
    setFailed(false);
    try {
      const session = await service.signUp({ fullName: v.fullName, email: v.email, password: v.password, phone: normalisePhone(v.phone), acceptedTerms: v.terms === 'true', inviteCode: product && invite ? invite : null, addressAs: product && (addressAs === 'm' || addressAs === 'f') ? addressAs : null });
      if (session) navigate('account');
      else setCheckEmail(true);
    } catch {
      setFailed(true);
    }
  });

  if (checkEmail) {
    return (
      <AuthShell stage offer title={t('auth.register.checkTitle')}
        footer={<p><AppLink to="login">{t('auth.register.login')}</AppLink></p>}>
        <div className="auth-form" data-testid="register-check-email">
          <SuccessState title={t('auth.register.checkTitle')} description={t('auth.register.checkDesc')} />
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell stage offer title={t('auth.register.title')} lead={t('auth.register.lead')}
      footer={<p>{t('auth.register.haveAccount')} <AppLink to="login">{t('auth.register.login')}</AppLink></p>}>
      <form className="auth-form" noValidate onSubmit={onSubmit} aria-labelledby="page-title">
        {errorCount > 0 && Object.values(f.touched).some(Boolean) && (
          <p className="auth-form__summary" role="alert">{t('forms.summary', { n: formatNumber(errorCount, fmt) })}</p>
        )}
        {failed && <ErrorState title={t('auth.login.networkTitle')} description={t('auth.login.network')} />}
        <p className="pub-muted auth-form__note">{t('auth.register.minimal')}</p>
        <TextField label={t('auth.register.fullName')} autoComplete="name" {...bindField(f, t, 'fullName')} />
        <TextField label={t('auth.register.email')} type="email" dir="ltr" autoComplete="email" inputMode="email" {...bindField(f, t, 'email')} />
        <TextField label={t('auth.register.phone')} type="tel" dir="ltr" autoComplete="tel" inputMode="tel" hint={t('auth.register.phoneHint')} {...bindField(f, t, 'phone', false)} />
        <PasswordField label={t('auth.register.password')} autoComplete="new-password" hint={product ? undefined : t('auth.register.passwordRules', { n: formatNumber(MIN_PASSWORD, fmt) })} {...bindField(f, t, 'password')} />
          {product && <PasswordHints value={f.values.password} min={MIN_PASSWORD} />}
        <PasswordField label={t('auth.register.confirm')} autoComplete="new-password" {...bindField(f, t, 'confirm')} />
        {/* 14A-4 (P-12): optional — how the assistant speaks to her/him */}
        {product && (
          <RadioGroup legend={t('auth.register.addressAs')} name="address_as" value={addressAs}
            options={[{ value: 'm', label: t('auth.register.addressM') }, { value: 'f', label: t('auth.register.addressF') }]} onChange={setAddressAs} />
        )}
        {product && (
          <TextField label={t('auth.register.invite')} name="invite" dir="ltr" autoComplete="off" hint={t('auth.register.inviteHint')} value={invite} maxLength={6}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setInvite(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))} />
        )}
        <div className="auth-form__terms">
          <Checkbox name="terms" label={t('auth.register.terms')} checked={f.values.terms === 'true'} error={termsError}
            onChange={(e: ChangeEvent<HTMLInputElement>) => f.setValue('terms', String(e.target.checked))} onBlur={() => f.blur('terms')} />
          {product ? (
            <p className="auth-form__aside">{t('product.legalText.termsNote')}{' '}
              <button type="button" className="auth-form__legal" onClick={() => setLegal('terms')} data-testid="open-terms">{t('product.legalText.openTerms')}</button>{' · '}
              <button type="button" className="auth-form__legal" onClick={() => setLegal('privacy')} data-testid="open-privacy">{t('product.legalText.openPrivacy')}</button>
            </p>
          ) : (
            <p className="auth-form__aside">{t('auth.register.termsNote')} <AppLink to="terms">{t('auth.register.termsLink')}</AppLink> · <AppLink to="privacy">{t('auth.register.privacyLink')}</AppLink></p>
          )}
        </div>
        <Button type="submit" variant="primary" fullWidth loading={f.submitting}>{t('auth.register.submit')}</Button>
      </form>
      {product && <LegalDialog kind={legal} onClose={() => setLegal(null)} />}
    </AuthShell>
  );
}
