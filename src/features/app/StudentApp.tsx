import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { useAuth } from '../../services/auth';
import { accessFor, accountScreenFor } from '../../lib/access';
import { useNow } from '../../lib/useNow';
import { ClockProvider, useClock } from '../../lib/clock';
import { DataGate } from '../../services/data/DataGate';
import { StudentPrefsProvider, useStudentPrefs } from './state';
import { AccessProvider } from './common';
import { AppShell } from './shell/AppShell';
import { AppGate } from './Gate';
import { AppGallery } from './AppGallery';
import { AppNotFound, NotBuiltYet, PlannedSection } from './pages/Placeholders';
import { parseAppHash, sectionById, type AppPath, type SectionId } from './nav';
import { PAGES } from './pages';
import './app.css';

/** Sub-task that builds each interactive section (shown only by the interim placeholder). */
const BUILT_IN: Record<string, string> = {
  home: '1D-2', courses: '1D-3', lectures: '1D-3', calendar: '1D-4', timetable: '1D-4', tasks: '1D-4', exams: '1D-4',
  library: '1D-5', progress: '1D-5', grades: '1D-5', space: '1D-6', settings: '1D-6', subscription: '1D-6',
};

function useAppPath(): AppPath | null {
  const [path, setPath] = useState(() => parseAppHash(window.location.hash));
  useEffect(() => {
    const on = () => setPath(parseAppHash(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return path;
}

function pageFor(path: AppPath): { id: string; node: ReactNode } {
  const s = sectionById(path.section);
  if (!s) return { id: 'notFound', node: <AppNotFound /> };
  if (s.kind === 'planned') return { id: s.id, node: <PlannedSection section={s} /> };
  const render = PAGES[s.id as SectionId];
  if (!render) return { id: s.id, node: <NotBuiltYet section={s} task={BUILT_IN[s.id] ?? '1D'} /> };
  return { id: s.id, node: render(path.rest) };
}

function Inner() {
  const { t, brandName, settings } = useApp();
  const { session } = useAuth();
  const now = useNow(30000); // D-04 always uses the real clock (A-2).
  const clock = useClock();
  const { prefs } = useStudentPrefs();
  const path = useAppPath();

  // Only the bare #app redirects; any other hash belongs to the rest of the preview (e.g. #login after sign-out).
  useEffect(() => {
    if (!path && /^#app\/?$/.test(window.location.hash)) window.location.replace('#app/home');
  }, [path]);

  const screen = accountScreenFor(session, now);
  const page = path ? pageFor(path) : null;
  const gated = screen !== 'app' && screen !== 'readOnly';
  const isGallery = path?.section === 'gallery';

  useEffect(() => {
    const what = isGallery ? t('student.gallery.title') : gated ? t(`student.gate.${screen}.title`) : page?.id === 'notFound' ? t('student.notFound.title') : page ? t(`student.nav.${page.id}`) : '';
    document.title = t('student.titles.page', { page: what, name: brandName });
  }, [isGallery, gated, screen, page?.id, t, brandName]);

  if (!path) return null;
  if (isGallery) return <AppGallery />;
  if (gated) return <AppGate screen={screen} />;

  const access = accessFor(session?.subscriptionExpiresAt ? new Date(session.subscriptionExpiresAt) : null, now);
  return (
    <AccessProvider value={access}>
      <DataGate canRead={access.canRead} delayMs={prefs.delayMs} fail={prefs.fail}
        inputs={{ reference: clock.now, timeZone: settings.timeZone, variant: prefs.variant, scheme: prefs.scheme, lang: settings.language }}>
        <AppShell current={page!.id}>{page!.node}</AppShell>
      </DataGate>
    </AccessProvider>
  );
}

/** Phase 1D student app (#app/...). Owns its shell and page titles; reuses the 1C session as-is. */
export function StudentApp() {
  return (
    <StudentPrefsProvider>
      <ClockProvider>
        <Inner />
      </ClockProvider>
    </StudentPrefsProvider>
  );
}
