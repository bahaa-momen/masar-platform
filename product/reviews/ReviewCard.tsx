import { useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, RadioGroup, Segmented, TextArea, TextField, useToast } from '../../src/components/ui';
import { formatDate, formatNumber } from '../../src/lib/format';
import { useProductAuth } from '../auth/ProductAuth';
import { deleteReview, loadMyReview, ReviewError, saveReview, type MyReview } from './api';
import './reviews.css';

/**
 * Phase 13B — "your opinion of MADAR" on the subscription page. Shown to every student; the form opens
 * only when the database says she may write (Q-135 a), otherwise it says why and from when.
 * Name (Q-136 b): "with my name" shows her first name only; "without a name" shows none.
 */
const T = 'product.reviews';

export function ReviewCard() {
  const { t, fmt, brandName } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [data, setData] = useState<MyReview | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState('5');
  const [body, setBody] = useState('');
  const [showName, setShowName] = useState('yes');
  const [university, setUniversity] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = () => loadMyReview(client).then((d) => {
    setData(d);
    if (d.review) { setRating(String(d.review.rating)); setBody(d.review.body); setShowName(d.review.showName ? 'yes' : 'no'); setUniversity(d.review.university); }
  });
  useEffect(() => { void load().catch(() => setFailed(true)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [client]);

  if (failed) return <Card title={t(`${T}.title`, { name: brandName })} headingLevel={2}><p className="st-small" role="alert">{t(`${T}.loadError`)}</p></Card>;
  if (!data) return null;
  const e = data.eligibility;
  const len = body.trim().length;

  const save = async () => {
    if (busy) return;
    if (len < 10 || len > 500) { setError(t(`${T}.bodyRule`)); return; }
    setBusy(true); setError('');
    try {
      await saveReview(client, { rating: Number(rating), body, showName: showName === 'yes', university });
      await load();
      setEditing(false);
      toast.show(t(`${T}.saved`), 'success');
    } catch (err) {
      setError(t(`${T}.errors.${err instanceof ReviewError ? err.code : 'network'}`));
    } finally { setBusy(false); }
  };
  const remove = async () => {
    if (busy) return;
    setBusy(true);
    try { await deleteReview(client); setBody(''); setRating('5'); setUniversity(''); await load(); toast.show(t(`${T}.deleted`), 'success'); }
    catch { toast.show(t(`${T}.errors.network`), 'error'); }
    finally { setBusy(false); }
  };

  const shownAs = showName === 'yes' ? (data.firstName || t(`${T}.anonymous`)) : t(`${T}.anonymous`);
  return (
    <Card title={t(`${T}.title`, { name: brandName })} headingLevel={2} data-testid="review-card"
      actions={data.review?.hidden ? <Badge tone="warning">{t(`${T}.hidden`)}</Badge> : undefined}>
      <div className="st-stack">
        {e.status !== 'ok' && !data.review && (
          <p className="st-small st-muted" data-testid="review-wait">
            {e.status === 'too_early' ? t(`${T}.wait.too_early`, { date: formatDate(new Date(e.from), fmt) }) : t(`${T}.wait.${e.status}`)}
          </p>
        )}
        {data.review && !editing && (
          <div className="rv-mine" data-testid="review-mine">
            <p className="rv-stars" aria-label={t(`${T}.starsLabel`, { n: formatNumber(data.review.rating, fmt) })}>{'★'.repeat(data.review.rating)}<span aria-hidden="true" className="rv-stars__off">{'★'.repeat(5 - data.review.rating)}</span></p>
            <blockquote className="rv-quote">{data.review.body}</blockquote>
            <p className="st-small st-muted">{t(`${T}.shownAs`, { who: data.review.showName ? (data.firstName || t(`${T}.anonymous`)) : t(`${T}.anonymous`) })}{data.review.university ? ` · ${data.review.university}` : ''}</p>
            {data.review.hidden && <p className="st-small" role="status">{t(`${T}.hiddenDesc`)}</p>}
            <div className="rv-actions">
              {e.status === 'ok' && <Button size="sm" onClick={() => setEditing(true)} data-testid="review-edit">{t(`${T}.edit`)}</Button>}
              <Button size="sm" variant="ghost" loading={busy} onClick={() => { void remove(); }} data-testid="review-delete">{t(`${T}.delete`)}</Button>
            </div>
          </div>
        )}
        {e.status === 'ok' && (!data.review || editing) && (
          <form className="st-stack" onSubmit={(ev) => { ev.preventDefault(); void save(); }} data-testid="review-form">
            <p className="st-small st-muted">{t(`${T}.desc`)}</p>
            <Segmented legend={t(`${T}.rating`)} name="review-rating" value={rating} onChange={setRating}
              options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${formatNumber(n, fmt)} ★` }))} />
            <TextArea name="review-body" label={t(`${T}.body`)} hint={t(`${T}.bodyHint`, { n: formatNumber(len, fmt) })} value={body} maxLength={500} rows={4}
              error={error || undefined} onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => setBody(ev.target.value)} />
            <RadioGroup legend={t(`${T}.nameLegend`)} name="review-name" value={showName} onChange={setShowName}
              options={[{ value: 'yes', label: t(`${T}.withName`, { name: data.firstName || t(`${T}.anonymous`) }) }, { value: 'no', label: t(`${T}.noName`) }]} />
            <TextField name="review-university" label={t(`${T}.university`)} hint={t(`${T}.optional`)} value={university} maxLength={80}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => setUniversity(ev.target.value)} />
            <p className="st-small st-muted">{t(`${T}.preview`, { who: shownAs })}</p>
            <div className="rv-actions">
              <Button type="submit" variant="primary" loading={busy} data-testid="review-save">{t(`${T}.publish`)}</Button>
              {editing && <Button onClick={() => setEditing(false)}>{t(`${T}.cancel`)}</Button>}
            </div>
          </form>
        )}
      </div>
    </Card>
  );
}
