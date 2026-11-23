import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { HelpLink } from '../help/HelpPage';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { useToast, Badge, Button, Card, TextField } from '../../../src/components/ui';
import { EmptyState } from '../../../src/components/states';
import { Icon } from '../../../src/components/icons/Icon';
import { formatNumber } from '../../../src/lib/format';
import { PageHeader } from '../../../src/features/app/common';
import { RoutedTabs } from '../../../src/features/app/RoutedTabs';
import { appHref } from '../../../src/features/app/nav';
import { AcademicProvider, useAcademic } from '../courses/AcademicProvider';
import { AcademicGate, ConfirmDelete } from '../courses/parts';
import {
  RATINGS, deleteCards, deleteDeck, reviewCard, saveReviewSettings, toAcademicError, updateDeck,
  type AcademicData, type Deck, type Flashcard, type Rating,
} from '../courses/api';
import { useLectureLabel } from '../library/LibraryPage';
import {
  EASE_MAX, EASE_MIN, EASE_START, MATURE_DAYS, MAX_INTERVAL, NEW_PER_DAY_MAX, afterAnswer, deckStats, previewAnswers, searchCards,
  sessionOrder, todayQueue, type Scope,
} from './model';
import { BulkDialog, CardDialog, DeckDialog, DueText, R, StateBadge, WhyText } from './parts';
import { ExamReview, QuestionsTab, QuizRunner, WeakTab } from './QuizPages';
import './review.css';
import { AiOrigin } from '../assistant/origin';

const TABS = ['today', 'decks', 'questions', 'weak', 'settings'] as const;
type Tab = (typeof TABS)[number];

/**
 * Phase 7A — flashcards and spaced repetition (§18): #app/review (today), #app/review/decks,
 * #app/review/settings, #app/review/deck/<id>, and a review session at #app/review/session
 * (all decks), #app/review/session/deck/<id> or #app/review/session/course/<id>.
 * Phase 7B — practice (§19): #app/review/questions, #app/review/weak, a quiz at
 * #app/review/quiz/<attempt>, and the review page of an exam at #app/review/exam/<exam>.
 */
export function ProductReview({ rest }: { rest: string[] }) {
  return (
    <AcademicProvider>
      <div className="st-page" data-page="review" data-testid="product-review">
        <AcademicGate>{(data) => <ReviewRoutes rest={rest} data={data} />}</AcademicGate>
      </div>
    </AcademicProvider>
  );
}

function ReviewRoutes({ rest, data }: { rest: string[]; data: AcademicData }) {
  const { t } = useApp();
  if (rest[0] === 'session') {
    const scope: Scope = rest[1] === 'deck' && rest[2] ? { deckId: rest[2] } : rest[1] === 'course' && rest[2] ? { courseId: rest[2] } : {};
    return <Session key={rest.join('/')} data={data} scope={scope} />;
  }
  if (rest[0] === 'deck' && rest[1]) return <DeckPage key={rest[1]} id={rest[1]} data={data} />;
  if (rest[0] === 'quiz' && rest[1]) return <QuizRunner key={rest[1]} data={data} attemptId={rest[1]} />;
  if (rest[0] === 'exam' && rest[1]) return <ExamReview key={rest[1]} data={data} examId={rest[1]} />;
  const tab: Tab = (TABS as readonly string[]).includes(rest[0] ?? '') ? (rest[0] as Tab) : 'today';
  return (
    <>
      <PageHeader title={t('student.nav.review')} description={<>{t(`${R}.desc`)} <HelpLink topic="review" /></>} />
      <RoutedTabs label={t(`${R}.tabs.label`)} selected={tab} hrefFor={(id) => (id === 'today' ? appHref('review') : appHref('review', id))}
        items={[
          { id: 'today', label: t(`${R}.tabs.today`), content: <TodayTab data={data} /> },
          { id: 'decks', label: t(`${R}.tabs.decks`), content: <DecksTab data={data} /> },
          { id: 'questions', label: t(`${R}.tabs.questions`), content: <QuestionsTab data={data} /> },
          { id: 'weak', label: t(`${R}.tabs.weak`), content: <WeakTab data={data} /> },
          { id: 'settings', label: t(`${R}.tabs.settings`), content: <SettingsTab data={data} /> },
        ]} />
    </>
  );
}

const sessionHref = (scope: Scope) => (scope.deckId ? appHref('review', 'session', 'deck', scope.deckId)
  : scope.courseId ? appHref('review', 'session', 'course', scope.courseId) : appHref('review', 'session'));

function StartLink({ scope, n, testId }: { scope: Scope; n: number; testId: string }) {
  const { t, fmt } = useApp();
  if (!n) return null;
  return (
    <a className="ui-btn ui-btn--primary ui-btn-link" href={sessionHref(scope)} data-testid={testId}>
      <Icon name="play" size={18} /><span className="ui-btn__label">{t(`${R}.start`)} ({formatNumber(n, fmt)})</span>
    </a>
  );
}

// ------------------------------------------------------------------ today

function TodayTab({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const { today, writeReason } = useAcademic();
  const [adding, setAdding] = useState(false);
  const q = todayQueue(data.decks, data.cards, data.cardReviews, data.reviewSettings.newPerDay, today);
  const n = (x: number) => formatNumber(x, fmt);
  const active = data.decks.filter((d) => !d.archivedAt);
  if (!data.decks.length) {
    return (
      <div className="st-stack">
        <EmptyState icon="cards" title={t(`${R}.empty.title`)} description={t(`${R}.empty.desc`)}
          action={<Button variant="primary" icon="plus" disabledReason={writeReason} onClick={() => setAdding(true)} data-testid="deck-add">{t(`${R}.deck.new`)}</Button>} />
        <DeckDialog open={adding} onClose={() => setAdding(false)} data={data} />
      </div>
    );
  }
  return (
    <div className="st-stack" data-testid="review-today" data-due={q.due.length} data-new={q.fresh.length}>
      <Card title={t(`${R}.today.title`)} headingLevel={2}>
        <div className="st-stack">
          <div className="rv-numbers">
            <p className="rv-number"><span className="rv-number__value" data-testid="today-due" data-value={q.due.length}>{n(q.due.length)}</span><span className="rv-number__label">{t(`${R}.today.due`)}</span></p>
            <p className="rv-number"><span className="rv-number__value" data-testid="today-new" data-value={q.fresh.length}>{n(q.fresh.length)}</span><span className="rv-number__label">{t(`${R}.today.new`)}</span></p>
          </div>
          <p className="st-small st-muted">{q.newWaiting > q.fresh.length
            ? t(`${R}.today.newLimit`, { limit: n(data.reviewSettings.newPerDay), waiting: n(q.newWaiting - q.fresh.length) })
            : t(`${R}.today.newAll`, { limit: n(data.reviewSettings.newPerDay) })}</p>
          {q.due.length + q.fresh.length > 0
            ? <div><StartLink scope={{}} n={q.due.length + q.fresh.length} testId="review-start" /></div>
            : <p data-testid="review-done-today">{t(`${R}.today.nothing`)}</p>}
        </div>
      </Card>
      <section className="st-stack" aria-labelledby="rv-by-deck">
        <h2 id="rv-by-deck" className="st-section__title">{t(`${R}.today.byDeck`)}</h2>
        <ul className="rv-list">
          {active.map((d) => {
            const dq = todayQueue(data.decks, data.cards, data.cardReviews, data.reviewSettings.newPerDay, today, { deckId: d.id });
            return (
              <li key={d.id} className="rv-row" data-deck-row={d.id}>
                <a className="rv-row__name" href={appHref('review', 'deck', d.id)}>{d.name}</a>
                <DeckCourse d={d} data={data} />
                <span className="st-small st-muted">{t(`${R}.today.deckLine`, { due: n(dq.due.length), fresh: n(dq.fresh.length) })}</span>
                <StartLink scope={{ deckId: d.id }} n={dq.due.length + dq.fresh.length} testId="deck-start" />
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

function DeckCourse({ d, data }: { d: Deck; data: AcademicData }) {
  const c = d.courseId ? data.courses.find((k) => k.id === d.courseId) : undefined;
  if (!c) return null;
  return <a className="st-small" href={appHref('courses', c.id, 'review')}>{c.name}</a>;
}

// ------------------------------------------------------------------ decks

function DecksTab({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const { today, writeReason } = useAcademic();
  const [adding, setAdding] = useState(false);
  const n = (x: number) => formatNumber(x, fmt);
  const row = (d: Deck) => {
    const s = deckStats(data.cards.filter((c) => c.deckId === d.id), data.cardReviews, today);
    return (
      <li key={d.id} className="rv-row" data-deck-row={d.id}>
        <a className="rv-row__name" href={appHref('review', 'deck', d.id)} data-testid="deck-open">{d.name}</a>
        <DeckCourse d={d} data={data} />
        <span className="st-small st-muted">{t(`${R}.deck.counts`, { total: n(s.total), due: n(s.due), fresh: n(s.fresh) })}</span>
      </li>
    );
  };
  const active = data.decks.filter((d) => !d.archivedAt).sort((a, b) => a.name.localeCompare(b.name));
  const archived = data.decks.filter((d) => d.archivedAt).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="st-stack" data-testid="review-decks">
      <div className="rv-bar"><Button variant="primary" icon="plus" disabledReason={writeReason} onClick={() => setAdding(true)} data-testid="deck-add">{t(`${R}.deck.new`)}</Button></div>
      {active.length === 0 ? <p className="st-muted">{t(`${R}.deck.noneActive`)}</p> : <ul className="rv-list">{active.map(row)}</ul>}
      {archived.length > 0 && (
        <details className="rv-more" data-testid="decks-archived">
          <summary>{t(`${R}.deck.archivedList`, { n: n(archived.length) })}</summary>
          <ul className="rv-list">{archived.map(row)}</ul>
        </details>
      )}
      <DeckDialog open={adding} onClose={() => setAdding(false)} data={data} />
    </div>
  );
}

// ------------------------------------------------------------------ settings (Q-53) and how the schedule works (Q-48)

function SettingsTab({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const [value, setValue] = useState(String(data.reviewSettings.newPerDay));
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => { setValue(String(data.reviewSettings.newPerDay)); }, [data.reviewSettings.newPerDay]);
  const n = (x: number, d = 0) => formatNumber(x, fmt, d);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const v = Number(value.trim());
    if (!Number.isInteger(v) || v < 1 || v > NEW_PER_DAY_MAX) { setError(t(`${R}.settings.range`, { max: n(NEW_PER_DAY_MAX) })); return; }
    setError(undefined);
    setBusy(true);
    await act(() => saveReviewSettings(data.reviewSettings, v), t(`${R}.toast.settingsSaved`));
    setBusy(false);
  };
  return (
    <div className="st-stack" data-testid="review-settings">
      <Card title={t(`${R}.settings.title`)} headingLevel={2}>
        <form noValidate onSubmit={submit} className="st-stack">
          <TextField name="new-per-day" type="number" inputMode="numeric" min={1} max={NEW_PER_DAY_MAX} label={t(`${R}.settings.newPerDay`)}
            hint={t(`${R}.settings.newPerDayHint`)} value={value} error={error} onChange={(ev: ChangeEvent<HTMLInputElement>) => setValue(ev.target.value)} />
          <div><Button type="submit" variant="primary" loading={busy} disabledReason={writeReason} data-testid="settings-save">{t(`${R}.save`)}</Button></div>
        </form>
      </Card>
      <Card title={t(`${R}.how.title`)} headingLevel={2}>
        <div className="st-stack" data-testid="review-how">
          <p>{t(`${R}.how.intro`)}</p>
          <ul>
            <li>{t(`${R}.how.again`)}</li>
            <li>{t(`${R}.how.hard`)}</li>
            <li>{t(`${R}.how.easy`)}</li>
          </ul>
          <p className="st-small">{t(`${R}.how.bounds`, { start: n(EASE_START, 1), min: n(EASE_MIN, 1), max: n(EASE_MAX, 1), days: n(MAX_INTERVAL), learned: n(MATURE_DAYS) })}</p>
          <p className="st-small st-muted">{t(`${R}.how.note`)}</p>
        </div>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ one deck

function DeckPage({ id, data }: { id: string; data: AcademicData }) {
  const { t, fmt } = useApp();
  const { act, today, writeReason } = useAcademic();
  const lectureLabel = useLectureLabel(data);
  const [dialog, setDialog] = useState<null | 'edit' | 'delete' | 'card' | 'bulk' | { edit: Flashcard } | { remove: Flashcard }>(null);
  const [q, setQ] = useState('');
  const [why, setWhy] = useState<string | null>(null);
  const d = data.decks.find((x) => x.id === id);
  if (!d) {
    return (
      <>
        <PageHeader title={t(`${R}.deck.notFound`)} />
        <EmptyState icon="cards" title={t(`${R}.deck.notFoundDesc`)}
          action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('review', 'decks')}><span className="ui-btn__label">{t(`${R}.back`)}</span></a>} />
      </>
    );
  }
  const n = (x: number) => formatNumber(x, fmt);
  const cards = data.cards.filter((c) => c.deckId === d.id).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  const shown = searchCards(cards, q);
  const s = deckStats(cards, data.cardReviews, today);
  const dq = todayQueue(data.decks, data.cards, data.cardReviews, data.reviewSettings.newPerDay, today, { deckId: d.id });
  const course = d.courseId ? data.courses.find((c) => c.id === d.courseId) : undefined;
  const archive = (on: boolean) => act(() => updateDeck(d.id, { archivedAt: on ? new Date().toISOString() : null }), t(on ? `${R}.toast.archived` : `${R}.toast.unarchived`));
  const close = () => setDialog(null);
  const editing = dialog && typeof dialog === 'object' && 'edit' in dialog ? dialog.edit : undefined;
  const removing = dialog && typeof dialog === 'object' && 'remove' in dialog ? dialog.remove : undefined;
  return (
    <div data-deck={d.id} className="st-stack">
      <nav aria-label={t(`${R}.crumbs`)} className="st-small"><a href={appHref('review', 'decks')}>{t(`${R}.tabs.decks`)}</a></nav>
      <PageHeader title={d.name}
        badge={d.archivedAt ? <Badge tone="neutral">{t(`${R}.deck.archived`)}</Badge> : undefined}
        description={<>{course ? <a href={appHref('courses', course.id, 'review')}>{course.name}</a> : t(`${R}.deck.noCourse`)}{d.description && <> · {d.description}</>}</>}
        actions={<div className="pc-actions">
          {!d.archivedAt && <StartLink scope={{ deckId: d.id }} n={dq.due.length + dq.fresh.length} testId="deck-review" />}
          <Button icon="edit" disabledReason={writeReason} onClick={() => setDialog('edit')} data-testid="deck-edit">{t(`${R}.deck.edit`)}</Button>
          <Button icon="archive" disabledReason={writeReason} onClick={() => { void archive(!d.archivedAt); }} data-testid="deck-archive">
            {t(d.archivedAt ? `${R}.deck.unarchive` : `${R}.deck.archive`)}
          </Button>
          <Button icon="trash" variant="danger" disabledReason={writeReason} onClick={() => setDialog('delete')} data-testid="deck-delete">{t(`${R}.deck.delete`)}</Button>
        </div>} />
      {d.archivedAt && <p className="pc-banner" role="note">{t(`${R}.deck.archivedNote`)}</p>}
      <Card title={t(`${R}.stats.title`)} headingLevel={2}>
        <dl className="rv-stats" data-testid="deck-stats" data-total={s.total} data-due={s.due} data-new={s.fresh}>
          <div><dt>{t(`${R}.stats.total`)}</dt><dd>{n(s.total)}</dd></div>
          <div><dt>{t(`${R}.state.new`)}</dt><dd>{n(s.fresh)}</dd></div>
          <div><dt>{t(`${R}.state.learning`)}</dt><dd>{n(s.learning)}</dd></div>
          <div><dt>{t(`${R}.state.learned`)}</dt><dd>{n(s.learned)}</dd></div>
          <div><dt>{t(`${R}.stats.due`)}</dt><dd>{n(s.due)}</dd></div>
          <div><dt>{t(`${R}.stats.reviews7`)}</dt><dd data-testid="deck-reviews7" data-value={s.reviews7}>{n(s.reviews7)}</dd></div>
          <div><dt>{t(`${R}.stats.reviews30`)}</dt><dd>{n(s.reviews30)}</dd></div>
          <div><dt>{t(`${R}.stats.days30`)}</dt><dd>{n(s.days30)}</dd></div>
        </dl>
        <p className="st-small st-muted">{t(`${R}.stats.note`, { days: n(MATURE_DAYS) })}</p>
      </Card>
      <section className="st-stack" aria-labelledby="rv-cards">
        <h2 id="rv-cards" className="st-section__title">{t(`${R}.card.title`, { n: n(cards.length) })}</h2>
        <div className="rv-bar">
          <Button variant="primary" icon="plus" disabledReason={writeReason} onClick={() => setDialog('card')} data-testid="card-add">{t(`${R}.card.new`)}</Button>
          <Button icon="upload" disabledReason={writeReason} onClick={() => setDialog('bulk')} data-testid="bulk-open">{t(`${R}.bulk.open`)}</Button>
        </div>
        {cards.length > 0 && (
          <TextField name="card-search" type="search" label={t(`${R}.card.search`)} value={q} onChange={(ev: ChangeEvent<HTMLInputElement>) => setQ(ev.target.value)} />
        )}
        {cards.length === 0 ? <p className="st-muted">{t(`${R}.card.none`)}</p>
          : shown.length === 0 ? <p className="st-muted">{t(`${R}.card.noMatch`)}</p> : (
            <ul className="rv-list" data-testid="card-list">
              {shown.map((c) => (
                <li key={c.id} className="rv-card" data-card={c.id} data-state={c.dueOn === null ? 'new' : 'scheduled'}>
                  <div className="rv-card__text">
                    <p className="rv-card__front" dir="auto">{c.front}</p>
                    <p className="rv-card__back st-muted" dir="auto">{c.back}</p>
                  </div>
                  <div className="rv-card__meta">
                    <StateBadge c={c} />
                    <AiOrigin item={c} files={data.files} />
                    {c.topic && <Badge tone="gold">{c.topic}</Badge>}
                    {c.lectureId && <a className="st-small" href={appHref('lectures', c.lectureId)}>{lectureLabel(c.lectureId)}</a>}
                    <span className="st-small" data-testid="card-due"><DueText c={c} /></span>
                  </div>
                  <div className="rv-card__actions">
                    <Button size="sm" variant="ghost" icon="help" aria-expanded={why === c.id} onClick={() => setWhy(why === c.id ? null : c.id)} data-testid="card-why">{t(`${R}.why.button`)}</Button>
                    <Button size="sm" icon="edit" disabledReason={writeReason} onClick={() => setDialog({ edit: c })} data-testid="card-edit">{t(`${R}.edit`)}</Button>
                    <Button size="sm" icon="trash" variant="danger" disabledReason={writeReason} onClick={() => setDialog({ remove: c })} data-testid="card-delete">{t(`${R}.delete`)}</Button>
                  </div>
                  {why === c.id && <p className="rv-why st-small" data-testid="card-why-text"><WhyText c={c} /></p>}
                </li>
              ))}
            </ul>
          )}
      </section>
      <DeckDialog open={dialog === 'edit'} onClose={close} data={data} deck={d} />
      <CardDialog open={dialog === 'card' || Boolean(editing)} onClose={close} data={data} deck={d} card={editing} />
      <BulkDialog open={dialog === 'bulk'} onClose={close} deck={d} />
      <ConfirmDelete open={dialog === 'delete'} onClose={close} title={t(`${R}.deck.deleteTitle`, { name: d.name })}
        description={t(`${R}.deck.deleteDesc`, { n: n(cards.length) })}
        onArchive={d.archivedAt ? undefined : () => { void archive(true); }}
        onConfirm={async () => {
          const code = await act(() => deleteDeck(d.id), t(`${R}.toast.deckDeleted`));
          if (!code) window.location.hash = appHref('review', 'decks');
          return !code;
        }} />
      <ConfirmDelete open={Boolean(removing)} onClose={close} needsTick={false} title={t(`${R}.card.deleteTitle`)}
        description={t(`${R}.card.deleteDesc`)}
        onConfirm={async () => !(removing && await act(() => deleteCards([removing.id]), t(`${R}.toast.cardDeleted`)))} />
    </div>
  );
}

// ------------------------------------------------------------------ a review session

function Session({ data, scope }: { data: AcademicData; scope: Scope }) {
  const { t, fmt } = useApp();
  const { today, reload, errorText, writeReason } = useAcademic();
  const toast = useToast();
  // The order is fixed when the session starts; "again" sends a card to the end (it is due again today).
  const [order, setOrder] = useState<string[]>(() => sessionOrder(todayQueue(data.decks, data.cards, data.cardReviews, data.reviewSettings.newPerDay, today, scope)));
  const [total] = useState(order.length);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [counts, setCounts] = useState<Record<Rating, number>>({ again: 0, hard: 0, easy: 0 });
  const card = order.length ? data.cards.find((c) => c.id === order[0]) : undefined;
  // a card deleted meanwhile (another tab) is skipped
  useEffect(() => { if (order.length && !card) setOrder((o) => o.slice(1)); }, [order, card]);
  const preview = useMemo(() => (card ? previewAnswers(card, today) : null), [card, today]);
  const deck = scope.deckId ? data.decks.find((d) => d.id === scope.deckId) : undefined;
  const course = scope.courseId ? data.courses.find((c) => c.id === scope.courseId) : undefined;
  const back = deck ? appHref('review', 'deck', deck.id) : course ? appHref('courses', course.id, 'review') : appHref('review');
  const n = (x: number) => formatNumber(x, fmt);

  const answer = useCallback(async (rating: Rating) => {
    if (!card || !preview || busy || writeReason) return;
    setBusy(true);
    try {
      await reviewCard(card, rating, preview[rating], today);
      await reload().catch(() => {});
      setCounts((c) => ({ ...c, [rating]: c[rating] + 1 }));
      setOrder((o) => afterAnswer(o, card.id, rating));
      setRevealed(false);
    } catch (e) {
      const err = toAcademicError(e);
      toast.show(errorText(err.code), 'error');
      await reload().catch(() => {});
    } finally {
      setBusy(false);
    }
  }, [card, preview, busy, writeReason, today, reload, toast, errorText]);

  // Keyboard: space / Enter shows the answer; 1, 2, 3 answer (not while typing or on a button).
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (!card || e.altKey || e.ctrlKey || e.metaKey || (el && el.closest('input, textarea, select, button, a, [role="dialog"]'))) return;
      if (!revealed && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); setRevealed(true); return; }
      if (revealed) {
        const i = ['1', '2', '3'].indexOf(e.key);
        if (i >= 0) { e.preventDefault(); void answer(RATINGS[i]); }
      }
    };
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, [card, revealed, answer]);

  const title = deck ? t(`${R}.session.titleDeck`, { name: deck.name }) : course ? t(`${R}.session.titleCourse`, { name: course.name }) : t(`${R}.session.title`);
  if (!order.length || !card || !preview) {
    const done = counts.again + counts.hard + counts.easy;
    return (
      <div className="st-stack" data-testid="review-session" data-state="done">
        <PageHeader title={title} />
        <EmptyState icon="check" title={t(done ? `${R}.session.doneTitle` : `${R}.session.emptyTitle`)}
          description={done ? t(`${R}.session.doneDesc`, { n: n(done), again: n(counts.again), hard: n(counts.hard), easy: n(counts.easy) }) : t(`${R}.session.emptyDesc`)}
          action={<a className="ui-btn ui-btn--primary ui-btn-link" href={back} data-testid="session-back"><span className="ui-btn__label">{t(`${R}.session.back`)}</span></a>} />
      </div>
    );
  }
  const cardDeck = data.decks.find((d) => d.id === card.deckId);
  const remaining = order.length;
  return (
    <div className="st-stack" data-testid="review-session" data-state={revealed ? 'answer' : 'question'} data-card={card.id} data-remaining={remaining}>
      <PageHeader title={title} description={t(`${R}.session.progress`, { remaining: n(remaining), total: n(Math.max(total, remaining)) })}
        actions={<a className="ui-btn ui-btn--secondary ui-btn-link" href={back} data-testid="session-stop"><span className="ui-btn__label">{t(`${R}.session.stop`)}</span></a>} />
      {writeReason && <p className="pc-banner" role="note">{writeReason}</p>}
      <section className="rv-flash" aria-labelledby="rv-q" aria-live="polite">
        <p className="st-small st-muted">{cardDeck?.name}{card.topic && <> · {card.topic}</>} · <StateBadge c={card} /></p>
        <h2 id="rv-q" className="rv-flash__front" dir="auto" data-testid="flash-front">{card.front}</h2>
        {revealed && <div className="rv-flash__back" dir="auto" data-testid="flash-back">{card.back}</div>}
        <p className="rv-why st-small st-muted" data-testid="flash-why"><WhyText c={card} /></p>
      </section>
      {!revealed ? (
        <div className="rv-answers">
          <Button variant="primary" onClick={() => setRevealed(true)} data-testid="flash-reveal">{t(`${R}.session.reveal`)}</Button>
          <p className="st-small st-muted">{t(`${R}.session.keysReveal`)}</p>
        </div>
      ) : (
        <div className="st-stack">
          <div className="rv-answers" role="group" aria-label={t(`${R}.session.how`)}>
            {RATINGS.map((r, i) => (
              <Button key={r} variant={r === 'again' ? 'danger' : r === 'easy' ? 'primary' : 'secondary'} loading={busy} disabledReason={writeReason}
                onClick={() => { void answer(r); }} data-testid={`answer-${r}`} aria-keyshortcuts={String(i + 1)}>
                <span className="rv-answer">
                  <span>{t(`${R}.answer.${r}`)}</span>
                  <span className="rv-answer__when">{preview[r].interval === 0 ? t(`${R}.session.again`) : t(`${R}.session.inDays`, { n: n(preview[r].interval) })}</span>
                </span>
              </Button>
            ))}
          </div>
          <p className="st-small st-muted">{t(`${R}.session.keysAnswer`)}</p>
        </div>
      )}
    </div>
  );
}
