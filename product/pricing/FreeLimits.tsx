import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Progress } from '../../src/components/ui';
import { formatDate, formatNumber, localeTag } from '../../src/lib/format';
import { appHref } from '../../src/features/app/nav';
import { formatBytes } from '../library/shared';
import { useAccount, useProductAuth } from '../auth/ProductAuth';
import { isClosedAccess, isFreeAccess } from '../auth/supabaseAuth';
import { loadMyLimits, type MyLimits } from './api';
import { LIMITS_EVENT } from './limitsEvent';

export { LIMITS_EVENT, refreshLimits } from './limitsEvent';
import { WhyPaid } from './WhyPaid';
import './free.css';

/**
 * 13L — the student's counters (owner, 2026-11-27): "your space 120 of 200 MB", "1 of 3 assistant uses",
 * and an upgrade button. Everything shown is what the database says (my_limits); nothing is computed here.
 */
const F = 'product.pricing.free';

export function useMyLimits(): MyLimits | null {
  const { client } = useProductAuth();
  const account = useAccount();
  const [limits, setLimits] = useState<MyLimits | null>(null);
  const key = `${account?.userId ?? ''}:${account?.access ?? ''}`;
  useEffect(() => {
    if (!account || account.staffRole) { setLimits(null); return undefined; }
    let alive = true;
    const read = () => { loadMyLimits(client).then((l) => { if (alive) setLimits(l); }).catch(() => undefined); };
    read();
    // 13M-1: her running courses change when she archives one, and the owner may switch the free plan — re-read on each page change, on focus and on request
    window.addEventListener('hashchange', read);
    window.addEventListener('focus', read);
    window.addEventListener(LIMITS_EVENT, read);
    return () => { alive = false; window.removeEventListener('hashchange', read); window.removeEventListener('focus', read); window.removeEventListener(LIMITS_EVENT, read); };
    // re-read when the account or its state changes (a renewal, an expiry)
  }, [client, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return limits;
}


/** Unified free plan: may she use this tool? Always when she pays; on the free plan the owner decides
 * (until her limits are read, a free student sees the tool closed rather than a button that fails). */
export type FreeTool = 'coins' | 'library' | 'notebook' | 'audio' | 'report' | 'review' | 'cover_upload';
export function useFreeTool(tool: FreeTool): boolean {
  const free = useIsFree();
  const limits = useMyLimits();
  if (!free) return true;
  return limits?.tools?.[tool] === true;
}

export function useIsFree(): boolean {
  return isFreeAccess(useAccount()?.access);
}

/** 13M-1: the free plan is stopped and she has no paid time — she reads only (no end date). */
export function useIsClosed(): boolean {
  return isClosedAccess(useAccount());
}

/** The counters. `upgrade` shows the button to the plans (not on the subscription page itself). */
export function FreeLimits({ limits, upgrade = true, compact = false }: { limits: MyLimits; upgrade?: boolean; compact?: boolean }) {
  const { t, fmt } = useApp();
  const locale = localeTag(fmt.lang, fmt.numerals);
  const pct = limits.storageQuota > 0 ? Math.min(100, Math.round((limits.storageUsed / limits.storageQuota) * 1000) / 10) : 0;
  const over = limits.storageUsed > limits.storageQuota;
  const aiShown = limits.tier === 'free' && limits.aiEnabled && limits.aiLimit != null;
  return (
    <div className={compact ? 'fr-limits fr-limits--compact' : 'fr-limits'} data-testid="free-limits" data-tier={limits.tier}>
      <Progress value={pct} label={t(`${F}.storage`)} tone={pct >= 90 ? 'gold' : 'brand'}
        valueText={t(`${F}.storageLine`, { used: formatBytes(limits.storageUsed, locale), total: formatBytes(limits.storageQuota, locale) })} />
      <p className="fr-limits__line" data-testid="free-storage">{t(`${F}.fileLine`, { size: formatBytes(limits.fileMax, locale) })}</p>
      {over && <p className="fr-limits__over" role="status" data-testid="free-over">{t(`${F}.over`)}</p>}
      {limits.tier === 'free' && limits.coursesLimit != null && (
        <p className="fr-limits__line" data-testid="free-courses">{t(`${F}.coursesLine`, { used: formatNumber(limits.coursesRunning, fmt), total: formatNumber(limits.coursesLimit, fmt) })}</p>
      )}
      {aiShown && (
        <p className="fr-limits__line" data-testid="free-ai">
          {t(`${F}.aiLine`, { used: formatNumber(limits.aiUsed ?? 0, fmt), total: formatNumber(limits.aiLimit ?? 0, fmt) })}
          {limits.aiResetsAt && <> {' · '}{t(`${F}.aiResets`, { date: formatDate(new Date(limits.aiResetsAt), fmt) })}</>}
        </p>
      )}
      {upgrade && limits.tier === 'free' && (
        <a className="ui-btn ui-btn--primary ui-btn--sm ui-btn-link fr-limits__up" href={`${appHref('subscription')}`} data-testid="free-upgrade">
          <span className="ui-btn__label">{t(`${F}.upgrade`)}</span>
        </a>
      )}
      {upgrade && limits.tier === 'free' && <WhyPaid />}
    </div>
  );
}

/**
 * "Free forever" (owner, 2026-11-27): the free plan beside the paid ones — on the website, the pricing page
 * and the student's plans. Its limits are the owner's settings (public_pricing / my_limits), never fixed here.
 */
export function FreePlanCard({ storageMb, fileMb, aiUses, aiEnabled, courses, mine = false, cta }: {
  storageMb: number; fileMb: number; aiUses: number; aiEnabled: boolean; courses?: number; mine?: boolean; cta?: ReactNode;
}) {
  const { t, fmt } = useApp();
  const size = (mb: number) => (mb >= 1024 && mb % 1024 === 0 ? t(`${F}.gb`, { n: formatNumber(mb / 1024, fmt) }) : t(`${F}.mb`, { n: formatNumber(mb, fmt) }));
  return (
    <section className="fr-card" data-testid="free-plan" data-mine={mine ? 'true' : undefined} aria-labelledby="fr-card-name">
      <span className="fr-card__tag">{mine ? t(`${F}.yours`) : t(`${F}.badge`)}</span>
      <h3 className="fr-card__name" id="fr-card-name">{t(`${F}.name`)}</h3>
      <p className="fr-card__price"><strong>{t(`${F}.price`, { n: formatNumber(0, fmt) })}</strong> · {t(`${F}.forever`)}</p>
      <ul className="fr-card__list">
        <li>{t(`${F}.f.organise`)}</li>
        {courses != null && <li>{t(`${F}.f.courses`, { n: formatNumber(courses, fmt) })}</li>}
        <li>{t(`${F}.f.storage`, { size: size(storageMb), file: size(fileMb) })}</li>
        {aiUses > 0 && <li>{aiEnabled ? t(`${F}.f.ai`, { n: formatNumber(aiUses, fmt) }) : t(`${F}.f.aiSoon`, { n: formatNumber(aiUses, fmt) })}</li>}
        <li>{t(`${F}.f.noLibrary`)}</li>
        <li>{t(`${F}.f.keep`)}</li>
      </ul>
      {cta}
    </section>
  );
}
