import { useEffect, useRef } from 'react';
import { useApp } from '../i18n/I18nProvider';
import { PublicLayout } from '../components/layout';
import { Landing } from '../features/public/Landing';
import { Subscribe } from '../features/public/Subscribe';
import { NotFound, PlannedPage } from '../features/public/PlannedPage';
import { LoginPage } from '../features/auth/LoginPage';
import { RegisterPage } from '../features/auth/RegisterPage';
import { ForgotPasswordPage } from '../features/auth/ForgotPasswordPage';
import { AccountPage } from '../features/auth/AccountPage';
import { Gallery } from './Gallery';
import { useHashRoute } from './router';
import { useAuth } from '../services/auth';
import { accountScreenFor } from '../lib/access';
import { useNow } from '../lib/useNow';
import { StudentApp } from '../features/app/StudentApp';
import { AdminApp } from '../features/admin/AdminApp';

/** Preview shell: maps hash routes to pages and manages title, scroll and focus on navigation. */
export function PreviewApp() {
  const { t, brandName } = useApp();
  const { route, section, seq } = useHashRoute();
  const { session } = useAuth();
  const now = useNow(30000);
  // D-04b / admin suspension: these screens get the restricted shell (no navigation, no public links, no extra settings).
  const screen = route === 'account' ? accountScreenFor(session, now) : null;
  const restricted = screen === 'suspended' || screen === 'locked';
  const first = useRef(true);

  useEffect(() => {
    if (route !== 'app' && route !== 'admin') document.title = t(`public.titles.${route}`, { name: brandName });
  }, [route, t, brandName]);

  useEffect(() => {
    const isFirst = first.current;
    first.current = false;
    window.requestAnimationFrame(() => {
      if (section) {
        const target = document.getElementById(section);
        target?.scrollIntoView({ block: 'start' });
        if (!isFirst) document.getElementById(`${section}-title`)?.focus({ preventScroll: true });
      } else {
        window.scrollTo(0, 0);
        if (!isFirst) (document.getElementById('page-title') ?? document.getElementById('main'))?.focus({ preventScroll: true });
      }
    });
  }, [route, section, seq]);

  if (route === 'design-system') return <Gallery />;
  if (route === 'app') return <StudentApp />; // 1D: the student app owns its own shell and titles.
  if (route === 'admin') return <AdminApp />; // 1E: the admin dashboard owns its own shell and titles.

  let page;
  switch (route) {
    case 'home': page = <Landing />; break;
    case 'subscribe': page = <Subscribe />; break;
    case 'login': page = <LoginPage />; break;
    case 'register': page = <RegisterPage />; break;
    case 'forgot-password': page = <ForgotPasswordPage />; break;
    case 'account': page = <AccountPage />; break;
    case 'privacy': page = <PlannedPage titleKey="public.planned.privacy" phaseKey="public.planned.phase13" descKey="public.planned.legalDesc" />; break;
    case 'terms': page = <PlannedPage titleKey="public.planned.terms" phaseKey="public.planned.phase13" descKey="public.planned.legalDesc" />; break;
    default: page = <NotFound />;
  }
  return <PublicLayout current={route} restricted={restricted}>{page}</PublicLayout>;
}
