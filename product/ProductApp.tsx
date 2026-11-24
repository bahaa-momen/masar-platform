import { lazy, Suspense, useEffect, useRef } from 'react';
import { useApp } from '../src/i18n/I18nProvider';
import { PublicLayout } from '../src/components/layout';
import { Subscribe } from '../src/features/public/Subscribe';
import { NotFound } from '../src/features/public/PlannedPage';
import { LoginPage } from '../src/features/auth/LoginPage';
import { RegisterPage } from '../src/features/auth/RegisterPage';
import { ForgotPasswordPage } from '../src/features/auth/ForgotPasswordPage';
import { ResetPasswordPage } from '../src/features/auth/ResetPasswordPage';
import { ProductAccountPage } from './account/ProductAccountPage';
import './account/shell.css';
import './auth/auth-stage.css';
import { useHashRoute } from '../src/preview/router';
import { useAuth } from '../src/services/auth';
import { accountScreenFor } from '../src/lib/access';
import { useNow } from '../src/lib/useNow';
import { LegalDraftPage } from './LegalDraftPage';
import { StaffAccountPage } from './StaffAccountPage';
import { useAccount } from './auth/ProductAuth';
import { productStore } from './i18n/store';
import { LiveContactProvider } from './LiveContact';
import { ProductLanding } from './public/ProductLanding';
import { AuthStageExtraContext, AuthStageHelpContext } from '../src/features/auth/AuthStage';
import { PublicHeaderExtraContext } from '../src/components/layout/PublicHeader';
import { HeaderWhatsApp, WhatsAppHelp } from './public/WhatsAppQuick';
import { LaunchOfferCard } from './pricing/LaunchOfferCard';
import { useViewAs } from './viewas/state';

/**
 * Code split per area (D-27): the student app and the admin dashboard load only when opened,
 * together with their texts (Q-1 a: product/i18n/store.ts).
 */
const ProductStudentApp = lazy(() => Promise.all([import('./student/ProductStudentApp'), productStore.ensureArea('student')])
  .then(([m]) => ({ default: m.ProductStudentApp })));
// Phase 12C (Q-127 a): the owner's read-only view of a student's own pages (loaded only when she opens it).
const ViewAsApp = lazy(() => Promise.all([import('./viewas/ViewAsApp'), productStore.ensureArea('student')])
  .then(([m]) => ({ default: m.ViewAsApp })));
const AdminArea = lazy(() => Promise.all([import('./admin/AdminArea'), productStore.ensureArea('admin')])
  .then(([m]) => ({ default: m.AdminArea })));
// Phase 10C: the student's support page (tickets and feedback), in every account state (Q-77 a).
const SupportPage = lazy(() => Promise.all([import('./support/SupportPage'), productStore.ensureArea('student')])
  .then(([m]) => ({ default: m.SupportPage })));
// Phase 11D: "my data" (what is kept, who sees it, export, the deletion request), in every account state.
const MyDataPage = lazy(() => Promise.all([import('./privacy/MyDataPage'), productStore.ensureArea('student')])
  .then(([m]) => ({ default: m.MyDataPage })));
const supportPath = (h: string): string | null => (h === '#support' ? '' : h.startsWith('#support/') ? h.slice(9) : null);

/**
 * Product shell (Phase 2). Same hash routes and the same focus/scroll/title behaviour as the
 * approved Phase 1 preview (src/preview/PreviewApp.tsx), without the design-system gallery and
 * without any simulation. Adds the reset-password page and the real student app / admin areas.
 */
export function ProductApp() {
  const { t, brandName } = useApp();
  const { route, section, seq } = useHashRoute();
  const { session } = useAuth();
  const account = useAccount();
  const viewing = useViewAs();
  const now = useNow(30000);
  const isReset = typeof window !== 'undefined' && window.location.hash === '#reset-password';
  const support = typeof window !== 'undefined' ? supportPath(window.location.hash) : null;
  const myData = typeof window !== 'undefined' && window.location.hash === '#my-data';
  const screen = route === 'account' || support !== null || myData ? accountScreenFor(session, now) : null;
  const restricted = !account?.staffRole && (screen === 'suspended' || screen === 'locked');
  const first = useRef(true);

  useEffect(() => {
    if (support !== null || myData) return; // the support and my-data pages set their own titles
    if (isReset) document.title = t('public.titles.reset-password', { name: brandName });
    else if (route !== 'app' && route !== 'admin') document.title = t(`public.titles.${route === 'design-system' ? 'notFound' : route}`, { name: brandName });
  }, [route, isReset, support, myData, t, brandName]);

  useEffect(() => {
    const isFirst = first.current;
    first.current = false;
    window.requestAnimationFrame(() => {
      if (section) {
        document.getElementById(section)?.scrollIntoView({ block: 'start' });
        if (!isFirst) document.getElementById(`${section}-title`)?.focus({ preventScroll: true });
      } else {
        window.scrollTo(0, 0);
        if (!isFirst) (document.getElementById('page-title') ?? document.getElementById('main'))?.focus({ preventScroll: true });
      }
    });
  }, [route, section, seq]);

  if (route === 'app') return <Suspense fallback={null}>{viewing ? <ViewAsApp /> : <ProductStudentApp />}</Suspense>;
  if (route === 'admin') return <Suspense fallback={null}><AdminArea /></Suspense>;

  let page;
  if (isReset) page = <ResetPasswordPage />;
  else if (support !== null) page = <Suspense fallback={null}><SupportPage path={support} /></Suspense>;
  else if (myData) page = <Suspense fallback={null}><MyDataPage /></Suspense>;
  else switch (route) {
    case 'home': page = <ProductLanding />; break; // public website (W-*, 2026-11-17); the preview keeps Landing
    case 'subscribe': page = <Subscribe />; break;
    case 'login': page = <LoginPage />; break;
    case 'register': page = <RegisterPage />; break;
    case 'forgot-password': page = <ForgotPasswordPage />; break;
    case 'account': page = session && account?.staffRole ? <StaffAccountPage role={account.staffRole} /> : <ProductAccountPage />; break;
    case 'privacy': page = <LegalDraftPage kind="privacy" />; break;
    case 'terms': page = <LegalDraftPage kind="terms" />; break;
    default: page = <NotFound />; // includes #design-system: the gallery stays in the preview only
  }
  // Phase 10B: the WhatsApp channels the owner set (subscribe page and account screens)
  // Pricing C (Q-120): the launch announcement above the sign-in / sign-up card
  return <LiveContactProvider><AuthStageExtraContext.Provider value={LaunchOfferCard}><AuthStageHelpContext.Provider value={WhatsAppHelp}><PublicHeaderExtraContext.Provider value={HeaderWhatsApp}><PublicLayout current={support !== null || myData ? 'account' : route} restricted={restricted}>{page}</PublicLayout></PublicHeaderExtraContext.Provider></AuthStageHelpContext.Provider></AuthStageExtraContext.Provider></LiveContactProvider>;
}
