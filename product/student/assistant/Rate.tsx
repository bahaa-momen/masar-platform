import { useEffect, useState } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { useToast } from '../../../src/components/ui';
import { loadRatings, rateAi, type AiFeature, type AiRating, type AiReason } from '../courses/api';

/**
 * 14K (B3-5 a) — 👍 / 👎 under an answer of the assistant, with an optional reason after 👎. Only the
 * feature, the id of what she rated, her vote and the reason are kept (never the content); the owner sees
 * numbers only. Texts: product.student.assistant.rate.*
 */
const R = 'product.student.assistant.rate';
const REASONS: AiReason[] = ['wrong', 'unclear', 'long', 'short', 'other'];

/** Her earlier votes on these answers (one read for a list). */
export function useRatings(feature: AiFeature, targets: string[]): Map<string, AiRating> {
  const [map, setMap] = useState<Map<string, AiRating>>(new Map());
  const key = targets.join(',');
  useEffect(() => {
    let alive = true;
    if (!targets.length) { setMap(new Map()); return; }
    loadRatings(feature, targets).then((m) => { if (alive) setMap(m); }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feature, key]);
  return map;
}

export function Rate({ feature, target, initial }: { feature: AiFeature; target: string; initial?: AiRating | null }) {
  const { t } = useApp();
  const toast = useToast();
  const [r, setR] = useState<AiRating | null>(initial ?? null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (initial) setR(initial); }, [initial]);
  const send = async (next: AiRating) => {
    if (busy) return;
    const before = r;
    setR(next); setBusy(true);
    try { await rateAi(feature, target, next); if (next.rating === 1 || next.reason) toast.show(t(`${R}.thanks`), 'success'); }
    catch { setR(before); toast.show(t(`${R}.failed`), 'error'); }
    finally { setBusy(false); }
  };
  return (
    <div className="as-rate" data-testid="ai-rate" data-feature={feature} data-target={target} data-rating={r?.rating ?? 0}>
      <span className="as-rate__q st-small st-muted">{t(`${R}.question`)}</span>
      <button type="button" className="as-rate__btn" aria-pressed={r?.rating === 1} aria-label={t(`${R}.up`)} title={t(`${R}.up`)}
        onClick={() => { setAsking(false); void send({ rating: 1, reason: null }); }} data-testid="rate-up">👍</button>
      <button type="button" className="as-rate__btn" aria-pressed={r?.rating === -1} aria-label={t(`${R}.down`)} title={t(`${R}.down`)}
        onClick={() => { setAsking(true); void send({ rating: -1, reason: r?.rating === -1 ? r.reason : null }); }} data-testid="rate-down">👎</button>
      {asking && r?.rating === -1 && (
        <span className="as-rate__why" role="group" aria-label={t(`${R}.why`)}>
          {REASONS.map((x) => (
            <button key={x} type="button" className="as-chip as-chip--sm" data-on={r.reason === x} aria-pressed={r.reason === x}
              onClick={() => { setAsking(false); void send({ rating: -1, reason: x }); }} data-testid={`rate-reason-${x}`}>{t(`${R}.reason.${x}`)}</button>
          ))}
        </span>
      )}
    </div>
  );
}
