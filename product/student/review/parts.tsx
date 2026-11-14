import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Modal, Select, TextArea, TextField } from '../../../src/components/ui';
import { formatNumber } from '../../../src/lib/format';
import { dayKey } from '../../../src/lib/tz';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { formatDay } from '../courses/parts';
import { createCards, createDeck, updateCard, updateDeck, type AcademicData, type Deck, type Flashcard } from '../courses/api';
import { useLectureName } from '../schedule/parts';
import { lectureNumbers } from '../schedule/model';
import {
  BULK_MAX, CARD_TEXT_MAX, DECK_DESC_MAX, DECK_NAME_MAX, TOPIC_MAX, activeCards, cardErrors, cardState, deckNameError, deckStats, isDue,
  parseBulk, todayQueue, topicsOf, whyDue, type CardDraft, type CardField,
} from './model';

export const R = 'product.student.review';

/** "Lecture 3 · title" for every lecture of the student (or of one course). */
export function useLectureOptions(data: AcademicData, courseId: string | null): Array<{ value: string; label: string }> {
  const name = useLectureName();
  const { t } = useApp();
  const nums = useMemo(() => lectureNumbers(data.lectures), [data.lectures]);
  return useMemo(() => data.lectures
    .filter((l) => (courseId ? l.courseId === courseId : true))
    .sort((a, b) => (a.startsAt < b.startsAt ? -1 : 1))
    .map((l) => {
      const c = courseId ? undefined : data.courses.find((k) => k.id === l.courseId);
      return { value: l.id, label: c ? `${c.name} — ${name(l, nums.get(l.id))}` : name(l, nums.get(l.id)) };
    }), [data.lectures, data.courses, courseId, name, nums, t]);
}

export function StateBadge({ c }: { c: Flashcard }) {
  const { t } = useApp();
  const s = cardState(c);
  return <Badge tone={s === 'new' ? 'neutral' : s === 'learned' ? 'success' : 'brand'}>{t(`${R}.state.${s}`)}</Badge>;
}

/** "Why is this card due?" in one sentence (Phase 0: the schedule explains itself). */
export function WhyText({ c }: { c: Flashcard }) {
  const { t, fmt, settings } = useApp();
  const { today } = useAcademic();
  const w = whyDue(c, today, (iso) => dayKey(new Date(iso), settings.timeZone));
  const n = (x: number) => formatNumber(x, fmt);
  if (w.kind === 'new') return <>{t(`${R}.why.new`)}</>;
  if (w.kind === 'again') return <>{t(`${R}.why.again`, { last: formatDay(w.last, fmt) })}</>;
  const base = t(`${R}.why.scheduled`, { last: formatDay(w.last, fmt), answer: t(`${R}.answer.${w.rating}`), n: n(w.interval), due: formatDay(w.due, fmt) });
  if (!isDue(c, today)) return <>{base}</>;
  return <>{base} {w.late > 0 ? t(`${R}.why.late`, { n: n(w.late) }) : t(`${R}.why.today`)}</>;
}

/** When the card comes back, for its row. */
export function DueText({ c }: { c: Flashcard }) {
  const { t, fmt } = useApp();
  const { today } = useAcademic();
  if (c.dueOn === null) return <>{t(`${R}.due.new`)}</>;
  if (isDue(c, today)) return <>{t(`${R}.due.now`)}</>;
  return <>{t(`${R}.due.on`, { date: formatDay(c.dueOn, fmt) })}</>;
}

// ------------------------------------------------------------------ deck form

export function DeckDialog({ open, onClose, data, deck, courseId }: { open: boolean; onClose: () => void; data: AcademicData; deck?: Deck; courseId?: string | null }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const formId = useId();
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [course, setCourse] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    if (open) { setName(deck?.name ?? ''); setDesc(deck?.description ?? ''); setCourse(deck?.courseId ?? courseId ?? ''); setError(undefined); }
  }, [open, deck, courseId]);
  const courses = data.courses.filter((c) => !c.archivedAt || c.id === deck?.courseId).sort((a, b) => a.name.localeCompare(b.name));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const err = deckNameError(name, data.decks, deck?.id);
    if (err) { setError(t(`${R}.v.${err}`)); return; }
    setBusy(true);
    const input = { name: name.trim(), description: desc, courseId: course || null };
    let created: Deck | undefined;
    const code = await act(async () => { if (deck) await updateDeck(deck.id, input); else created = await createDeck(input); },
      t(deck ? `${R}.toast.deckSaved` : `${R}.toast.deckCreated`));
    setBusy(false);
    if (!code) { onClose(); if (created) window.location.hash = appHref('review', 'deck', created.id); }
  };
  return (
    <Modal open={open} onClose={onClose} title={t(deck ? `${R}.deck.edit` : `${R}.deck.new`)}
      footer={<>
        <Button onClick={onClose}>{t(`${R}.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="deck-save">{t(`${R}.save`)}</Button>
      </>}>
      <form id={formId} noValidate onSubmit={submit} className="st-stack" data-testid="deck-form">
        <TextField name="deck-name" label={t(`${R}.deck.name`)} required value={name} maxLength={DECK_NAME_MAX} error={error}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => setName(ev.target.value)} />
        <Select name="deck-course" label={t(`${R}.deck.course`)} hint={t(`${R}.deck.courseHint`)} value={course}
          options={[{ value: '', label: t(`${R}.deck.noCourse`) }, ...courses.map((c) => ({ value: c.id, label: c.name }))]}
          onChange={(ev: ChangeEvent<HTMLSelectElement>) => setCourse(ev.target.value)} />
        <TextArea name="deck-desc" label={t(`${R}.deck.description`)} value={desc} maxLength={DECK_DESC_MAX} rows={3}
          onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => setDesc(ev.target.value)} />
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ card form

export function CardDialog({ open, onClose, data, deck, card }: { open: boolean; onClose: () => void; data: AcademicData; deck: Deck; card?: Flashcard }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const formId = useId();
  const listId = useId();
  const [draft, setDraft] = useState<CardDraft>({ front: '', back: '', topic: '', lectureId: null });
  const [deckId, setDeckId] = useState(deck.id);
  const [errors, setErrors] = useState<Partial<Record<CardField, string>>>({});
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(false);
  const next = useRef(false);
  useLayoutEffect(() => {
    if (open) {
      setDraft({ front: card?.front ?? '', back: card?.back ?? '', topic: card?.topic ?? '', lectureId: card?.lectureId ?? null });
      setDeckId(card?.deckId ?? deck.id); setErrors({}); setAgain(false); next.current = false;
    }
  }, [open, card, deck.id]);
  const target = data.decks.find((d) => d.id === deckId) ?? deck;
  const lectures = useLectureOptions(data, target.courseId);
  const topics = useMemo(() => topicsOf(data.cards), [data.cards]);
  const set = (k: keyof CardDraft) => (ev: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setDraft((d) => ({ ...d, [k]: k === 'lectureId' ? (ev.target.value || null) : ev.target.value }));
  const lectureOk = !draft.lectureId || lectures.some((l) => l.value === draft.lectureId);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs = cardErrors(draft);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const input = { deckId, lectureId: lectureOk ? draft.lectureId : null, front: draft.front, back: draft.back, topic: draft.topic };
    const code = await act(async () => { if (card) await updateCard(card.id, input); else await createCards([input]); },
      t(card ? `${R}.toast.cardSaved` : `${R}.toast.cardAdded`));
    setBusy(false);
    if (code) return;
    if (!card && next.current) { setDraft((d) => ({ front: '', back: '', topic: d.topic, lectureId: d.lectureId })); document.getElementById(formId)?.querySelector<HTMLTextAreaElement>('textarea[name="card-front"]')?.focus(); }
    else onClose();
  };
  const err = (k: CardField) => (errors[k] ? t(`${R}.v.${errors[k]}`) : undefined);
  return (
    <Modal open={open} onClose={onClose} title={t(card ? `${R}.card.edit` : `${R}.card.new`)}
      footer={<>
        <Button onClick={onClose}>{t(`${R}.cancel`)}</Button>
        {!card && <Button type="submit" form={formId} loading={busy && again} disabledReason={writeReason} onClick={() => { next.current = true; setAgain(true); }} data-testid="card-save-next">{t(`${R}.card.saveNext`)}</Button>}
        <Button type="submit" form={formId} variant="primary" loading={busy && !again} disabledReason={writeReason} onClick={() => { next.current = false; setAgain(false); }} data-testid="card-save">{t(`${R}.save`)}</Button>
      </>}>
      <form id={formId} noValidate onSubmit={submit} className="st-stack" data-testid="card-form">
        <TextArea name="card-front" label={t(`${R}.card.front`)} required rows={3} value={draft.front} maxLength={CARD_TEXT_MAX} error={err('front')} onChange={set('front')} />
        <TextArea name="card-back" label={t(`${R}.card.back`)} required rows={4} value={draft.back} maxLength={CARD_TEXT_MAX} error={err('back')} onChange={set('back')} />
        <TextField name="card-topic" label={t(`${R}.card.topic`)} hint={t(`${R}.card.topicHint`)} value={draft.topic} maxLength={TOPIC_MAX} error={err('topic')}
          list={listId} onChange={set('topic')} />
        <datalist id={listId}>{topics.map((x) => <option key={x} value={x} />)}</datalist>
        <Select name="card-lecture" label={t(`${R}.card.lecture`)} hint={t(target.courseId ? `${R}.card.lectureHintCourse` : `${R}.card.lectureHint`)}
          value={lectureOk ? draft.lectureId ?? '' : ''} options={[{ value: '', label: t(`${R}.card.noLecture`) }, ...lectures]} onChange={set('lectureId')} />
        {card && data.decks.length > 1 && (
          <Select name="card-deck" label={t(`${R}.card.deck`)} value={deckId} options={data.decks.map((d) => ({ value: d.id, label: d.name }))}
            onChange={(ev: ChangeEvent<HTMLSelectElement>) => setDeckId(ev.target.value)} />
        )}
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ bulk paste (Q-54 a)

export function BulkDialog({ open, onClose, deck }: { open: boolean; onClose: () => void; deck: Deck }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const formId = useId();
  const [text, setText] = useState('');
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => { if (open) { setText(''); setTopic(''); } }, [open]);
  const r = parseBulk(text, topic.trim());
  const n = (x: number) => formatNumber(x, fmt);
  const canSave = r.cards.length > 0 && r.errors.length === 0 && !r.tooMany && topic.trim().length <= TOPIC_MAX;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason || !canSave) return;
    setBusy(true);
    const code = await act(() => createCards(r.cards.map((c) => ({ deckId: deck.id, lectureId: null, ...c }))), t(`${R}.toast.bulkAdded`, { n: n(r.cards.length) }));
    setBusy(false);
    if (!code) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={t(`${R}.bulk.title`)}
      footer={<>
        <Button onClick={onClose}>{t(`${R}.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason ?? (canSave ? undefined : t(`${R}.bulk.fixFirst`))} data-testid="bulk-save">
          {t(`${R}.bulk.save`, { n: n(r.cards.length) })}
        </Button>
      </>}>
      <form id={formId} noValidate onSubmit={submit} className="st-stack" data-testid="bulk-form">
        <p className="st-small">{t(`${R}.bulk.how`)}</p>
        <pre className="rv-example" dir="auto">{t(`${R}.bulk.example`)}</pre>
        <TextArea name="bulk-text" label={t(`${R}.bulk.lines`)} rows={8} value={text} onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => setText(ev.target.value)} />
        <TextField name="bulk-topic" label={t(`${R}.bulk.topic`)} hint={t(`${R}.bulk.topicHint`)} value={topic} maxLength={TOPIC_MAX}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => setTopic(ev.target.value)} />
        <div role="status" aria-live="polite" className="st-stack" data-testid="bulk-preview" data-count={r.cards.length} data-errors={r.errors.length}>
          {text.trim() && <p className="st-small">{t(`${R}.bulk.ready`, { n: n(r.cards.length) })}</p>}
          {r.tooMany && <p className="rv-error">{t(`${R}.bulk.tooMany`, { n: n(BULK_MAX) })}</p>}
          {r.errors.length > 0 && (
            <ul className="rv-error st-plain">
              {r.errors.slice(0, 10).map((x) => <li key={x.line}>{t(`${R}.bulk.err.${x.reason}`, { line: n(x.line) })}</li>)}
              {r.errors.length > 10 && <li>{t(`${R}.bulk.more`, { n: n(r.errors.length - 10) })}</li>}
            </ul>
          )}
        </div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ on other pages

/** The course page's "Review" tab: its decks, what is due, a new deck for this course. */
export function CourseReview({ courseId, data }: { courseId: string; data: AcademicData }) {
  const { t, fmt } = useApp();
  const { today, writeReason } = useAcademic();
  const [adding, setAdding] = useState(false);
  const decks = data.decks.filter((d) => d.courseId === courseId);
  const q = todayQueue(data.decks, data.cards, data.cardReviews, data.reviewSettings.newPerDay, today, { courseId });
  const n = (x: number) => formatNumber(x, fmt);
  return (
    <div className="st-stack" data-testid="course-review">
      <div className="rv-bar">
        {q.due.length + q.fresh.length > 0
          ? <a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('review', 'session', 'course', courseId)} data-testid="course-review-start">
            <span className="ui-btn__label">{t(`${R}.start`)} ({n(q.due.length + q.fresh.length)})</span></a>
          : <p className="st-small st-muted">{t(`${R}.nothingNow`)}</p>}
        <Button icon="plus" disabledReason={writeReason} onClick={() => setAdding(true)} data-testid="course-deck-add">{t(`${R}.deck.new`)}</Button>
      </div>
      {decks.length === 0 ? <p className="st-muted">{t(`${R}.course.none`)}</p> : (
        <ul className="rv-list">
          {decks.map((d) => {
            const s = deckStats(data.cards.filter((c) => c.deckId === d.id), data.cardReviews, today);
            return (
              <li key={d.id} className="rv-row" data-deck-row={d.id}>
                <a className="rv-row__name" href={appHref('review', 'deck', d.id)}>{d.name}</a>
                {d.archivedAt && <Badge tone="neutral">{t(`${R}.deck.archived`)}</Badge>}
                <span className="st-small st-muted">{t(`${R}.deck.counts`, { total: n(s.total), due: n(s.due), fresh: n(s.fresh) })}</span>
              </li>
            );
          })}
        </ul>
      )}
      <DeckDialog open={adding} onClose={() => setAdding(false)} data={data} courseId={courseId} />
    </div>
  );
}

/** The lecture page's "Review material": the cards linked to this lecture (§9). */
export function LectureCards({ lectureId, data }: { lectureId: string; data: AcademicData }) {
  const { t, fmt } = useApp();
  const cards = data.cards.filter((c) => c.lectureId === lectureId);
  const decks = new Map(data.decks.map((d) => [d.id, d]));
  if (!cards.length) return <p className="st-small st-muted" data-testid="lecture-cards" data-count={0}>{t(`${R}.lecture.none`)}</p>;
  return (
    <div className="st-stack" data-testid="lecture-cards" data-count={cards.length}>
      <p className="st-small">{t(`${R}.lecture.count`, { n: formatNumber(cards.length, fmt) })}</p>
      <ul className="rv-list">
        {cards.slice(0, 20).map((c) => (
          <li key={c.id} className="rv-row">
            <span className="rv-row__text" dir="auto">{c.front}</span>
            <StateBadge c={c} />
            <a className="st-small" href={appHref('review', 'deck', c.deckId)}>{decks.get(c.deckId)?.name ?? ''}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Cards due now in the active decks (for counts on the review home). */
export function dueNow(data: AcademicData, today: string): number {
  return activeCards(data.decks, data.cards).filter((c) => isDue(c, today)).length;
}
