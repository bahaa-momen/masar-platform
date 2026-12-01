import { useEffect, useState } from 'react';
import type { CSSProperties, MouseEvent, ReactNode } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { useAuth } from '../../src/services/auth';
import { Icon } from '../../src/components/icons/Icon';
import { Menu, Modal } from '../../src/components/ui';
import { AccountStatusBanner } from '../../src/components/states';
import { LogoMark } from '../../src/components/brand/Logo';
import { accessFor, accountScreenFor } from '../../src/lib/access';
import { formatDate, formatDuration, formatNumber, formatTime } from '../../src/lib/format';
import { viewAs } from '../viewas/state';
import { useNow } from '../../src/lib/useNow';
import { cx } from '../../src/lib/cx';
import { AccessProvider, useAccess } from '../../src/features/app/common';
import { AppGate } from '../../src/features/app/Gate';
import { AppNotFound } from '../../src/features/app/pages/Placeholders';
import { ProductSubscriptionPage } from './ProductSubscriptionPage';
import { useIsClosed, useMyLimits } from '../pricing/FreeLimits';
import { pingUsage } from '../usage';
import { initialsOf } from '../account/avatar';
import { appHref, parseAppHash, type AppPath, type SectionDef } from '../../src/features/app/nav';
import { PRODUCT_GROUPS, productSection, type ProductSectionId } from './nav';
import { ProductNotebook } from './notebook/NotebookPage';
import { ProductPlanned, PRODUCT_LIVE } from './ProductPlanned';
import { ProductAssistant } from './assistant/AssistantPage';
import { AssistantVisibilityProvider, sectionShown, useAssistantVisible } from './assistant/visibility';
import { ExportPage } from '../export/ExportPage';
import { TrashPage } from './trash/TrashPage';
import { HelpPage } from './help/HelpPage';
import { OfflineRuntime, OfflineStrip } from '../offline/OfflineUi';
import { ProductSettingsPage } from './ProductSettingsPage';
import { ProductCourses } from './courses/CoursesPages';
import { ProductCalendar, ProductLectures, ProductTimetable } from './schedule/SchedulePages';
import { ProductExams, ProductHome, ProductTasks } from './planning/PlanningPages';
import { FocusProvider } from './focus/FocusProvider';
import { FocusIndicator, ProductFocus } from './focus/FocusPages';
import { ProductPlanner } from './planner/PlannerPages';
import { ProductGrades } from './grades/GradesPages';
import { ProductProgress } from './insights/InsightsPages';
import { ProductLibrary } from './library/LibraryPage';
import { ProductReview } from './review/ReviewPages';
import { NotifyProvider } from './notify/NotifyProvider';
import { ProductNotifications } from './notify/NotifyPages';
import { NotifyBell } from './notify/parts';
import { SearchButton } from './search/SearchDialog';
import { QuickAdd } from './capture/QuickAdd';
import { ProductSpace } from './space/SpacePages';
import { SpaceProvider, useSpace } from './space/SpaceProvider';
import { SectionVerse } from './space/parts';
import { sortGroup } from './space/model';
import '../../src/features/app/app.css';
import './theme.css';
import './rd.css';
import './rd2.css';
import './rd3.css';
import './rd4.css';
import { WhyPaid } from '../pricing/WhyPaid';

/**
 * Phase 2 student app (P2-2): the real structure with NO sample data. Live sections (PRODUCT_LIVE)
 * read the student's own data; every other section says which phase builds it.
 * No simulation controls. Phase 8A: the notification bell is real (NotifyProvider computes the
 * notifications from the student's records). Phase 8B: the global search (Ctrl+K) and quick add are real.
 * Phase 8C: «my space» (SpaceProvider) orders the menu inside each group and adds the reviewed verse.
 * The account gate (pending / suspended / locked) is the approved 1D gate, without its simulation part.
 */
function useAppPath(): AppPath | null {
  const [path, setPath] = useState(() => parseAppHash(window.location.hash));
  useEffect(() => {
    const on = () => setPath(parseAppHash(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return path;
}

function NavLink({ id, current, onNavigate, tile = false }: { id: ProductSectionId; current: boolean; onNavigate?: () => void; tile?: boolean }) {
  const { t } = useApp();
  const s = productSection(id)!;
  return (
    <a href={appHref(id)} className={cx('st-nav__link', current && 'is-current')} aria-current={current ? 'page' : undefined}
      onClick={onNavigate} data-section={id}>
      {tile ? <span className="st-nav__tile-icon"><Icon name={s.icon} size={22} /></span> : <Icon name={s.icon} size={20} />}
      <span className="st-nav__label">{t(`student.nav.${id}`)}</span>
      {!PRODUCT_LIVE.has(id) && <span className="st-nav__soon">{t('student.nav.soon')}</span>}
    </a>
  );
}

function NavGroups({ current, onNavigate, idPrefix, tiles = false }: { current: string; onNavigate?: () => void; idPrefix: string; tiles?: boolean }) {
  const { t } = useApp();
  const { space } = useSpace();
  const assistantOn = useAssistantVisible(); // 11H: off = no menu entry
  return (
    <>
      {PRODUCT_GROUPS.map((g) => (
        <div key={g.id} className="st-nav__group" data-group={g.id} role="group" aria-labelledby={`${idPrefix}-${g.id}`}>
          <p id={`${idPrefix}-${g.id}`} className="st-nav__group-title">{t(`student.groups.${g.id}`)}</p>
          <ul className="st-nav__list">
            {sortGroup(g.sections.map((s) => s.id), space.navOrder).filter((id) => sectionShown(id, assistantOn)).map((id) => <li key={id}><NavLink id={id} current={current === id} onNavigate={onNavigate} tile={tiles} /></li>)}
          </ul>
        </div>
      ))}
    </>
  );
}

/** D-04 banners only (no sample-data strip: there is no sample data here). */
function Banners() {
  const { t, fmt } = useApp();
  const access = useAccess();
  const closed = useIsClosed();
  const limits = useMyLimits();
  // 12C: the owner viewing this student's pages has her own banner (product/viewas) instead of the read-only one
  if (viewAs()) return null;
  const toPlans = (label: string) => <><a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={appHref('subscription')} data-testid="free-subscribe"><span className="ui-btn__label">{label}</span></a><WhyPaid /></>;
  // 13M-1: the owner stopped the free plan and she has no paid time — read only, no end date
  if (closed) {
    return (
      <div className="st-status" data-testid="free-closed">
        <AccountStatusBanner kind="readonly" title={t('product.pricing.free.closedTitle')} description={t('product.pricing.free.closedDesc')}
          actions={toPlans(t('product.pricing.free.subscribe'))} />
      </div>
    );
  }
  if (limits?.tier === 'free' && limits.freeEndsAt) {
    const at = new Date(limits.freeEndsAt);
    return (
      <div className="st-status" data-testid="free-ending">
        <AccountStatusBanner kind="expiring" title={t('product.pricing.free.endsTitle')}
          description={t('product.pricing.free.endsDesc', { date: `${formatDate(at, fmt)} ${formatTime(at, fmt)}` })}
          actions={toPlans(t('product.pricing.free.subscribe'))} />
      </div>
    );
  }
  if (limits?.tier === 'free' && limits.coursesLimit != null && limits.coursesRunning > limits.coursesLimit) {
    return (
      <div className="st-status" data-testid="free-courses-over">
        <AccountStatusBanner kind="expiring" title={t('product.pricing.free.coursesOverTitle')}
          description={t('product.pricing.free.coursesOver', { used: formatNumber(limits.coursesRunning, fmt), total: formatNumber(limits.coursesLimit, fmt) })}
          actions={<><a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={appHref('courses')}><span className="ui-btn__label">{t('product.pricing.free.toCourses')}</span></a>{toPlans(t('product.pricing.free.upgrade'))}</>} />
      </div>
    );
  }
  if (access.state === 'readOnly' && access.readOnlyEndsAt) {
    return (
      <div className="st-status">
        <AccountStatusBanner kind="readonly" title={t('student.access.readOnlyTitle')}
          description={t('student.access.readOnlyDesc', { remaining: formatDuration(access.msLeft ?? 0, fmt), until: `${formatDate(access.readOnlyEndsAt, fmt)} ${formatTime(access.readOnlyEndsAt, fmt)}` })}
          actions={<a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href="#account"><span className="ui-btn__label">{t('student.access.renew')}</span></a>} />
      </div>
    );
  }
  if (access.state === 'full' && access.expiringSoon && access.expiresAt) {
    return (
      <div className="st-status">
        <AccountStatusBanner kind="expiring" title={t('student.access.expiringTitle')}
          description={t('student.access.expiringDesc', { date: `${formatDate(access.expiresAt, fmt)} ${formatTime(access.expiresAt, fmt)}` })}
          actions={<a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href="#account"><span className="ui-btn__label">{t('student.access.renew')}</span></a>} />
      </div>
    );
  }
  return null;
}

const BOTTOM: ProductSectionId[] = ['home', 'timetable', 'tasks', 'settings'];

function Shell({ current, children }: { current: string; children: ReactNode }) {
  const { t, brandName, settings, update, resolvedTheme } = useApp();
  const { service, session } = useAuth();
  const [moreOpen, setMoreOpen] = useState(false);
  const { avatar } = useSpace(); // RD-1: the student's photo (or initials) on the account button
  const signOut = async () => { await service.signOut(); window.location.hash = '#login'; };
  return (
    <div className="st-app" data-testid="student-app" data-mode="product">
      <a className="skip-link" href="#main" onClick={(e: MouseEvent<HTMLAnchorElement>) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>{t('app.skip')}</a>
      <aside className="st-sidebar" aria-label={t('student.shell.sidebar')}>
        <div className="st-sidebar__head">
          <a href={appHref('home')} className="st-sidebar__brand" aria-label={t('student.shell.homeLink', { name: brandName })}>
            <LogoMark size={28} />
            <span className="st-sidebar__name">{brandName}</span>
          </a>
        </div>
        {/* Owner, 2026-11-26: the sidebar items are cards with a tinted icon square, like the phone grid. */}
        <nav className="st-nav st-nav--cards" aria-label={t('student.shell.mainNav')} data-testid="side-cards"><NavGroups current={current} idPrefix="side" tiles /></nav>
      </aside>
      <div className="st-main-col">
        <header className="st-topbar">
          <a href={appHref('home')} className="st-topbar__brand" aria-label={t('student.shell.homeLink', { name: brandName })}><LogoMark size={26} /></a>
          <SearchButton />
          <div className="st-topbar__actions">
            <QuickAdd />
            <FocusIndicator />
            <NotifyBell />
            <span className={`pr-acct ${avatar ? 'has-photo' : ''}`} data-testid="account-avatar" data-photo={avatar ? 'yes' : 'no'}
              style={{ '--pr-avatar': avatar ? `url("${avatar.replace(/"/g, '%22')}")` : 'none', '--pr-initial': avatar ? '""' : JSON.stringify(initialsOf(session?.user.fullName ?? '')) } as CSSProperties}>
            <Menu label={session?.user.fullName || t('student.shell.account')} icon="user" items={[
              { id: 'sub', label: t('student.nav.subscription'), icon: 'ticket', onSelect: () => { window.location.hash = appHref('subscription'); } },
              { id: 'set', label: t('student.nav.settings'), icon: 'settings', onSelect: () => { window.location.hash = appHref('settings'); } },
              { id: 'acc', label: t('student.shell.accountPage'), icon: 'user', onSelect: () => { window.location.hash = '#account'; } },
              // RD-1: the light/dark switch moved here from the bar (same action, one tap away).
              { id: 'theme', label: t(resolvedTheme === 'dark' ? 'student.shell.toLight' : 'student.shell.toDark'), icon: resolvedTheme === 'dark' ? 'sun' : 'moon', onSelect: () => update({ themeMode: resolvedTheme === 'dark' ? 'light' : 'dark' }) },
              { id: 'lang', label: settings.language === 'ar' ? t('settings.lang_en') : t('settings.lang_ar'), icon: 'globe', onSelect: () => update({ language: settings.language === 'ar' ? 'en' : 'ar' }) },
              { id: 'out', label: t('student.shell.signOut'), icon: 'arrowBack', danger: true, onSelect: () => { void signOut(); } },
            ]} />
            </span>
          </div>
        </header>
        <Banners />
        <main id="main" tabIndex={-1} className="st-main">{current !== 'home' && <SectionVerse section={current} />}{children}</main>
      </div>
      <nav className="st-bottombar" aria-label={t('student.shell.bottomNav')}>
        <ul>
          {BOTTOM.map((b) => (
            <li key={b}>
              <a href={appHref(b)} className={cx('st-bottombar__item', current === b && 'is-current')} aria-current={current === b ? 'page' : undefined}>
                <Icon name={productSection(b)!.icon} size={22} /><span>{t(`student.shell.bottom.${b}`)}</span>
              </a>
            </li>
          ))}
          <li>
            <button type="button" className="st-bottombar__item" aria-haspopup="dialog" onClick={() => setMoreOpen(true)}>
              <Icon name="menu" size={22} /><span>{t('student.shell.more')}</span>
            </button>
          </li>
        </ul>
      </nav>
      <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title={t('student.shell.moreTitle')}>
        {/* Owner, 2026-11-26: on the phone the "all sections" sheet is a grid of icon tiles, not a long list. */}
        <nav className="st-nav st-nav--sheet st-nav--grid" aria-label={t('student.shell.moreTitle')} data-testid="more-grid">
          <NavGroups current={current} onNavigate={() => setMoreOpen(false)} idPrefix="more" tiles />
        </nav>
      </Modal>
    </div>
  );
}

function pageFor(path: AppPath): { id: string; node: ReactNode } {
  const s = productSection(path.section);
  if (!s) return { id: 'notFound', node: <AppNotFound /> };
  if (s.id === 'notebook') return { id: s.id, node: <ProductNotebook /> };
  // Phase 11C: "export my data" lives under the settings (#app/settings/export).
  // Phase 13A: "deleted items" also lives under the settings (#app/settings/trash).
  if (s.id === 'settings') return { id: s.id, node: path.rest[0] === 'export' ? <ExportPage /> : path.rest[0] === 'trash' ? <TrashPage /> : path.rest[0] === 'help' ? <HelpPage topic={path.rest[1]} /> : <ProductSettingsPage /> };
  if (s.id === 'subscription') return { id: s.id, node: <ProductSubscriptionPage /> };
  if (s.id === 'courses') return { id: s.id, node: <ProductCourses rest={path.rest} /> };
  if (s.id === 'timetable') return { id: s.id, node: <ProductTimetable /> };
  if (s.id === 'lectures') return { id: s.id, node: <ProductLectures rest={path.rest} /> };
  if (s.id === 'calendar') return { id: s.id, node: <ProductCalendar rest={path.rest} /> };
  if (s.id === 'home') return { id: s.id, node: <ProductHome /> };
  if (s.id === 'tasks') return { id: s.id, node: <ProductTasks rest={path.rest} /> };
  if (s.id === 'exams') return { id: s.id, node: <ProductExams rest={path.rest} /> };
  if (s.id === 'focus') return { id: s.id, node: <ProductFocus rest={path.rest} /> };
  if (s.id === 'planner') return { id: s.id, node: <ProductPlanner rest={path.rest} /> };
  if (s.id === 'grades') return { id: s.id, node: <ProductGrades rest={path.rest} /> };
  if (s.id === 'progress') return { id: s.id, node: <ProductProgress rest={path.rest} /> };
  if (s.id === 'library') return { id: s.id, node: <ProductLibrary rest={path.rest} /> };
  if (s.id === 'review') return { id: s.id, node: <ProductReview rest={path.rest} /> };
  if (s.id === 'notifications') return { id: s.id, node: <ProductNotifications rest={path.rest} /> };
  if (s.id === 'space') return { id: s.id, node: <ProductSpace rest={path.rest} /> };
  if (s.id === 'assistant') return { id: s.id, node: <AssistantGate rest={path.rest} /> };
  return { id: s.id, node: <ProductPlanned section={s as SectionDef} /> };
}

/** 11H (decision B): the assistant's page exists only while the owner keeps it on. */
function AssistantGate({ rest }: { rest: string[] }) {
  const on = useAssistantVisible();
  if (on === null) return null;
  return on ? <ProductAssistant rest={rest} /> : <AppNotFound />;
}

export function ProductStudentApp() {
  const { t, brandName } = useApp();
  const { session } = useAuth();
  const now = useNow(30000);
  const path = useAppPath();

  useEffect(() => {
    if (!path && /^#app\/?$/.test(window.location.hash)) window.location.replace('#app/home');
  }, [path]);

  const screen = accountScreenFor(session, now);
  const gated = screen !== 'app' && screen !== 'readOnly';
  const page = path ? pageFor(path) : null;

  useEffect(() => {
    const what = gated ? t(`student.gate.${screen}.title`) : page?.id === 'notFound' ? t('student.notFound.title') : page ? t(`student.nav.${page.id}`) : '';
    document.title = t('student.titles.page', { page: what, name: brandName });
  }, [gated, screen, page?.id, t, brandName]);

  // Phase 10D (Q-85 b): +1 for this section today — no name, no id, no content.
  useEffect(() => {
    if (!gated && page && page.id !== 'notFound') pingUsage(page.id);
  }, [gated, page?.id]);

  if (!path || !page) return null;
  if (screen !== 'app' && screen !== 'readOnly') return <AppGate screen={screen} />;
  const access = accessFor(session?.subscriptionExpiresAt ? new Date(session.subscriptionExpiresAt) : null, now);
  return (
    <AccessProvider value={access}>
      {/* Phase 4A: the running study session lives above the pages, so it keeps counting between them. */}
      {/* Phase 8A: the notifications too (the bell in the top bar, the reminders on the item pages). */}
      {/* Phase 11B: sends what waited when a connection is there, and says where things stand (the four states of §30). */}
      <OfflineRuntime /><OfflineStrip />
      <FocusProvider><NotifyProvider><SpaceProvider><AssistantVisibilityProvider><Shell current={page.id}>{page.node}</Shell></AssistantVisibilityProvider></SpaceProvider></NotifyProvider></FocusProvider>
    </AccessProvider>
  );
}
