import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { LiveContactContext, type LiveContact } from '../src/features/public/ContactChannels';
import { browserClient } from './supabase/client';
import { useApp } from '../src/i18n/I18nProvider';
import { formatNumber } from '../src/lib/format';
import { fillOffer, loadOffer, type LaunchOffer } from './pricing/api';
import { offerVars } from './pricing/LaunchOfferCard';

/**
 * Phase 10B — the WhatsApp channels the owner set in the dashboard (public.contact_channels(): active staff
 * with a number; for a signed-in student her responsible supervisor first — Q-79 a). Until it arrives, or if
 * it fails, the honest empty state shows (never an invented number).
 */
export function LiveContactProvider({ children }: { children: ReactNode }) {
  const [value, setValue] = useState<LiveContact>({ channels: [], message: '' });
  // Pricing C (Q-120): while the launch price is on, its line is added to the first WhatsApp message
  const [offer, setOffer] = useState<LaunchOffer | null>(null);
  const { settings, fmt, t, brandName } = useApp();
  useEffect(() => { loadOffer(browserClient()).then(setOffer).catch(() => { /* no line added */ }); }, []);
  useEffect(() => {
    let alive = true;
    // Again after signing in or out: "your supervisor" (Q-79 a) depends on who is asking.
    const load = async () => {
      try {
        const { data, error } = await browserClient().rpc('contact_channels');
        const { data: who } = await browserClient().auth.getSession();
        if (error || !data || !alive) return;
        const d = data as { message?: string; channels?: Array<Record<string, unknown>> };
        setValue({
          message: String(d.message ?? ''),
          // Phase 10C: signed in → also "write to support" (the page itself tells staff where to go)
          support: Boolean(who.session),
          channels: (d.channels ?? []).map((c) => ({
            id: String(c.id), displayName: String(c.name ?? ''), whatsapp: String(c.whatsapp ?? ''), hours: String(c.hours ?? ''),
            available: c.available === true, mine: c.mine === true,
          })),
        });
      } catch { /* the empty state stays */ }
    };
    void load();
    const { data: sub } = browserClient().auth.onAuthStateChange((event: string) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') void load();
    });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, []);
  const line = offer?.active ? fillOffer((settings.language === 'en' ? offer.waEn : offer.waAr) ?? '', offerVars(offer, fmt as Parameters<typeof formatNumber>[1])) : '';
  // the owner's opening message (or the default one) first, then the launch line
  const withOffer = line ? { ...value, message: `${value.message.trim() || t('public.subscribe.waMessage', { name: brandName })}\n${line}` } : value;
  return <LiveContactContext.Provider value={withOffer}>{children}</LiveContactContext.Provider>;
}
