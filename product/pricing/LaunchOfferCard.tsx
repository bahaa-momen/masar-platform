import { useEffect, useState } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { formatNumber } from '../../src/lib/format';
import { browserClient } from '../supabase/client';
import { fillOffer, loadOffer, type LaunchOffer } from './api';
import { formatMoney } from './money';
import './offer.css';

/**
 * Pricing C (Q-120): the launch price announcement — the owner's own text, with the prices and the seats
 * left read from the database. Shown on the sign-in / sign-up screens and on "My subscription". It shows
 * nothing at all when the offer is off or the seats ran out (never a made-up number).
 */
export function LaunchOfferCard({ compact = false }: { compact?: boolean }) {
  const { t, fmt, settings } = useApp();
  const [offer, setOffer] = useState<LaunchOffer | null>(null);
  useEffect(() => {
    let alive = true;
    loadOffer(browserClient()).then((o) => { if (alive) setOffer(o); }).catch(() => { /* nothing is announced */ });
    return () => { alive = false; };
  }, []);
  if (!offer?.active) return null;
  const en = settings.language === 'en';
  const text = fillOffer(en ? offer.textEn ?? '' : offer.textAr ?? '', offerVars(offer, fmt));
  if (!text) return null;
  return (
    <aside className={compact ? 'launch-offer launch-offer--compact' : 'launch-offer'} data-testid="launch-offer" aria-label={t('product.pricing.offer.label')}>
      <span className="launch-offer__tag">{t('product.pricing.offer.tag')}</span>
      <p className="launch-offer__text">{text}</p>
    </aside>
  );
}

export function offerVars(o: LaunchOffer, fmt: Parameters<typeof formatNumber>[1]) {
  return {
    launch_price: o.launchPrice == null ? null : formatMoney(o.launchPrice, fmt),
    normal_price: o.normalPrice == null ? null : formatMoney(o.normalPrice, fmt),
    seats_left: o.seatsLeft == null ? null : formatNumber(o.seatsLeft, fmt),
    seats_total: o.seatsTotal == null ? null : formatNumber(o.seatsTotal, fmt),
  };
}
