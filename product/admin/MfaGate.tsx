import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent, FormEvent, ReactNode } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { useAuth } from '../../src/services/auth';
import { Button, TextField } from '../../src/components/ui';
import { ErrorState, ForbiddenState, Skeleton } from '../../src/components/states';
import { LogoMark } from '../../src/components/brand/Logo';
import { DisplaySettings } from '../../src/components/settings/DisplaySettings';
import { useAccount, useProductAuth } from '../auth/ProductAuth';
import './mfa.css';

/**
 * D-09 / P2-7: the admin dashboard opens only for an active staff member whose session is AAL2
 * (password + a code from an authenticator app). The database enforces the same rule on every
 * admin function and table; this gate only decides what to show.
 *
 *   signed out          → link to log in
 *   not staff           → "not found" (the dashboard's existence is not advertised)
 *   staff, no factor    → enrol: QR code + manual key, then the first code
 *   staff, factor, AAL1 → enter the current code
 *   staff, AAL2         → the dashboard
 */
type Step =
  | { kind: 'loading' }
  | { kind: 'enrol'; factorId: string; qr: string; secret: string }
  | { kind: 'challenge'; factorId: string }
  | { kind: 'error' };

function Frame({ title, children }: { title: string; children: ReactNode }) {
  const { brandName } = useApp();
  return (
    <div className="mfa" data-testid="mfa-gate">
      <main id="main" tabIndex={-1} className="mfa__main">
        <div className="mfa__brand"><LogoMark size={36} /><span>{brandName}</span></div>
        <h1 id="page-title" tabIndex={-1} className="mfa__title">{title}</h1>
        {children}
        <DisplaySettings compact fields={['lang', 'theme']} namePrefix="mfa-" />
      </main>
    </div>
  );
}

function CodeForm({ factorId, onDone, submitKey }: { factorId: string; onDone: () => Promise<void>; submitKey: string }) {
  const { t } = useApp();
  const { client } = useProductAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const clean = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(clean)) { setWrong(true); return; }
    setBusy(true);
    setWrong(false);
    const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code: clean });
    if (error) { setWrong(true); setBusy(false); return; }
    await onDone();
    setBusy(false);
  };
  return (
    <form className="mfa__form" noValidate onSubmit={submit} aria-labelledby="page-title">
      {wrong && <ErrorState title={t('product.mfa.wrongTitle')} description={t('product.mfa.wrong')} />}
      <TextField label={t('product.mfa.code')} hint={t('product.mfa.codeHint')} dir="ltr" inputMode="numeric" autoComplete="one-time-code"
        name="mfa-code" value={code} onChange={(e: ChangeEvent<HTMLInputElement>) => setCode(e.target.value)} data-testid="mfa-code" />
      <Button type="submit" variant="primary" fullWidth loading={busy} data-testid="mfa-submit">{t(submitKey)}</Button>
    </form>
  );
}

export function MfaGate({ children }: { children: ReactNode }) {
  const { t } = useApp();
  const { session, service } = useAuth();
  const auth = useProductAuth();
  const account = useAccount();
  const [step, setStep] = useState<Step>({ kind: 'loading' });
  const isStaff = Boolean(session && account?.staffRole);
  const aal2 = Boolean(account?.aal2);

  const prepare = useCallback(async () => {
    setStep({ kind: 'loading' });
    const { data, error } = await auth.client.auth.mfa.listFactors();
    if (error) { setStep({ kind: 'error' }); return; }
    const verified = data.totp.find((f) => f.status === 'verified');
    if (verified) { setStep({ kind: 'challenge', factorId: verified.id }); return; }
    // An enrolment left unfinished earlier is removed and started again (it was never usable).
    for (const f of data.all.filter((x) => x.factor_type === 'totp' && x.status !== 'verified')) {
      await auth.client.auth.mfa.unenroll({ factorId: f.id });
    }
    const en = await auth.client.auth.mfa.enroll({ factorType: 'totp' });
    if (en.error || !en.data) { setStep({ kind: 'error' }); return; }
    setStep({ kind: 'enrol', factorId: en.data.id, qr: en.data.totp.qr_code, secret: en.data.totp.secret });
  }, [auth]);

  useEffect(() => {
    if (isStaff && !aal2) void prepare();
  }, [isStaff, aal2, prepare]);

  useEffect(() => {
    if (!isStaff || !aal2) document.title = t('product.mfa.pageTitle');
  }, [isStaff, aal2, t]);

  const done = useCallback(async () => {
    await auth.client.auth.refreshSession();
    await auth.refresh();
  }, [auth]);

  if (!session) {
    return (
      <Frame title={t('product.mfa.signedOutTitle')}>
        <ForbiddenState title={t('product.mfa.signedOutTitle')} description={t('product.mfa.signedOut')}
          action={<a className="ui-btn ui-btn--primary ui-btn-link" href="#login"><span className="ui-btn__label">{t('auth.account.toLogin')}</span></a>} />
      </Frame>
    );
  }
  if (!isStaff) {
    return (
      <Frame title={t('admin.notFound.title')}>
        <ForbiddenState title={t('admin.notFound.title')} description={t('product.mfa.notStaff')}
          action={<a className="ui-btn ui-btn--secondary ui-btn-link" href="#account"><span className="ui-btn__label">{t('student.gate.toAccount')}</span></a>} />
      </Frame>
    );
  }
  if (aal2) return <>{children}</>;

  const signOut = <div className="mfa__out"><Button variant="ghost" icon="arrowBack" onClick={async () => { await service.signOut(); window.location.hash = '#login'; }}>{t('auth.account.signOut')}</Button></div>;

  if (step.kind === 'loading') return <Frame title={t('product.mfa.title')}><Skeleton lines={3} label={t('product.mfa.loading')} /></Frame>;
  if (step.kind === 'error') {
    return (
      <Frame title={t('product.mfa.title')}>
        <ErrorState title={t('product.mfa.errorTitle')} description={t('product.mfa.error')} />
        <div><Button onClick={() => { void prepare(); }}>{t('product.mfa.retry')}</Button></div>
        {signOut}
      </Frame>
    );
  }
  if (step.kind === 'enrol') {
    return (
      <Frame title={t('product.mfa.enrolTitle')}>
        <p className="mfa__lead">{t('product.mfa.enrolLead')}</p>
        <ol className="mfa__steps">
          <li>{t('product.mfa.enrol1')}</li>
          <li>{t('product.mfa.enrol2')}</li>
          <li>{t('product.mfa.enrol3')}</li>
        </ol>
        <div className="mfa__qr"><img src={step.qr} alt={t('product.mfa.qrAlt')} width={192} height={192} data-testid="mfa-qr" /></div>
        <p className="mfa__secret-label">{t('product.mfa.manual')}</p>
        <p className="mfa__secret" dir="ltr" data-testid="mfa-secret">{step.secret}</p>
        <p className="mfa__note">{t('product.mfa.backupNote')}</p>
        <CodeForm factorId={step.factorId} onDone={done} submitKey="product.mfa.enrolSubmit" />
        {signOut}
      </Frame>
    );
  }
  return (
    <Frame title={t('product.mfa.challengeTitle')}>
      <p className="mfa__lead">{t('product.mfa.challengeLead')}</p>
      <CodeForm factorId={step.factorId} onDone={done} submitKey="product.mfa.challengeSubmit" />
      <p className="mfa__note">{t('product.mfa.lostDevice')}</p>
      {signOut}
    </Frame>
  );
}
