import type { Change } from './ui';
import { useContext, useEffect, useState } from 'react';
import type { ComponentType, MouseEvent, ReactNode } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Icon } from '../../components/icons/Icon';
import { Button, IconButton, Modal, Select } from '../../components/ui';
import { ForbiddenState } from '../../components/states';
import { LogoMark } from '../../components/brand/Logo';
import { cx } from '../../lib/cx';
import { useAuth } from '../../services/auth';
import { txt } from './model';
import { AdminStoreProvider, STUDENT_ACTOR, useAdmin } from './store';
import { ADMIN_GROUPS, ADMIN_SECTIONS, ADMIN_TABS, adminHref, adminSection, parseAdminHash, type AdminGroupId, type AdminPath, type AdminSection, type AdminSectionId } from './nav';
import { ADMIN_PAGES } from './pages';
import { AdminNotFound, LaterSection, PendingSection } from './pages/Misc';
import './admin.css';
import { AdminModeContext as ModeContext, hasProductPage, isPending, ownerSection, type AdminMode } from './mode';

function useAdminPath(): AdminPath | null {
  const [path, setPath] = useState(() => parseAdminHash(window.location.hash));
  useEffect(() => {
    const on = () => setPath(parseAdminHash(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return path;
}

/** Whether a section opens for the current staff member (else it shows locked). */
function useLocked() {
  const { can, me } = useAdmin();
  const mode = useContext(ModeContext);
  return (s: AdminSection) => isPending(mode, s) || Boolean(mode.later[s.id]) || (ownerSection(mode, s) ? me?.role !== 'owner' : !can(s.perm));
}

function useSections() {
  const mode = useContext(ModeContext);
  return ADMIN_SECTIONS.filter((s) => !s.productOnly || hasProductPage(mode, s.id));
}

function SideNav({ current, onNavigate }: { current: string; onNavigate?: () => void }) {
  const { t } = useApp();
  const mode = useContext(ModeContext);
  const { later } = mode;
  const locked = useLocked();
  const sections = useSections();
  // 14: grouped (main · people · money · content · system), each group under its own small heading — in the
  // product only; the approved Phase 1 preview keeps its single list (G-1)
  const groups: Array<AdminGroupId | 'all'> = mode.live ? ADMIN_GROUPS : ['all'];
  return (
    <>
      {groups.map((g) => {
        const list = g === 'all' ? sections : sections.filter((s) => s.group === g);
        if (!list.length) return null;
        return (
          <div className="ad-nav__group" key={g} data-group={g}>
            {g !== 'main' && g !== 'all' && <p className="ad-nav__heading" id={`nav-g-${g}`}>{t(`admin.nav.groups.${g}`)}</p>}
            <ul className="ad-nav__list" aria-labelledby={g !== 'main' && g !== 'all' ? `nav-g-${g}` : undefined}>
              {list.map((s) => {
                const pending = isPending(mode, s);
                const isLocked = locked(s);
                return (
                  <li key={s.id}>
                    <a href={adminHref(s.id)} className={cx('ad-nav__link', current === s.id && 'is-current', isLocked && 'is-locked')}
                      aria-current={current === s.id ? 'page' : undefined} onClick={onNavigate} data-section={s.id}
                      aria-describedby={isLocked ? `lock-${s.id}` : undefined}>
                      {mode.live ? <span className="ad-nav__icon"><Icon name={s.icon} size={18} /></span> : <Icon name={s.icon} size={20} />}
                      <span className="ad-nav__label">{t(`admin.nav.${s.id}`)}</span>
                      {isLocked && <Icon name="lock" size={mode.live ? 14 : 16} />}
                      {isLocked && <span id={`lock-${s.id}`} className="visually-hidden">{pending ? t('admin.nav.pending', { id: s.pending ?? '' }) : later[s.id] ? t('admin.nav.later', { n: later[s.id] ?? '' }) : t('admin.nav.locked')}</span>}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </>
  );
}

/** 14 (owner: sign out from a phone in one tap): the phone's bottom bar — the main sections + "More". */
function TabBar({ current, onMore }: { current: string; onMore: () => void }) {
  const { t } = useApp();
  const locked = useLocked();
  const sections = useSections();
  const tabs = ADMIN_TABS.map((id) => sections.find((s) => s.id === id)).filter((s): s is AdminSection => Boolean(s) && !locked(s as AdminSection)).slice(0, 4);
  return (
    <nav className="ad-tabbar" aria-label={t('admin.shell.tabs')} data-testid="admin-tabbar">
      {tabs.map((s) => (
        <a key={s.id} href={adminHref(s.id)} className={cx('ad-tabbar__tab', current === s.id && 'is-current')} aria-current={current === s.id ? 'page' : undefined} data-tab={s.id}>
          <Icon name={s.icon} size={20} /><span>{t(`admin.nav.${s.id}`)}</span>
        </a>
      ))}
      <button type="button" className="ad-tabbar__tab" onClick={onMore} aria-haspopup="dialog" data-tab="more">
        <Icon name="menu" size={20} /><span>{t('admin.shell.more')}</span>
      </button>
    </nav>
  );
}

/** Who is signed in (the staff member's name and role) — sidebar foot and the phone's "More" sheet. */
function WhoAmI() {
  const { t, settings } = useApp();
  const { me } = useAdmin();
  if (!me) return null;
  const name = txt(me.name, settings.language);
  return (
    <div className="ad-me" data-testid="admin-me">
      <span className="ad-me__avatar" aria-hidden="true">{name.trim().charAt(0) || '?'}</span>
      <span className="ad-me__text"><span className="ad-me__name">{name}</span><span className="ad-me__role">{t(`admin.roles.${me.role}`)}</span></span>
    </div>
  );
}

/** "Act as" switcher (P1-18): labelled simulation; the real check is on the server. */
function ActAs() {
  const { t, settings } = useApp();
  const { state, actorId, setActor } = useAdmin();
  const options = [
    ...state.staff.map((s) => ({ value: s.id, label: `${txt(s.name, settings.language)} — ${t(`admin.roles.${s.role}`)}${s.active ? '' : ` (${t('admin.staff.inactive')})`}` })),
    { value: STUDENT_ACTOR, label: t('admin.actAs.student') },
  ];
  return (
    <div className="ad-actas" data-testid="act-as">
      <Select label={t('admin.actAs.label')} hint={t('admin.actAs.hint')} options={options} value={actorId}
        onChange={(e: Change) => setActor(e.currentTarget.value)} />
    </div>
  );
}

function Shell({ current, children }: { current: string; children: ReactNode }) {
  const { t, brandName, settings, update, resolvedTheme } = useApp();
  const { reset } = useAdmin();
  const { live } = useContext(ModeContext);
  const { service } = useAuth();
  const [navOpen, setNavOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const here = adminSection(current);
  const signOut = async () => { await service.signOut(); window.location.hash = '#login'; };
  return (
    <div className="ad-app" data-testid="admin-app">
      <a className="skip-link" href="#main" onClick={(e: MouseEvent<HTMLAnchorElement>) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>{t('app.skip')}</a>
      <aside className="ad-sidebar" aria-label={t('admin.shell.sidebar')}>
        <a href={adminHref('overview')} className="ad-sidebar__brand">
          <LogoMark size={28} />
          <span><span className="ad-sidebar__name">{brandName}</span><span className="ad-sidebar__role">{t('admin.shell.title')}</span></span>
        </a>
        <nav className="ad-nav" aria-label={t('admin.shell.nav')}><SideNav current={current} /></nav>
        <div className="ad-sidebar__foot">
          {live && <WhoAmI />}
          {live
            // Phase 2: a staff account has no student app; it gets its account page and sign-out instead.
            ? <>
              <a href="#account" className="ad-sidebar__out"><Icon name="user" size={18} />{t('product.header.account')}</a>
              <button type="button" className="ad-sidebar__out" data-action="sign-out"
                onClick={signOut}>
                <Icon name="arrowBack" size={18} />{t('auth.account.signOut')}
              </button>
            </>
            : <a href="#app/home" className="ad-sidebar__out"><Icon name="grad" size={18} />{t('admin.shell.toStudent')}</a>}
          <a href="#home" className="ad-sidebar__out"><Icon name="globe" size={18} />{t('admin.shell.toPublic')}</a>
        </div>
      </aside>
      <div className="ad-main-col">
        <header className="ad-topbar">
          <IconButton className="ad-topbar__menu" icon="menu" label={t('admin.shell.openNav')} aria-haspopup="dialog" onClick={() => setNavOpen(true)} />
          {live ? <>
            <a href={adminHref('overview')} className="ad-topbar__brand" aria-label={brandName}><LogoMark size={26} /></a>
            <p className="ad-topbar__title"><span className="ad-topbar__icon"><Icon name={here?.icon ?? 'shield'} size={18} /></span>
              <span className="ad-topbar__where"><span className="ad-topbar__kicker">{t('admin.shell.title')}</span>
                <span className="ad-topbar__page" data-testid="admin-page-name">{here ? t(`admin.nav.${here.id}`) : t('admin.shell.title')}</span></span></p>
          </> : <p className="ad-topbar__title"><Icon name="shield" size={18} />{t('admin.shell.title')}</p>}
          {!live && <ActAs />}
          <div className="ad-topbar__actions">
            <IconButton icon={resolvedTheme === 'dark' ? 'sun' : 'moon'} label={t(resolvedTheme === 'dark' ? 'admin.shell.toLight' : 'admin.shell.toDark')}
              onClick={() => update({ themeMode: resolvedTheme === 'dark' ? 'light' : 'dark' })} />
            <Button size="sm" variant="ghost" icon="globe" onClick={() => update({ language: settings.language === 'ar' ? 'en' : 'ar' })}>
              {settings.language === 'ar' ? t('settings.lang_en') : t('settings.lang_ar')}
            </Button>
            {!live && <Button size="sm" variant="ghost" icon="archive" onClick={() => setResetOpen(true)}>{t('admin.shell.reset')}</Button>}
            {/* 14: on a phone the sidebar is hidden — sign out right here, in one tap */}
            {live && <IconButton className="ad-topbar__out" icon="arrowBack" label={t('auth.account.signOut')} data-action="sign-out-phone" onClick={signOut} />}
          </div>
        </header>
        {!live && <div className="ad-sim" role="note" data-testid="admin-sim-strip">
          <Icon name="info" size={18} />
          <p><strong>{t('admin.sim.title')}</strong> {t('admin.sim.body')}</p>
        </div>}
        <main id="main" tabIndex={-1} className="ad-main">{children}</main>
        {live && <TabBar current={current} onMore={() => setNavOpen(true)} />}
      </div>
      <Modal open={navOpen} onClose={() => setNavOpen(false)} title={t('admin.shell.nav')}>
        {live && <WhoAmI />}
        <nav className="ad-nav ad-nav--sheet" aria-label={t('admin.shell.nav')}><SideNav current={current} onNavigate={() => setNavOpen(false)} /></nav>
        {live && <div className="ad-sheet-foot">
          {live
            ? <>
              <a href="#account" className="ad-sheet-foot__link" onClick={() => setNavOpen(false)}><Icon name="user" size={18} />{t('product.header.account')}</a>
              <a href="#home" className="ad-sheet-foot__link" onClick={() => setNavOpen(false)}><Icon name="globe" size={18} />{t('admin.shell.toPublic')}</a>
              <Button variant="danger" icon="arrowBack" onClick={signOut} data-action="sign-out-sheet">{t('auth.account.signOut')}</Button>
            </>
            : null}
        </div>}
      </Modal>
      <Modal open={resetOpen} onClose={() => setResetOpen(false)} title={t('admin.shell.resetTitle')}
        footer={<>
          <Button variant="ghost" onClick={() => setResetOpen(false)}>{t('admin.common.cancel')}</Button>
          <Button variant="danger" onClick={() => { reset(); setResetOpen(false); }}>{t('admin.shell.resetConfirm')}</Button>
        </>}>
        <p>{t('admin.shell.resetBody')}</p>
      </Modal>
    </div>
  );
}

function Inner() {
  const { t, brandName } = useApp();
  const { can, actor, me } = useAdmin();
  const mode = useContext(ModeContext);
  const { later } = mode;
  const path = useAdminPath();
  const sections = ADMIN_SECTIONS.filter((s) => !s.productOnly || hasProductPage(mode, s.id));
  const first = sections.find((s) => !s.pending && !later[s.id] && can(s.perm))?.id ?? 'overview';

  useEffect(() => {
    if (!path && /^#admin\/?$/.test(window.location.hash)) window.location.replace(adminHref(first));
  }, [path, first]);

  const found = path ? adminSection(path.section) : null;
  const section = found && (!found.productOnly || hasProductPage(mode, found.id)) ? found : null;
  useEffect(() => {
    const what = !path ? '' : section ? t(`admin.nav.${section.id}`) : t('admin.notFound.title');
    document.title = t('admin.titles.page', { page: what, name: brandName });
  }, [path, section, t, brandName]);

  if (!path) return null;

  let node: ReactNode;
  if (actor.kind === 'student') {
    node = <div className="ad-page"><h1 id="page-title" tabIndex={-1} className="ad-page-head__title">{t('admin.forbidden.studentTitle')}</h1>
      <ForbiddenState title={t('admin.forbidden.studentTitle')} description={t('admin.forbidden.studentDesc')}
        action={<a className="ui-btn ui-btn--secondary ui-btn-link" href="#app/home"><span className="ui-btn__label">{t('admin.shell.toStudent')}</span></a>} /></div>;
  } else if (me && !me.active) {
    node = <div className="ad-page"><h1 id="page-title" tabIndex={-1} className="ad-page-head__title">{t('admin.forbidden.inactiveTitle')}</h1>
      <ForbiddenState title={t('admin.forbidden.inactiveTitle')} description={t('admin.forbidden.inactiveDesc')} /></div>;
  } else if (!section) {
    node = <AdminNotFound />;
  } else if (ownerSection(mode, section) && me?.role === 'owner' && mode.AccessPage) {
    node = <mode.AccessPage />; // 11G: D-05 is approved; the owner's own section, in the product only
  } else if (isPending(mode, section)) {
    node = <PendingSection section={section} />;
  } else if (later[section.id]) {
    node = <LaterSection section={section} phase={later[section.id] ?? ''} />;
  } else if (!can(section.perm)) {
    node = <div className="ad-page" data-testid="forbidden"><h1 id="page-title" tabIndex={-1} className="ad-page-head__title">{t(`admin.nav.${section.id}`)}</h1>
      <ForbiddenState title={t('admin.forbidden.title')} description={t('admin.forbidden.desc', { perm: t(`admin.perms.${section.perm}`) })}
        action={<a className="ui-btn ui-btn--secondary ui-btn-link" href={adminHref(first)}><span className="ui-btn__label">{t('admin.forbidden.back')}</span></a>} /></div>;
  } else {
    node = ADMIN_PAGES[section.id as AdminSectionId](path.id);
  }
  return <Shell current={section?.id ?? ''}>{node}</Shell>;
}

/**
 * Phase 1E admin dashboard (#admin/...). With no props: the labelled in-memory simulation (preview).
 * Phase 2 passes the live store (real tables and RPCs) and `live`.
 */
export function AdminApp({ Provider = AdminStoreProvider, live = false, later = {}, StaffActions, StudentStorage, StorageQuotaSetting, PublicLibrary, Announcements, StudentAvatar, AiSettings, StudentAi, StudentPhone, PaymentRequests, SubReduce, StudentFree, TicketExtras, TicketCategories, StudentExceptional, OpsNumbers, DeletionRequests, AccessPage, StudentDeletionStart, Pricing, PlanPicker, Reviews }: {
  Provider?: ComponentType<{ children: ReactNode }>; live?: boolean; later?: AdminMode['later']; StaffActions?: AdminMode['StaffActions'];
  StudentStorage?: AdminMode['StudentStorage']; StorageQuotaSetting?: AdminMode['StorageQuotaSetting'];
  PublicLibrary?: AdminMode['PublicLibrary']; Announcements?: AdminMode['Announcements']; StudentAvatar?: AdminMode['StudentAvatar'];
  AiSettings?: AdminMode['AiSettings']; StudentAi?: AdminMode['StudentAi']; StudentPhone?: AdminMode['StudentPhone']; PaymentRequests?: AdminMode['PaymentRequests']; SubReduce?: AdminMode['SubReduce']; StudentFree?: AdminMode['StudentFree'];
  TicketExtras?: AdminMode['TicketExtras']; TicketCategories?: AdminMode['TicketCategories'];
  StudentExceptional?: AdminMode['StudentExceptional']; OpsNumbers?: AdminMode['OpsNumbers']; DeletionRequests?: AdminMode['DeletionRequests']; AccessPage?: AdminMode['AccessPage']; StudentDeletionStart?: AdminMode['StudentDeletionStart'];
  Pricing?: AdminMode['Pricing']; PlanPicker?: AdminMode['PlanPicker']; Reviews?: AdminMode['Reviews'];
} = {}) {
  return (
    <ModeContext.Provider value={{ live, later, StaffActions, StudentStorage, StorageQuotaSetting, PublicLibrary, Announcements, StudentAvatar, AiSettings, StudentAi, StudentPhone, PaymentRequests, SubReduce, StudentFree, TicketExtras, TicketCategories, StudentExceptional, OpsNumbers, DeletionRequests, AccessPage, StudentDeletionStart, Pricing, PlanPicker, Reviews }}>
      <Provider>
        <Inner />
      </Provider>
    </ModeContext.Provider>
  );
}
