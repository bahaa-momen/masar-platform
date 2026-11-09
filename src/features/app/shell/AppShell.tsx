import { useEffect, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { useApp } from '../../../i18n/I18nProvider';
import { Icon } from '../../../components/icons/Icon';
import { Button, IconButton, Menu, Modal } from '../../../components/ui';
import { AccountStatusBanner } from '../../../components/states';
import { LogoMark } from '../../../components/brand/Logo';
import { useAuth } from '../../../services/auth';
import { formatDate, formatDuration, formatTime } from '../../../lib/format';
import { useClock } from '../../../lib/clock';
import { cx } from '../../../lib/cx';
import { BOTTOM_BAR, GROUPS, appHref, sectionById, type SectionId } from '../nav';
import { useAccess } from '../common';
import { SearchDialog } from './SearchDialog';
import { QuickAddMenu, QuickAddDialog, type QuickKind } from './QuickAdd';
import { NotificationsButton } from './NotificationsPopover';
import { StudentSimPanel } from './StudentSimPanel';

function NavLink({ id, current, collapsed, onNavigate }: { id: SectionId; current: boolean; collapsed?: boolean; onNavigate?: () => void }) {
  const { t } = useApp();
  const s = sectionById(id)!;
  const label = t(`student.nav.${id}`);
  return (
    <a href={appHref(id)} className={cx('st-nav__link', current && 'is-current')} aria-current={current ? 'page' : undefined}
      title={collapsed ? label : undefined} onClick={onNavigate} data-section={id}>
      <Icon name={s.icon} size={20} />
      <span className="st-nav__label">{label}</span>
      {s.kind === 'planned' && <span className="st-nav__soon">{t('student.nav.soon')}</span>}
    </a>
  );
}

/** All five groups; used by the sidebar and the mobile "More" sheet. */
function NavGroups({ current, collapsed, onNavigate, idPrefix }: { current: string; collapsed?: boolean; onNavigate?: () => void; idPrefix: string }) {
  const { t } = useApp();
  return (
    <>
      {GROUPS.map((g) => (
        <div key={g.id} className="st-nav__group" role="group" aria-labelledby={`${idPrefix}-${g.id}`}>
          <p id={`${idPrefix}-${g.id}`} className="st-nav__group-title">{t(`student.groups.${g.id}`)}</p>
          <ul className="st-nav__list">
            {g.sections.map((s) => (
              <li key={s.id}><NavLink id={s.id} current={current === s.id} collapsed={collapsed} onNavigate={onNavigate} /></li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

/** Sample-data strip + D-04 banners. Always visible inside the app. */
function StatusStrip({ onOpenSim }: { onOpenSim: () => void }) {
  const { t, fmt } = useApp();
  const clock = useClock();
  const access = useAccess();
  const when = `${formatDate(clock.now, fmt)} · ${formatTime(clock.now, fmt)}`;
  return (
    <div className="st-status">
      <div className="st-sample" role="note" data-testid="sample-strip">
        <Icon name="info" size={18} />
        <p className="st-sample__text">
          <strong>{t('student.sample.stripTitle')}</strong>{' '}
          {t(clock.mode === 'fixed' ? 'student.sample.stripFixed' : 'student.sample.stripLive', { when })}
        </p>
        <Button size="sm" variant="ghost" icon="settings" onClick={onOpenSim}>{t('student.sim.open')}</Button>
      </div>
      {access.state === 'readOnly' && access.readOnlyEndsAt && (
        <AccountStatusBanner kind="readonly" title={t('student.access.readOnlyTitle')}
          description={t('student.access.readOnlyDesc', { remaining: formatDuration(access.msLeft ?? 0, fmt), until: `${formatDate(access.readOnlyEndsAt, fmt)} ${formatTime(access.readOnlyEndsAt, fmt)}` })}
          actions={<a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href="#account"><span className="ui-btn__label">{t('student.access.renew')}</span></a>} />
      )}
      {access.state === 'full' && access.expiringSoon && access.expiresAt && (
        <AccountStatusBanner kind="expiring" title={t('student.access.expiringTitle')}
          description={t('student.access.expiringDesc', { date: `${formatDate(access.expiresAt, fmt)} ${formatTime(access.expiresAt, fmt)}` })}
          actions={<a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href="#account"><span className="ui-btn__label">{t('student.access.renew')}</span></a>} />
      )}
    </div>
  );
}

export function AppShell({ current, children }: { current: string; children: ReactNode }) {
  const { t, brandName, settings, update, resolvedTheme } = useApp();
  const { service, session } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [simOpen, setSimOpen] = useState(false);
  const [quick, setQuick] = useState<QuickKind | null>(null);
  const [addSheet, setAddSheet] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // AT-F13: a file dropped anywhere outside the viewer's drop zone must not navigate away from the app.
  useEffect(() => {
    const stop = (e: Event) => { e.preventDefault(); };
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => { window.removeEventListener('dragover', stop); window.removeEventListener('drop', stop); };
  }, []);

  const signOut = async () => { await service.signOut(); window.location.hash = '#login'; };
  const name = session?.user.fullName ?? '';

  return (
    <div className={cx('st-app', collapsed && 'is-collapsed')} data-testid="student-app">
      <a className="skip-link" href="#main" onClick={(e: MouseEvent<HTMLAnchorElement>) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>{t('app.skip')}</a>
      <aside className="st-sidebar" aria-label={t('student.shell.sidebar')}>
        <div className="st-sidebar__head">
          <a href={appHref('home')} className="st-sidebar__brand" aria-label={t('student.shell.homeLink', { name: brandName })}>
            <LogoMark size={28} />
            <span className="st-sidebar__name">{brandName}</span>
          </a>
          <IconButton className="st-sidebar__toggle" icon={collapsed ? 'chevronBack' : 'chevronNext'} label={t(collapsed ? 'student.shell.expand' : 'student.shell.collapse')}
            aria-expanded={!collapsed} onClick={() => setCollapsed((c) => !c)} />
        </div>
        <nav className="st-nav" aria-label={t('student.shell.mainNav')}>
          <NavGroups current={current} collapsed={collapsed} idPrefix="side" />
        </nav>
      </aside>

      <div className="st-main-col">
        <header className="st-topbar">
          <a href={appHref('home')} className="st-topbar__brand" aria-label={t('student.shell.homeLink', { name: brandName })}><LogoMark size={26} /></a>
          <button type="button" className="st-search-btn" onClick={() => setSearchOpen(true)} aria-keyshortcuts="Control+K">
            <Icon name="search" size={18} />
            <span className="st-search-btn__label">{t('student.search.open')}</span>
            <kbd className="st-search-btn__kbd" dir="ltr">Ctrl K</kbd>
          </button>
          <div className="st-topbar__actions">
            <div className="st-topbar__add"><QuickAddMenu onPick={setQuick} /></div>
            <NotificationsButton />
            <IconButton icon={resolvedTheme === 'dark' ? 'sun' : 'moon'} label={t(resolvedTheme === 'dark' ? 'student.shell.toLight' : 'student.shell.toDark')}
              onClick={() => update({ themeMode: resolvedTheme === 'dark' ? 'light' : 'dark' })} />
            <Menu label={name || t('student.shell.account')} icon="user" items={[
              { id: 'sub', label: t('student.nav.subscription'), icon: 'ticket', onSelect: () => { window.location.hash = appHref('subscription'); } },
              { id: 'set', label: t('student.nav.settings'), icon: 'settings', onSelect: () => { window.location.hash = appHref('settings'); } },
              { id: 'acc', label: t('student.shell.accountPage'), icon: 'user', onSelect: () => { window.location.hash = '#account'; } },
              { id: 'lang', label: settings.language === 'ar' ? t('settings.lang_en') : t('settings.lang_ar'), icon: 'globe', onSelect: () => update({ language: settings.language === 'ar' ? 'en' : 'ar' }) },
              { id: 'out', label: t('student.shell.signOut'), icon: 'arrowBack', danger: true, onSelect: () => { void signOut(); } },
            ]} />
          </div>
        </header>
        <StatusStrip onOpenSim={() => setSimOpen(true)} />
        <main id="main" tabIndex={-1} className="st-main">
          {children}
        </main>
      </div>

      <nav className="st-bottombar" aria-label={t('student.shell.bottomNav')}>
        <ul>
          {BOTTOM_BAR.map((b) => (
            <li key={b}>
              {b === 'add' ? (
                <button type="button" className="st-bottombar__item st-bottombar__add" onClick={() => setAddSheet(true)}>
                  <Icon name="plus" size={22} /><span>{t('student.quick.short')}</span>
                </button>
              ) : b === 'more' ? (
                <button type="button" className="st-bottombar__item" aria-haspopup="dialog" onClick={() => setMoreOpen(true)}>
                  <Icon name="menu" size={22} /><span>{t('student.shell.more')}</span>
                </button>
              ) : (
                <a href={appHref(b)} className={cx('st-bottombar__item', current === b && 'is-current')} aria-current={current === b ? 'page' : undefined}>
                  <Icon name={sectionById(b)!.icon} size={22} /><span>{t(`student.shell.bottom.${b}`)}</span>
                </a>
              )}
            </li>
          ))}
        </ul>
      </nav>

      <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title={t('student.shell.moreTitle')}>
        <nav className="st-nav st-nav--sheet" aria-label={t('student.shell.moreTitle')}>
          <NavGroups current={current} onNavigate={() => setMoreOpen(false)} idPrefix="more" />
        </nav>
      </Modal>
      <Modal open={addSheet} onClose={() => setAddSheet(false)} title={t('student.quick.title')}>
        <QuickAddMenu inline onPick={(k) => { setAddSheet(false); setQuick(k); }} />
      </Modal>
      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />
      <QuickAddDialog kind={quick} onClose={() => setQuick(null)} />
      <StudentSimPanel open={simOpen} onClose={() => setSimOpen(false)} />
    </div>
  );
}
